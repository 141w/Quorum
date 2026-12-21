package upstream

import (
	"bufio"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"strings"
	"sync"
	"time"
)

const (
	maxHistoryBatches = 40
	historyBatchLimit = 500
	requestTimeout    = 8 * time.Second
	sseBackoffMax     = 10 * time.Second
)

// sseHeaderTimeout 只约束「连上到收到响应头」这一段，不限制 SSE 长连接生命周期。
var (
	sseHeaderTimeout = 8 * time.Second
	configPollEvery  = 5 * time.Second
)

// ResolveFunc 由 main 注入：返回上游 baseURL / token / hub.json mtime。
type ResolveFunc func() (baseURL, token string, mtimeMs int64, err error)

// Client 是 hub 的 HTTP/SSE 客户端。行为与 shell/src/main/hub-client.ts 对齐：
// 快照 4 个并发 GET；SSE 连上先补放 history，再读流；断线指数退避 1s→10s；
// hub.json mtime 变化则取消当前 SSE 促使重连（上游换端口/token 自动跟上）。
type Client struct {
	resolve ResolveFunc
	http    *http.Client

	mu      sync.RWMutex
	baseURL string
	token   string
	lastSeq int

	events     chan Event
	reconnects chan struct{}
	sseCancel  context.CancelFunc
}

func NewClient(resolve ResolveFunc) *Client {
	transport := http.DefaultTransport.(*http.Transport).Clone()
	transport.ResponseHeaderTimeout = sseHeaderTimeout
	return &Client{
		resolve:    resolve,
		http:       &http.Client{Transport: transport},
		events:     make(chan Event, 256),
		reconnects: make(chan struct{}, 4),
	}
}

// Run 启动 SSE 维护循环与 hub.json 监视，直到 ctx 取消。
func (c *Client) Run(ctx context.Context) {
	go c.watchConfig(ctx)
	go c.sseLoop(ctx)
}

func (c *Client) Events() <-chan Event        { return c.events }
func (c *Client) Reconnects() <-chan struct{} { return c.reconnects }
func (c *Client) Token() string               { c.mu.RLock(); defer c.mu.RUnlock(); return c.token }
func (c *Client) BaseURL() string             { c.mu.RLock(); defer c.mu.RUnlock(); return c.baseURL }

// SetConn 在监听端口开放前注入解析好的上游连接信息。
func (c *Client) SetConn(baseURL, token string) { c.setConn(baseURL, token) }

func (c *Client) setConn(baseURL, token string) {
	c.mu.Lock()
	if baseURL != c.baseURL {
		// 新 hub 的 event seq 与旧 hub 无关，必须从头补放。
		c.lastSeq = 0
	}
	c.baseURL, c.token = baseURL, token
	c.mu.Unlock()
}

func (c *Client) lastSeqLoad() int {
	c.mu.RLock()
	defer c.mu.RUnlock()
	return c.lastSeq
}

func (c *Client) setLastSeq(seq int) {
	c.mu.Lock()
	if seq > c.lastSeq {
		c.lastSeq = seq
	}
	c.mu.Unlock()
}

// FetchSnapshot 并发拉取 4 个端点，聚合一帧上游事实。
func (c *Client) FetchSnapshot(ctx context.Context) (Snapshot, error) {
	base, token, _, err := c.resolve()
	if err != nil {
		return Snapshot{}, err
	}
	c.setConn(base, token)
	var (
		wg     sync.WaitGroup
		ar     agentsResp
		tr     threadsResp
		gr     groupResp
		quorum QuorumStatus
		errs   [4]error
	)
	get := func(path string, out any, idx int) {
		defer wg.Done()
		reqCtx, cancel := context.WithTimeout(ctx, requestTimeout)
		defer cancel()
		req, err := http.NewRequestWithContext(reqCtx, http.MethodGet, base+path, nil)
		if err != nil {
			errs[idx] = err
			return
		}
		if token != "" {
			req.Header.Set("Authorization", "Bearer "+token)
		}
		resp, err := c.http.Do(req)
		if err != nil {
			errs[idx] = err
			return
		}
		defer resp.Body.Close()
		if resp.StatusCode != http.StatusOK {
			errs[idx] = fmt.Errorf("GET %s → %d", path, resp.StatusCode)
			return
		}
		errs[idx] = json.NewDecoder(resp.Body).Decode(out)
	}
	wg.Add(4)
	go get("/v1/agents", &ar, 0)
	go get("/v1/threads?limit=1000", &tr, 1)
	go get("/v1/group/messages?limit=200", &gr, 2)
	go get("/v1/quorum/status", &quorum, 3)
	wg.Wait()
	for i, e := range errs {
		// Group messages are optional; agent/thread/quorum status must remain usable.
		if i != 2 && e != nil {
			return Snapshot{}, e
		}
	}
	return Snapshot{Agents: ar.Agents, Threads: tr.Threads, Group: gr.GroupMessages, Quorum: quorum}, nil
}

