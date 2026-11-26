package status

// StatusSnapshot 是 quorum-status 对外暴露的完整状态（schema_version = 1）。
// 字段与设计稿 §3.5 一致；AgentStatus.State 为五态：busy/waiting/failed/done/idle。
type StatusSnapshot struct {
	SchemaVersion int             `json:"schema_version"`
	GeneratedAt   string          `json:"generated_at"`
	Listen        string          `json:"listen"`
	Version       string          `json:"version"`
	Hub           HubStatus       `json:"hub"`
	Agents        []AgentStatus   `json:"agents"`
	Attention     []AttentionItem `json:"attention"`
	Stats         StatusStats     `json:"stats"`
}

type HubStatus struct {
	Online             bool    `json:"online"`
	BaseURL            string  `json:"base_url"`
	Home               string  `json:"home"`
	QuorumEnabled      bool    `json:"quorum_enabled"`
	QuorumRunning      bool    `json:"quorum_running"`
	OpenThreads        int     `json:"open_threads"`
	DispatchesLastHour int     `json:"dispatches_last_hour"`
	LastReviewAt       *string `json:"last_review_at"`
	LastError          *string `json:"last_error"`
}

type AgentStatus struct {
	ID              string  `json:"id"`
	DisplayName     string  `json:"display_name"`
	Runtime         string  `json:"runtime"`
	Role            string  `json:"role"`
	WakeMode        string  `json:"wake_mode"`
	State           string  `json:"state"`
	StateSince      string  `json:"state_since"`
	OpenThreads     int     `json:"open_threads"`
	WaitingOnYou    bool    `json:"waiting_on_you"`
	LastThreadTitle *string `json:"last_thread_title"`
	LastEventAgeS   *int    `json:"last_event_age_s"`
}

type AttentionItem struct {
	Kind     string `json:"kind"`
	ThreadID string `json:"thread_id"`
	Title    string `json:"title"`
	From     string `json:"from"`
	To       string `json:"to"`
	AgeS     int    `json:"age_s"`
	Detail   string `json:"detail"`
}

type StatusStats struct {
	Open          int `json:"open"`
	Completed     int `json:"completed"`
	Failed        int `json:"failed"`
	PendingManual int `json:"pending_manual"`
}

// StatusEvent 是 SSE 推送单元。seq 为引擎自有计数空间，与 hub 事件 seq 无关。
type StatusEvent struct {
	Seq      int            `json:"seq"`
	Ts       string         `json:"ts"`
	Kind     string         `json:"kind"`
	AgentID  string         `json:"agent_id,omitempty"`
	ThreadID string         `json:"thread_id,omitempty"`
	Detail   map[string]any `json:"detail"`
}
