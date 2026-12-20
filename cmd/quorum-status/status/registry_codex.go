package status

import (
	"bufio"
	"bytes"
	"encoding/json"
	"io"
	"os"
	"path/filepath"
	"strings"
	"time"
)

// readCodexRegistry 读取 Codex 的 rollout 事件流，判断当前是否有 turn 在跑。
//
// Codex 不像 Claude 有一个 status 字段；它在 ~/.codex/sessions/**/rollout-*.jsonl
// 里写事件。最后一条 turn 事件是 task_started 就表示 busy，task_complete /
// turn_aborted 表示已结束。
func readCodexRegistry(now time.Time) (ProcessState, bool) {
	home := os.Getenv("CODEX_HOME")
	if home == "" {
		userHome, err := os.UserHomeDir()
		if err != nil {
			return ProcessState{}, false
		}
		home = filepath.Join(userHome, ".codex")
	}
	latest, modTime := newestRollout(filepath.Join(home, "sessions"))
	if latest == "" || now.Sub(modTime) > 10*time.Minute {
		return ProcessState{}, false
	}
	state, ok := codexLastTurnState(latest)
	if !ok {
		return ProcessState{}, false
	}
	return ProcessState{State: state, Since: modTime}, true
}

func newestRollout(root string) (string, time.Time) {
	var newest string
	var newestAt time.Time
	_ = filepath.WalkDir(root, func(path string, entry os.DirEntry, err error) error {
		if err != nil || entry.IsDir() || !strings.HasSuffix(path, ".jsonl") {
			return nil
		}
		info, err := entry.Info()
		if err != nil {
			return nil
		}
		if info.ModTime().After(newestAt) {
			newestAt = info.ModTime()
			newest = path
		}
		return nil
	})
	return newest, newestAt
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
	reader := bufio.NewReader(file)
	if seeked {
		if _, err := reader.ReadBytes('\n'); err != nil {
			return "", false
		}
	}
	scanner := bufio.NewScanner(reader)
	scanner.Buffer(make([]byte, 64*1024), 2*1024*1024)
	last := ""
	for scanner.Scan() {
		raw := bytes.TrimSpace(scanner.Bytes())
		if len(raw) == 0 {
			continue
		}
		var value struct {
			Type    string `json:"type"`
			Payload struct {
				Type string `json:"type"`
			} `json:"payload"`
		}
		if json.Unmarshal(raw, &value) != nil {
			continue
		}
		if value.Type != "event_msg" {
			continue
		}
		switch value.Payload.Type {
		case "task_started":
			last = StateBusy
		case "task_complete", "turn_aborted":
			last = StateIdle
		}
	}
	if scanner.Err() != nil {
		return "", false
	}
	if last == "" {
		return "", false
	}
	return last, true
}
