package status

import (
	"sort"
	"sync"
	"time"

	"quorum-status/upstream"
)

// Meta 是随每帧 Apply 带入的服务元信息。
type Meta struct {
	Version    string
	Listen     string
	Home       string
	BaseURL    string
	DoneWindow time.Duration
}

type agentPrev struct {
	state string
	since time.Time
}

const workingThreadTTL = 10 * time.Minute

// Engine 持有当前状态、订阅者与 diff 所需的上一帧记忆。
type Engine struct {
	mu          sync.RWMutex
	snap        StatusSnapshot
	ready       bool
	seq         int
	agents      map[string]agentPrev
	attn        map[string]bool
	lastEvt     map[string]time.Time
	hubOnline   bool
	subs        map[chan StatusEvent]struct{}
	lastRev     time.Time
	proc        *ProcessRegistry
	plugins     *PluginHost
	procMu      sync.Mutex
	procRunning bool

	// 缓存上一帧上游事实：CLI 进程状态变化时不必重新拉 hub，
	// 直接复用这些输入重跑推导即可。
	lastUpstream upstream.Snapshot
	lastMeta     Meta
	lastOnline   bool
}

func NewEngine() *Engine {
	return &Engine{
		agents:  map[string]agentPrev{},
		attn:    map[string]bool{},
		lastEvt: map[string]time.Time{},
		subs:    map[chan StatusEvent]struct{}{},
		proc:    NewProcessRegistry(),
	}
}

// AttachPlugins 接入外部 sidecar 插件宿主；必须在 Start 前调用。
func (e *Engine) AttachPlugins(host *PluginHost) {
	e.mu.Lock()
	e.plugins = host
	e.mu.Unlock()
}

// NoteEvent 记录每个 agent 最近一条 hub 事件的时间（LastEventAgeS 用）。
func (e *Engine) NoteEvent(ev upstream.Event) {
	if ev.AgentID == nil || *ev.AgentID == "" {
		return
	}
	ts, ok := parseTS(ev.Ts)
	if !ok {
		ts = time.Now()
	}
	e.mu.Lock()
	if cur, exists := e.lastEvt[*ev.AgentID]; !exists || ts.After(cur) {
		e.lastEvt[*ev.AgentID] = ts
	}
	e.mu.Unlock()
}

