package status

import (
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"syscall"
	"time"
)

// ProcessRegistry 读取 CLI Agent 自己写的会话状态文件。
//
// 参考 agent-hud-open 的做法：不看线程记录，而是读进程注册表
// （Claude Code 的 ~/.claude/sessions/<pid>.json），那里有 status
// （busy / waiting / idle）和 pid。进程还在跑就采信它写的状态。
//
// 这样用户在终端里直接对话时，HUD 也能显示「进行中」，而不是一直空闲。
type ProcessRegistry struct {
	mu     sync.RWMutex
	last   map[string]ProcessState
	lastOK map[string]time.Time
	at     time.Time
}

const registryStaleTTL = 30 * time.Second

// ProcessState 是一个 runtime 的实时状态。
type ProcessState struct {
	State string
	Pid   int
	Since time.Time
}

// NewProcessRegistry 构造注册表读取器。
func NewProcessRegistry() *ProcessRegistry {
	return &ProcessRegistry{last: map[string]ProcessState{}, lastOK: map[string]time.Time{}}
}

type claudeSessionFile struct {
	Pid       int    `json:"pid"`
	Status    string `json:"status"`
	Kind      string `json:"kind"`
	UpdatedAt int64  `json:"statusUpdatedAt"`
	PidDomain string `json:"pidDomain"`
}

// Snapshot 返回最近一次成功读取的 runtime 状态（runtime → state）。
func (r *ProcessRegistry) Snapshot() map[string]ProcessState {
	r.mu.RLock()
	defer r.mu.RUnlock()
	out := make(map[string]ProcessState, len(r.last))
	for k, v := range r.last {
		out[k] = v
	}
	return out
}

// Refresh 重新扫描各 CLI 的注册表。失败时保留上一次结果，不清空。
func (r *ProcessRegistry) Refresh(now time.Time, runtimes map[string]bool) {
	r.mu.RLock()
	previous := make(map[string]ProcessState, len(r.last))
	for id, state := range r.last {
		previous[id] = state
	}
	previousOK := make(map[string]time.Time, len(r.lastOK))
	for id, at := range r.lastOK {
		previousOK[id] = at
	}
	previousAt := r.at
	r.mu.RUnlock()
	next := map[string]ProcessState{}
	lastOK := map[string]time.Time{}
	// freshTTL 由状态来源决定：OpenCode 的 Since 是 assistant 消息创建时间，
	// 未完成 turn 允许活跃 10 分钟，不能套用 30s 的心跳新鲜度判定。
	read := func(id string, state ProcessState, ok bool, freshTTL time.Duration) {
		if ok {
			// 状态文件里的时间戳才是新鲜度依据；用扫描时间刷新 lastOK 会让
			// 几天前的 busy 文件一直被当成刚观测到，HUD 永久停留在进行中。
			if state.State == StateIdle || state.Since.IsZero() || now.Sub(state.Since) <= freshTTL {
				next[id] = state
				if state.Since.IsZero() {
					lastOK[id] = now
				} else {
					lastOK[id] = state.Since
				}
				return
			}
			ok = false
		}
		if state, exists := previous[id]; exists {
			at, seen := previousOK[id]
			if !seen {
				at = previousAt
			}
			if !at.IsZero() && now.Sub(at) <= registryStaleTTL {
				next[id] = state
				lastOK[id] = at
			}
		}
	}
	// 只为当前注册的 runtime 扫描，避免每 2s 都去打开无关的数据库/日志。
	// Claude Code：~/.claude/sessions/<pid>.json
	if runtimes["claude"] {
		state, ok := readClaudeRegistry(now)
		read("claude", state, ok, registryStaleTTL)
	}
	// Codex：~/.codex/sessions/**/rollout-*.jsonl 的 turn 事件
	if runtimes["codex"] {
		state, ok := readCodexRegistry(now)
		read("codex", state, ok, registryStaleTTL)
	}
	// OpenCode：~/.local/share/opencode/opencode.db 的最近 assistant 消息
	if runtimes["opencode"] {
		state, ok := readOpenCodeRegistry(now)
		read("opencode", state, ok, opencodeBusyTTL)
	}
	r.mu.Lock()
	r.last = next
	r.lastOK = lastOK
	r.at = now
	r.mu.Unlock()
}

// pidRunning 判断进程是否还活着（signal 0 只探测，不投递）。
func pidRunning(pid int) bool {
	process, err := os.FindProcess(pid)
	if err != nil {
		return false
	}
	return process.Signal(syscall.Signal(0)) == nil
}

func readClaudeRegistry(now time.Time) (ProcessState, bool) {
	home, err := os.UserHomeDir()
	if err != nil {
		return ProcessState{}, false
	}
	dir := filepath.Join(home, ".claude", "sessions")
	entries, err := os.ReadDir(dir)
	if err != nil {
		return ProcessState{}, false
	}
	best := ProcessState{}
	found := false
	for _, entry := range entries {
		name := entry.Name()
		if entry.IsDir() || !strings.HasSuffix(name, ".json") {
			continue
		}
		raw, err := os.ReadFile(filepath.Join(dir, name))
		if err != nil {
			continue
		}
		var file claudeSessionFile
		if json.Unmarshal(raw, &file) != nil {
			continue
		}
		if file.Kind != "" && file.Kind != "interactive" {
			continue
		}
		if file.Pid <= 0 || !pidRunning(file.Pid) {
			continue
		}
		state := normalizeProcessState(file.Status)
		if state == "" {
			continue
		}
		since := now
		if file.UpdatedAt > 0 {
			since = time.UnixMilli(file.UpdatedAt)
		}
		// 多个会话并存时取优先级最高、时间最新的那个。
		if !found || stateRank[state] > stateRank[best.State] || (stateRank[state] == stateRank[best.State] && since.After(best.Since)) {
			best = ProcessState{State: state, Pid: file.Pid, Since: since}
			found = true
		}
	}
	return best, found
}

func normalizeProcessState(raw string) string {
	switch strings.ToLower(strings.TrimSpace(raw)) {
	case "busy", "running", "working":
		return StateBusy
	case "waiting", "blocked", "needs_input":
		return StateWaiting
	case "idle", "done":
		return StateIdle
	default:
		return ""
	}
}
