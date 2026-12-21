package status

import (
	"context"
	"encoding/json"
	"os"
	"os/exec"
	"path/filepath"
	"time"
)

const opencodeBusyTTL = 10 * time.Minute

// readOpenCodeRegistry 读取 OpenCode 的 SQLite 会话库，判断是否有 assistant 消息还没完成。
// OpenCode 1/2 的表名不同（message / session_message），两者 data 列都是 JSON。
//
// 只读打开，不写库；sqlite3 是 macOS 自带命令，缺失时静默跳过。
func readOpenCodeRegistry(now time.Time) (ProcessState, bool) {
	dataHome := os.Getenv("XDG_DATA_HOME")
	if dataHome == "" {
		home, err := os.UserHomeDir()
		if err != nil {
			return ProcessState{}, false
		}
		dataHome = filepath.Join(home, ".local", "share")
	}
	db := filepath.Join(dataHome, "opencode", "opencode.db")
	if _, err := os.Stat(db); err != nil {
		return ProcessState{}, false
	}
	sqlite, err := exec.LookPath("sqlite3")
	if err != nil {
		return ProcessState{}, false
	}
	for _, table := range []string{"message", "session_message"} {
		rows, ok := opencodeRows(sqlite, db, table)
		if !ok || len(rows) == 0 {
			continue
		}
		// 未完成的 turn 优先：一条刚完成的短会话不能遮住另一条仍在跑的长会话。
		for _, row := range rows {
			if _, done := opencodeCompletedAt(row); done {
				continue
			}
			created := timeFromMillis(row.Created)
			if created.IsZero() || now.Sub(created) > opencodeBusyTTL {
				continue
			}
			return ProcessState{State: StateBusy, Since: created}, true
		}
		for _, row := range rows {
			if completed, done := opencodeCompletedAt(row); done {
				return ProcessState{State: StateIdle, Since: completed}, true
			}
		}
	}
	return ProcessState{}, false
}

type opencodeRow struct {
	Role      string   `json:"role"`
	Created   float64  `json:"created"`
	Completed *float64 `json:"completed"`
	Finish    string   `json:"finish"`
}

func opencodeCompletedAt(row opencodeRow) (time.Time, bool) {
	if row.Completed == nil || *row.Completed <= 0 {
		return time.Time{}, false
	}
	return timeFromMillis(*row.Completed), true
}

func opencodeRows(sqlite, db, table string) ([]opencodeRow, bool) {
	// 未完成的 assistant 消息排在前面，再按创建时间倒序；LIMIT 只用于防大结果集。
	query := "SELECT json_extract(data,'$.role') AS role, " +
		"json_extract(data,'$.time.created') AS created, " +
		"json_extract(data,'$.time.completed') AS completed, " +
		"json_extract(data,'$.finish') AS finish " +
		"FROM " + table + " WHERE json_valid(data) " +
		"AND json_extract(data,'$.role')='assistant' " +
		"ORDER BY (json_extract(data,'$.time.completed') IS NULL OR json_extract(data,'$.time.completed') = 0) DESC, created DESC LIMIT 100;"
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
	defer cancel()
	out, err := exec.CommandContext(ctx, sqlite, "-readonly", "-json", db, query).Output()
	if err != nil || len(out) == 0 {
		return nil, false
	}
	var rows []opencodeRow
	if json.Unmarshal(out, &rows) != nil {
		return nil, false
	}
	return rows, true
}

func timeFromMillis(ms float64) time.Time {
	if ms <= 0 {
		return time.Time{}
	}
	return time.UnixMilli(int64(ms))
}
