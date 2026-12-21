package main

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"log"
	"net"
	"net/http"
	"os"
	"os/signal"
	"runtime"
	"strconv"
	"syscall"
	"time"

	"quorum-status/server"
	"quorum-status/status"
	"quorum-status/upstream"
)

var version = "dev"

func main() {
	if status.RunPluginSupervisorIfRequested() {
		return
	}
	log.SetPrefix("[quorum-status] ")
	log.SetFlags(log.LstdFlags)

	var showVersion bool
	var portFlag int
	var allowDevPlugins bool
	var requireSignedPlugins bool
	var requireNotarizedPlugins bool
	var standalone bool
	flag.BoolVar(&showVersion, "version", false, "打印版本并退出")
	flag.BoolVar(&standalone, "standalone", false, "独立运行：不因父进程退出而自杀（调试用）")
	flag.IntVar(&portFlag, "port", 0, "监听端口（覆盖 QUORUM_STATUS_PORT）")
	flag.BoolVar(&allowDevPlugins, "allow-dev-plugins", false, "允许未写入 plugins-lock.json 的本地插件（仅调试）")
	flag.BoolVar(&requireSignedPlugins, "require-signed-plugins", false, "要求 Mach-O 二进制插件通过 codesign 校验")
	flag.BoolVar(&requireNotarizedPlugins, "require-notarized-plugins", false, "要求 Mach-O 二进制插件通过 spctl 公证评估（更严格）")
	flag.Parse()
	if showVersion {
		fmt.Printf("quorum-status %s (%s/%s)\n", version, runtime.GOOS, runtime.GOARCH)
		return
	}

	cfg, err := loadConfig()
	if err != nil {
		log.Fatalf("读取配置失败：%v", err)
	}
	if portFlag > 0 {
		cfg.Port = portFlag
	}
	if cfg.DoneWindowS <= 0 {
		cfg.DoneWindowS = defaultDoneWindow
	}

	applyPluginSigningFlags(requireSignedPlugins, requireNotarizedPlugins)
	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer stop()
	watchParent(ctx, stop, standalone)

	base, token, _, resolveErr := cfg.resolveHub()
	if resolveErr != nil {
		log.Printf("解析上游配置失败：%v", resolveErr)
	}
	client := upstream.NewClient(cfg.resolveHub)
	// 注入解析结果后再开放 HTTP 监听，避免首个 refresh 前 tokenFn 为空误拒合法客户端。
	client.SetConn(base, token)
	engine := status.NewEngine()
	host, hostErr := status.NewPluginHost(cfg.HubHome, version, allowDevPlugins, []string{"claude", "codex", "opencode"})
	if hostErr != nil {
		log.Printf("插件宿主未启用：%v", hostErr)
	} else {
		defer host.Close()
		engine.AttachPlugins(host)
		host.Start(ctx)
		if skipped := host.Disabled(); len(skipped) > 0 {
			for id, reason := range skipped {
				log.Printf("插件 %s 未启用：%s", id, reason)
			}
		}
	}

	ln, port, err := listenAny(cfg.Port)
	if err != nil {
		log.Fatalf("监听失败：%v", err)
	}
	listen := "127.0.0.1:" + strconv.Itoa(port)

	client.Run(ctx)
	go refreshLoop(ctx, client, engine, cfg, listen)

	srv := &http.Server{Handler: server.New(engine, client.Token, version, listen).WithContext(ctx).Handler()}
	log.Printf("v%s 已启动 listen=%s upstream=%s home=%s doneWindow=%ds",
		version, listen, base, cfg.HubHome, cfg.DoneWindowS)
	if err := serveUntilShutdown(ctx, srv, ln, 3*time.Second); err != nil {
		log.Fatalf("serve: %v", err)
	}
}

// serveUntilShutdown 让「监听结束」与「优雅关闭完成」真正串起来。
//
// srv.Serve 在 Shutdown 关掉 listener 的瞬间就返回 http.ErrServerClosed，
// 并不等 in-flight 请求收尾；main 若此时直接返回，3s 宽限期形同虚设，
// 正在写的响应会被进程退出截断。这里等 Shutdown 返回后才返回，
// 并且 Serve 意外失败时也走同一条关闭路径，不会把关闭 goroutine 留在原地。
func serveUntilShutdown(ctx context.Context, srv *http.Server, ln net.Listener, grace time.Duration) error {
	shutdownCtx, cancelShutdown := context.WithCancel(ctx)
	defer cancelShutdown()
	shutdownDone := make(chan struct{})
	go func() {
		defer close(shutdownDone)
		<-shutdownCtx.Done()
		graceCtx, cancel := context.WithTimeout(context.Background(), grace)
		defer cancel()
		_ = srv.Shutdown(graceCtx)
	}()
	serveErr := srv.Serve(ln)
	// 正常关闭（ctx 取消）与 Serve 意外失败都要让关闭路径跑完再返回。
	cancelShutdown()
	<-shutdownDone
	if serveErr != nil && !errors.Is(serveErr, http.ErrServerClosed) {
		return serveErr
	}
	return nil
}

