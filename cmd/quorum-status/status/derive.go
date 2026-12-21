package status

import (
	"sort"
	"time"

	"quorum-status/upstream"
)

// 五态及优先级（高→低）：busy > failed > waiting > done > idle。
const (
	StateBusy    = "busy"
	StateWaiting = "waiting"
	StateFailed  = "failed"
	StateDone    = "done"
	StateIdle    = "idle"
)

var stateRank = map[string]int{
	StateIdle: 0, StateDone: 1, StateWaiting: 2, StateFailed: 3, StateBusy: 4,
}

// DeriveInput 汇集一帧上游事实与推导参数。Now / DoneWindow 由调用方注入以便测试。
type DeriveInput struct {
	Agents        []upstream.Agent
	Threads       []upstream.Thread
	Quorum        upstream.QuorumStatus
	Now           time.Time
	DoneWindow    time.Duration
	LastEventAt   map[string]time.Time
	ProcessStates map[string]ProcessState
}

func parseTS(s string) (time.Time, bool) {
	if s == "" {
		return time.Time{}, false
	}
	t, err := time.Parse(time.RFC3339, s)
	return t, err == nil
}

func deref(s *string) string {
	if s == nil {
		return ""
	}
	return *s
}

func involves(t upstream.Thread, agentID string) bool {
	return t.FromAgent == agentID || t.ToAgent == agentID
}

func isOpen(status string) bool {
	return status == "submitted" || status == "working"
}

func ageSeconds(now, ts time.Time) int {
	d := now.Sub(ts).Seconds()
	if d < 0 {
		return 0
	}
	return int(d)
}

func bump(best *string, candidate string) {
	if stateRank[candidate] > stateRank[*best] {
		*best = candidate
	}
}

// DeriveAgents 产出每 agent 的状态。判定规则全部锚定 hub 现有事实，
// 依据逐条注释在案；hub 不改则不会漂移。
func DeriveAgents(in DeriveInput) []AgentStatus {
	out := make([]AgentStatus, 0, len(in.Agents))
	// QuorumStatus.AgentID 指向唯一配置的群主；老数据没有该字段时，只有恰好
	// 一个 quorum 角色 agent 才能回退按角色归属，避免把一次巡检误报给所有群主。
	quorumAgentID := in.Quorum.AgentID
	if quorumAgentID == "" {
		count := 0
		for _, a := range in.Agents {
			if a.Role == "quorum" {
				quorumAgentID = a.ID
				count++
			}
		}
		if count != 1 {
			quorumAgentID = ""
		}
	}
	for _, a := range in.Agents {
		st := AgentStatus{
			ID: a.ID, DisplayName: a.DisplayName, Runtime: a.Runtime,
			Role: a.Role, WakeMode: a.WakeMode, State: StateIdle,
		}
		if st.DisplayName == "" {
			st.DisplayName = a.ID
		}
		best := StateIdle
		openCount := 0
		var lastThread *upstream.Thread
		var lastTS time.Time
		for i := range in.Threads {
			t := &in.Threads[i]
			if !involves(*t, a.ID) {
				continue
			}
			if ts, ok := parseTS(t.UpdatedAt); ok && ts.After(lastTS) {
				lastTS = ts
				lastThread = t
			}
			if isOpen(t.Status) {
				openCount++
			}
			switch {
			case t.Status == "working" && !(t.ToAgent == a.ID && a.WakeMode == "manual"):
				// busy：会诊进行中。router 在唤醒前同步置 working（src/router.ts:143/149），
				// 失败/完成都在发 consult.finished 前落库（:158/179-184），线程态即会诊态。
				bump(&best, StateBusy)
			case t.Status == "failed":
				// 24h 内的失败才算数，防陈年失败长红。
				if ts, ok := parseTS(t.UpdatedAt); ok && in.Now.Sub(ts) <= 24*time.Hour {
					bump(&best, StateFailed)
				}
			}
			if isOpen(t.Status) && t.ToAgent == a.ID && a.WakeMode == "manual" {
				// waiting：manual 成员的未答线程。
				// 等价性依据：router.reply 原子地插 answer 并关线程（src/router.ts:213-225），
				// 故 open + manual ⇔ 尚未人工回复，无需再拉消息判 last_message.type
				// （设计稿 §3.4 的 last_message 检查在此化简，行为等价）。
				bump(&best, StateWaiting)
				st.WaitingOnYou = true
			}
			if t.Status == "completed" && in.DoneWindow > 0 {
				// done：窗口内刚完成的线程，瞬时态。
				if ts, ok := parseTS(t.UpdatedAt); ok && in.Now.Sub(ts) <= in.DoneWindow {
					bump(&best, StateDone)
				}
			}
		}
		// 群主特判：巡检不建线程也不发 consult 事件，只有 status().running 可见
		// （src/quorum.ts:268-311 直接调 waker.run）。
		if a.ID == quorumAgentID && in.Quorum.Running {
			bump(&best, StateBusy)
		}
		// 群主 stale error 防护：last_error 非空且 last_review_at 在 1h 内；
		// 更早的失败不再重复红（hub 只在下次成功巡检时清 last_error，src/quorum.ts:358）。
		if a.ID == quorumAgentID && deref(in.Quorum.LastError) != "" {
			if ts, ok := parseTS(deref(in.Quorum.LastReviewAt)); ok && in.Now.Sub(ts) <= time.Hour {
				bump(&best, StateFailed)
			}
		}
		// CLI 进程自己写的实时状态优先于线程推导：用户在终端里直接对话时
		// 没有 consult 线程，只有 ~/.claude/sessions/<pid>.json 的 status 能反映出来。
		if ps, ok := in.ProcessStates[a.ID]; ok {
			switch ps.State {
			case StateBusy:
				bump(&best, StateBusy)
			case StateWaiting:
				bump(&best, StateWaiting)
				st.WaitingOnYou = true
			}
		}
		st.State = best
		st.OpenThreads = openCount
		if lastThread != nil {
			title := lastThread.Title
			st.LastThreadTitle = &title
		}
		if ts, ok := in.LastEventAt[a.ID]; ok {
			age := ageSeconds(in.Now, ts)
			st.LastEventAgeS = &age
		}
		out = append(out, st)
	}
	return out
}

