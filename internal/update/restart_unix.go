//go:build !windows

package update

import (
	"os"
	"syscall"
)

// restartProcess cleanly restarts TeleDrive on Unix:
//   - Under systemd (INVOCATION_ID present), exits cleanly so systemd restarts the unit on the exact same port.
//   - Standalone, uses syscall.Exec to replace the process in-place (all O_CLOEXEC sockets close automatically, preventing port drift).
func restartProcess(exePath string) error {
	if os.Getenv("INVOCATION_ID") != "" {
		os.Exit(0)
		return nil
	}
	return syscall.Exec(exePath, os.Args, os.Environ())
}