func applyPluginSigningFlags(requireSigned, requireNotarized bool) {
	if requireSigned || requireNotarized {
		_ = os.Setenv("QUORUM_REQUIRE_SIGNED_PLUGINS", "1")
	}
	if requireNotarized {
		_ = os.Setenv("QUORUM_REQUIRE_NOTARIZED_PLUGINS", "1")
	}
}

// watchParent：父进程死亡或 stdin 关闭时取消 ctx，避免 Electron 崩溃后留下孤儿进程。
// 两条信号互补：stdin EOF 是「写端全部关闭」的即时信号；PPID==1 是 2 秒兜底，
// 覆盖父进程被 SIGKILL（来不及关 fd）的情况。
func watchParent(ctx context.Context, cancel context.CancelFunc, standalone bool) {
	if standalone {
		return
	}
	// stdin 是 pipe 时，父进程退出内核会关闭写端，这里读到 EOF。
	if info, err := os.Stdin.Stat(); err == nil && stdinIsPipe(info.Mode()) {
		go func() {
			buf := make([]byte, 64)
			for {
				_, err := os.Stdin.Read(buf)
				if err != nil {
					log.Printf("stdin 已关闭，父进程可能已退出，准备退出")
					cancel()
					return
				}
			}
		}()
	}
	// PPID 兜底：被收养说明原父进程没了。
	go func() {
		ticker := time.NewTicker(2 * time.Second)
		defer ticker.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case <-ticker.C:
				if os.Getppid() == 1 {
					log.Printf("父进程已退出（PPID=1），准备退出")
					cancel()
					return
				}
			}
		}
	}()
}

func stdinIsPipe(mode os.FileMode) bool {
	return mode&os.ModeNamedPipe != 0
}

// listenAny：壳传入端口优先；被占则回落自探测 7677..7687。
func listenAny(preferred int) (net.Listener, int, error) {
	if preferred > 0 {
		if ln, err := net.Listen("tcp", "127.0.0.1:"+strconv.Itoa(preferred)); err == nil {
			return ln, preferred, nil
		}
		log.Printf("端口 %d 被占用，回落自探测", preferred)
	}
	for p := 7677; p <= 7687; p++ {
		if ln, err := net.Listen("tcp", "127.0.0.1:"+strconv.Itoa(p)); err == nil {
			return ln, p, nil
		}
	}
	return nil, 0, errors.New("7677-7687 全部被占用")
}

// refreshLoop：启动即拉；hub 事件防抖 200ms 后拉；hub.json 变更即拉；30s 兜底。
func refreshLoop(ctx context.Context, c *upstream.Client, e *status.Engine, cfg Config, listen string) {
	doneWindow := time.Duration(cfg.DoneWindowS) * time.Second
	refresh := func() {
		snap, err := c.FetchSnapshot(ctx)
		if err != nil {
			e.SetHubOnline(false)
			return
		}
		e.Apply(snap, true, status.Meta{
			Version:    version,
			Listen:     listen,
			Home:       cfg.HubHome,
			BaseURL:    c.BaseURL(),
			DoneWindow: doneWindow,
		}, time.Now())
	}
	refresh()
	ticker := time.NewTicker(30 * time.Second)
	defer ticker.Stop()
	// CLI 进程状态（Claude Code 的 sessions/*.json）单独快轮询：
	// 用户在终端里直接对话时没有 hub 事件，30s 兜底太慢。
	procTicker := time.NewTicker(2 * time.Second)
	defer procTicker.Stop()
	var debounce *time.Timer
	var debounceC <-chan time.Time
	for {
		select {
		case <-ctx.Done():
			if debounce != nil {
				debounce.Stop()
			}
			return
		case ev := <-c.Events():
			e.NoteEvent(ev)
			// 防抖在同一个 goroutine 里用 Timer 通道触发，避免 AfterFunc 的并发 refresh 乱序。
			if debounce == nil {
				debounce = time.NewTimer(200 * time.Millisecond)
			} else {
				if !debounce.Stop() {
					select {
					case <-debounce.C:
					default:
					}
				}
				debounce.Reset(200 * time.Millisecond)
			}
			debounceC = debounce.C
		case <-debounceC:
			debounceC = nil
			refresh()
		case <-c.Reconnects():
			refresh()
		case <-ticker.C:
			refresh()
		case <-procTicker.C:
			e.RefreshProcesses(time.Now())
		}
	}
}
