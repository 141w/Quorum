package status

import (
	"bytes"
	"context"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
	"syscall"
	"testing"
	"time"

	"quorum-status/upstream"
)

func TestMain(m *testing.M) {
	if RunPluginSupervisorIfRequested() {
		return
	}
	os.Exit(m.Run())
}

func TestPluginHostCrashKeepsLastGoodUntilTTL(t *testing.T) {
	h := &PluginHost{states: map[string]pluginCached{}}
	now := time.Now()
	h.applyResult("agent", &ProcessState{State: StateBusy}, nil, now)
	h.applyResult("agent", nil, fmt.Errorf("crash"), now.Add(time.Second))
	if state, ok := h.Snapshot()["agent"]; !ok || state.State != StateBusy {
		t.Fatalf("first crash must retain last-good state: %+v", h.Snapshot())
	}
	h.mu.Lock()
	cached := h.states["agent"]
	cached.lastOK = time.Now().Add(-pluginFailureTTL - time.Second)
	h.states["agent"] = cached
	h.mu.Unlock()
	if _, ok := h.Snapshot()["agent"]; ok {
		t.Fatal("expired last-good state must be dropped")
	}
}

func TestPluginHostReloadFailureDropsStaleRecords(t *testing.T) {
	home := t.TempDir()
	writeTestPlugin(t, home, "my-agent", "my-agent", busyPluginBody(t))
	trustTestPlugin(t, home, "my-agent")
	host, err := NewPluginHost(home, "test", false, []string{"claude"})
	if err != nil {
		t.Fatal(err)
	}
	if len(host.records) != 1 {
		t.Fatalf("expected one trusted record, got %+v", host.records)
	}
	ctx, cancel := context.WithCancel(context.Background())
	host.Start(ctx)
	defer func() { cancel(); host.Close() }()
	if err := os.WriteFile(filepath.Join(home, "plugins-lock.json"), []byte("{"), 0o600); err != nil {
		t.Fatal(err)
	}
	host.SetActiveRuntimes(map[string]bool{"my-agent": true}, map[string][]PluginAgent{"my-agent": {{ID: "a"}}})
	deadline := time.Now().Add(3 * time.Second)
	for time.Now().Before(deadline) {
		host.mu.RLock()
		empty := len(host.records) == 0 && len(host.byID) == 0 && len(host.runners) == 0
		host.mu.RUnlock()
		if empty && host.Disabled()["*"] != "" {
			break
		}
		time.Sleep(20 * time.Millisecond)
	}
	host.mu.RLock()
	empty := len(host.records) == 0 && len(host.byID) == 0 && len(host.runners) == 0
	host.mu.RUnlock()
	if !empty {
		t.Fatalf("failed discovery must fail closed: records=%+v byID=%+v runners=%+v", host.records, host.byID, host.runners)
	}
	if host.Disabled()["*"] == "" {
		t.Fatal("failed discovery must be reported as disabled")
	}
}

func TestProcessRegistryRetainsFailedReadsWithTTL(t *testing.T) {
	home := t.TempDir()
	t.Setenv("HOME", home)
	now := time.Now()
	runtimes := map[string]bool{"claude": true}
	writeClaudeSession(t, home, map[string]any{"pid": os.Getpid(), "kind": "interactive", "status": "busy", "statusUpdatedAt": now.UnixMilli()})
	r := NewProcessRegistry()
	r.Refresh(now, runtimes)
	if state, ok := r.Snapshot()["claude"]; !ok || state.State != StateBusy {
		t.Fatalf("expected initial busy state, got %+v", r.Snapshot())
	}
	if err := os.RemoveAll(filepath.Join(home, ".claude", "sessions")); err != nil {
		t.Fatal(err)
	}
	r.Refresh(now.Add(time.Second), runtimes)
	if state, ok := r.Snapshot()["claude"]; !ok || state.State != StateBusy {
		t.Fatalf("failed read must retain last-good state, got %+v", r.Snapshot())
	}
	r.Refresh(now.Add(registryStaleTTL+time.Second), runtimes)
	if _, ok := r.Snapshot()["claude"]; ok {
		t.Fatal("failed read must expire after the stale TTL")
	}
	writeClaudeSession(t, home, map[string]any{"pid": os.Getpid(), "kind": "interactive", "status": "busy", "statusUpdatedAt": now.UnixMilli()})
	r.Refresh(now.Add(registryStaleTTL+2*time.Second), runtimes)
	r.Refresh(now.Add(registryStaleTTL+3*time.Second), map[string]bool{})
	if _, ok := r.Snapshot()["claude"]; ok {
		t.Fatal("disabled runtime must be removed immediately")
	}
	writeClaudeSession(t, home, map[string]any{"pid": os.Getpid(), "kind": "interactive", "status": "idle", "statusUpdatedAt": now.UnixMilli()})
	r.Refresh(now.Add(registryStaleTTL+4*time.Second), runtimes)
	if state, ok := r.Snapshot()["claude"]; !ok || state.State != StateIdle {
		t.Fatalf("explicit idle must replace last-good busy state, got %+v", r.Snapshot())
	}
}

