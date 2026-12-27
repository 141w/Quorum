package status

import (
	"testing"
	"time"

	"quorum-status/upstream"
)

func iso(offset time.Duration) string {
	return time.Now().Add(offset).UTC().Format(time.RFC3339)
}

func ag(id, role, wake string) upstream.Agent {
	return upstream.Agent{ID: id, Runtime: "generic", DisplayName: id, WakeMode: wake, Role: role}
}

func th(id, from, to, status string, updatedOffset time.Duration) upstream.Thread {
	return upstream.Thread{
		ID: id, FromAgent: from, ToAgent: to, Title: "T-" + id,
		Status: status, UpdatedAt: iso(updatedOffset),
	}
}

func baseInput() DeriveInput {
	return DeriveInput{
		Agents: []upstream.Agent{
			ag("codex", "member", "consult"),
			ag("human", "human", "manual"),
			ag("quorum", "quorum", "consult"),
		},
		Now:        time.Now(),
		DoneWindow: 10 * time.Minute,
	}
}

func stateOf(agents []AgentStatus, id string) string {
	for _, a := range agents {
		if a.ID == id {
			return a.State
		}
	}
	return "<missing>"
}

func TestWorkingThreadIsBusy(t *testing.T) {
	in := baseInput()
	in.Threads = []upstream.Thread{th("t1", "human", "codex", "working", -time.Minute)}
	if got := stateOf(DeriveAgents(in), "codex"); got != StateBusy {
		t.Fatalf("working 线程应推导为 busy，得到 %s", got)
	}
}

func TestQuorumRunningIsBusy(t *testing.T) {
	// 群主巡检不建线程也不发 consult 事件，只能靠 status().running（src/quorum.ts:268-311）
	in := baseInput()
	in.Quorum = upstream.QuorumStatus{Running: true}
	if got := stateOf(DeriveAgents(in), "quorum"); got != StateBusy {
		t.Fatalf("quorum running 应推导为 busy，得到 %s", got)
	}
	in.Quorum = upstream.QuorumStatus{Running: false}
	if got := stateOf(DeriveAgents(in), "quorum"); got != StateIdle {
		t.Fatalf("quorum 空闲应为 idle，得到 %s", got)
	}
}

func TestManualOpenThreadIsWaiting(t *testing.T) {
	in := baseInput()
	in.Threads = []upstream.Thread{th("t1", "codex", "human", "submitted", -2*time.Minute)}
	agents := DeriveAgents(in)
	if got := stateOf(agents, "human"); got != StateWaiting {
		t.Fatalf("manual 成员 open 线程应推导为 waiting，得到 %s", got)
	}
	for _, a := range agents {
		if a.ID == "human" && !a.WaitingOnYou {
			t.Fatal("human 应标记 WaitingOnYou")
		}
	}
}

func TestFailedWindow(t *testing.T) {
	in := baseInput()
	in.Threads = []upstream.Thread{th("t1", "codex", "human", "failed", -time.Hour)}
	if got := stateOf(DeriveAgents(in), "codex"); got != StateFailed {
		t.Fatalf("1h 内的 failed 应为 failed，得到 %s", got)
	}
	in.Threads = []upstream.Thread{th("t2", "codex", "human", "failed", -48*time.Hour)}
	if got := stateOf(DeriveAgents(in), "codex"); got != StateIdle {
		t.Fatalf("48h 前的 failed 应为 idle，得到 %s", got)
	}
}

func TestDoneWindow(t *testing.T) {
	in := baseInput()
	in.Threads = []upstream.Thread{th("t1", "codex", "human", "completed", -3*time.Minute)}
	if got := stateOf(DeriveAgents(in), "codex"); got != StateDone {
		t.Fatalf("窗口内 completed 应为 done，得到 %s", got)
	}
	in.Threads = []upstream.Thread{th("t2", "codex", "human", "completed", -30*time.Minute)}
	if got := stateOf(DeriveAgents(in), "codex"); got != StateIdle {
		t.Fatalf("窗口外 completed 应为 idle，得到 %s", got)
	}
}

func TestQuorumErrorStaleness(t *testing.T) {
	in := baseInput()
	recent := iso(-10 * time.Minute)
	stale := iso(-3 * time.Hour)
	in.Quorum = upstream.QuorumStatus{LastError: strptr("boom"), LastReviewAt: &recent}
	if got := stateOf(DeriveAgents(in), "quorum"); got != StateFailed {
		t.Fatalf("1h 内的 last_error 应为 failed，得到 %s", got)
	}
	in.Quorum = upstream.QuorumStatus{LastError: strptr("boom"), LastReviewAt: &stale}
	if got := stateOf(DeriveAgents(in), "quorum"); got != StateIdle {
		t.Fatalf("3h 前的 last_error 应为 idle（stale 防护），得到 %s", got)
	}
}

func strptr(s string) *string { return &s }

