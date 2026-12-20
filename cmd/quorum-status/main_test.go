package main

import (
	"os"
	"testing"
)

func TestNotarizedPluginsImplySigned(t *testing.T) {
	t.Setenv("QUORUM_REQUIRE_SIGNED_PLUGINS", "")
	t.Setenv("QUORUM_REQUIRE_NOTARIZED_PLUGINS", "")
	applyPluginSigningFlags(false, true)
	if os.Getenv("QUORUM_REQUIRE_SIGNED_PLUGINS") != "1" {
		t.Fatal("notarization must imply signature validation")
	}
	if os.Getenv("QUORUM_REQUIRE_NOTARIZED_PLUGINS") != "1" {
		t.Fatal("notarization requirement was not applied")
	}
}
