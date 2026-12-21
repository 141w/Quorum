package status

import (
	"context"
	"os/exec"
	"strings"
	"testing"
	"time"
)

// 插件进程退出时 runner 必须拿到真实原因（退出码 / 信号），
// 而不是一句泛化的 plugin exited——否则日志里分不清起不来、被杀还是自己崩了。
func TestPluginExitErrorCarriesExitCause(t *testing.T) {
	if _, err := exec.LookPath("python3"); err != nil {
		t.Skip("python3 not installed")
	}
	home := t.TempDir()
	body := strings.Join([]string{
		"import sys, json",
		"for line in sys.stdin:",
		"    m = json.loads(line)",
		"    method = m.get('method')",
		"    if method == 'initialize':",
		"        print(json.dumps({'jsonrpc':'2.0','id':m['id'],'result':{'protocol':1,'runtime':'flaky-agent','capabilities':['status']}}), flush=True)",
		"    elif method == 'status':",
		"        print(json.dumps({'jsonrpc':'2.0','id':m['id'],'result':{'state':'busy','since':'2026-12-06T05:00:00Z'}}), flush=True)",
		"        sys.exit(3)",
	}, "\n") + "\n"
	dir := writeTestPlugin(t, home, "flaky-agent", "flaky-agent", body)
	rec := PluginRecord{
		Manifest: PluginManifest{
			SchemaVersion: 1, ID: "flaky-agent", Runtime: "flaky-agent", DisplayName: "Flaky",
			Capabilities: []string{"status"},
			Entry:        &PluginEntry{Runtime: "binary", Command: "./adapter"},
		},
		Dir: dir,
	}
	if err := resolvePluginEntry(&rec); err != nil {
		t.Fatal(err)
	}
	h := &PluginHost{
		wanted:    map[string]bool{"flaky-agent": true},
		agents:    map[string][]PluginAgent{},
		states:    map[string]pluginCached{},
		runnerGen: map[string]uint64{},
		runners:   map[string]context.CancelFunc{},
	}
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	_, err := h.runOnce(ctx, rec)
	if err == nil {
		t.Fatal("plugin exit must be reported as an error")
	}
	if !strings.Contains(err.Error(), "plugin exited") || !strings.Contains(err.Error(), "exit status 3") {
		t.Fatalf("exit cause must be preserved, got %v", err)
	}
}

func TestPluginExitErrorWithoutCause(t *testing.T) {
	p := &pluginProcess{done: make(chan struct{})}
	if err := p.exitError(); err == nil || err.Error() != "plugin exited" {
		t.Fatalf("clean exit must stay generic, got %v", err)
	}
	p.exitErr = exec.ErrNotFound
	if err := p.exitError(); err == nil || !strings.Contains(err.Error(), "plugin exited") || !strings.Contains(err.Error(), exec.ErrNotFound.Error()) {
		t.Fatalf("recorded exit error must be wrapped, got %v", err)
	}
}
