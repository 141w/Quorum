package status

import (
	"context"
	"encoding/json"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func busyPluginBody(t *testing.T) string {
	t.Helper()
	raw, err := os.ReadFile(filepath.Join("testdata", "busy_plugin.py"))
	if err != nil {
		t.Fatal(err)
	}
	return string(raw)
}

func writeTestPlugin(t *testing.T, home, id, runtimeID, body string) string {
	t.Helper()
	dir := filepath.Join(home, "plugins", id)
	if err := os.MkdirAll(dir, 0o755); err != nil {
		t.Fatal(err)
	}
	manifest := map[string]any{
		"schemaVersion": 1, "id": id, "runtime": runtimeID,
		"displayName": "Test Agent", "version": "0.1.0",
		"capabilities": []string{"status"},
		"entry":        map[string]any{"runtime": "binary", "command": "./adapter"},
	}
	raw, _ := json.Marshal(manifest)
	if err := os.WriteFile(filepath.Join(dir, "plugin.json"), raw, 0o644); err != nil {
		t.Fatal(err)
	}
	script := "#!/usr/bin/python3\n" + body
	entry := filepath.Join(dir, "adapter")
	if err := os.WriteFile(entry, []byte(script), 0o755); err != nil {
		t.Fatal(err)
	}
	return dir
}

func trustTestPlugin(t *testing.T, home, id string) {
	t.Helper()
	dir := filepath.Join(home, "plugins", id)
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
		"id": id, "version": "0.1.0", "manifestSha256": mh, "entrySha256": eh,
		"permissions": map[string]any{}, "order": 0,
	}}}
	raw, _ := json.Marshal(lock)
	if err := os.WriteFile(filepath.Join(home, "plugins-lock.json"), raw, 0o600); err != nil {
		t.Fatal(err)
	}
}

func TestPluginHostBusySidecar(t *testing.T) {
	home := t.TempDir()
	writeTestPlugin(t, home, "my-agent", "my-agent", busyPluginBody(t))
	trustTestPlugin(t, home, "my-agent")
	host, err := NewPluginHost(home, "test", false, []string{"claude"})
	if err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithCancel(context.Background())
	host.Start(ctx)
	host.SetActiveRuntimes(map[string]bool{"my-agent": true}, map[string][]PluginAgent{"my-agent": {{ID: "a"}}})
	// CI runner can be slow to spawn the Python sidecar; keep a generous window.
	deadline := time.Now().Add(20 * time.Second)
	for time.Now().Before(deadline) {
		if st, ok := host.Snapshot()["my-agent"]; ok && st.State == StateBusy {
			break
		}
		time.Sleep(100 * time.Millisecond)
	}
	if st, ok := host.Snapshot()["my-agent"]; !ok || st.State != StateBusy {
		cancel()
		host.Close()
		t.Fatalf("expected busy, got %+v", host.Snapshot())
	}
	cancel()
	host.Close()
}

func TestPluginLockTamperRejected(t *testing.T) {
	home := t.TempDir()
	writeTestPlugin(t, home, "my-agent", "my-agent", busyPluginBody(t))
	trustTestPlugin(t, home, "my-agent")
	records, err := discoverPluginRecords(home, false)
	if err != nil {
		t.Fatal(err)
	}
	if len(records) != 1 || !records[0].Trusted {
		t.Fatalf("expected trusted, got %+v", records)
	}
	manifestPath := filepath.Join(home, "plugins", "my-agent", "plugin.json")
	raw, _ := os.ReadFile(manifestPath)
	raw = append(raw[:len(raw)-1], []byte(",\"version\":\"9.9.9\"}")...)
	_ = os.WriteFile(manifestPath, raw, 0o644)
	records, err = discoverPluginRecords(home, false)
	if err != nil {
		t.Fatal(err)
	}
	if len(records) != 1 || records[0].Trusted {
		t.Fatalf("tampered manifest must be rejected, got %+v", records)
	}
}

func TestPluginWebURLRejectsPrivate(t *testing.T) {
	for _, raw := range []string{"http://example.com", "https://localhost", "https://127.0.0.1", "https://10.0.0.1", "https://[::1]"} {
		if err := validatePluginWebURL(raw); err == nil {
			t.Fatalf("expected reject: %s", raw)
		}
	}
	if err := validatePluginWebURL("https://app.example.com/chat"); err != nil {
		t.Fatalf("public https should pass: %v", err)
	}
}

