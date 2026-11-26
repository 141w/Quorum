package upstream

import "encoding/json"

// 上游 DTO 与 hub 的 JSON 逐字段对齐。注意 hub 的响应是混合风格：
// /v1/threads 与 SSE 事件用 camelCase（store.ts 的 rowToThread 直接出），
// /v1/quorum/status 用 snake_case——照抄，不做归一。

type Agent struct {
	ID           string   `json:"id"`
	Runtime      string   `json:"runtime"`
	DisplayName  string   `json:"display_name"`
	CWD          string   `json:"cwd"`
	Skills       []string `json:"skills"`
	WakeMode     string   `json:"wake_mode"`
	Role         string   `json:"role"`
	Dispatchable bool     `json:"dispatchable"`
}

type agentsResp struct {
	Agents []Agent `json:"agents"`
}

type Thread struct {
	ID         string `json:"id"`
	FromAgent  string `json:"fromAgent"`
	ToAgent    string `json:"toAgent"`
	Title      string `json:"title"`
	Status     string `json:"status"`
	Hop        int    `json:"hop"`
	TokensUsed int    `json:"tokensUsed"`
	Resolution string `json:"resolution"`
	CreatedAt  string `json:"createdAt"`
	UpdatedAt  string `json:"updatedAt"`
}

type threadsResp struct {
	Threads []Thread `json:"threads"`
}

type GroupMessage struct {
	ID        string `json:"id"`
	From      string `json:"from"`
	Text      string `json:"text"`
	CreatedAt string `json:"createdAt"`
}

type groupResp struct {
	GroupMessages []GroupMessage `json:"group_messages"`
}

type QuorumStatus struct {
	Enabled            bool            `json:"enabled"`
	Mode               string          `json:"mode"`
	AgentID            string          `json:"agent_id"`
	Runtime            *string         `json:"runtime"`
	Running            bool            `json:"running"`
	OpenThreads        int             `json:"open_threads"`
	DispatchesLastHour int             `json:"dispatches_last_hour"`
	ReviewsLastHour    int             `json:"reviews_last_hour"`
	MaxReviewsPerHour  int             `json:"max_reviews_per_hour"`
	LastReviewAt       *string         `json:"last_review_at"`
	LastReview         json.RawMessage `json:"last_review"`
	LastError          *string         `json:"last_error"`
}

type Event struct {
	Seq      int            `json:"seq"`
	Ts       string         `json:"ts"`
	Kind     string         `json:"kind"`
	ThreadID *string        `json:"threadId"`
	AgentID  *string        `json:"agentId"`
	Detail   map[string]any `json:"detail"`
}

type historyResp struct {
	Events []Event `json:"events"`
}

// Snapshot 是某一刻从 hub 拉到的全部事实。
type Snapshot struct {
	Agents  []Agent
	Threads []Thread
	Group   []GroupMessage
	Quorum  QuorumStatus
}