// Apply 用一帧上游事实重算状态，diff 出状态迁移 / 注意力变化 / hub 可达性并发布。
func (e *Engine) Apply(snap upstream.Snapshot, hubOnline bool, meta Meta, now time.Time) StatusSnapshot {
	wanted := map[string]bool{}
	agentsByRuntime := map[string][]PluginAgent{}
	for _, a := range snap.Agents {
		if a.Runtime != "" {
			wanted[a.Runtime] = true
			agentsByRuntime[a.Runtime] = append(agentsByRuntime[a.Runtime], PluginAgent{ID: a.ID, CWD: a.CWD})
		}
	}
	e.scheduleProcessRefresh(now, wanted)
	if e.plugins != nil {
		e.plugins.SetActiveRuntimes(wanted, agentsByRuntime)
	}
	states := e.proc.Snapshot()
	if e.plugins != nil {
		for runtimeID, state := range e.plugins.Snapshot() {
			if _, builtin := states[runtimeID]; builtin && !e.plugins.Overrides(runtimeID) {
				continue
			}
			states[runtimeID] = state
		}
	}
	states = attributeProcessStates(snap.Agents, states)
	e.mu.Lock()
	in := DeriveInput{
		Agents: snap.Agents, Threads: boundWorkingThreads(snap.Threads, now), Quorum: snap.Quorum,
		Now: now, DoneWindow: meta.DoneWindow, LastEventAt: e.lastEvt,
		ProcessStates: states,
	}
	agents := DeriveAgents(in)
	attention := DeriveAttention(in)
	stats := DeriveStats(in)

	events := make([]StatusEvent, 0, 4)
	emit := func(kind, agentID, threadID string, detail map[string]any) {
		e.seq++
		events = append(events, StatusEvent{
			Seq: e.seq, Ts: now.UTC().Format(time.RFC3339Nano),
			Kind: kind, AgentID: agentID, ThreadID: threadID, Detail: detail,
		})
	}

	nextAgents := map[string]agentPrev{}
	for _, a := range agents {
		prev, ok := e.agents[a.ID]
		since := now
		if ok && prev.state == a.State {
			since = prev.since
		}
		nextAgents[a.ID] = agentPrev{state: a.State, since: since}
		if !ok && e.ready {
			emit("agent.added", a.ID, "", map[string]any{
				"runtime":      a.Runtime,
				"display_name": a.DisplayName,
				"state":        a.State,
			})
		} else if ok && prev.state != a.State {
			emit("agent.state_changed", a.ID, "", map[string]any{"from": prev.state, "to": a.State})
		}
	}
	if e.ready && !hubOnline {
		// 上游暂时不可达：保留上一帧的 Agent 记忆，断线期间不判移除，
		// 恢复后仍按同一 ID 对比状态并发出 agent.state_changed。
		for id, prev := range e.agents {
			if _, exists := nextAgents[id]; !exists {
				nextAgents[id] = prev
			}
		}
	}
	if e.ready && hubOnline {
		removedIDs := make([]string, 0)
		for id := range e.agents {
			if _, exists := nextAgents[id]; !exists {
				removedIDs = append(removedIDs, id)
			}
		}
		sort.Strings(removedIDs)
		for _, id := range removedIDs {
			emit("agent.removed", id, "", map[string]any{"last_state": e.agents[id].state})
		}
	}

	nextAttn := map[string]bool{}
	for _, item := range attention {
		key := item.Kind + "|" + item.ThreadID + "|" + item.Title
		nextAttn[key] = true
		if !e.attn[key] {
			emit("attention.added", item.To, item.ThreadID, map[string]any{"item": item})
		}
	}
	for key := range e.attn {
		if !nextAttn[key] {
			emit("attention.cleared", "", "", map[string]any{"key": key})
		}
	}

	if e.hubOnline != hubOnline {
		if hubOnline {
			emit("hub.online", "", "", map[string]any{"base_url": meta.BaseURL})
		} else {
			emit("hub.offline", "", "", map[string]any{})
		}
	}
	e.hubOnline = hubOnline
	e.agents = nextAgents
	e.attn = nextAttn

	out := StatusSnapshot{
		SchemaVersion: 1,
		GeneratedAt:   now.UTC().Format(time.RFC3339Nano),
		Listen:        meta.Listen,
		Version:       meta.Version,
		Hub: HubStatus{
			Online:             hubOnline,
			BaseURL:            meta.BaseURL,
			Home:               meta.Home,
			QuorumEnabled:      snap.Quorum.Enabled,
			QuorumRunning:      snap.Quorum.Running,
			OpenThreads:        snap.Quorum.OpenThreads,
			DispatchesLastHour: snap.Quorum.DispatchesLastHour,
			LastReviewAt:       snap.Quorum.LastReviewAt,
			LastError:          snap.Quorum.LastError,
		},
		Agents:    agents,
		Attention: attention,
		Stats:     stats,
	}
	for i := range out.Agents {
		if prev, ok := nextAgents[out.Agents[i].ID]; ok {
			out.Agents[i].StateSince = prev.since.UTC().Format(time.RFC3339Nano)
		}
	}
	e.snap = out
	e.lastUpstream = snap
	e.lastMeta = meta
	e.lastOnline = hubOnline
	e.ready = true
	if now.Sub(e.lastRev) >= time.Second {
		e.lastRev = now
		emit("snapshot.rev", "", "", map[string]any{"revision": e.seq})
	}

	subs := make([]chan StatusEvent, 0, len(e.subs))
	for ch := range e.subs {
		subs = append(subs, ch)
	}
	e.mu.Unlock()

	for _, ev := range events {
		for _, ch := range subs {
			select {
			case ch <- ev:
			default: // 慢消费者丢弃，不阻塞推导
			}
		}
	}
	return out
}

