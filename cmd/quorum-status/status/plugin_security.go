package status

import (
	"context"
	"encoding/binary"
	"os"
	"os/exec"
	"strings"
	"time"
)

type signatureInfo struct {
	Applicable bool
	Signed     bool
	Notarized  bool
	Detail     string
}

func isMachOFile(path string) bool {
	f, err := os.Open(path)
	if err != nil {
		return false
	}
	defer f.Close()
	var magic [4]byte
	if _, err := f.Read(magic[:]); err != nil {
		return false
	}
	v := binary.BigEndian.Uint32(magic[:])
	switch v {
	case 0xfeedface, 0xfeedfacf, 0xcafebabe, 0xbebafeca, 0xcffaedfe, 0xcefaedfe:
		return true
	default:
		return false
	}
}

func requireSignedPlugins() bool {
	v := strings.ToLower(strings.TrimSpace(os.Getenv("QUORUM_REQUIRE_SIGNED_PLUGINS")))
	return v == "1" || v == "true" || v == "yes"
}

func requireNotarizedPlugins() bool {
	v := strings.ToLower(strings.TrimSpace(os.Getenv("QUORUM_REQUIRE_NOTARIZED_PLUGINS")))
	return v == "1" || v == "true" || v == "yes"
}

func verifyMachOSignature(path string) signatureInfo {
	info := signatureInfo{Applicable: true}
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	codesign := exec.CommandContext(ctx, "/usr/bin/codesign", "--verify", "--strict", "--deep", path)
	if out, err := codesign.CombinedOutput(); err != nil {
		info.Detail = strings.TrimSpace(string(out))
		if info.Detail == "" {
			info.Detail = err.Error()
		}
		return info
	}
	info.Signed = true
	spctl := exec.CommandContext(ctx, "/usr/sbin/spctl", "--assess", "--type", "execute", "--verbose=4", path)
	if out, err := spctl.CombinedOutput(); err != nil {
		info.Detail = strings.TrimSpace(string(out))
		if info.Detail == "" {
			info.Detail = err.Error()
		}
		return info
	}
	info.Notarized = true
	return info
}
