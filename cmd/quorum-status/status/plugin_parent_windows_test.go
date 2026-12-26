//go:build windows

package status

import (
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"testing"
	"time"
)

// 辅助子进程：等待标记文件出现后以指定退出码退出，用来复现 exit 259 的父进程。
func TestPluginParentRunningHelper(t *testing.T) {
	marker := os.Getenv("QUORUM_TEST_PARENT_MARKER")
	if marker == "" {
		return
	}
	for {
		if _, err := os.Stat(marker); err == nil {
			break
		}
		time.Sleep(10 * time.Millisecond)
	}
	code, _ := strconv.Atoi(os.Getenv("QUORUM_TEST_PARENT_EXIT"))
	os.Exit(code)
}

func TestPluginParentRunningExit259IsDead(t *testing.T) {
	marker := filepath.Join(t.TempDir(), "exit")
	cmd := exec.Command(os.Args[0], "-test.run=^TestPluginParentRunningHelper$")
	cmd.Env = append(os.Environ(),
		"QUORUM_TEST_PARENT_MARKER="+marker,
		"QUORUM_TEST_PARENT_EXIT=259",
	)
	if err := cmd.Start(); err != nil {
		t.Fatal(err)
	}
	defer func() { _ = cmd.Process.Kill() }()
	pid := cmd.Process.Pid
	if !pluginParentRunning(pid) {
		t.Fatal("running parent must be reported alive")
	}
	if err := os.WriteFile(marker, nil, 0o600); err != nil {
		t.Fatal(err)
	}
	_ = cmd.Wait()
	if pluginParentRunning(pid) {
		t.Fatal("parent exited with code 259 (STILL_ACTIVE) must be reported dead")
	}
}