func TestPluginProcessWriteTimeoutUnblocksPipe(t *testing.T) {
	reader, writer := io.Pipe()
	defer reader.Close()
	p := &pluginProcess{stdin: writer, done: make(chan struct{}), kill: func() {}}
	started := time.Now()
	if err := p.write(bytes.Repeat([]byte("x"), 1<<20), 40*time.Millisecond); err == nil {
		t.Fatal("expected blocked stdin write to time out")
	}
	if elapsed := time.Since(started); elapsed > time.Second {
		t.Fatalf("stdin write timeout took too long: %v", elapsed)
	}
}

func TestWASIWriteTimeoutCancelsWithoutClosingRunningRuntime(t *testing.T) {
	reader, writer := io.Pipe()
	defer reader.Close()
	cancelled := make(chan struct{})
	p := &pluginProcess{stdin: writer, done: make(chan struct{}), pending: map[int64]chan rpcResponse{}, kill: func() { close(cancelled) }}
	started := time.Now()
	if _, err := p.call("initialize", map[string]any{}, 40*time.Millisecond); err == nil {
		t.Fatal("expected WASI-style blocked write to time out")
	}
	select {
	case <-cancelled:
	default:
		t.Fatal("write timeout must cancel the WASI runtime")
	}
	if elapsed := time.Since(started); elapsed > time.Second {
		t.Fatalf("WASI write timeout took too long: %v", elapsed)
	}
}

func TestPluginProcessLargeLineClosesReader(t *testing.T) {
	p := &pluginProcess{pending: map[int64]chan rpcResponse{}}
	p.readLoop(bytes.NewReader(bytes.Repeat([]byte("x"), pluginLineLimit+1)))
	select {
	case <-p.readerDoneChan():
	default:
		t.Fatal("oversized protocol line must close the reader")
	}
	if err := p.readError(); err == nil {
		t.Fatal("oversized protocol line must record a fatal read error")
	}
}

func TestCodexTailDiscardsPartialLine(t *testing.T) {
	path := filepath.Join(t.TempDir(), "rollout.jsonl")
	body := strings.Repeat("x", (4<<20)+100) + "\n" +
		"{\"type\":\"event_msg\",\"payload\":{\"type\":\"task_started\"}}\n"
	if err := os.WriteFile(path, []byte(body), 0o644); err != nil {
		t.Fatal(err)
	}
	if state, ok := codexLastTurnState(path); !ok || state != StateBusy {
		t.Fatalf("tail fragment must be discarded before scanning: state=%q ok=%v", state, ok)
	}
}

func TestReadOpenCodeRegistryRejectsStaleBusy(t *testing.T) {
	sqlite, err := exec.LookPath("sqlite3")
	if err != nil {
		t.Skip("sqlite3 not installed")
	}
	dataHome := t.TempDir()
	t.Setenv("XDG_DATA_HOME", dataHome)
	dir := filepath.Join(dataHome, "opencode")
	if err := os.MkdirAll(dir, 0o755); err != nil {
		t.Fatal(err)
	}
	db := filepath.Join(dir, "opencode.db")
	created := time.Now().Add(-opencodeBusyTTL - time.Minute).UnixMilli()
	row := fmt.Sprintf("{\"role\":\"assistant\",\"time\":{\"created\":%d}}", created)
	if out, err := exec.Command(sqlite, db, "CREATE TABLE message (data TEXT); INSERT INTO message(data) VALUES ('"+row+"');").CombinedOutput(); err != nil {
		t.Fatalf("seed sqlite: %v %s", err, out)
	}
	if state, ok := readOpenCodeRegistry(time.Now()); ok || state.State != "" {
		t.Fatalf("stale incomplete assistant row must not stay busy: %+v ok=%v", state, ok)
	}
}