func TestPluginEntryTraversalRejected(t *testing.T) {
	home := t.TempDir()
	dir := filepath.Join(home, "plugins", "my-agent")
	_ = os.MkdirAll(dir, 0o755)
	manifest := PluginManifest{SchemaVersion: 1, ID: "my-agent", Runtime: "my-agent", DisplayName: "X",
		Capabilities: []string{"status"}, Entry: &PluginEntry{Runtime: "binary", Command: "../outside"}}
	if err := validatePluginManifest(manifest, dir); err != nil {
		t.Fatal(err)
	}
	rec := PluginRecord{Manifest: manifest, Dir: dir}
	if err := resolvePluginEntry(&rec); err == nil || !strings.Contains(err.Error(), "越界") {
		t.Fatalf("expected traversal rejection, got %v", err)
	}
}
func TestPluginHostReloadPicksUpNewPlugin(t *testing.T) {
	home := t.TempDir()
	host, err := NewPluginHost(home, "test", false, []string{"claude"})
	if err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithCancel(context.Background())
	host.Start(ctx)
	host.SetActiveRuntimes(map[string]bool{"my-agent": true}, map[string][]PluginAgent{"my-agent": {{ID: "a"}}})
	if len(host.Snapshot()) != 0 {
		cancel()
		host.Close()
		t.Fatalf("expected empty before plugin exists")
	}
	writeTestPlugin(t, home, "my-agent", "my-agent", busyPluginBody(t))
	trustTestPlugin(t, home, "my-agent")
	deadline := time.Now().Add(5 * time.Second)
	for time.Now().Before(deadline) {
		host.SetActiveRuntimes(map[string]bool{"my-agent": true}, map[string][]PluginAgent{"my-agent": {{ID: "a"}}})
		if st, ok := host.Snapshot()["my-agent"]; ok && st.State == StateBusy {
			break
		}
		time.Sleep(100 * time.Millisecond)
	}
	if st, ok := host.Snapshot()["my-agent"]; !ok || st.State != StateBusy {
		cancel()
		host.Close()
		t.Fatalf("expected hot reload busy, got %+v", host.Snapshot())
	}
	cancel()
	host.Close()
}
func writeProbeState(t *testing.T, path, status string) {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		t.Fatal(err)
	}
	raw := []byte("{\"status\":\"" + status + "\",\"since\":\"2026-12-06T05:00:00Z\",\"pid\":42}")
	if err := os.WriteFile(path, raw, 0o644); err != nil {
		t.Fatal(err)
	}
}

func writeProbePlugin(t *testing.T, home, id, runtimeID, statePath string) {
	t.Helper()
	dir := filepath.Join(home, "plugins", id)
	if err := os.MkdirAll(dir, 0o755); err != nil {
		t.Fatal(err)
	}
	perms := PluginPermissions{FS: []string{filepath.Dir(statePath)}}
	manifest := PluginManifest{
		SchemaVersion: 1, ID: id, Runtime: runtimeID, DisplayName: "Probe Agent", Version: "0.1.0",
		Capabilities: []string{"status"},
		Probe:        &PluginProbe{Kind: "json", Path: statePath, Fields: PluginProbeFields{State: "$.status", Since: "$.since", Pid: "$.pid"}},
		Permissions:  perms,
	}
	raw, _ := json.Marshal(manifest)
	if err := os.WriteFile(filepath.Join(dir, "plugin.json"), raw, 0o644); err != nil {
		t.Fatal(err)
	}
	mh, _ := sha256Hex(raw)
	permRaw, _ := json.Marshal(perms)
	lock := PluginLock{Version: 1, Plugins: []PluginLockEntry{{ID: id, Version: "0.1.0", ManifestSHA256: mh, Permissions: permRaw, Order: 0}}}
	lockRaw, _ := json.Marshal(lock)
	if err := os.WriteFile(filepath.Join(home, "plugins-lock.json"), lockRaw, 0o600); err != nil {
		t.Fatal(err)
	}
}

