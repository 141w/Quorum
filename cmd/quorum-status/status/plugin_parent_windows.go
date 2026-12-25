//go:build windows

package status

import (
	"context"
	"os"
	"os/exec"
	"strconv"
	"syscall"
	"time"
)

func newPluginCommand(entry string, args []string) (*exec.Cmd, error) {
	self, err := os.Executable()
	if err != nil {
		return nil, err
	}
	supervised := append([]string{pluginSupervisorFlag, strconv.Itoa(os.Getpid()), entry}, args...)
	return exec.Command(self, supervised...), nil
}

func configurePluginParentDeath(cmd *exec.Cmd) {}

func configurePluginProcessGroup(cmd *exec.Cmd) {}

func killProcessGroup(pid int) {
	// Windows has no process groups. The supervisor owns the child and kills
	// it directly when the parent disappears; descendants are best-effort via
	// taskkill's tree option when available.
	if pid <= 0 {
		return
	}
	_ = exec.Command("taskkill", "/PID", strconv.Itoa(pid), "/T", "/F").Run()
}

func killOwnProcessGroup() {}

func pluginParentRunning(pid int) bool {
	if pid <= 0 {
		return false
	}
	// Windows 上 os.FindProcess 只是打开句柄，Release/任意 Signal(0) 都不能
	// 用来判活（Go 的 Windows Process.signal 只支持 Kill）。用内核句柄查询
	// 进程退出码：STILL_ACTIVE 表示父进程仍在运行。
	const stillActive = 259
	h, err := syscall.OpenProcess(syscall.PROCESS_QUERY_INFORMATION, false, uint32(pid))
	if err != nil {
		return false
	}
	defer syscall.CloseHandle(h)
	var code uint32
	if err := syscall.GetExitCodeProcess(h, &code); err != nil {
		return false
	}
	return code == stillActive
}

func watchParentPID(ctx context.Context, pid int, result chan<- parentWatchResult) {
	ticker := time.NewTicker(100 * time.Millisecond)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			if !pluginParentRunning(pid) {
				sendParentWatchResult(result, parentWatchResult{exited: true})
				return
			}
		}
	}
}
