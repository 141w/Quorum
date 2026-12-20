package status

import (
	"context"
	"errors"
	"io"
	"os"
	"strings"

	"github.com/tetratelabs/wazero"
	"github.com/tetratelabs/wazero/imports/wasi_snapshot_preview1"
)

// startWasiProcess 把 WASI 模块当作 sidecar 运行：stdio 仍然是 JSON-RPC 通道，
// 但模块没有宿主文件系统 / 网络 / 进程能力（wazero 默认不预挂任何目录）。
func startWasiProcess(rec PluginRecord) (*pluginProcess, error) {
	wasm, err := os.ReadFile(rec.Entry)
	if err != nil {
		return nil, err
	}
	ctx, cancel := context.WithCancel(context.Background())
	runtime := wazero.NewRuntime(ctx)
	if _, err := wasi_snapshot_preview1.Instantiate(ctx, runtime); err != nil {
		cancel()
		_ = runtime.Close(ctx)
		return nil, err
	}
	stdinR, stdinW := io.Pipe()
	stdoutR, stdoutW := io.Pipe()
	stderrR, stderrW := io.Pipe()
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
		},
	}
	go p.readLoop(stdoutR)
	go func() { _, _ = io.Copy(&p.stderr, stderrR) }()
	go func() {
		_, runErr := runtime.InstantiateWithConfig(ctx, wasm, config)
		_ = runtime.Close(context.Background())
		_ = stdoutW.Close()
		_ = stderrW.Close()
		_ = stdinR.Close()
		p.mu.Lock()
		if runErr != nil && !errors.Is(runErr, context.Canceled) {
			p.fatal = runErr
		}
		p.mu.Unlock()
		close(p.done)
	}()
	return p, nil
}
