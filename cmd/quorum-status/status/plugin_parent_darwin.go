//go:build darwin

package status

import (
	"os"
	"os/exec"
	"strconv"
	"syscall"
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

func pluginParentRunning(pid int) bool {
	err := syscall.Kill(pid, 0)
	return err == nil || err == syscall.EPERM
}

func watchParentPID(pid int, gone chan<- struct{}) {
	defer close(gone)
	kq, _, errno := syscall.Syscall(syscall.SYS_KQUEUE, 0, 0, 0)
	if errno != 0 {
		return
	}
	fd := int(kq)
	defer syscall.Close(fd)
	changes := []syscall.Kevent_t{{
		Ident: uint64(pid), Filter: syscall.EVFILT_PROC,
		Flags: syscall.EV_ADD | syscall.EV_ONESHOT, Fflags: syscall.NOTE_EXIT,
	}}
	if _, err := syscall.Kevent(fd, changes, nil, nil); err != nil {
		return
	}
	if !pluginParentRunning(pid) {
		return
	}
	events := make([]syscall.Kevent_t, 1)
	_, _ = syscall.Kevent(fd, nil, events, nil)
}
