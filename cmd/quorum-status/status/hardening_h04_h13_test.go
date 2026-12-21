package status

import (
	"context"
	"encoding/json"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
	"time"
)

func TestPluginParentRunningSelfAndInvalid(t *testing.T) {
	if !pluginParentRunning(os.Getpid()) {
		t.Fatal("current process must be reported as running")
	}
	if pluginParentRunning(999999999) {
		t.Fatal("invalid pid must not be reported as running")
	}
}

func TestHelperExitingProcess(t *testing.T) {
	if os.Getenv("QUORUM_TEST_EXITING_CHILD") != "1" {
		return
	}
	os.Exit(0)
}

func TestParentDeathWatchDetectsExitedProcess(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("helper process uses exec of test binary")
	}
	child := exec.Command(os.Args[0], "-test.run=^TestHelperExitingProcess$")
	child.Env = append(os.Environ(), "QUORUM_TEST_EXITING_CHILD=1")
	if err := child.Run(); err != nil {
		t.Fatal(err)
	}
	if pluginParentRunning(child.Process.Pid) {
		t.Fatal("exited child must not be reported as running")
	}
	result := make(chan parentWatchResult, 1)
	go watchParentPID(context.Background(), child.Process.Pid, result)
	select {
	case got := <-result:
		if !got.exited || got.err != nil {
			t.Fatalf("watchParentPID must report confirmed exit, got %+v", got)
		}
	case <-time.After(3 * time.Second):
		t.Fatal("watchParentPID did not report exited parent")
	}
}

func writeIndexCache(t *testing.T, home, raw string) {
	t.Helper()
	if err := os.WriteFile(filepath.Join(home, "plugins-index.json"), []byte(raw), 0o600); err != nil {
		t.Fatal(err)
	}
}

func TestRevokedIndexStaleFailsClosed(t *testing.T) {
	stale := time.Now().Add(-25 * time.Hour).UTC().Format(time.RFC3339)
	expired := time.Now().Add(-time.Minute).UTC().Format(time.RFC3339)
	fresh := time.Now().UTC().Format(time.RFC3339)
	later := time.Now().Add(time.Hour).UTC().Format(time.RFC3339)
	cases := []string{
		"{\"verified\":true,\"fetchedAt\":\"" + stale + "\",\"index\":{\"revoked\":[]}}",
		"{\"verified\":true,\"fetchedAt\":\"" + fresh + "\",\"index\":{\"expiresAt\":\"" + expired + "\",\"revoked\":[]}}",
		"{\"verified\":true,\"fetchedAt\":\"not-a-time\",\"index\":{\"revoked\":[]}}",
		"{\"verified\":true,",
	}
	_ = later
	for _, raw := range cases {
		home := t.TempDir()
		writeTestPlugin(t, home, "my-agent", "my-agent", busyPluginBody(t))
		trustTestPlugin(t, home, "my-agent")
		writeIndexCache(t, home, raw)
		if _, err := discoverPluginRecords(home, false); err == nil {
			t.Fatalf("stale/unverifiable index must fail closed: %s", raw)
		}
		if _, err := NewPluginHost(home, "test", false, nil); err == nil {
			t.Fatalf("stale/unverifiable index must disable host: %s", raw)
		}
	}
}

func TestPluginSignatureIncludesResolvedEntryHash(t *testing.T) {
	home := t.TempDir()
	dir := writeTestPlugin(t, home, "my-agent", "my-agent", busyPluginBody(t))
	trustTestPlugin(t, home, "my-agent")
	before := pluginSignature(home)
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
	if after := pluginSignature(home); before == after {
		t.Fatal("signature must include resolved entry hash even when size/mtime are unchanged")
	}
}

func TestPluginLockMissingPermissionsRejected(t *testing.T) {
	home := t.TempDir()
	writeTestPlugin(t, home, "my-agent", "my-agent", busyPluginBody(t))
	dir := filepath.Join(home, "plugins", "my-agent")
	manifestRaw, err := os.ReadFile(filepath.Join(dir, "plugin.json"))
	if err != nil {
		t.Fatal(err)
	}
	entryRaw, err := os.ReadFile(filepath.Join(dir, "adapter"))
	if err != nil {
		t.Fatal(err)
	}
	mh, _ := sha256Hex(manifestRaw)
	eh, _ := sha256Hex(entryRaw)
	lock := map[string]any{"version": 1, "plugins": []map[string]any{{
		"id": "my-agent", "version": "0.1.0", "manifestSha256": mh, "entrySha256": eh,
	}}}
	raw, _ := json.Marshal(lock)
	if err := os.WriteFile(filepath.Join(home, "plugins-lock.json"), raw, 0o600); err != nil {
		t.Fatal(err)
	}
	records, err := discoverPluginRecords(home, false)
	if err != nil {
		t.Fatal(err)
	}
	if len(records) != 1 || records[0].Trusted || !strings.Contains(records[0].Error, "权限") {
		t.Fatalf("lock without permissions must fail closed: %+v", records)
	}
}

func TestProbeRequiresRegularFileAndBoundsSize(t *testing.T) {
	home := t.TempDir()
	dir := filepath.Join(home, "probe-dir")
	if err := os.MkdirAll(dir, 0o755); err != nil {
		t.Fatal(err)
	}
	probe := PluginProbe{Kind: "json", Path: dir, Fields: PluginProbeFields{State: "$.status"}, allowedPaths: canonicalProbePaths([]string{dir})}
	if _, err := readProbeState(context.Background(), probe, time.Now()); err == nil || !strings.Contains(err.Error(), "普通文件") {
		t.Fatalf("directory probe must be rejected: %v", err)
	}
	big := filepath.Join(home, "big.json")
	if err := os.WriteFile(big, []byte("{\"x\":\""+strings.Repeat("x", probeMaxReadBytes+1)+"\"}"), 0o600); err != nil {
		t.Fatal(err)
	}
	probe = PluginProbe{Kind: "json", Path: big, Fields: PluginProbeFields{State: "$.status"}, allowedPaths: canonicalProbePaths([]string{home})}
	if _, err := readProbeState(context.Background(), probe, time.Now()); err == nil || !strings.Contains(err.Error(), "上限") {
		t.Fatalf("oversized probe must be rejected: %v", err)
	}
}

