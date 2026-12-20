//go:build linux

package status

import (
	"os/exec"
	"syscall"
	"time"
)

func newPluginCommand(entry string, args []string) (*exec.Cmd, error) {
	return exec.Command(entry, args...), nil
}

func configurePluginParentDeath(cmd *exec.Cmd) {
	cmd.SysProcAttr.Pdeathsig = syscall.SIGKILL
}

func pluginParentRunning(pid int) bool {
	err := syscall.Kill(pid, 0)
	return err == nil || err == syscall.EPERM
}

func watchParentPID(pid int, gone chan<- struct{}) {
	defer close(gone)
	ticker := time.NewTicker(100 * time.Millisecond)
	defer ticker.Stop()
	for range ticker.C {
		if !pluginParentRunning(pid) {
			return
		}
	}
}
