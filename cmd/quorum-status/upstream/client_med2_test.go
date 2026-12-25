package upstream

import (
	"context"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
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

func TestWatchConfigReconnectsWhenHubConfigFirstAppears(t *testing.T) {
	old := configPollEvery
	configPollEvery = 20 * time.Millisecond
	defer func() { configPollEvery = old }()

	home := t.TempDir()
	hubConfig := filepath.Join(home, "hub.json")
	// 与 Config.resolveHub 对齐：文件不存在返回 -1，存在时返回真实 mtime（可能为 0）。
	resolve := func() (string, string, int64, error) {
		st, err := os.Stat(hubConfig)
		if err != nil {
			if os.IsNotExist(err) {
				return "http://127.0.0.1:7676", "", -1, nil
			}
			return "", "", 0, err
		}
		return "http://127.0.0.1:7676", "token", st.ModTime().UnixMilli(), nil
	}
	c := NewClient(resolve)
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	go c.watchConfig(ctx)
	time.Sleep(60 * time.Millisecond) // 记录「文件不存在」基线
	if err := os.WriteFile(hubConfig, []byte(`{"agents":[{"id":"human","token":"t"}]}`), 0o600); err != nil {
		t.Fatal(err)
	}
	epoch := time.UnixMilli(0)
	if err := os.Chtimes(hubConfig, epoch, epoch); err != nil {
		t.Fatal(err)
	}
	select {
	case <-c.Reconnects():
	case <-time.After(time.Second):
		t.Fatal("first successful read of hub.json must trigger reconnect even with epoch-zero mtime")
	}
}
