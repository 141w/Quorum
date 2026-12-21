package status

import (
	"os"
	"path/filepath"
	"testing"
	"time"
)

// sessions 根目录不存在 = 用户没装 Codex：正常空结果，不是失败。
func TestCodexMissingRootIsEmptyNotError(t *testing.T) {
	home := t.TempDir()
	t.Setenv("CODEX_HOME", home)
	codexRollouts = codexRolloutCache{}
	entries, err := recentCodexRollouts(filepath.Join(home, "sessions"), time.Now())
	if err != nil {
		t.Fatalf("missing sessions root must not be an error: %v", err)
	}
	if len(entries) != 0 {
		t.Fatalf("missing sessions root must yield no entries: %+v", entries)
	}
}

// 读不动（目录被普通文件顶替）必须冒泡：否则会被当成「没有会话」，
// 30s 后把有效 busy 状态清掉，HUD 假装空闲。
func TestCodexWalkFailureSurfaces(t *testing.T) {
	home := t.TempDir()
	t.Setenv("CODEX_HOME", home)
	codexRollouts = codexRolloutCache{}
	root := filepath.Join(home, "sessions")
	if err := os.WriteFile(root, []byte("not a directory"), 0o644); err != nil {
		t.Fatal(err)
	}
	if _, err := recentCodexRollouts(root, time.Now()); err == nil {
		t.Fatal("unreadable sessions root must surface the walk error")
	}
	if _, ok := readCodexRegistry(time.Now()); ok {
		t.Fatal("failed walk must not be reported as an observed registry")
	}
	// 失败结果不得写进缓存：下一次刷新必须重试。
	codexRollouts.mu.Lock()
	cachedAt := codexRollouts.scannedAt
	codexRollouts.mu.Unlock()
	if !cachedAt.IsZero() {
		t.Fatalf("failed walk must not be cached, scannedAt=%v", cachedAt)
	}
}
