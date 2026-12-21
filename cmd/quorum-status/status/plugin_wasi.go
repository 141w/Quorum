package status

import (
	"context"
	"errors"
	"io"
	"os"
	"strings"
	"time"

	"github.com/tetratelabs/wazero"
	"github.com/tetratelabs/wazero/imports/wasi_snapshot_preview1"
)

const (
	// 默认 wazero 允许 4GiB 线性内存；sidecar 用不了这么多，限制到 32MiB 防止恶意 wasm 吃满宿主。
	wasiMemoryLimitPages = 512
	// wasm 文件本身也要有上限，避免 os.ReadFile 把超大文件整体读进内存。
	wasiMaxModuleBytes = 32 << 20
	// 初始化与单次模块执行都要有界，防止无限循环独占一个 runner。
	wasiExecTimeout = 30 * time.Minute
)

// startWasiProcess 把 WASI 模块当作 sidecar 运行：stdio 仍然是 JSON-RPC 通道，
// 但模块没有宿主文件系统 / 网络 / 进程能力（wazero 默认不预挂任何目录）。
func startWasiProcess(rec PluginRecord) (*pluginProcess, error) {
	info, err := os.Stat(rec.Entry)
	if err != nil {
		return nil, err
	}
	if !info.Mode().IsRegular() || info.Size() > wasiMaxModuleBytes {
		return nil, errors.New("WASI 模块不是普通文件或超过大小上限")
	}
	wasm, err := os.ReadFile(rec.Entry)
	if err != nil {
		return nil, err
	}
	ctx, cancel := context.WithCancel(context.Background())
	// 初始化用独立 deadline：卡在实例化时不能无限占用 runner。
	setupCtx, setupCancel := context.WithTimeout(ctx, pluginInitTimeout)
	defer setupCancel()
	runtime := wazero.NewRuntimeWithConfig(setupCtx, wazero.NewRuntimeConfig().
		WithMemoryLimitPages(wasiMemoryLimitPages).WithCloseOnContextDone(true))
	if _, err := wasi_snapshot_preview1.Instantiate(setupCtx, runtime); err != nil {
		cancel()
		_ = runtime.Close(ctx)
		return nil, err
	}
	stdinR, stdinW := io.Pipe()
	stdoutR, stdoutW := io.Pipe()
	stderrR, stderrW := io.Pipe()
	// 取消时关闭所有 pipe 端，解除 readLoop / io.Copy / 潜在 write 的阻塞。
	closePipes := func() {
		_ = stdinR.Close()
		_ = stdinW.Close()
		_ = stdoutR.Close()
		_ = stdoutW.Close()
		_ = stderrR.Close()
		_ = stderrW.Close()
	}
	config := wazero.NewModuleConfig().
		WithStdin(stdinR).
		WithStdout(stdoutW).
		WithStderr(stderrW).
		WithArgs("plugin")
	for _, kv := range cleanPluginEnv() {
		if i := strings.IndexByte(kv, '='); i > 0 {
			config = config.WithEnv(kv[:i], kv[i+1:])
		}
	}
	p := &pluginProcess{
		stdin: stdinW, done: make(chan struct{}),
		pending: map[int64]chan rpcResponse{},
		kill: func() {
			cancel()
			closePipes()
		},
	}
	go p.readLoop(stdoutR)
	go func() { _, _ = io.Copy(&p.stderr, stderrR) }()
	go func() {
		// 无限循环的 wasm 也必须被 cancel/超时终止；WithCloseOnContextDone 让 ctx
		// 取消能打断执行，closePipes 保证 stdio 阻塞不会把 goroutine 钉死。
		execCtx, execCancel := context.WithTimeout(ctx, wasiExecTimeout)
		defer execCancel()
		_, runErr := runtime.InstantiateWithConfig(execCtx, wasm, config)
		_ = runtime.Close(context.Background())
		closePipes()
		p.mu.Lock()
		if runErr != nil && !errors.Is(runErr, context.Canceled) {
			p.fatal = runErr
		}
		p.mu.Unlock()
		close(p.done)
	}()
	return p, nil
}
