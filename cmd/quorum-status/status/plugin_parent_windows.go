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
	// 用来判活（Go 的 Windows Process.signal 只支持 Kill）。优先申请最小权限
	// PROCESS_QUERY_LIMITED_INFORMATION|SYNCHRONIZE，权限不足时退回只查存在性：
	// 零超时 WaitForSingleObject 返回 WAIT_OBJECT_0 才判定已退出；WAIT_TIMEOUT
	// 或受保护进程返回 ERROR_ACCESS_DENIED 均视为仍在运行，避免误杀插件。
	const processQueryLimitedInformation = 0x1000
	h, err := syscall.OpenProcess(processQueryLimitedInformation|syscall.SYNCHRONIZE, false, uint32(pid))
	if err == syscall.ERROR_ACCESS_DENIED {
		h, err = syscall.OpenProcess(processQueryLimitedInformation, false, uint32(pid))
		if err == syscall.ERROR_ACCESS_DENIED {
			return true
		}
		if err != nil {
			return false
		}
		defer syscall.CloseHandle(h)
		return true
	}
	if err != nil {
		return false
	}
	defer syscall.CloseHandle(h)
	status, err := syscall.WaitForSingleObject(h, 0)
	if err != nil {
		// WAIT_FAILED 不能当成父进程已退出；保守视为存活，等下一次轮询确认。
		return true
	}
	return status != syscall.WAIT_OBJECT_0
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
