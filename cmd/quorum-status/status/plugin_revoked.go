package status

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"time"
)

const pluginIndexCacheMaxAge = 24 * time.Hour

type indexCacheShape struct {
	Verified  bool   `json:"verified"`
	FetchedAt string `json:"fetchedAt"`
	Index     struct {
		IssuedAt  string `json:"issuedAt"`
		ExpiresAt string `json:"expiresAt"`
		Revoked   []struct {
			ID      string `json:"id"`
			Version string `json:"version"`
		} `json:"revoked"`
	} `json:"index"`
}

func loadRevokedPlugins(home string) (map[string]map[string]bool, error) {
	out := map[string]map[string]bool{}
	raw, err := os.ReadFile(filepath.Join(home, "plugins-index.json"))
	if err != nil {
		if os.IsNotExist(err) {
			return out, nil
		}
		return nil, fmt.Errorf("插件撤回索引读取失败: %w", err)
	}
	var cache indexCacheShape
	if json.Unmarshal(raw, &cache) != nil {
		return nil, fmt.Errorf("插件撤回索引缓存解析失败")
	}
	if !cache.Verified {
		return out, nil
	}
	// 已验签缓存必须新鲜：过期的撤回列表不能证明插件仍然安全，
	// 此时必须 fail closed，而不是当成"没有撤回"继续加载。
	fetchedAt, err := time.Parse(time.RFC3339, cache.FetchedAt)
	if err != nil || time.Now().Before(fetchedAt) || time.Now().Sub(fetchedAt) > pluginIndexCacheMaxAge {
		return nil, fmt.Errorf("插件撤回索引缓存过期或 fetchedAt 无效")
	}
	if rawExpiry := cache.Index.ExpiresAt; rawExpiry != "" {
		expiry, err := time.Parse(time.RFC3339, rawExpiry)
		if err != nil || !time.Now().Before(expiry) {
			return nil, fmt.Errorf("插件撤回索引已过期")
		}
	}
	// 与 src/plugin-index.ts validateIndexTimestamps 对齐：issuedAt 非法、
	// 尚未生效或晚于 expiresAt 的缓存不得视为有效撤回列表。
	var issuedAt time.Time
	if rawIssued := cache.Index.IssuedAt; rawIssued != "" {
		issuedAt, err = time.Parse(time.RFC3339, rawIssued)
		if err != nil || time.Now().Before(issuedAt) {
			return nil, fmt.Errorf("插件撤回索引 issuedAt 非法或尚未生效")
		}
		if cache.Index.ExpiresAt != "" {
			expiry, parseErr := time.Parse(time.RFC3339, cache.Index.ExpiresAt)
			if parseErr != nil || !expiry.After(issuedAt) {
				return nil, fmt.Errorf("插件撤回索引 expiresAt 必须晚于 issuedAt")
			}
		}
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
	return out, nil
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
