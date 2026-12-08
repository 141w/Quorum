package server

import (
	"context"
	"crypto/subtle"
	"encoding/json"
	"fmt"
	"net/http"
	"strings"

	"quorum-status/status"
)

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
		h := r.Header.Get("Authorization")
		if !strings.HasPrefix(h, "Bearer ") ||
			subtle.ConstantTimeCompare([]byte(strings.TrimSpace(h[len("Bearer "):])), []byte(token)) != 1 {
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
	w.Header().Set("Content-Type", "text/event-stream")
	w.Header().Set("Cache-Control", "no-cache")
	w.Header().Set("Connection", "keep-alive")
	ch := s.engine.Subscribe()
	defer s.engine.Unsubscribe(ch)
	fmt.Fprint(w, ": connected\n\n")
	flusher.Flush()
	ctx := r.Context()
	for {
		select {
		case <-ctx.Done():
			return
		case <-s.ctx.Done():
			// 服务正在关闭：立刻返回，让 Shutdown 在毫秒级完成。
			return
		case ev, ok := <-ch:
			if !ok {
				return
			}
			data, err := json.Marshal(ev)
			if err != nil {
				continue
			}
			fmt.Fprintf(w, "data: %s\n\n", data)
			flusher.Flush()
		}
	}
}
