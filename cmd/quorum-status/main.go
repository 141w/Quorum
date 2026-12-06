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
	log.SetPrefix("[quorum-status] ")
	log.SetFlags(log.LstdFlags)

	var showVersion bool
	var portFlag int
	var allowDevPlugins bool
	var requireSignedPlugins bool
	var requireNotarizedPlugins bool
	flag.BoolVar(&showVersion, "version", false, "打印版本并退出")
	flag.IntVar(&portFlag, "port", 0, "监听端口（覆盖 QUORUM_STATUS_PORT）")
	flag.BoolVar(&allowDevPlugins, "allow-dev-plugins", false, "允许未写入 plugins-lock.json 的本地插件（仅调试）")
	flag.BoolVar(&requireSignedPlugins, "require-signed-plugins", false, "要求 Mach-O 二进制插件通过 codesign 校验")
	flag.BoolVar(&requireNotarizedPlugins, "require-notarized-plugins", false, "要求 Mach-O 二进制插件通过 spctl 公证评估（更严格）")
	flag.Parse()
	if showVersion {
		fmt.Printf("quorum-status %s (%s/%s)\n", version, runtime.GOOS, runtime.GOARCH)
		return
	}

	cfg := loadConfig()
	if portFlag > 0 {
		cfg.Port = portFlag
	}
	if cfg.DoneWindowS <= 0 {
		cfg.DoneWindowS = defaultDoneWindow
	}

	if requireSignedPlugins {
		_ = os.Setenv("QUORUM_REQUIRE_SIGNED_PLUGINS", "1")
	}
	if requireNotarizedPlugins {
		_ = os.Setenv("QUORUM_REQUIRE_NOTARIZED_PLUGINS", "1")
	}
	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer stop()

	client := upstream.NewClient(cfg.resolveHub)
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

	srv := &http.Server{Handler: server.New(engine, client.Token, version, listen).Handler()}
	go func() {
		<-ctx.Done()
		shutdownCtx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
		defer cancel()
		_ = srv.Shutdown(shutdownCtx)
	}()

	base, _, _, _ := cfg.resolveHub()
	log.Printf("v%s 已启动 listen=%s upstream=%s home=%s doneWindow=%ds",
		version, listen, base, cfg.HubHome, cfg.DoneWindowS)
	if err := srv.Serve(ln); err != nil && !errors.Is(err, http.ErrServerClosed) {
		log.Fatalf("serve: %v", err)
	}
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
	for {
		select {
		case <-ctx.Done():
			return
		case ev := <-c.Events():
			e.NoteEvent(ev)
			if debounce != nil {
				debounce.Stop()
			}
			debounce = time.AfterFunc(200*time.Millisecond, refresh)
		case <-c.Reconnects():
			refresh()
		case <-ticker.C:
			refresh()
		case <-procTicker.C:
			e.RefreshProcesses(time.Now())
		}
	}
}
