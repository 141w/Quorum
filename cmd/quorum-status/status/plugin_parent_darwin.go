//go:build darwin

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

func configurePluginProcessGroup(cmd *exec.Cmd) {
	cmd.SysProcAttr = &syscall.SysProcAttr{Setpgid: true}
}

func killProcessGroup(pid int) {
	if pid > 0 {
		_ = syscall.Kill(-pid, syscall.SIGKILL)
	}
}

func killOwnProcessGroup() {
	if syscall.Getpgrp() == os.Getpid() {
		_ = syscall.Kill(-os.Getpid(), syscall.SIGTERM)
		time.Sleep(250 * time.Millisecond)
		_ = syscall.Kill(-os.Getpid(), syscall.SIGKILL)
	}
}

func pluginParentRunning(pid int) bool {
	err := syscall.Kill(pid, 0)
	return err == nil || err == syscall.EPERM
}

func watchParentPID(ctx context.Context, pid int, result chan<- parentWatchResult) {
	kq, _, errno := syscall.Syscall(syscall.SYS_KQUEUE, 0, 0, 0)
	if errno != 0 {
		sendParentWatchResult(result, parentWatchResult{err: errno})
		return
	}
	fd := int(kq)
	defer syscall.Close(fd)
	changes := []syscall.Kevent_t{{
		Ident: uint64(pid), Filter: syscall.EVFILT_PROC,
		Flags: syscall.EV_ADD | syscall.EV_ONESHOT, Fflags: syscall.NOTE_EXIT,
	}}
	if _, err := syscall.Kevent(fd, changes, nil, nil); err != nil {
		if !pluginParentRunning(pid) {
			sendParentWatchResult(result, parentWatchResult{exited: true})
			return
		}
		sendParentWatchResult(result, parentWatchResult{err: err})
		return
	}
	if !pluginParentRunning(pid) {
		sendParentWatchResult(result, parentWatchResult{exited: true})
		return
	}
	events := make([]syscall.Kevent_t, 1)
	// 有限超时 + context 取消：子进程退出时监督进程返回并 cancel，
	// watcher 不会永久阻塞在 Kevent 上，也不会把 setup 失败当成父进程死亡。
	timeout := &syscall.Timespec{Sec: 0, Nsec: int64(100 * time.Millisecond)}
	for {
		select {
		case <-ctx.Done():
			return
		default:
		}
		n, err := syscall.Kevent(fd, nil, events, timeout)
		if err == syscall.EINTR {
			continue
		}
		if err != nil {
			sendParentWatchResult(result, parentWatchResult{err: err})
			return
		}
		if n > 0 {
			sendParentWatchResult(result, parentWatchResult{exited: true})
			return
		}
	}
}