// attributeProcessStates 把 runtime/plugin 维度的观测映射到具体 agent。
// 多个 agent 共用同一 runtime 时，只有 ID 与观测键一致者才采信，避免把
// 一个 CLI 会话的 busy/waiting 复制给所有同 runtime 的无关 agent。
func attributeProcessStates(agents []upstream.Agent, byKey map[string]ProcessState) map[string]ProcessState {
	out := make(map[string]ProcessState, len(byKey))
	for key, state := range byKey {
		var candidates []upstream.Agent
		for _, a := range agents {
			if a.Runtime == key {
				candidates = append(candidates, a)
			}
		}
		if len(candidates) == 1 {
			out[candidates[0].ID] = state
			continue
		}
		for _, a := range agents {
			if a.ID == key {
				out[a.ID] = state
				break
			}
		}
	}
	return out
}

func boundWorkingThreads(threads []upstream.Thread, now time.Time) []upstream.Thread {
	bounded := make([]upstream.Thread, 0, len(threads))
	for _, thread := range threads {
		if thread.Status == "working" {
			updated, ok := parseTS(thread.UpdatedAt)
			// 无有效更新时间或超过 router 的最大 consult timeout，不再推断 busy。
			if !ok || now.Sub(updated) > workingThreadTTL {
				continue
			}
		}
		bounded = append(bounded, thread)
	}
	return bounded
}

func (e *Engine) scheduleProcessRefresh(now time.Time, wanted map[string]bool) {
	e.procMu.Lock()
	if e.procRunning {
		e.procMu.Unlock()
		return
	}
	e.procRunning = true
	runtimes := make(map[string]bool, len(wanted))
	for id, enabled := range wanted {
		runtimes[id] = enabled
	}
	e.procMu.Unlock()
	go func() {
		defer func() {
			e.procMu.Lock()
			e.procRunning = false
			e.procMu.Unlock()
		}()
		e.proc.Refresh(now, runtimes)
	}()
}

// RefreshProcesses 只用缓存的 hub 事实重跑推导，让 CLI 进程状态变化
// 不必等下一次 hub 拉取就能反映到快照。
func (e *Engine) RefreshProcesses(now time.Time) {
	e.mu.RLock()
	if !e.ready {
		e.mu.RUnlock()
		return
	}
	snap := e.lastUpstream
	meta := e.lastMeta
	online := e.lastOnline
	e.mu.RUnlock()
	e.Apply(snap, online, meta, now)
}

// SetHubOnline 用缓存事实重算离线帧，避免后续进程刷新把 hub 错误恢复为在线。
func (e *Engine) SetHubOnline(online bool) {
	e.mu.Lock()
	if !e.ready {
		e.hubOnline = online
		e.lastOnline = online
		e.snap.Hub.Online = online
		e.mu.Unlock()
		return
	}
	snap, meta := e.lastUpstream, e.lastMeta
	e.mu.Unlock()
	e.Apply(snap, online, meta, time.Now())
}

// Ready 在首次 Apply 落库后为 true——壳必须等它再拉快照，
// 否则会拿到零值快照（空 agent 列表、hub 离线）。
func (e *Engine) Ready() bool {
	e.mu.RLock()
	defer e.mu.RUnlock()
	return e.ready
}

func (e *Engine) Snapshot() StatusSnapshot {
	e.mu.RLock()
	defer e.mu.RUnlock()
	return e.snap
}

func (e *Engine) Subscribe() chan StatusEvent {
	ch := make(chan StatusEvent, 64)
	e.mu.Lock()
	e.subs[ch] = struct{}{}
	e.mu.Unlock()
	return ch
}

func (e *Engine) Unsubscribe(ch chan StatusEvent) {
	e.mu.Lock()
	delete(e.subs, ch)
	e.mu.Unlock()
}
