package status

import (
	"context"
	"fmt"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
	"time"
)

// OpenCode 的 Since 是 assistant 消息创建时间，未完成 turn 有 10 分钟 TTL；
// ProcessRegistry 的 30s 心跳新鲜度检查不得把它当作过期条目清掉。
func TestOpenCodeBusyTTLNotShortenedByRegistryStaleCheck(t *testing.T) {
	bin := t.TempDir()
	created := time.Now().Add(-5 * time.Minute).UnixMilli()
	output := "[{\"role\":\"assistant\",\"created\":" + itoa64(created) + "}]"
	script := "#!/bin/sh\ncat <<'EOF'\n" + output + "\nEOF\n"
	if err := os.WriteFile(filepath.Join(bin, "sqlite3"), []byte(script), 0o755); err != nil {
		t.Fatal(err)
	}
	t.Setenv("PATH", bin+string(os.PathListSeparator)+os.Getenv("PATH"))
	dataHome := t.TempDir()
	t.Setenv("XDG_DATA_HOME", dataHome)
	dir := filepath.Join(dataHome, "opencode")
	if err := os.MkdirAll(dir, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "opencode.db"), nil, 0o644); err != nil {
		t.Fatal(err)
	}
	r := NewProcessRegistry()
	r.Refresh(time.Now(), map[string]bool{"opencode": true})
	if state, ok := r.Snapshot()["opencode"]; !ok || state.State != StateBusy {
		t.Fatalf("5-minute-old OpenCode busy turn must stay busy within 10min TTL, got %+v ok=%v", state, ok)
	}
}

// runnerGen 以 pluginID 为键，状态缓存以 runtimeID 为键；两者不同时
// 代次校验必须取 pluginID，否则所有插件状态都会被静默丢弃。
func TestApplyResultForRunnerUsesPluginIDGenerationKey(t *testing.T) {
	h := &PluginHost{states: map[string]pluginCached{}, runnerGen: map[string]uint64{"plugin-a": 2}}
	now := time.Now()
	h.applyResultForRunner("plugin-a", "runtime-x", 1, &ProcessState{State: StateBusy}, nil, now)
	if _, ok := h.states["runtime-x"]; ok {
		t.Fatal("stale runner must not repopulate cache")
	}
	h.applyResultForRunner("plugin-a", "runtime-x", 2, &ProcessState{State: StateBusy}, nil, now)
	if state, ok := h.states["runtime-x"]; !ok || state.state.State != StateBusy {
		t.Fatalf("current runner must publish state under runtimeID, got %+v", h.states)
	}
}

func TestNewPluginHostBaselineSignaturePrecedesDiscovery(t *testing.T) {
	home := t.TempDir()
	dir := writeTestPlugin(t, home, "my-agent", "my-agent", busyPluginBody(t))
	trustTestPlugin(t, home, "my-agent")
	before := pluginSignature(home)
	host, err := NewPluginHost(home, "test", false, []string{"claude"})
	if err != nil {
		t.Fatal(err)
	}
	if host.signature != before {
		t.Fatalf("initial signature must be sampled before discovery: got %q, want %q", host.signature, before)
	}
	entry := filepath.Join(dir, "adapter")
	info, err := os.Stat(entry)
	if err != nil {
		t.Fatal(err)
	}
	raw, err := os.ReadFile(entry)
	if err != nil {
		t.Fatal(err)
	}
	mutated := append([]byte{}, raw...)
	mutated[len(mutated)-1] = 'X'
	if err := os.WriteFile(entry, mutated, 0o755); err != nil {
		t.Fatal(err)
	}
	_ = os.Chtimes(entry, info.ModTime(), info.ModTime())
	host.reloadOnce(context.Background())
	if len(host.records) != 0 || len(host.byID) != 0 {
		t.Fatalf("tampered entry must be rejected on reload: records=%+v byID=%+v", host.records, host.byID)
	}
}

