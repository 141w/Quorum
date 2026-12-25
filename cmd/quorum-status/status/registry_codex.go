package status

import (
	"bufio"
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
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
	entries, err := recentCodexRollouts(filepath.Join(home, "sessions"), now)
	if err != nil {
		// 读失败与「没有 Codex 会话」必须区分：前者交给 ProcessRegistry 的
		// 30s last-good 保留期兜底，而不是当成空闲把 HUD 拉回 idle。
		return ProcessState{}, false
	}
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
//
// 返回 error 而不是把失败折叠成空列表：sessions 根目录不存在（用户没装 Codex）
// 属于正常空结果；权限、I/O 错误或目录被文件顶替则必须让调用方看见，否则
// 一次持久失败会被当成「没有会话」，30s 后把有效的 busy 状态清掉。
func recentCodexRollouts(root string, now time.Time) ([]codexRolloutEntry, error) {
	codexRollouts.mu.Lock()
	// TTL 用单调时钟衡量：调用方的 now 可能因 NTP/手动校时回拨，
	// 用 now.Sub(scannedAt) 会让缓存无限期不失效，掩盖新开的 Codex turn。
	if codexRollouts.root == root && time.Since(codexRollouts.scannedAt) < codexScanTTL {
		entries := append([]codexRolloutEntry(nil), codexRollouts.entries...)
		codexRollouts.mu.Unlock()
		return entries, nil
	}
	codexRollouts.mu.Unlock()

	// 根目录被普通文件顶替时 WalkDir 只把它当成一个非目录条目、不报错；
	// 先显式判一次目录，才能把这种「读不动」与「没装 Codex」分开。
	rootMissing := false
	if info, err := os.Stat(root); err != nil {
		if !errors.Is(err, fs.ErrNotExist) {
			return nil, err
		}
		rootMissing = true
	} else if !info.IsDir() {
		return nil, fmt.Errorf("codex sessions 根目录不是目录: %s", root)
	}
	entries := []codexRolloutEntry{}
	walkErr := filepath.WalkDir(root, func(path string, entry os.DirEntry, err error) error {
		if err != nil {
			return err
		}
		if entry.IsDir() || !strings.HasSuffix(path, ".jsonl") {
			return nil
		}
		info, err := entry.Info()
		if err != nil {
			return err
		}
		entries = append(entries, codexRolloutEntry{path: path, mod: info.ModTime()})
		return nil
	})
	if walkErr != nil {
		if rootMissing && errors.Is(walkErr, fs.ErrNotExist) {
			// 只有确认根目录从一开始就不存在，才按「没有 Codex 会话」缓存空结果。
			// 遍历途中子目录消失不能把已发现的会话抹成空 registry。
			entries = nil
		} else {
			// 失败不进缓存：下一次刷新会重试，而不是在 15s 内复用空结果。
			return nil, walkErr
		}
	}
	sort.Slice(entries, func(i, j int) bool { return entries[i].mod.After(entries[j].mod) })
	if len(entries) > codexMaxFiles {
		entries = entries[:codexMaxFiles]
	}
	codexRollouts.mu.Lock()
	codexRollouts.root = root
	codexRollouts.scannedAt = time.Now()
	codexRollouts.entries = append([]codexRolloutEntry(nil), entries...)
	codexRollouts.mu.Unlock()
	return entries, nil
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
