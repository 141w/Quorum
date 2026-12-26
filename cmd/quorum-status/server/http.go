package server

import (
	"context"
	"crypto/subtle"
	"encoding/json"
	"fmt"
	"net/http"
	"strings"
	"time"

	"quorum-status/status"
)

const sseWriteTimeout = 5 * time.Second

// 空闲 SSE 订阅也要周期性写心跳：一方面维持长连接，另一方面让停止读取的
// 客户端在写截止期内暴露出来，避免 handler 因无事件而永久挂在订阅上。
// 用 var 便于测试缩短等待，生产值为 15s。
var sseKeepaliveInterval = 15 * time.Second

type Server struct {
	engine  *status.Engine
	tokenFn func() string
	version string
	listen  string
	// ctx 是服务生命周期信号：Shutdown 时取消，SSE 长连接据此立刻退出，
	// 否则 srv.Shutdown(3s) 每次都要卡满超时。
	ctx context.Context
}

func New(engine *status.Engine, tokenFn func() string, version, listen string) *Server {
	return &Server{engine: engine, tokenFn: tokenFn, version: version, listen: listen, ctx: context.Background()}
}

// WithContext 绑定服务生命周期，供 SSE 长连接感知关闭。
func (s *Server) WithContext(ctx context.Context) *Server {
	s.ctx = ctx
	return s
}

func (s *Server) Handler() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("/v1/status/health", s.handleHealth)
	mux.HandleFunc("/v1/status/snapshot", s.auth(s.handleSnapshot))
	mux.HandleFunc("/v1/status/events", s.auth(s.handleEvents))
	return mux
}

func jsonError(w http.ResponseWriter, code int, msg string) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(code)
	_ = json.NewEncoder(w).Encode(map[string]any{"error": msg})
}

// handleHealth 循 hub /v1/health 先例：不鉴权，供壳探活（src/http.ts:60-63）。
func (s *Server) handleHealth(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	_ = json.NewEncoder(w).Encode(map[string]any{
		"ok":         true,
		"ready":      s.engine.Ready(),
		"version":    s.version,
		"listen":     s.listen,
		"hub_online": s.engine.Snapshot().Hub.Online,
	})
}

// auth 口径与 hub 对齐：除 health 外一切端点要求 Bearer（src/http.ts:85-86）。
// token 与上游同一个 human token——StatusClient 本来就持有，不新增凭证面。
func (s *Server) auth(next http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		token := s.tokenFn()
		if token == "" {
			jsonError(w, http.StatusServiceUnavailable, "未配置 token：hub.json 缺少 human agent")
			return
		}
		// HTTP 认证方案名大小写不敏感（RFC 7235 §2.1）：`bearer <token>`
		// 与 `Bearer <token>` 等价，不能只认首字母大写的写法。
		scheme, credentials, ok := strings.Cut(r.Header.Get("Authorization"), " ")
		if !ok || !strings.EqualFold(scheme, "Bearer") ||
			subtle.ConstantTimeCompare([]byte(strings.TrimSpace(credentials)), []byte(token)) != 1 {
			jsonError(w, http.StatusUnauthorized, "未授权：需要有效的 Agent token")
			return
		}
		next(w, r)
	}
}

func (s *Server) handleSnapshot(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	_ = json.NewEncoder(w).Encode(s.engine.Snapshot())
}

func (s *Server) handleEvents(w http.ResponseWriter, r *http.Request) {
	flusher, ok := w.(http.Flusher)
	if !ok {
		jsonError(w, http.StatusInternalServerError, "不支持流式响应")
		return
	}
	controller := http.NewResponseController(w)
	w.Header().Set("Content-Type", "text/event-stream")
	w.Header().Set("Cache-Control", "no-cache")
	w.Header().Set("Connection", "keep-alive")
	ch := s.engine.Subscribe()
	defer s.engine.Unsubscribe(ch)
	if err := writeSSE(w, controller, flusher, ": connected\n\n"); err != nil {
		return
	}
	ctx := r.Context()
	keepalive := time.NewTicker(sseKeepaliveInterval)
	defer keepalive.Stop()
	writeKeepalive := func() bool {
		return writeSSE(w, controller, flusher, ": keepalive\n\n") == nil
	}
	for {
		select {
		case <-ctx.Done():
			return
		case <-s.ctx.Done():
			return
		default:
		}
		select {
		case <-ctx.Done():
			return
		case <-s.ctx.Done():
			// 服务正在关闭：立刻返回，让 Shutdown 在毫秒级完成。
			return
		case <-keepalive.C:
			if !writeKeepalive() {
				return
			}
		case ev, ok := <-ch:
			if !ok {
				return
			}
			data, err := json.Marshal(ev)
			if err != nil {
				continue
			}
			if err := writeSSE(w, controller, flusher, "data: %s\n\n", data); err != nil {
				return
			}
		}
	}
}

// writeSSE 给每次写/Flush 设置短写超时：客户端停止读取时不会把 SSE handler
// 永久钉在 socket 上，从而绕过 s.ctx 取消和 srv.Shutdown 的 3s 上限。
// 写完后保留一个覆盖空闲心跳周期的写截止期，绝不清零为 time.Time{}；
// 下一次写入前会重新收紧到 sseWriteTimeout，健康客户端不会复用临近截止期。
func writeSSE(w http.ResponseWriter, controller *http.ResponseController, flusher http.Flusher, format string, args ...any) error {
	if err := controller.SetWriteDeadline(time.Now().Add(sseWriteTimeout)); err != nil {
		return err
	}
	if _, err := fmt.Fprintf(w, format, args...); err != nil {
		return err
	}
	flusher.Flush()
	return controller.SetWriteDeadline(time.Now().Add(sseKeepaliveInterval + sseWriteTimeout))
}
