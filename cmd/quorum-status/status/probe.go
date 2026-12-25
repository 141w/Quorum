package status

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"math"
	"os"
	"os/exec"
	"strconv"
	"strings"
	"time"
)

const (
	// probe 是只读状态文件；限制单次读取量，避免把超大文件/无限行拖进内存。
	probeMaxReadBytes  = 8 << 20
	probeMaxRows       = 2000
	probeMaxRowBytes   = 256 << 10
	probeSQLiteTimeout = 2 * time.Second
)

// readProbeState 执行 Tier 1 声明式只读探针，不启动任何子进程（sqlite 除外，
// 使用系统 sqlite3 -readonly）。返回 nil 表示"无法判断"，宿主按 null 宽限处理。
func readProbeState(ctx context.Context, p PluginProbe, now time.Time) (*ProcessState, error) {
	path, err := resolveProbePath(p.Path)
	if err != nil {
		return nil, err
	}
	if len(p.allowedPaths) == 0 || !probePathAllowed(path, p.allowedPaths) {
		return nil, fmt.Errorf("probe.path 超出 permissions.fs 声明范围")
	}
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	info, err := os.Stat(path)
	if err != nil {
		return nil, nil
	}
	// 只接受普通文件：FIFO/设备/目录会让读取永久阻塞或产生无界数据。
	if !info.Mode().IsRegular() {
		return nil, fmt.Errorf("probe.path 必须是普通文件")
	}
	if info.Size() > probeMaxReadBytes {
		return nil, fmt.Errorf("probe.path 超过大小上限")
	}

	var obj map[string]any
	switch p.Kind {
	case "json":
	case "jsonl":
	case "sqlite":
	default:
		return nil, fmt.Errorf("未知 probe.kind: %s", p.Kind)
	}
	switch p.Kind {
	case "json":
		obj, err = readProbeJSON(ctx, path)
	case "jsonl":
		obj, err = readProbeJSONL(ctx, path, p.TailBytes)
	case "sqlite":
		obj, err = readProbeSQLite(ctx, path, p.Query)
	}
	if err != nil {
		return nil, err
	}
	if obj == nil {
		return nil, nil
	}
	if err := ctx.Err(); err != nil {
		return nil, err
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

func readProbeJSON(ctx context.Context, path string) (map[string]any, error) {
	f, err := os.Open(path)
	if err != nil {
		return nil, nil
	}
	defer f.Close()
	// Stat 之后再有写入也不能让 os.ReadFile 一次性读进整个文件：
	// 有界读并且只在真正超过上限时拒绝。
	raw, err := io.ReadAll(io.LimitReader(f, probeMaxReadBytes+1))
	if err != nil {
		return nil, nil
	}
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	if len(raw) > probeMaxReadBytes {
		return nil, fmt.Errorf("probe JSON 超过大小上限")
	}
	var obj map[string]any
	if json.Unmarshal(raw, &obj) != nil {
		return nil, nil
	}
	return obj, nil
}

func readProbeJSONL(ctx context.Context, path string, tailBytes int) (map[string]any, error) {
	const defaultTail = 64 << 10
	limit := tailBytes
	if limit <= 0 {
		limit = defaultTail
	}
	if limit > probeMaxReadBytes {
		limit = probeMaxReadBytes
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
	if !info.Mode().IsRegular() {
		return nil, fmt.Errorf("probe.path 必须是普通文件")
	}
	if info.Size() > int64(limit) {
		if _, err := f.Seek(info.Size()-int64(limit), io.SeekStart); err != nil {
			return nil, nil
		}
	}
	scanner := bufio.NewScanner(f)
	scanner.Buffer(make([]byte, 4096), probeMaxRowBytes)
	var last map[string]any
	rows := 0
	// Tail 从字节偏移切入，第一行可能是半条记录；不能把它当作有效状态。
	seeked := info.Size() > int64(limit)
	first := true
	for scanner.Scan() {
		if err := ctx.Err(); err != nil {
			return nil, err
		}
		rows++
		if rows > probeMaxRows {
			break
		}
		line := bytes.TrimSpace(scanner.Bytes())
		if len(line) == 0 {
			first = false
			continue
		}
		if seeked && first {
			first = false
			continue
		}
		first = false
		var obj map[string]any
		if json.Unmarshal(line, &obj) == nil {
			last = obj
		}
	}
	if err := scanner.Err(); err != nil {
		return nil, err
	}
	return last, nil
}

func readProbeSQLite(ctx context.Context, path, query string) (map[string]any, error) {
	query, err := normalizePluginSQLiteQuery(query)
	if err != nil {
		return nil, err
	}
	sqlite, err := exec.LookPath("sqlite3")
	if err != nil {
		return nil, nil
	}
	// 加超时：库被写锁或损坏时 sqlite3 会一直挂住，拖死整个状态轮询。
	ctx, cancel := context.WithTimeout(ctx, probeSQLiteTimeout)
	defer cancel()
	cmd := exec.CommandContext(ctx, sqlite, "-readonly", "-json", path, query)
	stdout, err := cmd.StdoutPipe()
	if err != nil {
		return nil, nil
	}
	if err := cmd.Start(); err != nil {
		return nil, nil
	}
	// 流式有界读取：SELECT * ... LIMIT 1 的单行也可能带超大 BLOB，
	// 必须边读边限，超限立刻杀掉子进程，避免把整个 stdout 缓冲进内存。
	out, err := io.ReadAll(io.LimitReader(stdout, probeMaxReadBytes+1))
	if err != nil {
		_ = cmd.Process.Kill()
		_ = cmd.Wait()
		return nil, nil
	}
	if len(out) > probeMaxReadBytes {
		_ = cmd.Process.Kill()
		_ = cmd.Wait()
		return nil, fmt.Errorf("probe SQLite 输出超过大小上限")
	}
	if err := cmd.Wait(); err != nil || len(bytes.TrimSpace(out)) == 0 {
		return nil, nil
	}
	var rows []map[string]any
	if json.Unmarshal(out, &rows) != nil || len(rows) == 0 {
		return nil, nil
	}
	if len(rows) > probeMaxRows {
		return nil, fmt.Errorf("probe SQLite 行数超过上限")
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
			if n <= 0 {
				return time.Time{}, false
			}
			return probeTimeFromNumber(n), true
		}
	case float64:
		if v <= 0 || math.IsInf(v, 0) || math.IsNaN(v) || v > math.MaxInt64 {
			return time.Time{}, false
		}
		return probeTimeFromNumber(int64(v)), true
	case json.Number:
		n, err := v.Int64()
		if err != nil || n <= 0 {
			return time.Time{}, false
		}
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
