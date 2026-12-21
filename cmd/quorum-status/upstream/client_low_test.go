package upstream

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"sync/atomic"
	"testing"
	"time"
)

// watchConfig 因 hub.json 变更取消 SSE 属于主动重连，不是连接失败：
// 不能进入退避（旧实现会先睡 1s，反复编辑配置可叠加到 10s）。
func TestConfigReconnectSkipsBackoff(t *testing.T) {
	first := make(chan struct{})
	second := make(chan struct{})
	var conns atomic.Int32
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/v1/events/history":
			fmt.Fprint(w, `{"events":[]}`)
		case "/v1/events":
			n := conns.Add(1)
			w.Header().Set("Content-Type", "text/event-stream")
			w.WriteHeader(http.StatusOK)
			w.(http.Flusher).Flush()
			if n == 1 {
				close(first)
			} else if n == 2 {
				close(second)
			}
			<-r.Context().Done()
		default:
			http.NotFound(w, r)
		}
	}))
	defer server.Close()

	c := NewClient(func() (string, string, int64, error) { return server.URL, "", 0, nil })
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	go c.sseLoop(ctx)
	select {
	case <-first:
	case <-time.After(2 * time.Second):
		t.Fatal("first SSE connection never established")
	}
	// 模拟 watchConfig：取消当前 SSE 触发配置重连。
	c.mu.RLock()
	sseCancel := c.sseCancel
	c.mu.RUnlock()
	if sseCancel == nil {
		t.Fatal("sseCancel not registered")
	}
	started := time.Now()
	sseCancel()
	select {
	case <-second:
		if elapsed := time.Since(started); elapsed > 500*time.Millisecond {
			t.Fatalf("config reconnect must not wait for backoff, took %v", elapsed)
		}
	case <-time.After(2 * time.Second):
		t.Fatal("sseLoop did not reconnect after config cancel")
	}
}

// 退避等待必须可被 ctx 取消：否则关闭进程要等满 10s 退避。
func TestSleepCtxStopsOnCancel(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	go func() {
		time.Sleep(30 * time.Millisecond)
		cancel()
	}()
	started := time.Now()
	if sleepCtx(ctx, 5*time.Second) {
		t.Fatal("sleepCtx must return false when ctx is canceled")
	}
	if elapsed := time.Since(started); elapsed > time.Second {
		t.Fatalf("sleepCtx ignored cancellation for %v", elapsed)
	}
	if !sleepCtx(context.Background(), time.Millisecond) {
		t.Fatal("sleepCtx must return true after the full duration")
	}
}

// 缓冲区满、ctx 先取消：事件被丢弃时游标不得前进，否则重连后永久跳过它。
func TestConsumeSSEDroppedEventDoesNotAdvanceSeq(t *testing.T) {
	sent := make(chan struct{})
	var once atomic.Bool
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/v1/events/history":
			fmt.Fprint(w, `{"events":[]}`)
		case "/v1/events":
			w.Header().Set("Content-Type", "text/event-stream")
			w.WriteHeader(http.StatusOK)
			fmt.Fprint(w, "data: {\"seq\":7,\"kind\":\"thread.updated\"}\n\n")
			w.(http.Flusher).Flush()
			if once.CompareAndSwap(false, true) {
				close(sent)
			}
			<-r.Context().Done()
		default:
			http.NotFound(w, r)
		}
	}))
	defer server.Close()

	c := NewClient(func() (string, string, int64, error) { return server.URL, "", 0, nil })
	c.events = make(chan Event, 1)
	c.events <- Event{Seq: 1000} // 占满缓冲区，下一条必然阻塞
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan error, 1)
	go func() { done <- c.consumeSSE(ctx, server.URL, "") }()
	select {
	case <-sent:
	case <-time.After(2 * time.Second):
		t.Fatal("server never sent the SSE event")
	}
	time.Sleep(100 * time.Millisecond) // 让客户端读到事件并卡在投递上
	cancel()
	select {
	case err := <-done:
		if !errors.Is(err, context.Canceled) {
			t.Fatalf("expected context cancellation, got %v", err)
		}
	case <-time.After(2 * time.Second):
		t.Fatal("consumeSSE did not return after cancellation")
	}
	if got := c.lastSeqLoad(); got != 0 {
		t.Fatalf("cursor advanced for an undelivered event: %d", got)
	}
}

// 正常投递后游标照常推进（防止修复把游标彻底冻住）。
func TestConsumeSSEAdvancesSeqAfterDelivery(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/v1/events/history":
			fmt.Fprint(w, `{"events":[]}`)
		case "/v1/events":
			w.Header().Set("Content-Type", "text/event-stream")
			w.WriteHeader(http.StatusOK)
			fmt.Fprint(w, "data: {\"seq\":7,\"kind\":\"thread.updated\"}\n\n")
			w.(http.Flusher).Flush()
			<-r.Context().Done()
		default:
			http.NotFound(w, r)
		}
	}))
	defer server.Close()

	c := NewClient(func() (string, string, int64, error) { return server.URL, "", 0, nil })
	ctx, cancel := context.WithCancel(context.Background())
	go func() {
		select {
		case ev := <-c.events:
			if ev.Seq != 7 {
				t.Errorf("delivered wrong event: %+v", ev)
			}
		case <-time.After(2 * time.Second):
		}
		cancel()
	}()
	_ = c.consumeSSE(ctx, server.URL, "")
	if got := c.lastSeqLoad(); got != 7 {
		t.Fatalf("cursor must advance after delivery, got %d", got)
	}
}

// replay 补放同样：事件没能入队时游标不前进，下轮补放仍能从它开始。
func TestReplayDroppedEventDoesNotAdvanceSeq(t *testing.T) {
	hit := make(chan struct{})
	var once atomic.Bool
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		fmt.Fprint(w, `{"events":[{"seq":9,"kind":"thread.updated"}]}`)
		if once.CompareAndSwap(false, true) {
			close(hit)
		}
	}))
	defer server.Close()

	c := NewClient(func() (string, string, int64, error) { return server.URL, "", 0, nil })
	c.events = make(chan Event) // 无缓冲、无消费者：投递必然阻塞
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan error, 1)
	go func() { done <- c.replay(ctx, server.URL, "") }()
	select {
	case <-hit:
	case <-time.After(2 * time.Second):
		t.Fatal("history endpoint never called")
	}
	time.Sleep(100 * time.Millisecond)
	cancel()
	select {
	case err := <-done:
		if !errors.Is(err, context.Canceled) {
			t.Fatalf("expected context cancellation, got %v", err)
		}
	case <-time.After(2 * time.Second):
		t.Fatal("replay did not return after cancellation")
	}
	if got := c.lastSeqLoad(); got != 0 {
		t.Fatalf("cursor advanced for an undelivered replay event: %d", got)
	}
}
