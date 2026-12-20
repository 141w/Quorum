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

// readOpenCodeRegistry 读取 OpenCode 的 SQLite 会话库，判断最近一条 assistant
// 消息是否还没完成。OpenCode 1/2 的表名不同（message / session_message），
// 两者 data 列都是 JSON。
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
		if !ok {
			continue
		}
		if len(rows) == 0 {
			return ProcessState{}, false
		}
		latest := rows[0]
		if latest.Completed != nil && *latest.Completed > 0 {
			return ProcessState{State: StateIdle, Since: timeFromMillis(latest.Created)}, true
		}
		if latest.Role == "assistant" {
			if now.Sub(timeFromMillis(latest.Created)) > opencodeBusyTTL {
				return ProcessState{}, false
			}
			return ProcessState{State: StateBusy, Since: timeFromMillis(latest.Created)}, true
		}
		return ProcessState{}, false
	}
	return ProcessState{}, false
}

type opencodeRow struct {
	Role      string   `json:"role"`
	Created   float64  `json:"created"`
	Completed *float64 `json:"completed"`
	Finish    string   `json:"finish"`
}

func opencodeRows(sqlite, db, table string) ([]opencodeRow, bool) {
	query := "SELECT json_extract(data,'$.role') AS role, " +
		"json_extract(data,'$.time.created') AS created, " +
		"json_extract(data,'$.time.completed') AS completed, " +
		"json_extract(data,'$.finish') AS finish " +
		"FROM " + table + " WHERE json_valid(data) " +
		"AND json_extract(data,'$.role')='assistant' " +
		"ORDER BY created DESC LIMIT 5;"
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