// DeriveAttention 产出「在等你」队列，按 age 倒序。
func DeriveAttention(in DeriveInput) []AttentionItem {
	wake := map[string]string{}
	for _, a := range in.Agents {
		wake[a.ID] = a.WakeMode
	}
	items := make([]AttentionItem, 0, 4)
	for i := range in.Threads {
		t := &in.Threads[i]
		ts, okTS := parseTS(t.UpdatedAt)
		if !okTS {
			// UpdatedAt 缺失或畸形时回落到 CreatedAt：不能拿零值时间算 age——
			// 那会得到约 292 年，把这条挤到所有真正陈旧的项前面。
			ts, okTS = parseTS(t.CreatedAt)
		}
		if isOpen(t.Status) && wake[t.ToAgent] == "manual" && okTS {
			items = append(items, AttentionItem{
				Kind: "pending_manual", ThreadID: t.ID, Title: t.Title,
				From: t.FromAgent, To: t.ToAgent,
				AgeS:   ageSeconds(in.Now, ts),
				Detail: "manual 成员待人工回复",
			})
		}
		if t.Status == "failed" && okTS && in.Now.Sub(ts) <= 24*time.Hour {
			detail := t.Resolution
			if detail == "" {
				detail = "线程失败"
			}
			items = append(items, AttentionItem{
				Kind: "failed_thread", ThreadID: t.ID, Title: t.Title,
				From: t.FromAgent, To: t.ToAgent,
				AgeS:   ageSeconds(in.Now, ts),
				Detail: detail,
			})
		}
	}
	if deref(in.Quorum.LastError) != "" {
		if ts, ok := parseTS(deref(in.Quorum.LastReviewAt)); ok && in.Now.Sub(ts) <= time.Hour {
			items = append(items, AttentionItem{
				Kind: "quorum_error", Detail: deref(in.Quorum.LastError),
				AgeS: ageSeconds(in.Now, ts),
			})
		}
	}
	sort.SliceStable(items, func(i, j int) bool { return items[i].AgeS > items[j].AgeS })
	return items
}

// DeriveStats 计数口径对齐 buildSnapshot（src/quorum.ts:481-487）。
func DeriveStats(in DeriveInput) StatusStats {
	wake := map[string]string{}
	for _, a := range in.Agents {
		wake[a.ID] = a.WakeMode
	}
	var s StatusStats
	for _, t := range in.Threads {
		switch {
		case isOpen(t.Status):
			s.Open++
			if wake[t.ToAgent] == "manual" {
				s.PendingManual++
			}
		case t.Status == "completed":
			s.Completed++
		case t.Status == "failed":
			s.Failed++
		}
	}
	return s
}
