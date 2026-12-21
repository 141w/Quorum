package main

import (
	"os"
	"path/filepath"
	"testing"
)

func TestLoadConfigRequiresHome(t *testing.T) {
	t.Setenv("HOME", "")
	t.Setenv("AGENT_HUB_HOME", "")
	if _, err := loadConfig(); err == nil {
		t.Fatal("missing home must fail instead of falling back to /tmp")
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
