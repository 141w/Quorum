package status

import (
	"encoding/json"
	"os"
	"os/exec"
	"path/filepath"
	"testing"
	"time"
)

func TestReadCodexRegistryBusyThenIdle(t *testing.T) {
	home := t.TempDir()
	t.Setenv("CODEX_HOME", home)
	dir := filepath.Join(home, "sessions", "2026", "12", "05")
	if err := os.MkdirAll(dir, 0o755); err != nil {
		t.Fatal(err)
	}
	file := filepath.Join(dir, "rollout-1.jsonl")
	if err := os.WriteFile(file, []byte("{\"type\":\"event_msg\",\"payload\":{\"type\":\"task_started\"}}\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	now := time.Now()
	if state, ok := readCodexRegistry(now); !ok || state.State != StateBusy {
		t.Fatalf("expected codex busy, got %+v ok=%v", state, ok)
	}
	f, err := os.OpenFile(file, os.O_APPEND|os.O_WRONLY, 0o644)
	if err != nil {
		t.Fatal(err)
	}
	_, _ = f.WriteString("{\"type\":\"event_msg\",\"payload\":{\"type\":\"task_complete\"}}\n")
	_ = f.Close()
	if state, ok := readCodexRegistry(now); !ok || state.State != StateIdle {
		t.Fatalf("expected codex idle, got %+v ok=%v", state, ok)
	}
}

func TestReadOpenCodeRegistryBusyThenIdle(t *testing.T) {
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
	busy, _ := json.Marshal(map[string]any{
		"role": "assistant", "time": map[string]any{"created": time.Now().UnixMilli()}, "finish": "",
	})
	if out, err := exec.Command(sqlite, db,
		"CREATE TABLE message (data TEXT); INSERT INTO message(data) VALUES ('"+string(busy)+"');").CombinedOutput(); err != nil {
		t.Fatalf("seed sqlite: %v %s", err, out)
	}
	if state, ok := readOpenCodeRegistry(time.Now()); !ok || state.State != StateBusy {
		t.Fatalf("expected opencode busy, got %+v ok=%v", state, ok)
	}
	done, _ := json.Marshal(map[string]any{
		"role": "assistant", "time": map[string]any{"created": time.Now().UnixMilli(), "completed": time.Now().UnixMilli()}, "finish": "stop",
	})
	// 完成同一条会话：未完成的旧会话不应继续压过新的完成态。
	if out, err := exec.Command(sqlite, db,
		"DELETE FROM message; INSERT INTO message(data) VALUES ('"+string(done)+"');").CombinedOutput(); err != nil {
		t.Fatalf("seed sqlite: %v %s", err, out)
	}
	if state, ok := readOpenCodeRegistry(time.Now()); !ok || state.State != StateIdle {
		t.Fatalf("expected opencode idle, got %+v ok=%v", state, ok)
	}
}