func TestProbeCancellationDoesNotBlock(t *testing.T) {
	home := t.TempDir()
	path := filepath.Join(home, "state.json")
	writeProbeState(t, path, "busy")
	probe := PluginProbe{Kind: "json", Path: path, Fields: PluginProbeFields{State: "$.status"}, allowedPaths: canonicalProbePaths([]string{home})}
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	started := time.Now()
	if _, err := readProbeState(ctx, probe, time.Now()); err == nil {
		t.Fatal("cancelled probe must return an error")
	}
	if elapsed := time.Since(started); elapsed > time.Second {
		t.Fatalf("cancelled probe took too long: %v", elapsed)
	}
}

func TestProbeSQLiteRowLimitRejected(t *testing.T) {
	bin := t.TempDir()
	rows := make([]string, 0, probeMaxRows+2)
	for i := 0; i <= probeMaxRows+1; i++ {
		rows = append(rows, "{\"status\":\"busy\"}")
	}
	script := "#!/bin/sh\nprintf '[" + strings.Join(rows, ",") + "]\\n'\n"
	if err := os.WriteFile(filepath.Join(bin, "sqlite3"), []byte(script), 0o755); err != nil {
		t.Fatal(err)
	}
	t.Setenv("PATH", bin+string(os.PathListSeparator)+os.Getenv("PATH"))
	_, err := readProbeSQLite(context.Background(), filepath.Join(t.TempDir(), "state.db"), "select * from agent")
	if err == nil || !strings.Contains(err.Error(), "行数") {
		t.Fatalf("row limit must be enforced: %v", err)
	}
}

func TestWASIModuleSizeAndTypeRejected(t *testing.T) {
	home := t.TempDir()
	if _, err := startWasiProcess(PluginRecord{Entry: home}); err == nil {
		t.Fatal("directory must not start as WASI module")
	}
	big := filepath.Join(home, "big.wasm")
	f, err := os.Create(big)
	if err != nil {
		t.Fatal(err)
	}
	if err := f.Truncate(wasiMaxModuleBytes + 1); err != nil {
		t.Fatal(err)
	}
	_ = f.Close()
	if _, err := startWasiProcess(PluginRecord{Entry: big}); err == nil {
		t.Fatal("oversized WASI module must be rejected")
	}
}

func TestWASIKillClosesPipes(t *testing.T) {
	goBin, err := exec.LookPath("go")
	if err != nil {
		t.Skip("go toolchain not installed")
	}
	dir := t.TempDir()
	wasmPath := filepath.Join(dir, "adapter.wasm")
	build := exec.Command(goBin, "build", "-o", wasmPath, "main.go")
	build.Dir = filepath.Join("testdata", "wasiprobe")
	build.Env = append(os.Environ(), "GOOS=wasip1", "GOARCH=wasm", "GO111MODULE=off")
	if out, err := build.CombinedOutput(); err != nil {
		t.Fatalf("build wasm: %v %s", err, out)
	}
	p, err := startWasiProcess(PluginRecord{Entry: wasmPath})
	if err != nil {
		t.Fatal(err)
	}
	p.kill()
	select {
	case <-p.done:
	case <-time.After(3 * time.Second):
		t.Fatal("WASI runtime did not stop after cancel")
	}
	select {
	case <-p.readerDoneChan():
	case <-time.After(time.Second):
		t.Fatal("WASI stdout reader did not unblock after cancel")
	}
	if err := p.write([]byte("ping\n"), 200*time.Millisecond); err == nil {
		t.Fatal("write to cancelled WASI stdin must fail")
	}
}

func TestHostCloseNotBlockedByProbe(t *testing.T) {
	bin := t.TempDir()
	script := "#!/bin/sh\nsleep 10\n"
	if err := os.WriteFile(filepath.Join(bin, "sqlite3"), []byte(script), 0o755); err != nil {
		t.Fatal(err)
	}
	t.Setenv("PATH", bin+string(os.PathListSeparator)+os.Getenv("PATH"))
	home := t.TempDir()
	state := filepath.Join(home, "state.db")
	if err := os.WriteFile(state, nil, 0o600); err != nil {
		t.Fatal(err)
	}
	probe := PluginProbe{Kind: "sqlite", Path: state, Query: "select * from agent", Fields: PluginProbeFields{State: "$.status"}, allowedPaths: []string{home}}
	if err := validatePluginProbe(&probe, []string{home}); err != nil {
		t.Fatal(err)
	}
	rec := PluginRecord{Manifest: PluginManifest{Runtime: "probe", Probe: &probe}}
	h := &PluginHost{ctx: context.Background(), wanted: map[string]bool{"probe": true}, agents: map[string][]PluginAgent{},
		runners: map[string]context.CancelFunc{}, runnerGen: map[string]uint64{}, states: map[string]pluginCached{}}
	h.startRunnerLocked("probe", rec)
	time.Sleep(100 * time.Millisecond)
	started := time.Now()
	h.Close()
	if elapsed := time.Since(started); elapsed > 3*time.Second {
		t.Fatalf("Close blocked on probe I/O for %v", elapsed)
	}
}