func TestRevokedIndexValidatesIssuedAt(t *testing.T) {
	now := time.Now().UTC()
	fresh := now.Add(-time.Minute).Format(time.RFC3339)
	expiry := now.Add(time.Hour).Format(time.RFC3339)
	future := now.Add(time.Hour).Format(time.RFC3339)
	recent := now.Add(-time.Minute).Format(time.RFC3339)
	cases := []struct {
		name    string
		raw     string
		wantErr bool
	}{
		{"valid", fmt.Sprintf("{\"verified\":true,\"fetchedAt\":%q,\"index\":{\"issuedAt\":%q,\"expiresAt\":%q,\"revoked\":[]}}", fresh, fresh, expiry), false},
		{"no expiry", fmt.Sprintf("{\"verified\":true,\"fetchedAt\":%q,\"index\":{\"issuedAt\":%q,\"revoked\":[]}}", fresh, fresh), false},
		{"future issuedAt", fmt.Sprintf("{\"verified\":true,\"fetchedAt\":%q,\"index\":{\"issuedAt\":%q,\"expiresAt\":%q,\"revoked\":[]}}", fresh, future, expiry), true},
		{"invalid issuedAt", fmt.Sprintf("{\"verified\":true,\"fetchedAt\":%q,\"index\":{\"issuedAt\":\"bad\",\"revoked\":[]}}", fresh), true},
		{"issuedAt after expiresAt", fmt.Sprintf("{\"verified\":true,\"fetchedAt\":%q,\"index\":{\"issuedAt\":%q,\"expiresAt\":%q,\"revoked\":[]}}", fresh, recent, now.Add(-2*time.Minute).UTC().Format(time.RFC3339)), true},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			home := t.TempDir()
			writeIndexCache(t, home, tc.raw)
			_, err := loadRevokedPlugins(home)
			if (err != nil) != tc.wantErr {
				t.Fatalf("loadRevokedPlugins(%s) error=%v, wantErr=%v", tc.name, err, tc.wantErr)
			}
		})
	}
}

func TestReadProbeJSONBoundsFileGrowingAfterStat(t *testing.T) {
	path := filepath.Join(t.TempDir(), "state.json")
	f, err := os.Create(path)
	if err != nil {
		t.Fatal(err)
	}
	if err := f.Truncate(probeMaxReadBytes + 1024); err != nil {
		t.Fatal(err)
	}
	_ = f.Close()
	if _, err := readProbeJSON(context.Background(), path); err == nil || !strings.Contains(err.Error(), "上限") {
		t.Fatalf("oversized JSON must be rejected: %v", err)
	}
}

func TestReadProbeSQLiteCapsStreamedStdout(t *testing.T) {
	bin := t.TempDir()
	script := "#!/bin/sh\nhead -c " + strconv.Itoa(probeMaxReadBytes*2) + " /dev/zero | tr '\\0' 'x'\n"
	if err := os.WriteFile(filepath.Join(bin, "sqlite3"), []byte(script), 0o755); err != nil {
		t.Fatal(err)
	}
	t.Setenv("PATH", bin+string(os.PathListSeparator)+os.Getenv("PATH"))
	started := time.Now()
	_, err := readProbeSQLite(context.Background(), filepath.Join(t.TempDir(), "state.db"), "select * from agent")
	if err == nil || !strings.Contains(err.Error(), "上限") {
		t.Fatalf("streamed stdout cap must be enforced: %v", err)
	}
	if elapsed := time.Since(started); elapsed > 5*time.Second {
		t.Fatalf("capped sqlite stdout took too long: %v", elapsed)
	}
}

func TestCodexRolloutCacheUsesMonotonicTTL(t *testing.T) {
	root := filepath.Join(t.TempDir(), "sessions")
	if err := os.MkdirAll(root, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(root, "a.jsonl"), nil, 0o644); err != nil {
		t.Fatal(err)
	}
	codexRollouts = codexRolloutCache{}
	if entries, err := recentCodexRollouts(root, time.Now().Add(-time.Hour)); err != nil || len(entries) != 1 {
		t.Fatalf("initial scan failed: entries=%+v err=%v", entries, err)
	}
	if err := os.WriteFile(filepath.Join(root, "b.jsonl"), nil, 0o644); err != nil {
		t.Fatal(err)
	}
	// 模拟扫描后系统时钟回拨：缓存 scannedAt 与调用方 now 只差 1s，
	// 但单调时钟已经过去 1 小时。
	codexRollouts.mu.Lock()
	codexRollouts.scannedAt = time.Now().Add(-time.Hour)
	scannedAt := codexRollouts.scannedAt
	codexRollouts.mu.Unlock()
	entries, err := recentCodexRollouts(root, scannedAt.Add(time.Second))
	if err != nil || len(entries) != 2 {
		t.Fatalf("backward wall clock must not keep cache fresh: entries=%+v err=%v", entries, err)
	}
}
