package main

import (
	"os"
	"testing"
)

func TestStdinIsPipeOnlyForNamedPipe(t *testing.T) {
	if !stdinIsPipe(os.ModeNamedPipe) {
		t.Fatal("named pipe must enable the EOF watcher")
	}
	for _, mode := range []os.FileMode{0, os.ModeCharDevice} {
		if stdinIsPipe(mode) {
			t.Fatalf("mode %v must not enable the EOF watcher", mode)
		}
	}
}
