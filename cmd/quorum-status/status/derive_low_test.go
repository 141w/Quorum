package status

import (
	"testing"
	"time"

	"quorum-status/upstream"
)

// 畸形 / 缺失的 UpdatedAt 不能被当成零值时间：age 会变成约 292 年，
// 把这条排到所有真正陈旧的 attention 项前面。
func TestAttentionSkipsUnparseableTimestamp(t *testing.T) {
	in := baseInput()
	in.Threads = []upstream.Thread{
		{ID: "broken", FromAgent: "codex", ToAgent: "human", Title: "broken", Status: "submitted", UpdatedAt: "not-a-time"},
		th("real", "codex", "human", "submitted", -2*time.Minute),
	}
	items := DeriveAttention(in)
	if len(items) != 1 || items[0].ThreadID != "real" {
		t.Fatalf("unparseable thread must not produce an attention item: %+v", items)
	}
	if items[0].AgeS > 3600 {
		t.Fatalf("age must come from a real timestamp, got %d", items[0].AgeS)
	}
}

// CreatedAt 可用时回落到它，保证待人工回复的线程仍然可见。
func TestAttentionFallsBackToCreatedAt(t *testing.T) {
	in := baseInput()
	in.Threads = []upstream.Thread{{
		ID: "created-only", FromAgent: "codex", ToAgent: "human", Title: "t",
		Status: "submitted", CreatedAt: iso(-5 * time.Minute),
	}}
	items := DeriveAttention(in)
	if len(items) != 1 || items[0].ThreadID != "created-only" {
		t.Fatalf("created_at fallback must keep the pending item: %+v", items)
	}
	if items[0].AgeS < 4*60 || items[0].AgeS > 6*60 {
		t.Fatalf("age must be derived from created_at, got %d", items[0].AgeS)
	}
}
