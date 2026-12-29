//go:build windows

package status

import (
	"context"
	"errors"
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
	running, known := pluginParentState(pid)
	if known {
		return running
	}
	// 单次调用无法判定（受保护进程）：保守视为存活，由 watchParentPID 做有界宽限。
	return true
}

// pluginParentState 判定父进程是否仍在运行；known=false 表示权限不足无法判定。
// 优先申请 PROCESS_QUERY_LIMITED_INFORMATION|SYNCHRONIZE，用零超时 WaitForSingleObject
// 判定退出（WAIT_OBJECT_0）；拿不到 SYNCHRONIZE 时退回 GetExitCodeProcess，
// 不再把「能打开句柄」等同于「进程存活」。
func pluginParentState(pid int) (running bool, known bool) {
	if pid <= 0 {
		return false, true
	}
	const processQueryLimitedInformation = 0x1000
	const stillActive = 259
	h, err := syscall.OpenProcess(processQueryLimitedInformation|syscall.SYNCHRONIZE, false, uint32(pid))
	if err == nil {
		defer syscall.CloseHandle(h)
		status, err := syscall.WaitForSingleObject(h, 0)
		if err != nil {
			// WAIT_FAILED 不能当成父进程已退出；保守视为存活，等下一次轮询确认。
			return true, true
		}
		return status != syscall.WAIT_OBJECT_0, true
	}
	if err != syscall.ERROR_ACCESS_DENIED {
		return false, true
	}
	h, err = syscall.OpenProcess(processQueryLimitedInformation, false, uint32(pid))
	if err == nil {
		defer syscall.CloseHandle(h)
		var code uint32
		if err := syscall.GetExitCodeProcess(h, &code); err != nil {
			return true, false
		}
		if code == stillActive {
			// 259 既可能是 STILL_ACTIVE，也可能是真实退出码，无法区分：交回 unknown 由宽限期兜底。
			return true, false
		}
		return false, true
	}
	if err == syscall.ERROR_ACCESS_DENIED {
		return true, false
	}
	return false, true
}

// 受保护进程长期无法判定时，超过该宽限期后按父进程已退出处理，避免 supervisor 永驻。
const parentUnknownGrace = 5 * time.Second

func watchParentPID(ctx context.Context, pid int, result chan<- parentWatchResult) {
	ticker := time.NewTicker(100 * time.Millisecond)
	defer ticker.Stop()
	var unknownSince time.Time
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			running, known := pluginParentState(pid)
			if known {
				unknownSince = time.Time{}
				if running {
					continue
				}
				sendParentWatchResult(result, parentWatchResult{exited: true})
				return
			}
			if unknownSince.IsZero() {
				unknownSince = time.Now()
				continue
			}
			if time.Since(unknownSince) >= parentUnknownGrace {
				// 宽限期到点仍无法判定：fail-closed 终止插件，但必须与「父进程已确认退出」区分。
				sendParentWatchResult(result, parentWatchResult{err: errors.New("父进程状态超过宽限期仍无法判定")})
				return
			}
		}
	}
}
