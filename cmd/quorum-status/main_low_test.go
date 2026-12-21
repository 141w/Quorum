package main

import (
	"context"
	"io"
	"net"
	"net/http"
	"testing"
	"time"
)

// main 曾不等 Shutdown 返回就退出：Serve 在 listener 关闭瞬间返回 ErrServerClosed，
// 在途响应被截断。这里验证 serveUntilShutdown 会等在途请求写完再返回。
func TestServeUntilShutdownWaitsForInFlightRequest(t *testing.T) {
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	started := make(chan struct{})
	release := make(chan struct{})
	srv := &http.Server{Handler: http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		close(started)
		<-release
		_, _ = io.WriteString(w, "done")
	})}
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan error, 1)
	go func() { done <- serveUntilShutdown(ctx, srv, ln, 2*time.Second) }()
	respCh := make(chan string, 1)
	go func() {
		resp, err := http.Get("http://" + ln.Addr().String() + "/")
		if err != nil {
			respCh <- "request error: " + err.Error()
			return
		}
		defer resp.Body.Close()
		body, _ := io.ReadAll(resp.Body)
		respCh <- string(body)
	}()
	select {
	case <-started:
	case <-time.After(2 * time.Second):
		t.Fatal("handler never started")
	}
	cancel()
	// 给 Shutdown 一点时间开始等待；此时偏在途请求还没写完，不得返回。
	select {
	case err := <-done:
		t.Fatalf("serveUntilShutdown returned before in-flight request finished: %v", err)
	case <-time.After(100 * time.Millisecond):
	}
	close(release)
	select {
	case body := <-respCh:
		if body != "done" {
			t.Fatalf("in-flight response truncated: %q", body)
		}
	case <-time.After(2 * time.Second):
		t.Fatal("response never completed")
	}
	select {
	case err := <-done:
		if err != nil {
			t.Fatalf("graceful shutdown returned error: %v", err)
		}
	case <-time.After(3 * time.Second):
		t.Fatal("serveUntilShutdown did not return after shutdown completed")
	}
}

// Serve 意外失败（listener 被外部关闭）也要把关闭路径跑完再返回错误。
func TestServeUntilShutdownJoinsShutdownOnServeError(t *testing.T) {
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	srv := &http.Server{Handler: http.NotFoundHandler()}
	closed := make(chan struct{})
	srv.RegisterOnShutdown(func() { close(closed) })
	go func() {
		time.Sleep(50 * time.Millisecond)
		_ = ln.Close()
	}()
	done := make(chan error, 1)
	go func() { done <- serveUntilShutdown(ctx, srv, ln, 2*time.Second) }()
	select {
	case err := <-done:
		if err == nil {
			t.Fatal("unexpected serve error must be returned")
		}
	case <-time.After(3 * time.Second):
		t.Fatal("serveUntilShutdown hung after unexpected serve error")
	}
	select {
	case <-closed:
	case <-time.After(2 * time.Second):
		t.Fatal("shutdown path must run after unexpected serve error")
	}
}