func TestEngineApplyDoesNotWaitForOpenCode(t *testing.T) {
	bin := t.TempDir()
	marker := filepath.Join(t.TempDir(), "started")
	script := `#!/bin/sh
	echo started > "$OPENCODE_TEST_MARKER"
	sleep 1
	printf '[]'
`
	if err := os.WriteFile(filepath.Join(bin, "sqlite3"), []byte(script), 0o755); err != nil {
		t.Fatal(err)
	}
	t.Setenv("PATH", bin+":/usr/bin:/bin")
	t.Setenv("OPENCODE_TEST_MARKER", marker)
	dataHome := t.TempDir()
	t.Setenv("XDG_DATA_HOME", dataHome)
	if err := os.MkdirAll(filepath.Join(dataHome, "opencode"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dataHome, "opencode", "opencode.db"), nil, 0o644); err != nil {
		t.Fatal(err)
	}
	e := NewEngine()
	started := time.Now()
	e.Apply(upstream.Snapshot{Agents: []upstream.Agent{{ID: "oc", Runtime: "opencode"}}}, true, Meta{}, started)
	if elapsed := time.Since(started); elapsed > 800*time.Millisecond {
		t.Fatalf("Apply blocked on registry I/O for %v", elapsed)
	}
	deadline := time.Now().Add(3 * time.Second)
	for time.Now().Before(deadline) {
		e.procMu.Lock()
		running := e.procRunning
		e.procMu.Unlock()
		if !running {
			if _, err := os.Stat(marker); err != nil {
				t.Fatalf("registry refresh did not invoke sqlite: %v", err)
			}
			return
		}
		time.Sleep(20 * time.Millisecond)
	}
	t.Fatal("background registry refresh did not finish")
}

func TestEngineBoundsStaleWorkingThreads(t *testing.T) {
	t.Setenv("CODEX_HOME", t.TempDir())
	now := time.Now()
	agent := upstream.Agent{ID: "codex", Runtime: "codex"}
	fresh := upstream.Thread{ID: "fresh", FromAgent: "human", ToAgent: "codex", Status: "working", UpdatedAt: now.Add(-time.Minute).Format(time.RFC3339Nano)}
	stale := upstream.Thread{ID: "stale", FromAgent: "human", ToAgent: "codex", Status: "working", UpdatedAt: now.Add(-workingThreadTTL - time.Minute).Format(time.RFC3339Nano)}
	e := NewEngine()
	out := e.Apply(upstream.Snapshot{Agents: []upstream.Agent{agent}, Threads: []upstream.Thread{fresh, stale}}, true, Meta{}, now)
	if len(out.Agents) != 1 || out.Agents[0].State != StateBusy || out.Agents[0].OpenThreads != 1 || out.Stats.Open != 1 {
		t.Fatalf("fresh working thread must remain busy and stale thread must not count: %+v", out)
	}
	out = e.Apply(upstream.Snapshot{Agents: []upstream.Agent{agent}, Threads: []upstream.Thread{stale}}, true, Meta{}, now)
	if len(out.Agents) != 1 || out.Agents[0].State != StateIdle || out.Agents[0].OpenThreads != 0 || out.Stats.Open != 0 {
		t.Fatalf("stale working thread must not keep agent busy: %+v", out)
	}
	invalid := upstream.Thread{ID: "invalid", FromAgent: "human", ToAgent: "codex", Status: "working", UpdatedAt: "not-a-time"}
	out = e.Apply(upstream.Snapshot{Agents: []upstream.Agent{agent}, Threads: []upstream.Thread{invalid}}, true, Meta{}, now)
	if len(out.Agents) != 1 || out.Agents[0].State != StateIdle {
		t.Fatalf("working thread without a valid timestamp must not stay busy: %+v", out)
	}
}

