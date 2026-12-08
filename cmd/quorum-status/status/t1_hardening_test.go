package status

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// 精确版本（无运算符）必须能匹配：原来 case "" 是空实现，恒 false。
func TestEnginesExactVersionMatches(t *testing.T) {
	cases := []struct {
		clause  string
		current string
		want    bool
	}{
		{"0.3.0", "0.3.0", true},
		{"0.3.0", "0.3.1", false},
		{"=0.3.0", "0.3.0", true},
		{">=0.3.0", "0.3.0", true},
		{">0.3.0", "0.3.0", false},
	}
	for _, c := range cases {
		if got := satisfiesRange(c.current, c.clause); got != c.want {
			t.Errorf("satisfiesRange(%q, %q) = %v, want %v", c.current, c.clause, got, c.want)
		}
	}
}

// permissions.fs 为空时必须拒绝 probe.path，而不是放行任意路径。
func TestProbePathRejectedWithoutFSDeclaration(t *testing.T) {
	home := t.TempDir()
	statePath := filepath.Join(home, "session.json")
	if err := os.WriteFile(statePath, []byte("{}"), 0o644); err != nil {
		t.Fatal(err)
	}
	manifest := PluginManifest{
		SchemaVersion: 1, ID: "no-fs", Runtime: "no-fs", DisplayName: "NoFS", Version: "0.1.0",
		Capabilities: []string{"status"},
		Probe:        &PluginProbe{Kind: "json", Path: statePath, Fields: PluginProbeFields{State: "$.status"}},
		Permissions:  PluginPermissions{FS: nil},
	}
	dir := filepath.Join(home, "plugins", "no-fs")
	if err := os.MkdirAll(dir, 0o755); err != nil {
		t.Fatal(err)
	}
	err := validatePluginManifest(manifest, dir)
	if err == nil || !strings.Contains(err.Error(), "permissions.fs") {
		t.Fatalf("空 permissions.fs 应被拒绝，实际 err=%v", err)
	}
}

// 符号链接指向声明目录之外时必须拒绝（/tmp/link -> /etc 绕过前缀检查）。
func TestProbePathSymlinkEscapeRejected(t *testing.T) {
	home := t.TempDir()
	outside := t.TempDir()
	secret := filepath.Join(outside, "secret.json")
	if err := os.WriteFile(secret, []byte("{}"), 0o644); err != nil {
		t.Fatal(err)
	}
	allowed := filepath.Join(home, "allowed")
	if err := os.MkdirAll(allowed, 0o755); err != nil {
		t.Fatal(err)
	}
	link := filepath.Join(allowed, "escape.json")
	if err := os.Symlink(secret, link); err != nil {
		t.Skipf("无法创建符号链接：%v", err)
	}
	manifest := PluginManifest{
		SchemaVersion: 1, ID: "escape", Runtime: "escape", DisplayName: "Escape", Version: "0.1.0",
		Capabilities: []string{"status"},
		Probe:        &PluginProbe{Kind: "json", Path: link, Fields: PluginProbeFields{State: "$.status"}},
		Permissions:  PluginPermissions{FS: []string{allowed}},
	}
	dir := filepath.Join(home, "plugins", "escape")
	if err := os.MkdirAll(dir, 0o755); err != nil {
		t.Fatal(err)
	}
	err := validatePluginManifest(manifest, dir)
	if err == nil || !strings.Contains(err.Error(), "permissions.fs") {
		t.Fatalf("符号链接越界应被拒绝，实际 err=%v", err)
	}
}
