package status

import (
	"encoding/json"
	"os"
	"path/filepath"
)

type indexCacheShape struct {
	Verified bool `json:"verified"`
	Index    struct {
		Revoked []struct {
			ID      string `json:"id"`
			Version string `json:"version"`
		} `json:"revoked"`
	} `json:"index"`
}

func loadRevokedPlugins(home string) map[string]map[string]bool {
	out := map[string]map[string]bool{}
	raw, err := os.ReadFile(filepath.Join(home, "plugins-index.json"))
	if err != nil {
		return out
	}
	var cache indexCacheShape
	if json.Unmarshal(raw, &cache) != nil {
		return out
	}
	if !cache.Verified {
		return out
	}
	for _, r := range cache.Index.Revoked {
		if r.ID == "" {
			continue
		}
		if out[r.ID] == nil {
			out[r.ID] = map[string]bool{}
		}
		out[r.ID][r.Version] = true
	}
	return out
}

func isPluginRevoked(revoked map[string]map[string]bool, id, version string) bool {
	versions, ok := revoked[id]
	if !ok {
		return false
	}
	if versions[""] {
		return true
	}
	return versions[version]
}
