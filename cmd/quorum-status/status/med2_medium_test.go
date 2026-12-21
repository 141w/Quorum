package status

import (
	"context"
	"encoding/json"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
	"time"

	"quorum-status/upstream"
)

func TestMediumSemverStrictness(t *testing.T) {
	cases := []struct {
		current, expr string
		want          bool
	}{
		{"0.2.0", ">0.1", true},
		{"0.2.0", ">=0.2", true},
		{"0.3.1", ">=0.3.1", true},
		{"0.3.1-beta.2", ">=0.3.1", false},
		{"1.2.3-rc.2", ">=1.2.3-rc.1", true},
		{"1.2.3", "1.2.3", true},
		{"1.2.3+build", "1.2.3", true},
		{"1.2.3-rc.1", "1.2.3", false},
		{"0.2.0", ">=1.2.3.4", false},
		{"0.2.0", "v0.2.0", false},
	}
	for _, c := range cases {
		if got := satisfiesRange(c.current, c.expr); got != c.want {
			t.Errorf("satisfiesRange(%q, %q) = %v, want %v", c.current, c.expr, got, c.want)
		}
	}
}

func TestMediumManualWorkingThreadIsWaiting(t *testing.T) {
	now := time.Now()
	in := DeriveInput{
		Agents:  []upstream.Agent{{ID: "human", WakeMode: "manual"}},
		Threads: []upstream.Thread{{FromAgent: "codex", ToAgent: "human", Status: "working", UpdatedAt: now.UTC().Format(time.RFC3339)}},
		Now:     now,
	}
	out := DeriveAgents(in)
	if len(out) != 1 || out[0].State != StateWaiting || !out[0].WaitingOnYou {
		t.Fatalf("manual working thread must be waiting, got %+v", out)
	}
}

func TestMediumQuorumOverrideOnlyConfiguredAgent(t *testing.T) {
	in := DeriveInput{
		Agents: []upstream.Agent{{ID: "q1", Role: "quorum"}, {ID: "q2", Role: "quorum"}},
		Quorum: upstream.QuorumStatus{AgentID: "q1", Running: true},
		Now:    time.Now(),
	}
	out := DeriveAgents(in)
	if len(out) != 2 || out[0].State != StateBusy || out[1].State != StateIdle {
		t.Fatalf("quorum running must only affect configured agent, got %+v", out)
	}
}

func TestMediumProcessStateAttribution(t *testing.T) {
	agents := []upstream.Agent{{ID: "a", Runtime: "rt"}, {ID: "b", Runtime: "rt"}}
	states := map[string]ProcessState{"rt": {State: StateBusy}}
	if got := attributeProcessStates(agents, states); len(got) != 0 {
		t.Fatalf("ambiguous runtime must not be applied to all agents: %+v", got)
	}
	agents[1].ID = "rt"
	got := attributeProcessStates(agents, states)
	if len(got) != 1 || got["rt"].State != StateBusy {
		t.Fatalf("exact agent id should receive process state, got %+v", got)
	}
}

func TestMediumApplyResultGenerationGuard(t *testing.T) {
	h := &PluginHost{states: map[string]pluginCached{}, runnerGen: map[string]uint64{"rt": 2}}
	now := time.Now()
	h.applyResultGen("rt", 1, &ProcessState{State: StateBusy}, nil, now)
	if _, ok := h.states["rt"]; ok {
		t.Fatal("stale runner must not repopulate cache")
	}
	h.applyResultGen("rt", 2, &ProcessState{State: StateBusy}, nil, now)
	if state, ok := h.states["rt"]; !ok || state.state.State != StateBusy {
		t.Fatalf("current runner must publish state, got %+v", h.states)
	}
}

func TestMediumCloseRejectsNewRunners(t *testing.T) {
	h := &PluginHost{
		ctx: context.Background(), cancel: func() {}, reloadCh: make(chan struct{}, 1),
		wanted: map[string]bool{}, agents: map[string][]PluginAgent{},
		runners: map[string]context.CancelFunc{}, runnerGen: map[string]uint64{},
		states: map[string]pluginCached{},
		byID:   map[string]PluginRecord{"p": {Manifest: PluginManifest{ID: "p", Runtime: "p"}}},
	}
	h.Close()
	h.SetActiveRuntimes(map[string]bool{"p": true}, nil)
	if len(h.runners) != 0 {
		t.Fatalf("SetActiveRuntimes after Close must not add runners: %+v", h.runners)
	}
}

func TestMediumLegacyLockPermissionsAccepted(t *testing.T) {
	home := t.TempDir()
	path := filepath.Join(home, "plugins-lock.json")
	raw := []byte(`{"version":1,"plugins":[]}`)
	if err := os.WriteFile(path, raw, 0o600); err != nil {
		t.Fatal(err)
	}
	if err := os.Chmod(path, 0o644); err != nil {
		t.Fatal(err)
	}
	if _, err := loadPluginLock(home); err != nil {
		t.Fatalf("legacy readable lock file must stay usable: %v", err)
	}
	if err := os.Chmod(path, 0o666); err != nil {
		t.Fatal(err)
	}
	if _, err := loadPluginLock(home); err == nil {
		t.Fatal("world-writable lock file must still be rejected")
	}
}