func TestBusyBeatsFailedAndWaiting(t *testing.T) {
	in := baseInput()
	in.Threads = []upstream.Thread{
		th("t1", "codex", "human", "failed", -time.Minute),
		th("t2", "codex", "human", "submitted", -time.Minute),
		th("t3", "codex", "human", "working", -time.Minute),
	}
	if got := stateOf(DeriveAgents(in), "codex"); got != StateBusy {
		t.Fatalf("优先级 busy > failed > waiting，得到 %s", got)
	}
}

func TestAttentionOrderingAndKinds(t *testing.T) {
	in := baseInput()
	in.Threads = []upstream.Thread{
		th("t1", "codex", "human", "submitted", -30*time.Second),
		th("t2", "codex", "human", "failed", -5*time.Minute),
	}
	recent := iso(-2 * time.Minute)
	in.Quorum = upstream.QuorumStatus{LastError: strptr("巡检失败"), LastReviewAt: &recent}
	items := DeriveAttention(in)
	if len(items) != 3 {
		t.Fatalf("应产出 3 条 attention，得到 %d：%+v", len(items), items)
	}
	// 按 age 倒序：failed(5min) > quorum_error(2min) > pending_manual(30s)
	wantKinds := []string{"failed_thread", "quorum_error", "pending_manual"}
	for i, want := range wantKinds {
		if items[i].Kind != want {
			t.Fatalf("第 %d 条应为 %s，得到 %s", i, want, items[i].Kind)
		}
	}
}

func TestStats(t *testing.T) {
	in := baseInput()
	in.Threads = []upstream.Thread{
		th("t1", "codex", "human", "submitted", -time.Minute),
		th("t2", "codex", "codex", "working", -time.Minute),
		th("t3", "codex", "human", "completed", -time.Minute),
		th("t4", "codex", "human", "failed", -time.Minute),
	}
	s := DeriveStats(in)
	if s.Open != 2 || s.Completed != 1 || s.Failed != 1 || s.PendingManual != 1 {
		t.Fatalf("stats 不符：%+v", s)
	}
}

func TestEngineDiffAndEvents(t *testing.T) {
	e := NewEngine()
	meta := Meta{Version: "test", Listen: "127.0.0.1:0", DoneWindow: 10 * time.Minute}
	snap := upstream.Snapshot{
		Agents:  []upstream.Agent{ag("codex", "member", "consult")},
		Threads: []upstream.Thread{th("t1", "human", "codex", "working", -time.Minute)},
	}
	ch := e.Subscribe()
	defer e.Unsubscribe(ch)

	out := e.Apply(snap, true, meta, time.Now())
	if out.SchemaVersion != 1 || len(out.Agents) != 1 || out.Agents[0].State != StateBusy {
		t.Fatalf("快照内容不符：%+v", out)
	}
	select {
	case ev := <-ch:
		if ev.Kind != "hub.online" {
			t.Fatalf("首个事件应为 hub.online，得到 %s", ev.Kind)
		}
	case <-time.After(time.Second):
		t.Fatal("未收到 hub.online 事件")
	}

	// 第二帧：线程完成 → done，应发 agent.state_changed
	snap.Threads = []upstream.Thread{th("t1", "human", "codex", "completed", -time.Second)}
	out2 := e.Apply(snap, true, meta, time.Now().Add(2*time.Second))
	if out2.Agents[0].State != StateDone {
		t.Fatalf("第二帧应为 done，得到 %s", out2.Agents[0].State)
	}
	var sawChange bool
	for {
		select {
		case ev := <-ch:
			if ev.Kind == "agent.state_changed" && ev.AgentID == "codex" {
				sawChange = true
			}
			continue
		default:
		}
		break
	}
	if !sawChange {
		t.Fatal("未收到 agent.state_changed 事件")
	}

	// 第三帧：新增 claude → 应发 agent.added
	snap.Agents = append(snap.Agents, ag("claude", "member", "consult"))
	e.Apply(snap, true, meta, time.Now().Add(4*time.Second))
	var sawAdded bool
	for {
		select {
		case ev := <-ch:
			if ev.Kind == "agent.added" && ev.AgentID == "claude" {
				sawAdded = true
			}
			continue
		default:
		}
		break
	}
	if !sawAdded {
		t.Fatal("未收到 agent.added 事件")
	}

	// 第四帧：移除 codex → 应发 agent.removed
	snap.Agents = []upstream.Agent{ag("claude", "member", "consult")}
	e.Apply(snap, true, meta, time.Now().Add(6*time.Second))
	var sawRemoved bool
	for {
		select {
		case ev := <-ch:
			if ev.Kind == "agent.removed" && ev.AgentID == "codex" {
				sawRemoved = true
			}
			continue
		default:
		}
		break
	}
	if !sawRemoved {
		t.Fatal("未收到 agent.removed 事件")
	}
}