func TestReadProbeJSON(t *testing.T) {
	path := filepath.Join(t.TempDir(), "session.json")
	writeProbeState(t, path, "busy")
	probe := PluginProbe{Kind: "json", Path: path, Fields: PluginProbeFields{State: "$.status", Since: "$.since", Pid: "$.pid"}}
	if err := validatePluginProbe(&probe, []string{filepath.Dir(path)}); err != nil {
		t.Fatal(err)
	}
	state, err := readProbeState(context.Background(), probe, time.Now())
	if err != nil || state == nil || state.State != StateBusy || state.Pid != 42 {
		t.Fatalf("unexpected: %+v err=%v", state, err)
	}
	writeProbeState(t, path, "idle")
	probe = PluginProbe{Kind: "json", Path: path, Fields: PluginProbeFields{State: "$.status"}}
	if err := validatePluginProbe(&probe, []string{filepath.Dir(path)}); err != nil {
		t.Fatal(err)
	}
	state, err = readProbeState(context.Background(), probe, time.Now())
	if err != nil || state == nil || state.State != StateIdle {
		t.Fatalf("unexpected idle: %+v err=%v", state, err)
	}
}

func TestProbeSymlinkSwapRejectedAtRuntime(t *testing.T) {
	home := t.TempDir()
	allowed := filepath.Join(home, "allowed")
	outside := filepath.Join(home, "outside")
	if err := os.MkdirAll(allowed, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(outside, 0o755); err != nil {
		t.Fatal(err)
	}
	path := filepath.Join(allowed, "session.json")
	writeProbeState(t, path, "busy")
	secret := filepath.Join(outside, "secret.json")
	writeProbeState(t, secret, "busy")
	probe := PluginProbe{Kind: "json", Path: path, Fields: PluginProbeFields{State: "$.status"}}
	if err := validatePluginProbe(&probe, []string{allowed}); err != nil {
		t.Fatal(err)
	}
	if state, err := readProbeState(context.Background(), probe, time.Now()); err != nil || state == nil || state.State != StateBusy {
		t.Fatalf("initial probe failed: state=%+v err=%v", state, err)
	}
	if err := os.Remove(path); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(secret, path); err != nil {
		t.Skipf("无法创建符号链接：%v", err)
	}
	state, err := readProbeState(context.Background(), probe, time.Now())
	if err == nil || state != nil || !strings.Contains(err.Error(), "permissions.fs") {
		t.Fatalf("symlink swap must be rejected at runtime: state=%+v err=%v", state, err)
	}
}

func TestProbeAllowedRootSymlinkSwapRejectedAtRuntime(t *testing.T) {
	home := t.TempDir()
	allowed := filepath.Join(home, "allowed")
	outside := filepath.Join(home, "outside")
	if err := os.MkdirAll(allowed, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(outside, 0o755); err != nil {
		t.Fatal(err)
	}
	writeProbeState(t, filepath.Join(allowed, "session.json"), "busy")
	writeProbeState(t, filepath.Join(outside, "session.json"), "busy")
	rootLink := filepath.Join(home, "allowed-link")
	if err := os.Symlink(allowed, rootLink); err != nil {
		t.Skipf("无法创建符号链接：%v", err)
	}
	probe := PluginProbe{Kind: "json", Path: filepath.Join(rootLink, "session.json"), Fields: PluginProbeFields{State: "$.status"}}
	if err := validatePluginProbe(&probe, []string{rootLink}); err != nil {
		t.Fatal(err)
	}
	if state, err := readProbeState(context.Background(), probe, time.Now()); err != nil || state == nil || state.State != StateBusy {
		t.Fatalf("initial probe failed: state=%+v err=%v", state, err)
	}
	if err := os.Remove(rootLink); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(outside, rootLink); err != nil {
		t.Fatal(err)
	}
	state, err := readProbeState(context.Background(), probe, time.Now())
	if err == nil || state != nil || !strings.Contains(err.Error(), "permissions.fs") {
		t.Fatalf("allowed-root symlink swap must be rejected: state=%+v err=%v", state, err)
	}
}

func TestProbePathOutsidePermissionsRejected(t *testing.T) {
	home := t.TempDir()
	statePath := filepath.Join(home, "outside", "session.json")
	writeProbeState(t, statePath, "busy")
	manifest := PluginManifest{SchemaVersion: 1, ID: "p", Runtime: "p", DisplayName: "P", Capabilities: []string{"status"},
		Probe:       &PluginProbe{Kind: "json", Path: statePath, Fields: PluginProbeFields{State: "$.status"}},
		Permissions: PluginPermissions{FS: []string{filepath.Join(home, "allowed")}}}
	dir := filepath.Join(home, "plugins", "p")
	if err := os.MkdirAll(dir, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := validatePluginManifest(manifest, dir); err == nil || !strings.Contains(err.Error(), "permissions.fs") {
		t.Fatalf("expected fs rejection, got %v", err)
	}
}

func TestPluginHostDeclarativeProbe(t *testing.T) {
	home := t.TempDir()
	statePath := filepath.Join(home, "probe-home", "session.json")
	writeProbeState(t, statePath, "busy")
	writeProbePlugin(t, home, "probe-agent", "probe-agent", statePath)
	host, err := NewPluginHost(home, "test", false, []string{"claude"})
	if err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithCancel(context.Background())
	host.Start(ctx)
	host.SetActiveRuntimes(map[string]bool{"probe-agent": true}, map[string][]PluginAgent{"probe-agent": {{ID: "probe-agent"}}})
	deadline := time.Now().Add(5 * time.Second)
	for time.Now().Before(deadline) {
		if st, ok := host.Snapshot()["probe-agent"]; ok && st.State == StateBusy {
			break
		}
		time.Sleep(100 * time.Millisecond)
	}
	if st, ok := host.Snapshot()["probe-agent"]; !ok || st.State != StateBusy {
		cancel()
		host.Close()
		t.Fatalf("expected probe busy, got %+v", host.Snapshot())
	}
	writeProbeState(t, statePath, "idle")
	for time.Now().Before(deadline) {
		if _, ok := host.Snapshot()["probe-agent"]; !ok {
			break
		}
		time.Sleep(100 * time.Millisecond)
	}
	if _, ok := host.Snapshot()["probe-agent"]; ok {
		cancel()
		host.Close()
		t.Fatalf("expected probe idle to clear, got %+v", host.Snapshot())
	}
	cancel()
	host.Close()
}

func TestNodeEntryArgsSecurityBoundaries(t *testing.T) {
	for _, arg := range []string{
		"-e", "-p", "-r", "-pe",
		"--eval", "--eval=console.log(1)", "--print", "--print=console.log(1)",
		"--require", "--require=fs", "--import", "--import=./preload.mjs",
		"--loader", "--loader=./loader.mjs", "--experimental-loader", "--experimental-loader=./loader.mjs",
		"--env-file", "--env-file=.env", "--env-file-if-exists", "--env-file-if-exists=.env",
	} {
		if err := validateNodeEntryArgs([]string{arg}); err == nil {
			t.Errorf("expected Node option %q to be rejected", arg)
		}
	}
	for _, arg := range []string{"--no-warnings", "--conditions=development", "--report", "-runtime", "--required", "--env-fileless"} {
		if err := validateNodeEntryArgs([]string{arg}); err != nil {
			t.Errorf("ordinary script arg %q rejected: %v", arg, err)
		}
	}
	if err := validateNodeEntryArgs([]string{"--", "--env-file", "-r", "--import"}); err != nil {
		t.Fatalf("script args after -- must be allowed: %v", err)
	}
}

func TestMachODetection(t *testing.T) {
	if testing.Short() {
		t.Skip("system binary probe")
	}
	if !isMachOFile("/bin/ls") {
		t.Fatal("/bin/ls should be Mach-O on macOS")
	}
	if isMachOFile(filepath.Join("testdata", "busy_plugin.py")) {
		t.Fatal("python script must not be treated as Mach-O")
	}
}

func TestPluginHostWASISidecar(t *testing.T) {
	goBin, err := exec.LookPath("go")
	if err != nil {
		t.Skip("go toolchain not installed")
	}
	home := t.TempDir()
	dir := filepath.Join(home, "plugins", "wasi-agent")
	if err := os.MkdirAll(dir, 0o755); err != nil {
		t.Fatal(err)
	}
	wasmPath := filepath.Join(dir, "adapter.wasm")
	build := exec.Command(goBin, "build", "-o", wasmPath, "main.go")
	build.Dir = filepath.Join("testdata", "wasiprobe")
	build.Env = append(os.Environ(), "GOOS=wasip1", "GOARCH=wasm", "GO111MODULE=off")
	if out, err := build.CombinedOutput(); err != nil {
		t.Fatalf("build wasm: %v %s", err, out)
	}
	manifest := PluginManifest{
		SchemaVersion: 1, ID: "wasi-agent", Runtime: "wasi-agent", DisplayName: "WASI Agent", Version: "0.1.0",
		Capabilities: []string{"status"},
		Entry:        &PluginEntry{Runtime: "wasi", Command: "./adapter.wasm"},
	}
	raw, _ := json.Marshal(manifest)
	if err := os.WriteFile(filepath.Join(dir, "plugin.json"), raw, 0o644); err != nil {
		t.Fatal(err)
	}
	host, err := NewPluginHost(home, "test", true, []string{"claude"})
	if err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithCancel(context.Background())
	host.Start(ctx)
	host.SetActiveRuntimes(map[string]bool{"wasi-agent": true}, map[string][]PluginAgent{"wasi-agent": {{ID: "a"}}})
	deadline := time.Now().Add(8 * time.Second)
	for time.Now().Before(deadline) {
		if st, ok := host.Snapshot()["wasi-agent"]; ok && st.State == StateBusy {
			break
		}
		time.Sleep(100 * time.Millisecond)
	}
	if st, ok := host.Snapshot()["wasi-agent"]; !ok || st.State != StateBusy {
		cancel()
		host.Close()
		t.Fatalf("expected WASI busy, got %+v", host.Snapshot())
	}
	cancel()
	host.Close()
}
func TestSatisfiesRange(t *testing.T) {
	cases := []struct {
		current, rangeExpr string
		want               bool
	}{
		{"0.2.0", ">=0.2.0", true},
		{"0.2.0", ">=0.3.0", false},
		{"0.2.5", "^0.2.0", true},
		{"0.3.0", "^0.2.0", false},
		{"0.2.9", "~0.2.0", true},
		{"0.3.0", "~0.2.0", false},
		{"1.5.0", ">=1.0.0 <2.0.0", true},
		{"2.0.0", ">=1.0.0 <2.0.0", false},
		{"0.2.0", "<0.1.0 || >=0.2.0", true},
		{"0.2.0", "", true},
	}
	for _, c := range cases {
		if got := satisfiesRange(c.current, c.rangeExpr); got != c.want {
			t.Fatalf("satisfiesRange(%q, %q) = %v, want %v", c.current, c.rangeExpr, got, c.want)
		}
	}
}

func TestCheckEnginesRejectsIncompatible(t *testing.T) {
	m := PluginManifest{Engines: PluginEngines{Quorum: ">=0.3.0"}}
	if err := checkEngines(m, "0.2.0"); err == nil {
		t.Fatal("expected incompatible rejection")
	}
	if err := checkEngines(m, "0.3.1"); err != nil {
		t.Fatalf("expected compatible: %v", err)
	}
	if err := checkEngines(PluginManifest{}, "0.2.0"); err != nil {
		t.Fatalf("empty range should pass: %v", err)
	}
	if err := checkEngines(m, "dev"); err != nil {
		t.Fatalf("dev host should skip gate: %v", err)
	}
}
func TestPluginRevokedByIndex(t *testing.T) {
	home := t.TempDir()
	writeTestPlugin(t, home, "my-agent", "my-agent", busyPluginBody(t))
	trustTestPlugin(t, home, "my-agent")
	if err := os.WriteFile(filepath.Join(home, "plugins-index.json"), []byte(`{"verified":true,"fetchedAt":"`+time.Now().UTC().Format(time.RFC3339Nano)+`","index":{"expiresAt":"`+time.Now().Add(time.Hour).UTC().Format(time.RFC3339Nano)+`","revoked":[{"id":"my-agent","version":"0.1.0"}]}}`), 0o600); err != nil {
		t.Fatal(err)
	}
	records, err := discoverPluginRecords(home, false)
	if err != nil {
		t.Fatal(err)
	}
	if len(records) != 1 || records[0].Trusted || !strings.Contains(records[0].Error, "撤回") {
		t.Fatalf("expected revoked record, got %+v", records)
	}
	host, err := NewPluginHost(home, "0.2.0", false, []string{"claude"})
	if err != nil {
		t.Fatal(err)
	}
	if len(host.records) != 0 {
		t.Fatalf("revoked plugin must not load: %+v", host.records)
	}
}

func TestPluginUnverifiedRevocationIgnored(t *testing.T) {
	for _, raw := range []string{
		`{"verified":false,"index":{"revoked":[{"id":"my-agent","version":"0.1.0"}]}}`,
		`{"index":{"revoked":[{"id":"my-agent","version":"0.1.0"}]}}`,
	} {
		home := t.TempDir()
		writeTestPlugin(t, home, "my-agent", "my-agent", busyPluginBody(t))
		trustTestPlugin(t, home, "my-agent")
		if err := os.WriteFile(filepath.Join(home, "plugins-index.json"), []byte(raw), 0o600); err != nil {
			t.Fatal(err)
		}
		records, err := discoverPluginRecords(home, false)
		if err != nil {
			t.Fatal(err)
		}
		if len(records) != 1 || !records[0].Trusted {
			t.Fatalf("unverified revocation must be ignored: %+v", records)
		}
	}
}
