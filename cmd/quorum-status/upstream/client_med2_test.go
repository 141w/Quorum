package upstream

import (
	"context"
	"net/http"
	"net/http/httptest"
	"sync/atomic"
	"testing"
	"time"
)

func TestSetConnResetsSequenceWhenHubChanges(t *testing.T) {
	c := NewClient(func() (string, string, int64, error) { return "", "", 0, nil })
	c.SetConn("http://old", "token")
	c.setLastSeq(42)
	c.SetConn("http://new", "token")
	if got := c.lastSeqLoad(); got != 0 {
		t.Fatalf("new hub must restart history at seq 0, got %d", got)
	}
	c.setLastSeq(7)
	c.SetConn("http://new", "token2")
	if got := c.lastSeqLoad(); got != 7 {
		t.Fatalf("same hub must keep seq, got %d", got)
	}
}

func TestConsumeSSEBoundsResponseHeaderWait(t *testing.T) {
	old := sseHeaderTimeout
	sseHeaderTimeout = 100 * time.Millisecond
	defer func() { sseHeaderTimeout = old }()

	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		hijacker, ok := w.(http.Hijacker)
		if !ok {
			return
		}
		conn, _, err := hijacker.Hijack()
		if err != nil {
			return
		}
		defer conn.Close()
		time.Sleep(400 * time.Millisecond)
	}))
	defer server.Close()

	c := NewClient(func() (string, string, int64, error) { return server.URL, "", 0, nil })
	started := time.Now()
	if err := c.consumeSSE(context.Background(), server.URL, ""); err == nil {
		t.Fatal("SSE without response headers must time out")
	}
	if elapsed := time.Since(started); elapsed > time.Second {
		t.Fatalf("header timeout took too long: %v", elapsed)
	}
}

func TestWatchConfigDetectsChangeAfterStart(t *testing.T) {
	old := configPollEvery
	configPollEvery = 20 * time.Millisecond
	defer func() { configPollEvery = old }()

	var mtime atomic.Int64
	c := NewClient(func() (string, string, int64, error) { return "http://hub", "", mtime.Load(), nil })
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	go c.watchConfig(ctx)
	time.Sleep(60 * time.Millisecond) // 初始基线采样
	mtime.Store(1)
	select {
	case <-c.Reconnects():
	case <-time.After(time.Second):
		t.Fatal("change during the first poll window must trigger reconnect")
	}
}
