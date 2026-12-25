package main

import (
	"os"
	"path/filepath"
	"testing"
	"time"
)

func TestLoadConfigRequiresHome(t *testing.T) {
	t.Setenv("HOME", "")
	t.Setenv("AGENT_HUB_HOME", "")
	if _, err := loadConfig(); err == nil {
		t.Fatal("missing home must fail instead of falling back to /tmp")
	}
}

func TestLoadConfigHonorsExplicitHubHomeWithoutHome(t *testing.T) {
	t.Setenv("HOME", "")
	hubHome := t.TempDir()
	t.Setenv("AGENT_HUB_HOME", hubHome)
	cfg, err := loadConfig()
	if err != nil {
		t.Fatalf("explicit AGENT_HUB_HOME must not require HOME: %v", err)
	}
	if cfg.HubHome != hubHome || cfg.HubConfig != filepath.Join(hubHome, "hub.json") {
		t.Fatalf("unexpected config home: %+v", cfg)
	}
}

// hub.json 首次创建时即使 mtime 为 epoch 0，也必须与「文件不存在」区分，
// 否则 watchConfig 不会取消已建立的 SSE 连接去读取新的 URL/token。
func TestResolveHubDistinguishesMissingFromEpochZeroMtime(t *testing.T) {
	home := t.TempDir()
	cfg := Config{HubConfig: filepath.Join(home, "hub.json")}
	_, _, missingMtime, err := cfg.resolveHub()
	if err != nil {
		t.Fatal(err)
	}
	if missingMtime >= 0 {
		t.Fatalf("missing hub.json must report a sentinel negative mtime, got %d", missingMtime)
	}
	if err := os.WriteFile(cfg.HubConfig, []byte(`{"agents":[{"id":"human","token":"t"}]}`), 0o600); err != nil {
		t.Fatal(err)
	}
	epoch := time.UnixMilli(0)
	if err := os.Chtimes(cfg.HubConfig, epoch, epoch); err != nil {
		t.Fatal(err)
	}
	_, token, presentMtime, err := cfg.resolveHub()
	if err != nil {
		t.Fatal(err)
	}
	if token != "t" || presentMtime != missingMtime+1 || presentMtime == missingMtime {
		t.Fatalf("created hub.json must change mtime sentinel: token=%q mtime=%d missing=%d", token, presentMtime, missingMtime)
	}
}

func TestResolveHubTokenOverrideStillUsesConfiguredURL(t *testing.T) {
	home := t.TempDir()
	path := filepath.Join(home, "hub.json")
	raw := `{"host":"hub.example","port":9999,"agents":[{"id":"human","token":"file-token"}]}`
	if err := os.WriteFile(path, []byte(raw), 0o600); err != nil {
		t.Fatal(err)
	}
	cfg := Config{HubConfig: path, HubToken: "override-token"}
	base, token, _, err := cfg.resolveHub()
	if err != nil {
		t.Fatal(err)
	}
	if base != "http://hub.example:9999" || token != "override-token" {
		t.Fatalf("unexpected hub resolution: base=%q token=%q", base, token)
	}
}

func TestResolveHubURLOverrideStillReadsFileToken(t *testing.T) {
	home := t.TempDir()
	path := filepath.Join(home, "hub.json")
	raw := `{"host":"ignored","port":1,"agents":[{"id":"human","token":"file-token"}]}`
	if err := os.WriteFile(path, []byte(raw), 0o600); err != nil {
		t.Fatal(err)
	}
	cfg := Config{HubConfig: path, HubURL: "http://explicit:1234/"}
	base, token, _, err := cfg.resolveHub()
	if err != nil {
		t.Fatal(err)
	}
	if base != "http://explicit:1234/" || token != "file-token" {
		t.Fatalf("unexpected hub resolution: base=%q token=%q", base, token)
	}
}
