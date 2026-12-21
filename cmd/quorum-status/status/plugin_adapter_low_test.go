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

func runDemoAdapterStatus(t *testing.T, home string) map[string]any {
	t.Helper()
	python, err := exec.LookPath("python3")
	if err != nil {
		t.Skip("python3 not installed")
	}
	input := `{"jsonrpc":"2.0","id":1,"method":"status","params":{}}` + "\n"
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
	var msg map[string]any
	if err := json.Unmarshal([]byte(strings.TrimSpace(stdout.String())), &msg); err != nil {
		t.Fatalf("invalid JSON-RPC response %q: %v", stdout.String(), err)
	}
	return msg
}

// 状态文件缺失仍是「无法判断」：result 为 null，不算错误。
func TestDemoAdapterMissingStateIsNull(t *testing.T) {
	msg := runDemoAdapterStatus(t, t.TempDir())
	if msg["error"] != nil {
		t.Fatalf("missing state file must not be an error: %+v", msg)
	}
	result, ok := msg["result"]
	if !ok || result != nil {
		t.Fatalf("missing state file must yield null result: %+v", msg)
	}
}

// 损坏的 JSON 必须回 JSON-RPC 错误，不能折叠成 null 让宿主静默清掉缓存。
func TestDemoAdapterCorruptStateReturnsJSONRPCError(t *testing.T) {
	home := t.TempDir()
	dir := filepath.Join(home, ".demo-agent")
	if err := os.MkdirAll(dir, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "session.json"), []byte("{not-json"), 0o644); err != nil {
		t.Fatal(err)
	}
	msg := runDemoAdapterStatus(t, home)
	rpcErr, ok := msg["error"].(map[string]any)
	if !ok {
		t.Fatalf("corrupt state must produce a JSON-RPC error, got %+v", msg)
	}
	if _, hasResult := msg["result"]; hasResult {
		t.Fatalf("error response must not carry a result: %+v", msg)
	}
	if rpcErr["code"] != float64(-32000) {
		t.Fatalf("unexpected JSON-RPC error: %+v", rpcErr)
	}
}

// 权限不足同样是故障，不是「无法判断」。
func TestDemoAdapterUnreadableStateReturnsJSONRPCError(t *testing.T) {
	if os.Geteuid() == 0 {
		t.Skip("root ignores file permissions")
	}
	home := t.TempDir()
	dir := filepath.Join(home, ".demo-agent")
	if err := os.MkdirAll(dir, 0o755); err != nil {
		t.Fatal(err)
	}
	path := filepath.Join(dir, "session.json")
	if err := os.WriteFile(path, []byte(`{"status":"busy"}`), 0o000); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = os.Chmod(path, 0o644) })
	msg := runDemoAdapterStatus(t, home)
	if msg["error"] == nil {
		t.Fatalf("unreadable state must surface a JSON-RPC error, got %+v", msg)
	}
}
