package server

import (
	"context"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"sync"
	"testing"
	"time"

	"quorum-status/status"
)

// idleTestWriter 模拟真实连接：记录每次写截止期，并可选择在第 N 次写之后
// 返回超时错误（客户端停止读取导致写超时）。
type idleTestWriter struct {
	mu             sync.Mutex
	header         http.Header
	body           strings.Builder
	deadlines      []time.Time
	flushed        int
	writes         int
	failAfter      int
	notifyAfter    int
	notify         chan struct{}
}

func (w *idleTestWriter) Header() http.Header {
	w.mu.Lock()
	defer w.mu.Unlock()
	if w.header == nil {
		w.header = http.Header{}
	}
	return w.header
}
func (w *idleTestWriter) Write(p []byte) (int, error) {
	w.mu.Lock()
	defer w.mu.Unlock()
	w.writes++
	if w.notify != nil && w.writes == w.notifyAfter {
		close(w.notify)
		w.notify = nil
	}
	if w.failAfter > 0 && w.writes > w.failAfter {
		return 0, os.ErrDeadlineExceeded
	}
	return w.body.Write(p)
}
func (w *idleTestWriter) WriteHeader(int) {}
func (w *idleTestWriter) Flush() {
	w.mu.Lock()
	defer w.mu.Unlock()
	w.flushed++
}
func (w *idleTestWriter) SetWriteDeadline(deadline time.Time) error {
	w.mu.Lock()
	defer w.mu.Unlock()
	w.deadlines = append(w.deadlines, deadline)
	return nil
}
func (w *idleTestWriter) snapshot() (string, int, int) {
	w.mu.Lock()
	defer w.mu.Unlock()
	return w.body.String(), len(w.deadlines), w.writes
}

// 客户端读完 : connected 后停止读取：空闲心跳的写超时必须让 handler 自己退出，
// 不能因为写截止期被清零而把 handler 永久挂在空订阅上。
func TestHandleEventsStalledIdleClientTerminates(t *testing.T) {
	old := sseKeepaliveInterval
	sseKeepaliveInterval = 20 * time.Millisecond
	t.Cleanup(func() { sseKeepaliveInterval = old })

	s := New(status.NewEngine(), func() string { return "tok" }, "test", "127.0.0.1:0")
	w := &idleTestWriter{failAfter: 1}
	req := httptest.NewRequest(http.MethodGet, "/v1/status/events", nil)
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	done := make(chan struct{})
	go func() {
		defer close(done)
		s.handleEvents(w, req.WithContext(ctx))
	}()
	select {
	case <-done:
	case <-time.After(time.Second):
		t.Fatal("idle SSE handler must exit on stalled-client write timeout")
	}
	body, _, writes := w.snapshot()
	if !strings.Contains(body, ": connected\n\n") || writes < 2 {
		t.Fatalf("expected connected frame and a keepalive write attempt, got %q writes=%d", body, writes)
	}
}

// 健康空闲连接周期性收到心跳，且服务关闭时无需等待心跳就能立刻退出。
func TestHandleEventsIdleKeepaliveAndShutdownCancel(t *testing.T) {
	old := sseKeepaliveInterval
	sseKeepaliveInterval = 20 * time.Millisecond
	t.Cleanup(func() { sseKeepaliveInterval = old })

	srvCtx, cancel := context.WithCancel(context.Background())
	s := New(status.NewEngine(), func() string { return "tok" }, "test", "127.0.0.1:0").WithContext(srvCtx)
	notify := make(chan struct{})
	w := &idleTestWriter{notifyAfter: 2, notify: notify}
	req := httptest.NewRequest(http.MethodGet, "/v1/status/events", nil)
	done := make(chan struct{})
	go func() {
		defer close(done)
		s.handleEvents(w, req)
	}()
	select {
	case <-notify:
	case <-time.After(time.Second):
		t.Fatal("idle SSE subscription must emit keepalive frame")
	}
	cancel()
	select {
	case <-done:
	case <-time.After(time.Second):
		t.Fatal("idle SSE handler must exit promptly after shutdown")
	}
	body, deadlines, _ := w.snapshot()
	if strings.Count(body, ": keepalive\n\n") < 1 {
		t.Fatalf("missing keepalive frame: %q", body)
	}
	if deadlines < 4 {
		t.Fatalf("each write must set an active write deadline, got %d", deadlines)
	}
}

// 心跳间隔很长时，Shutdown 仍必须立刻唤醒空闲等待，不能等心跳到期。
func TestHandleEventsShutdownCancelsLongIdleWait(t *testing.T) {
	old := sseKeepaliveInterval
	sseKeepaliveInterval = time.Hour
	t.Cleanup(func() { sseKeepaliveInterval = old })

	srvCtx, cancel := context.WithCancel(context.Background())
	s := New(status.NewEngine(), func() string { return "tok" }, "test", "127.0.0.1:0").WithContext(srvCtx)
	notify := make(chan struct{})
	w := &idleTestWriter{notifyAfter: 1, notify: notify}
	req := httptest.NewRequest(http.MethodGet, "/v1/status/events", nil)
	done := make(chan struct{})
	go func() {
		defer close(done)
		s.handleEvents(w, req)
	}()
	select {
	case <-notify:
	case <-time.After(time.Second):
		t.Fatal("connected frame not written")
	}
	cancel()
	select {
	case <-done:
	case <-time.After(time.Second):
		t.Fatal("idle SSE handler must exit promptly on shutdown even with long keepalive interval")
	}
}
