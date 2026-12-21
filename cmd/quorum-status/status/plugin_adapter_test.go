package status

import (
	"bytes"
	"context"
	"encoding/json"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestDemoAdapterJSONRPCBoundaries(t *testing.T) {
	python, err := exec.LookPath("python3")
	if err != nil {
		t.Skip("python3 not installed")
	}
	home := t.TempDir()
	stateDir := filepath.Join(home, ".demo-agent")
	if err := os.MkdirAll(stateDir, 0o755); err != nil {
		t.Fatal(err)
	}
	state := `{"status":"busy","since":123,"pid":"bad"}`
	if err := os.WriteFile(filepath.Join(stateDir, "session.json"), []byte(state), 0o644); err != nil {
		t.Fatal(err)
	}
	input := strings.Join([]string{
		"null",
		`{"jsonrpc":"2.0","method":"status"}`,
		`{"jsonrpc":"2.0","id":1,"method":"initialize","params":{}}`,
		`{"jsonrpc":"2.0","id":2,"method":"status","params":{}}`,
		`{"jsonrpc":"2.0","id":3,"method":"shutdown","params":{}}`,
	}, "\n") + "\n"
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	cmd := exec.CommandContext(ctx, python, filepath.Join("..", "..", "..", "examples", "plugin-demo", "adapter"))
	cmd.Env = append(os.Environ(), "HOME="+home)
	cmd.Stdin = strings.NewReader(input)
	var stdout, stderr bytes.Buffer
	cmd.Stdout = &stdout
	cmd.Stderr = &stderr
	if err := cmd.Run(); err != nil {
		t.Fatalf("adapter exited with error: %v; stderr=%s", err, stderr.String())
	}
	lines := strings.Split(strings.TrimSpace(stdout.String()), "\n")
	if len(lines) != 4 {
		t.Fatalf("notification must not get a reply; expected 4 responses, got %d: %s", len(lines), stdout.String())
	}
	var invalidRequest, statusResult bool
	for _, line := range lines {
		var msg map[string]any
		if err := json.Unmarshal([]byte(line), &msg); err != nil {
			t.Fatalf("invalid JSON-RPC response %q: %v", line, err)
		}
		if msg["error"] != nil && msg["id"] == nil {
			invalidRequest = true
		}
		if msg["id"] == float64(2) {
			statusResult = true
			result, ok := msg["result"].(map[string]any)
			if !ok || result["state"] != "busy" {
				t.Fatalf("unexpected status result: %s", line)
			}
			if _, ok := result["since"]; ok {
				t.Fatalf("invalid since must be omitted: %s", line)
			}
			if _, ok := result["pid"]; ok {
				t.Fatalf("invalid pid must be omitted: %s", line)
			}
		}
	}
	if !invalidRequest || !statusResult {
		t.Fatalf("missing invalid-request or status response: %s", stdout.String())
	}
}