func (c *Client) sseLoop(ctx context.Context) {
	backoff := time.Second
	for {
		if ctx.Err() != nil {
			return
		}
		base, token, _, err := c.resolve()
		if err != nil {
			if !sleepCtx(ctx, backoff) {
				return
			}
			backoff = nextBackoff(backoff)
			continue
		}
		c.setConn(base, token)
		sseCtx, cancel := context.WithCancel(ctx)
		c.mu.Lock()
		c.sseCancel = cancel
		c.mu.Unlock()
		err = c.consumeSSE(sseCtx, base, token)
		// 区分两类取消：watchConfig 因 hub.json 变更主动取消（配置重连），
		// 还是父 ctx 结束（进程退出）。前者不是连接失败，不该进入退避。
		configReconnect := ctx.Err() == nil && sseCtx.Err() != nil
		cancel()
		if ctx.Err() != nil {
			return
		}
		if configReconnect {
			backoff = time.Second
			continue
		}
		if err != nil {
			if !sleepCtx(ctx, backoff) {
				return
			}
			backoff = nextBackoff(backoff)
		} else {
			backoff = time.Second
		}
	}
}

// sleepCtx 等 d，ctx 取消时立刻返回 false：退避等待不能拖住进程退出。
func sleepCtx(ctx context.Context, d time.Duration) bool {
	timer := time.NewTimer(d)
	defer timer.Stop()
	select {
	case <-ctx.Done():
		return false
	case <-timer.C:
		return true
	}
}

// consumeSSE 连上后先补放 history，再读流；返回即断开。
func (c *Client) consumeSSE(ctx context.Context, base, token string) error {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, base+"/v1/events", nil)
	if err != nil {
		return err
	}
	if token != "" {
		req.Header.Set("Authorization", "Bearer "+token)
	}
	resp, err := c.http.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode == http.StatusUnauthorized {
		return errors.New("上游 401：token 失效")
	}
	if resp.StatusCode != http.StatusOK {
		return fmt.Errorf("上游 SSE 状态 %d", resp.StatusCode)
	}
	if err := c.replay(ctx, base, token); err != nil {
		return err
	}
	br := bufio.NewReader(resp.Body)
	for {
		line, err := br.ReadString('\n')
		if err != nil {
			return err
		}
		line = strings.TrimRight(line, "\r\n")
		if line == "" || !strings.HasPrefix(line, "data:") {
			continue
		}
		payload := strings.TrimSpace(strings.TrimPrefix(line, "data:"))
		if payload == "" {
			continue
		}
		var ev Event
		if json.Unmarshal([]byte(payload), &ev) != nil {
			continue
		}
		if ev.Seq > 0 && ev.Seq <= c.lastSeqLoad() {
			continue // 补放与实流重叠，按 seq 去重
		}
		select {
		case c.events <- ev:
			// 游标只在事件真正交给消费者之后推进：缓冲区满且 ctx 先取消时
			// 这条事件被丢弃，下次重连不能从它之后开始补放，否则永久丢事件。
			c.setLastSeq(ev.Seq)
		case <-ctx.Done():
			return ctx.Err()
		}
	}
}

// replay 断线补放：从 lastSeq 起最多 40 批 × 500 条（与 hub-client.ts:364-373 同参）。
func (c *Client) replay(ctx context.Context, base, token string) error {
	for batch := 0; batch < maxHistoryBatches; batch++ {
		url := fmt.Sprintf("%s/v1/events/history?since=%d&limit=%d", base, c.lastSeqLoad(), historyBatchLimit)
		reqCtx, cancel := context.WithTimeout(ctx, requestTimeout)
		req, err := http.NewRequestWithContext(reqCtx, http.MethodGet, url, nil)
		if err != nil {
			cancel()
			return err
		}
		if token != "" {
			req.Header.Set("Authorization", "Bearer "+token)
		}
		resp, err := c.http.Do(req)
		if err != nil {
			cancel()
			return err
		}
		var hr historyResp
		func() {
			defer resp.Body.Close()
			if resp.StatusCode != http.StatusOK {
				err = fmt.Errorf("history → %d", resp.StatusCode)
				return
			}
			err = json.NewDecoder(resp.Body).Decode(&hr)
		}()
		cancel()
		if err != nil {
			return err
		}
		for i := range hr.Events {
			ev := hr.Events[i]
			if ev.Seq > 0 && ev.Seq <= c.lastSeqLoad() {
				continue
			}
			select {
			case c.events <- ev:
				c.setLastSeq(ev.Seq)
			case <-ctx.Done():
				return ctx.Err()
			}
		}
		if len(hr.Events) < historyBatchLimit {
			return nil
		}
	}
	return nil
}

// watchConfig 每 5s stat 一次 hub.json，mtime 变化即取消当前 SSE 促使重连
// （范式照 hub 自己的 maybeReload，src/http.ts:342-353）。
func (c *Client) watchConfig(ctx context.Context) {
	ticker := time.NewTicker(configPollEvery)
	defer ticker.Stop()
	var last int64
	initialized := false
	if _, _, mtime, err := c.resolve(); err == nil {
		last = mtime
		initialized = true
	}
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			_, _, mtime, err := c.resolve()
			if err != nil {
				continue
			}
			if !initialized {
				last = mtime
				initialized = true
				continue
			}
			if mtime != last {
				last = mtime
				c.mu.RLock()
				cancel := c.sseCancel
				c.mu.RUnlock()
				if cancel != nil {
					cancel()
				}
				select {
				case c.reconnects <- struct{}{}:
				default:
				}
			}
		}
	}
}

func nextBackoff(cur time.Duration) time.Duration {
	next := cur * 2
	if next > sseBackoffMax {
		return sseBackoffMax
	}
	return next
}
