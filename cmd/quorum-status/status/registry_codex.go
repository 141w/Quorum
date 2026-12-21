package status

import (
	"bufio"
	"bytes"
	"encoding/json"
	"io"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"sync"
	"time"
)

const (
	codexRecentTTL = 10 * time.Minute
	codexScanTTL   = 15 * time.Second
	codexMaxLine   = 2 << 20
	codexMaxFiles  = 64
)

type codexRolloutEntry struct {
	path string
	mod  time.Time
}

type codexRolloutCache struct {
	mu        sync.Mutex
	root      string
	scannedAt time.Time
	entries   []codexRolloutEntry
}

var codexRollouts codexRolloutCache

// readCodexRegistry 读取 Codex 的 rollout 事件流，判断当前是否有 turn 在跑。
//
// Codex 不像 Claude 有一个 status 字段；它在 ~/.codex/sessions/**/rollout-*.jsonl
// 里写事件。最后一条 turn 事件是 task_started 就表示 busy，task_complete /
// turn_aborted 表示已结束。多个会话并存时 busy 优先于 idle。
func readCodexRegistry(now time.Time) (ProcessState, bool) {
	home := os.Getenv("CODEX_HOME")
	if home == "" {
		userHome, err := os.UserHomeDir()
		if err != nil {
			return ProcessState{}, false
		}
		home = filepath.Join(userHome, ".codex")
	}
	entries := recentCodexRollouts(filepath.Join(home, "sessions"), now)
	best := ProcessState{}
	found := false
	for _, entry := range entries {
		if now.Sub(entry.mod) > codexRecentTTL {
			continue
		}
		state, ok := codexLastTurnState(entry.path)
		if !ok {
			continue
		}
		if !found || stateRank[state] > stateRank[best.State] ||
			(stateRank[state] == stateRank[best.State] && entry.mod.After(best.Since)) {
			best = ProcessState{State: state, Since: entry.mod}
			found = true
		}
	}
	return best, found
}

// recentCodexRollouts 缓存目录扫描结果：2s 的刷新间隔里不再对每个 rollout 重复 stat。
func recentCodexRollouts(root string, now time.Time) []codexRolloutEntry {
	codexRollouts.mu.Lock()
	if codexRollouts.root == root && now.Sub(codexRollouts.scannedAt) < codexScanTTL {
		entries := append([]codexRolloutEntry(nil), codexRollouts.entries...)
		codexRollouts.mu.Unlock()
		return entries
	}
	codexRollouts.mu.Unlock()

	entries := []codexRolloutEntry{}
	_ = filepath.WalkDir(root, func(path string, entry os.DirEntry, err error) error {
		if err != nil || entry.IsDir() || !strings.HasSuffix(path, ".jsonl") {
			return nil
		}
		info, err := entry.Info()
		if err != nil {
			return nil
		}
		entries = append(entries, codexRolloutEntry{path: path, mod: info.ModTime()})
		return nil
	})
	sort.Slice(entries, func(i, j int) bool { return entries[i].mod.After(entries[j].mod) })
	if len(entries) > codexMaxFiles {
		entries = entries[:codexMaxFiles]
	}
	codexRollouts.mu.Lock()
	codexRollouts.root = root
	codexRollouts.scannedAt = now
	codexRollouts.entries = append([]codexRolloutEntry(nil), entries...)
	codexRollouts.mu.Unlock()
	return entries
}

func codexLastTurnState(path string) (string, bool) {
	file, err := os.Open(path)
	if err != nil {
		return "", false
	}
	defer file.Close()
	info, err := file.Stat()
	if err != nil {
		return "", false
	}
	const tail = int64(4 << 20)
	seeked := false
	if info.Size() > tail {
		offset := info.Size() - tail
		previous := []byte{0}
		if _, err := file.ReadAt(previous, offset-1); err != nil {
			return "", false
		}
		if _, err := file.Seek(offset, io.SeekStart); err != nil {
			return "", false
		}
		seeked = previous[0] != '\n'
	}
	reader := bufio.NewReaderSize(file, 64*1024)
	if seeked {
		// 从记录中间开始读：丢掉半行，避免把截断片段当成有效事件。
		if _, _, err := readBoundedLine(reader, codexMaxLine); err != nil && err != io.EOF {
			return "", false
		}
	}
	last := ""
	for {
		line, oversized, err := readBoundedLine(reader, codexMaxLine)
		if !oversized {
			if raw := bytes.TrimSpace(line); len(raw) > 0 {
				var value struct {
					Type    string `json:"type"`
					Payload struct {
						Type string `json:"type"`
					} `json:"payload"`
				}
				if json.Unmarshal(raw, &value) == nil && value.Type == "event_msg" {
					switch value.Payload.Type {
					case "task_started":
						last = StateBusy
					case "task_complete", "turn_aborted":
						last = StateIdle
					}
				}
			}
		}
		if err == io.EOF {
			break
		}
		if err != nil {
			return "", false
		}
	}
	if last == "" {
		return "", false
	}
	return last, true
}

// readBoundedLine 跳过超长记录但保留行边界：大图片/工具输出不应让整个 turn 变成 unknown。
func readBoundedLine(r *bufio.Reader, limit int) ([]byte, bool, error) {
	var line []byte
	oversized := false
	for {
		chunk, err := r.ReadSlice('\n')
		if !oversized {
			if len(line)+len(chunk) > limit {
				line = nil
				oversized = true
			} else {
				line = append(line, chunk...)
			}
		}
		if err == bufio.ErrBufferFull {
			continue
		}
		return line, oversized, err
	}
}
