package status

import (
	"encoding/json"
	"os"
	"path/filepath"
	"testing"
	"time"

	"quorum-status/upstream"
)

func writeClaudeSession(t *testing.T, home string, payload map[string]any) {
	t.Helper()
	dir := filepath.Join(home, ".claude", "sessions")
	if err := os.MkdirAll(dir, 0o755); err != nil {
		t.Fatal(err)
	}
	raw, err := json.Marshal(payload)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "1.json"), raw, 0o644); err != nil {
		t.Fatal(err)
	}
}

func TestReadClaudeRegistryBusy(t *testing.T) {
	home := t.TempDir()
	t.Setenv("HOME", home)
	now := time.Now()
	writeClaudeSession(t, home, map[string]any{
		"pid": os.Getpid(), "kind": "interactive", "status": "busy",
		"statusUpdatedAt": now.UnixMilli(),
	})
	state, ok := readClaudeRegistry(now)
	if !ok || state.State != StateBusy {
		t.Fatalf("expected busy, got %+v ok=%v", state, ok)
	}
}

func TestReadClaudeRegistryWaiting(t *testing.T) {
	home := t.TempDir()
	t.Setenv("HOME", home)
	now := time.Now()
	writeClaudeSession(t, home, map[string]any{
		"pid": os.Getpid(), "kind": "interactive", "status": "waiting",
		"statusUpdatedAt": now.UnixMilli(),
	})
	state, ok := readClaudeRegistry(now)
	if !ok || state.State != StateWaiting {
		t.Fatalf("expected waiting, got %+v ok=%v", state, ok)
	}
}

func TestReadClaudeRegistryIgnoresDeadPid(t *testing.T) {
	home := t.TempDir()
	t.Setenv("HOME", home)
	now := time.Now()
	writeClaudeSession(t, home, map[string]any{
		"pid": 999999, "kind": "interactive", "status": "busy",
		"statusUpdatedAt": now.UnixMilli(),
	})
	if _, ok := readClaudeRegistry(now); ok {
		t.Fatal("dead pid should not produce a state")
	}
}

func TestDeriveAgentsProcessStateWins(t *testing.T) {
	now := time.Now()
	input := DeriveInput{
		Agents: []upstream.Agent{{ID: "claude", Runtime: "claude", DisplayName: "Claude Code", WakeMode: "consult"}},
		Now:    now,
		ProcessStates: map[string]ProcessState{
			"claude": {State: StateBusy, Pid: 1, Since: now},
		},
	}
	out := DeriveAgents(input)
	if len(out) != 1 || out[0].State != StateBusy {
		t.Fatalf("expected busy process state to win, got %+v", out)
	}
}

func TestDeriveAgentsProcessWaitingMarksWaitingOnYou(t *testing.T) {
	now := time.Now()
	input := DeriveInput{
		Agents: []upstream.Agent{{ID: "claude", Runtime: "claude", DisplayName: "Claude Code", WakeMode: "consult"}},
		Now:    now,
		ProcessStates: map[string]ProcessState{
			"claude": {State: StateWaiting, Pid: 1, Since: now},
		},
	}
	out := DeriveAgents(input)
	if len(out) != 1 || out[0].State != StateWaiting || !out[0].WaitingOnYou {
		t.Fatalf("expected waiting + waiting_on_you, got %+v", out)
	}
}