func TestMediumElectronDetectionRequiresExplicitFlag(t *testing.T) {
	t.Setenv("QUORUM_PLUGIN_NODE_IS_ELECTRON", "")
	if isElectronNodeBin("/opt/quorum-tools/bin/node") {
		t.Fatal("pathname alone must not classify a binary as Electron")
	}
	t.Setenv("QUORUM_PLUGIN_NODE_IS_ELECTRON", "1")
	if !isElectronNodeBin("/usr/bin/node") {
		t.Fatal("explicit shell declaration must be honored")
	}
}

func TestMediumProbeNumbersRejectNonPositive(t *testing.T) {
	for _, raw := range []any{float64(0), json.Number("0"), "0", float64(-1), json.Number("bad")} {
		if _, ok := parseProbeTime(raw); ok {
			t.Fatalf("non-positive or invalid timestamp must fail: %#v", raw)
		}
	}
	if _, ok := parseProbeTime(float64(time.Now().Unix())); !ok {
		t.Fatal("valid unix timestamp must parse")
	}
}

func TestMediumProbeJSONLSkipsTailFragment(t *testing.T) {
	path := filepath.Join(t.TempDir(), "session.jsonl")
	fragment := `{"status":"idle"}` + "\nnot-json\n"
	if err := os.WriteFile(path, []byte("0123456789"+fragment), 0o644); err != nil {
		t.Fatal(err)
	}
	obj, err := readProbeJSONL(context.Background(), path, len(fragment))
	if err != nil || obj != nil {
		t.Fatalf("tail fragment must be discarded: obj=%+v err=%v", obj, err)
	}
}

func TestMediumParentWatcherCancel(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	result := make(chan parentWatchResult, 1)
	go watchParentPID(ctx, os.Getpid(), result)
	cancel()
	select {
	case got := <-result:
		t.Fatalf("canceled watcher must not report parent death: %+v", got)
	case <-time.After(300 * time.Millisecond):
	}
}

func TestMediumCodexAggregatesConcurrentSessions(t *testing.T) {
	home := t.TempDir()
	t.Setenv("CODEX_HOME", home)
	dir := filepath.Join(home, "sessions")
	if err := os.MkdirAll(dir, 0o755); err != nil {
		t.Fatal(err)
	}
	busyPath := filepath.Join(dir, "busy.jsonl")
	idlePath := filepath.Join(dir, "idle.jsonl")
	busyLine := "{\"type\":\"event_msg\",\"payload\":{\"type\":\"task_started\"}}\n"
	idleLine := "{\"type\":\"event_msg\",\"payload\":{\"type\":\"task_complete\"}}\n"
	if err := os.WriteFile(busyPath, []byte(busyLine), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(idlePath, []byte(idleLine), 0o644); err != nil {
		t.Fatal(err)
	}
	old := time.Now().Add(-2 * time.Minute)
	if err := os.Chtimes(busyPath, old, old); err != nil {
		t.Fatal(err)
	}
	if state, ok := readCodexRegistry(time.Now()); !ok || state.State != StateBusy {
		t.Fatalf("older busy session must beat newer idle session: %+v ok=%v", state, ok)
	}
}

func TestMediumCodexSkipsOversizedLines(t *testing.T) {
	path := filepath.Join(t.TempDir(), "rollout.jsonl")
	body := strings.Repeat("x", codexMaxLine+10) + "\n" +
		"{\"type\":\"event_msg\",\"payload\":{\"type\":\"task_started\"}}\n"
	if err := os.WriteFile(path, []byte(body), 0o644); err != nil {
		t.Fatal(err)
	}
	if state, ok := codexLastTurnState(path); !ok || state != StateBusy {
		t.Fatalf("oversized record must be skipped: state=%q ok=%v", state, ok)
	}
}

func TestMediumOpenCodeIncompleteWins(t *testing.T) {
	bin := t.TempDir()
	created := time.Now().Add(-time.Minute).UnixMilli()
	completed := time.Now().UnixMilli()
	output := "[{\"role\":\"assistant\",\"created\":" + itoa64(created) + "}," +
		"{\"role\":\"assistant\",\"created\":" + itoa64(completed) + ",\"completed\":" + itoa64(completed) + "}]"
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
	if state, ok := readOpenCodeRegistry(time.Now()); !ok || state.State != StateBusy {
		t.Fatalf("incomplete older turn must stay busy: %+v ok=%v", state, ok)
	}
}

func itoa64(v int64) string {
	return strconv.FormatInt(v, 10)
}

func TestMediumRegistryStaleBusyExpires(t *testing.T) {
	home := t.TempDir()
	t.Setenv("HOME", home)
	now := time.Now()
	stale := now.Add(-registryStaleTTL - time.Minute)
	writeClaudeSession(t, home, map[string]any{
		"pid": os.Getpid(), "kind": "interactive", "status": "busy", "statusUpdatedAt": stale.UnixMilli(),
	})
	r := NewProcessRegistry()
	r.Refresh(now, map[string]bool{"claude": true})
	if _, ok := r.Snapshot()["claude"]; ok {
		t.Fatalf("stale busy file must not refresh last-good cache: %+v", r.Snapshot())
	}
}
