package status

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"os"
	"os/exec"
	"strconv"
	"strings"
	"time"
)

// readProbeState 执行 Tier 1 声明式只读探针，不启动任何子进程（sqlite 除外，
// 使用系统 sqlite3 -readonly）。返回 nil 表示"无法判断"，宿主按 null 宽限处理。
func readProbeState(p PluginProbe, now time.Time) (*ProcessState, error) {
	path, err := resolveProbePath(p.Path)
	if err != nil {
		return nil, err
	}
	if len(p.allowedPaths) == 0 || !probePathAllowed(path, p.allowedPaths) {
		return nil, fmt.Errorf("probe.path 超出 permissions.fs 声明范围")
	}
	if _, err := os.Stat(path); err != nil {
		return nil, nil
	}

	var obj map[string]any
	switch p.Kind {
	case "json":
		obj, err = readProbeJSON(path)
	case "jsonl":
		obj, err = readProbeJSONL(path, p.TailBytes)
	case "sqlite":
		obj, err = readProbeSQLite(path, p.Query)
	default:
		return nil, fmt.Errorf("未知 probe.kind: %s", p.Kind)
	}
	if err != nil {
		return nil, err
	}
	if obj == nil {
		return nil, nil
	}

	rawState := probeValue(obj, p.Fields.State)
	state := normalizeProbeState(rawState, p.Map)
	if state == "" {
		return nil, nil
	}
	since := now
	if rawSince := probeValue(obj, p.Fields.Since); rawSince != nil {
		if t, ok := parseProbeTime(rawSince); ok {
			since = t
		}
	}
	pid := 0
	if rawPid := probeValue(obj, p.Fields.Pid); rawPid != nil {
		switch v := rawPid.(type) {
		case float64:
			pid = int(v)
		case json.Number:
			n, _ := v.Int64()
			pid = int(n)
		case string:
			pid, _ = strconv.Atoi(strings.TrimSpace(v))
		}
	}
	return &ProcessState{State: state, Pid: pid, Since: since}, nil
}

func readProbeJSON(path string) (map[string]any, error) {
	raw, err := os.ReadFile(path)
	if err != nil {
		return nil, nil
	}
	var obj map[string]any
	if json.Unmarshal(raw, &obj) != nil {
		return nil, nil
	}
	return obj, nil
}

func readProbeJSONL(path string, tailBytes int) (map[string]any, error) {
	const defaultTail = 64 << 10
	limit := tailBytes
	if limit <= 0 {
		limit = defaultTail
	}
	f, err := os.Open(path)
	if err != nil {
		return nil, nil
	}
	defer f.Close()
	info, err := f.Stat()
	if err != nil {
		return nil, nil
	}
	if info.Size() > int64(limit) {
		if _, err := f.Seek(info.Size()-int64(limit), io.SeekStart); err != nil {
			return nil, nil
		}
	}
	scanner := bufio.NewScanner(f)
	scanner.Buffer(make([]byte, 4096), 2<<20)
	var last map[string]any
	for scanner.Scan() {
		line := bytes.TrimSpace(scanner.Bytes())
		if len(line) == 0 {
			continue
		}
		var obj map[string]any
		if json.Unmarshal(line, &obj) == nil {
			last = obj
		}
	}
	return last, nil
}

func readProbeSQLite(path, query string) (map[string]any, error) {
	query, err := normalizePluginSQLiteQuery(query)
	if err != nil {
		return nil, err
	}
	sqlite, err := exec.LookPath("sqlite3")
	if err != nil {
		return nil, nil
	}
	// 加超时：库被写锁或损坏时 sqlite3 会一直挂住，拖死整个状态轮询。
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
	defer cancel()
	out, err := exec.CommandContext(ctx, sqlite, "-readonly", "-json", path, query).Output()
	if err != nil || len(bytes.TrimSpace(out)) == 0 {
		return nil, nil
	}
	var rows []map[string]any
	if json.Unmarshal(out, &rows) != nil || len(rows) == 0 {
		return nil, nil
	}
	return rows[0], nil
}

func probeValue(obj map[string]any, path string) any {
	path = strings.TrimSpace(path)
	if path == "" {
		return nil
	}
	path = strings.TrimPrefix(path, "$")
	path = strings.TrimPrefix(path, ".")
	if path == "" {
		return nil
	}
	var cur any = obj
	for _, part := range strings.Split(path, ".") {
		m, ok := cur.(map[string]any)
		if !ok {
			return nil
		}
		cur, ok = m[part]
		if !ok {
			return nil
		}
	}
	return cur
}

func normalizeProbeState(raw any, custom map[string][]string) string {
	value := strings.ToLower(strings.TrimSpace(fmt.Sprint(raw)))
	if value == "" || value == "<nil>" {
		return ""
	}
	if len(custom) > 0 {
		for state, values := range custom {
			for _, v := range values {
				if strings.EqualFold(strings.TrimSpace(v), value) {
					switch strings.ToLower(state) {
					case "busy", "waiting", "idle":
						return strings.ToLower(state)
					}
				}
			}
		}
	}
	switch value {
	case "busy", "running", "working":
		return StateBusy
	case "waiting", "blocked", "needs_input", "needsinput":
		return StateWaiting
	case "idle", "done", "completed":
		return StateIdle
	default:
		return ""
	}
}

func parseProbeTime(raw any) (time.Time, bool) {
	switch v := raw.(type) {
	case string:
		s := strings.TrimSpace(v)
		if t, err := time.Parse(time.RFC3339, s); err == nil {
			return t, true
		}
		if n, err := strconv.ParseInt(s, 10, 64); err == nil {
			return probeTimeFromNumber(n), true
		}
	case float64:
		return probeTimeFromNumber(int64(v)), true
	case json.Number:
		n, _ := v.Int64()
		return probeTimeFromNumber(n), true
	}
	return time.Time{}, false
}

func probeTimeFromNumber(n int64) time.Time {
	if n <= 0 {
		return time.Time{}
	}
	if n > 1e12 {
		return time.UnixMilli(n)
	}
	return time.Unix(n, 0)
}