func TestPluginImmediateExitUsesBackoff(t *testing.T) {
	if _, err := exec.LookPath("python3"); err != nil {
		t.Skip("python3 not installed")
	}
	dir := t.TempDir()
	countPath := filepath.Join(dir, "starts")
	scriptPath := filepath.Join(dir, "crash.py")
	body := `#!/usr/bin/python3
import sys, json
with open(sys.argv[1], 'a') as f: f.write('x\n')
for line in sys.stdin:
    m = json.loads(line)
    if m['method'] == 'initialize':
        print(json.dumps({'jsonrpc':'2.0','id':m['id'],'result':{'protocol':1,'runtime':'crash','capabilities':['status']}}), flush=True)
    elif m['method'] == 'status':
        sys.exit(0)
`
	if err := os.WriteFile(scriptPath, []byte(body), 0o755); err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithTimeout(context.Background(), 3500*time.Millisecond)
	defer cancel()
	h := &PluginHost{
		ctx: ctx, wanted: map[string]bool{"crash": true}, agents: map[string][]PluginAgent{},
		runners: map[string]context.CancelFunc{}, runnerGen: map[string]uint64{}, states: map[string]pluginCached{},
	}
	rec := PluginRecord{Entry: scriptPath, EntryRun: "binary", EntryArgs: []string{countPath}, Manifest: PluginManifest{Runtime: "crash"}}
	h.runLoop(ctx, rec)
	raw, err := os.ReadFile(countPath)
	if err != nil {
		t.Fatal(err)
	}
	if starts := strings.Count(string(raw), "x"); starts < 1 || starts > 3 {
		t.Fatalf("immediate crashes must back off, got %d starts", starts)
	}
}

func TestDarwinSupervisorKillsPluginWhenParentDies(t *testing.T) {
	if runtime.GOOS != "darwin" {
		t.Skip("Darwin kqueue supervisor")
	}
	self, err := os.Executable()
	if err != nil {
		t.Fatal(err)
	}
	dir := t.TempDir()
	pidPath := filepath.Join(dir, "plugin.pid")
	scriptPath := filepath.Join(dir, "sleeper.sh")
	script := `#!/bin/sh
	echo $$ > "$1"
	exec sleep 30
`
	if err := os.WriteFile(scriptPath, []byte(script), 0o755); err != nil {
		t.Fatal(err)
	}
	parent := exec.Command("sleep", "30")
	if err := parent.Start(); err != nil {
		t.Fatal(err)
	}
	defer func() { _ = parent.Process.Kill(); _ = parent.Wait() }()
	supervisor := exec.Command(self, pluginSupervisorFlag, strconv.Itoa(parent.Process.Pid), scriptPath, pidPath)
	supervisor.SysProcAttr = &syscall.SysProcAttr{Setpgid: true}
	if err := supervisor.Start(); err != nil {
		t.Fatal(err)
	}
	defer syscall.Kill(-supervisor.Process.Pid, syscall.SIGKILL)
	exited := make(chan error, 1)
	go func() { exited <- supervisor.Wait() }()
	var pluginPID int
	deadline := time.Now().Add(3 * time.Second)
	for time.Now().Before(deadline) {
		raw, err := os.ReadFile(pidPath)
		if err == nil {
			pluginPID, _ = strconv.Atoi(strings.TrimSpace(string(raw)))
			if pluginPID > 0 {
				break
			}
		}
		time.Sleep(20 * time.Millisecond)
	}
	if pluginPID == 0 {
		t.Fatal("plugin did not start")
	}
	if err := parent.Process.Kill(); err != nil {
		t.Fatal(err)
	}
	_ = parent.Wait()
	deadline = time.Now().Add(3 * time.Second)
	for time.Now().Before(deadline) && pidRunning(pluginPID) {
		time.Sleep(20 * time.Millisecond)
	}
	if pidRunning(pluginPID) {
		t.Fatal("plugin survived parent death")
	}
	select {
	case <-exited:
	case <-time.After(3 * time.Second):
		t.Fatal("supervisor did not exit after parent death")
	}
}
