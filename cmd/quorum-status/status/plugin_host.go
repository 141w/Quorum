package status

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"sync"
	"syscall"
	"time"
)

const (
	pluginPollInterval  = 2 * time.Second
	pluginStatusTimeout = 500 * time.Millisecond
	pluginInitTimeout   = 2 * time.Second
	pluginShutdownWait  = 1200 * time.Millisecond
	pluginLineLimit     = 64 * 1024
	pluginNullGrace     = 4 * time.Second
	pluginFailureTTL    = 6 * time.Second
)

type PluginAgent struct {
	ID  string `json:"id"`
	CWD string `json:"cwd,omitempty"`
}

type pluginCached struct {
	state     ProcessState
	updated   time.Time
	lastOK    time.Time
	errors    int
	nullSince time.Time
}

// PluginHost owns trusted status plugins and their background sidecars.
// It never blocks Engine.Apply: results are written into an in-memory cache.
type PluginHost struct {
	home      string
	version   string
	allowDev  bool
	builtins  map[string]bool
	records   []PluginRecord
	byID      map[string]PluginRecord
	wanted    map[string]bool
	agents    map[string][]PluginAgent
	runners   map[string]context.CancelFunc
	runnerGen map[string]uint64
	runnerSeq uint64
	states    map[string]pluginCached
	overrides map[string]bool
	disabled  map[string]string
	ctx       context.Context
	cancel    context.CancelFunc
	signature string
	mu        sync.RWMutex
	wg        sync.WaitGroup
}

func NewPluginHost(home, version string, allowDev bool, builtins []string) (*PluginHost, error) {
	records, err := discoverPluginRecordsVersion(home, allowDev, version)
	if err != nil {
		return nil, err
	}
	h := &PluginHost{
		home: home, version: version, allowDev: allowDev,
		builtins: map[string]bool{}, byID: map[string]PluginRecord{},
		wanted: map[string]bool{}, agents: map[string][]PluginAgent{},
		runners: map[string]context.CancelFunc{}, runnerGen: map[string]uint64{}, states: map[string]pluginCached{},
		overrides: map[string]bool{}, disabled: map[string]string{},
	}
	for _, b := range builtins {
		h.builtins[b] = true
	}
	h.buildRecordsLocked(records)
	h.signature = pluginSignature(home)
	return h, nil
}

func (h *PluginHost) buildRecordsLocked(records []PluginRecord) {
	h.records = nil
	h.byID = map[string]PluginRecord{}
	h.overrides = map[string]bool{}
	h.disabled = map[string]string{}
	chosen := []PluginRecord{}
	choiceByRuntime := map[string]int{}
	for _, rec := range records {
		if rec.Error != "" || !rec.Trusted {
			continue
		}
		if !hasCapability(rec.Manifest, "status") {
			continue
		}
		runtimeID := rec.Manifest.Runtime
		if h.builtins[runtimeID] && !rec.Lock.OverrideBuiltin {
			h.disabled[rec.Manifest.ID] = "builtin_runtime"
			continue
		}
		if idx, ok := choiceByRuntime[runtimeID]; ok {
			// 冲突时记「真正被淘汰的那个」ID：默认保留先到的，
			// 只有当新来的声明 active 且已在位的不 active 时才换人。
			if rec.Lock.Active && !chosen[idx].Lock.Active {
				h.disabled[chosen[idx].Manifest.ID] = "runtime_conflict"
				chosen[idx] = rec
			} else {
				h.disabled[rec.Manifest.ID] = "runtime_conflict"
			}
			continue
		}
		choiceByRuntime[runtimeID] = len(chosen)
		chosen = append(chosen, rec)
	}
	for _, rec := range chosen {
		runtimeID := rec.Manifest.Runtime
		h.byID[rec.Manifest.ID] = rec
		h.records = append(h.records, rec)
		if rec.Lock.OverrideBuiltin {
			h.overrides[runtimeID] = true
		}
	}
}

func hasCapability(m PluginManifest, name string) bool {
	for _, c := range m.Capabilities {
		if c == name {
			return true
		}
	}
	return false
}

// Start binds the host lifetime to the service context.
func (h *PluginHost) Start(ctx context.Context) {
	h.mu.Lock()
	if h.ctx != nil {
		h.mu.Unlock()
		return
	}
	h.ctx, h.cancel = context.WithCancel(ctx)
	h.mu.Unlock()
}

// SetActiveRuntimes updates which runtime sidecars should run. Called from
// Engine.Apply; it only starts/stops goroutines and never waits on I/O.
func (h *PluginHost) SetActiveRuntimes(wanted map[string]bool, agents map[string][]PluginAgent) {
	h.mu.Lock()
	defer h.mu.Unlock()
	if h.ctx == nil {
		return
	}
	if sig := pluginSignature(h.home); sig != h.signature {
		h.reloadLocked()
	}
	h.wanted = make(map[string]bool, len(wanted))
	for k, v := range wanted {
		h.wanted[k] = v
	}
	h.agents = make(map[string][]PluginAgent, len(agents))
	for k, v := range agents {
		h.agents[k] = append([]PluginAgent{}, v...)
	}
	for id, rec := range h.byID {
		runtimeID := rec.Manifest.Runtime
		if wanted[runtimeID] {
			if _, ok := h.runners[id]; !ok {
				h.startRunnerLocked(id, rec)
			}
		} else if cancel, ok := h.runners[id]; ok {
			cancel()
			delete(h.runners, id)
		}
	}
}

func pluginSignature(home string) string {
	var b strings.Builder
	stat := func(path string) {
		if info, err := os.Stat(path); err == nil {
			fmt.Fprintf(&b, "%s:%d:%d;", path, info.ModTime().UnixNano(), info.Size())
		}
	}
	stat(filepath.Join(home, "plugins-lock.json"))
	stat(filepath.Join(home, "plugins-index.json"))
	root := filepath.Join(home, "plugins")
	entries, _ := os.ReadDir(root)
	for _, entry := range entries {
		if entry.IsDir() {
			stat(filepath.Join(root, entry.Name(), "plugin.json"))
		}
	}
	return b.String()
}

// reloadLocked 重新发现插件；旧 runner 取消后用 generation 避免误删新 runner。
func (h *PluginHost) reloadLocked() {
	for id, cancel := range h.runners {
		cancel()
		delete(h.runners, id)
	}
	h.states = map[string]pluginCached{}
	records, err := discoverPluginRecordsVersion(h.home, h.allowDev, h.version)
	if err == nil {
		h.buildRecordsLocked(records)
	} else {
		h.disabled = map[string]string{"*": err.Error()}
	}
	h.signature = pluginSignature(h.home)
}

func (h *PluginHost) startRunnerLocked(id string, rec PluginRecord) {
	ctx, cancel := context.WithCancel(h.ctx)
	h.runners[id] = cancel
	h.runnerSeq++
	gen := h.runnerSeq
	h.runnerGen[id] = gen
	h.wg.Add(1)
	go func() {
		defer h.wg.Done()
		defer func() {
			h.mu.Lock()
			if h.runnerGen[id] == gen {
				delete(h.runners, id)
				delete(h.runnerGen, id)
			}
			h.mu.Unlock()
		}()
		h.runLoop(ctx, rec)
	}()
}

func (h *PluginHost) runProbeLoop(ctx context.Context, rec PluginRecord) (bool, error) {
	probe := rec.Manifest.Probe
	ticker := time.NewTicker(pluginPollInterval)
	defer ticker.Stop()
	poll := func() {
		state, err := readProbeState(*probe, time.Now())
		h.applyResult(rec.Manifest.Runtime, state, err, time.Now())
	}
	if !h.isWanted(rec.Manifest.Runtime) {
		return true, nil
	}
	poll()
	for {
		select {
		case <-ctx.Done():
			return true, nil
		case <-ticker.C:
			if !h.isWanted(rec.Manifest.Runtime) {
				return true, nil
			}
			poll()
		}
	}
}

func (h *PluginHost) runLoop(ctx context.Context, rec PluginRecord) {
	backoff := time.Second
	for {
		if ctx.Err() != nil || !h.isWanted(rec.Manifest.Runtime) {
			return
		}
		started, err := h.runOnce(ctx, rec)
		if ctx.Err() != nil || !h.isWanted(rec.Manifest.Runtime) {
			return
		}
		if started {
			backoff = time.Second
		}
		h.clearRuntime(rec.Manifest.Runtime)
		select {
		case <-ctx.Done():
			return
		case <-time.After(backoff):
		}
		backoff *= 2
		if backoff > 30*time.Second {
			backoff = 30 * time.Second
		}
		_ = err
	}
}

func (h *PluginHost) isWanted(runtimeID string) bool {
	h.mu.RLock()
	defer h.mu.RUnlock()
	return h.wanted[runtimeID]
}

func (h *PluginHost) agentsFor(runtimeID string) []PluginAgent {
	h.mu.RLock()
	defer h.mu.RUnlock()
	return append([]PluginAgent{}, h.agents[runtimeID]...)
}

func (h *PluginHost) runOnce(ctx context.Context, rec PluginRecord) (bool, error) {
	if rec.Manifest.Probe != nil {
		return h.runProbeLoop(ctx, rec)
	}
	proc, err := startPluginProcess(rec)
	if err != nil {
		return false, err
	}
	defer proc.close()
	if err := proc.initialize(pluginInitTimeout, rec.Manifest.Runtime); err != nil {
		return false, err
	}
	if !h.isWanted(rec.Manifest.Runtime) {
		return true, nil
	}
	h.applyResult(rec.Manifest.Runtime, nil, nil, time.Now()) // no-op, keeps cache
	ticker := time.NewTicker(pluginPollInterval)
	defer ticker.Stop()
	// First poll immediately.
	if res, err := proc.status(pluginStatusTimeout, h.agentsFor(rec.Manifest.Runtime)); err == nil {
		h.applyResult(rec.Manifest.Runtime, res, nil, time.Now())
	} else {
		h.applyResult(rec.Manifest.Runtime, nil, err, time.Now())
	}
	for {
		select {
		case <-ctx.Done():
			proc.shutdown(pluginShutdownWait)
			return true, nil
		case <-proc.done:
			return true, fmt.Errorf("plugin exited")
		case <-ticker.C:
			if !h.isWanted(rec.Manifest.Runtime) {
				proc.shutdown(pluginShutdownWait)
				return true, nil
			}
			res, err := proc.status(pluginStatusTimeout, h.agentsFor(rec.Manifest.Runtime))
			h.applyResult(rec.Manifest.Runtime, res, err, time.Now())
		}
	}
}

func (h *PluginHost) applyResult(runtimeID string, state *ProcessState, err error, now time.Time) {
	h.mu.Lock()
	defer h.mu.Unlock()
	cur, ok := h.states[runtimeID]
	if err != nil {
		if !ok {
			return
		}
		cur.errors++
		if cur.errors >= 2 || now.Sub(cur.lastOK) > pluginFailureTTL {
			delete(h.states, runtimeID)
		} else {
			h.states[runtimeID] = cur
		}
		return
	}
	if state == nil {
		if !ok {
			return
		}
		if cur.nullSince.IsZero() {
			cur.nullSince = now
		}
		if now.Sub(cur.nullSince) > pluginNullGrace {
			delete(h.states, runtimeID)
			return
		}
		h.states[runtimeID] = cur
		return
	}
	if state.State == StateIdle {
		delete(h.states, runtimeID)
		return
	}
	if state.State != StateBusy && state.State != StateWaiting {
		return
	}
	cur.state = *state
	cur.updated = now
	cur.lastOK = now
	cur.errors = 0
	cur.nullSince = time.Time{}
	h.states[runtimeID] = cur
}

func (h *PluginHost) clearRuntime(runtimeID string) {
	h.mu.Lock()
	delete(h.states, runtimeID)
	h.mu.Unlock()
}

func (h *PluginHost) Snapshot() map[string]ProcessState {
	h.mu.RLock()
	defer h.mu.RUnlock()
	out := make(map[string]ProcessState, len(h.states))
	for k, v := range h.states {
		out[k] = v.state
	}
	return out
}

func (h *PluginHost) Overrides(runtimeID string) bool {
	h.mu.RLock()
	defer h.mu.RUnlock()
	return h.overrides[runtimeID]
}

func (h *PluginHost) Disabled() map[string]string {
	h.mu.RLock()
	defer h.mu.RUnlock()
	out := map[string]string{}
	for k, v := range h.disabled {
		out[k] = v
	}
	return out
}

func (h *PluginHost) Close() {
	h.mu.Lock()
	if h.cancel != nil {
		h.cancel()
	}
	cancel := h.cancel
	h.cancel = nil
	h.mu.Unlock()
	_ = cancel
	h.wg.Wait()
}

// ---- sidecar process ----

type rpcError struct {
	Code    int    `json:"code"`
	Message string `json:"message"`
}

type rpcResponse struct {
	ID     json.RawMessage `json:"id"`
	Result json.RawMessage `json:"result"`
	Error  *rpcError       `json:"error"`
}

type pluginProcess struct {
	cmd     *exec.Cmd
	stdin   io.WriteCloser
	done    chan struct{}
	kill    func()
	exitErr error
	mu      sync.Mutex
	pending map[int64]chan rpcResponse
	nextID  int64
	fatal   error
	stderr  ringBuffer
}

type ringBuffer struct {
	mu  sync.Mutex
	buf []byte
}

func (r *ringBuffer) Write(p []byte) (int, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	r.buf = append(r.buf, p...)
	if len(r.buf) > 4096 {
		r.buf = r.buf[len(r.buf)-4096:]
	}
	return len(p), nil
}
func (r *ringBuffer) String() string { r.mu.Lock(); defer r.mu.Unlock(); return string(r.buf) }

func startPluginProcess(rec PluginRecord) (*pluginProcess, error) {
	if rec.EntryRun == "wasi" {
		return startWasiProcess(rec)
	}
	var cmd *exec.Cmd
	if rec.EntryRun == "node" {
		nodeBin := strings.TrimSpace(os.Getenv("QUORUM_PLUGIN_NODE_BIN"))
		if nodeBin == "" {
			if found, err := exec.LookPath("node"); err == nil {
				nodeBin = found
			}
		}
		if nodeBin == "" {
			return nil, errors.New("node runtime unavailable (QUORUM_PLUGIN_NODE_BIN)")
		}
		args := append([]string{rec.Entry}, rec.EntryArgs...)
		cmd = exec.Command(nodeBin, args...)
	} else {
		cmd = exec.Command(rec.Entry, rec.EntryArgs...)
	}
	env := cleanPluginEnv()
	// 壳用 Electron 内置 Node 跑脚本时必须显式打开 ELECTRON_RUN_AS_NODE，
	// 否则会走 Electron 主进程逻辑弹出一个新 GUI 窗口（打包版二进制名是 Quorum，
	// 原来只匹配 "electron" 会漏掉，于是插件一跑就弹窗死循环）。
	if rec.EntryRun == "node" && isElectronNodeBin(nodeBinPath()) {
		env = append(env, "ELECTRON_RUN_AS_NODE=1")
	}
	cmd.Env = env
	cmd.SysProcAttr = &syscall.SysProcAttr{Setpgid: true}
	stdin, err := cmd.StdinPipe()
	if err != nil {
		return nil, err
	}
	stdout, err := cmd.StdoutPipe()
	if err != nil {
		return nil, err
	}
	stderr, err := cmd.StderrPipe()
	if err != nil {
		return nil, err
	}
	if err := cmd.Start(); err != nil {
		return nil, err
	}
	p := &pluginProcess{cmd: cmd, stdin: stdin, done: make(chan struct{}), pending: map[int64]chan rpcResponse{}}
	go p.readLoop(stdout)
	go func() { _, _ = io.Copy(&p.stderr, stderr) }()
	go func() { p.exitErr = cmd.Wait(); close(p.done) }()
	return p, nil
}

func nodeBinPath() string {
	if v := strings.TrimSpace(os.Getenv("QUORUM_PLUGIN_NODE_BIN")); v != "" {
		return v
	}
	if found, err := exec.LookPath("node"); err == nil {
		return found
	}
	return ""
}

// isElectronNodeBin 判断给定的 Node 可执行文件是不是 Electron。
// 开发态叫 Electron，打包后叫 Quorum；环境变量是壳显式声明的第三条路径。
func isElectronNodeBin(bin string) bool {
	if strings.TrimSpace(os.Getenv("QUORUM_PLUGIN_NODE_IS_ELECTRON")) == "1" {
		return true
	}
	lower := strings.ToLower(bin)
	return strings.Contains(lower, "electron") || strings.Contains(lower, "quorum")
}

func cleanPluginEnv() []string {
	allowed := map[string]bool{
		"HOME": true, "USER": true, "LOGNAME": true, "PATH": true, "SHELL": true,
		"LANG": true, "LC_ALL": true, "TMPDIR": true, "TERM": true,
		"XDG_DATA_HOME": true, "XDG_CONFIG_HOME": true, "XDG_CACHE_HOME": true,
	}
	out := []string{}
	for _, kv := range os.Environ() {
		key := strings.SplitN(kv, "=", 2)[0]
		if allowed[key] {
			out = append(out, kv)
		}
	}
	return out
}

func (p *pluginProcess) readLoop(r io.Reader) {
	scanner := bufio.NewScanner(r)
	scanner.Buffer(make([]byte, 4096), pluginLineLimit)
	for scanner.Scan() {
		line := bytes.TrimSpace(scanner.Bytes())
		if len(line) == 0 {
			continue
		}
		var msg rpcResponse
		if json.Unmarshal(line, &msg) != nil {
			continue // 非 JSON 杂音：丢弃并计数由上层处理
		}
		var id int64
		if json.Unmarshal(msg.ID, &id) != nil {
			continue
		}
		p.mu.Lock()
		ch := p.pending[id]
		delete(p.pending, id)
		p.mu.Unlock()
		if ch != nil {
			ch <- msg
		}
	}
	p.mu.Lock()
	if scanner.Err() != nil {
		p.fatal = scanner.Err()
	}
	p.mu.Unlock()
}

func (p *pluginProcess) call(method string, params any, timeout time.Duration) (json.RawMessage, error) {
	p.mu.Lock()
	p.nextID++
	id := p.nextID
	ch := make(chan rpcResponse, 1)
	p.pending[id] = ch
	p.mu.Unlock()
	payload := map[string]any{"jsonrpc": "2.0", "id": id, "method": method, "params": params}
	raw, err := json.Marshal(payload)
	if err != nil {
		return nil, err
	}
	raw = append(raw, byte(10))
	p.mu.Lock()
	_, werr := p.stdin.Write(raw)
	p.mu.Unlock()
	if werr != nil {
		return nil, werr
	}
	select {
	case resp := <-ch:
		if resp.Error != nil {
			return nil, fmt.Errorf("%s: %s", method, resp.Error.Message)
		}
		return resp.Result, nil
	case <-time.After(timeout):
		p.mu.Lock()
		delete(p.pending, id)
		p.mu.Unlock()
		return nil, fmt.Errorf("%s timeout", method)
	case <-p.done:
		return nil, fmt.Errorf("%s: plugin exited", method)
	}
}

func (p *pluginProcess) initialize(timeout time.Duration, runtimeID string) error {
	raw, err := p.call("initialize", map[string]any{
		"protocol": pluginProtocol, "host": "quorum-status", "runtime": runtimeID,
	}, timeout)
	if err != nil {
		return err
	}
	var res struct {
		Protocol     int      `json:"protocol"`
		Runtime      string   `json:"runtime"`
		Capabilities []string `json:"capabilities"`
	}
	if json.Unmarshal(raw, &res) != nil {
		return errors.New("initialize result invalid")
	}
	if res.Protocol != pluginProtocol {
		return errors.New("protocol mismatch")
	}
	if res.Runtime != runtimeID {
		return errors.New("runtime mismatch")
	}
	return nil
}

func (p *pluginProcess) status(timeout time.Duration, agents []PluginAgent) (*ProcessState, error) {
	raw, err := p.call("status", map[string]any{
		"now":    time.Now().UTC().Format(time.RFC3339),
		"agents": agents,
	}, timeout)
	if err != nil {
		return nil, err
	}
	if len(raw) == 0 || string(raw) == "null" {
		return nil, nil
	}
	var res struct {
		State string `json:"state"`
		Since string `json:"since"`
		Pid   int    `json:"pid"`
	}
	if json.Unmarshal(raw, &res) != nil {
		return nil, errors.New("status result invalid")
	}
	switch res.State {
	case StateBusy, StateWaiting, StateIdle:
	default:
		return nil, errors.New("status state invalid: " + res.State)
	}
	since := time.Now()
	if t, err := time.Parse(time.RFC3339, res.Since); err == nil {
		since = t
	}
	return &ProcessState{State: res.State, Pid: res.Pid, Since: since}, nil
}

func (p *pluginProcess) shutdown(wait time.Duration) {
	_, _ = p.call("shutdown", map[string]any{}, wait)
	_ = p.stdin.Close()
	select {
	case <-p.done:
	case <-time.After(wait):
		p.terminate()
	}
}

func (p *pluginProcess) close() {
	_ = p.stdin.Close()
	select {
	case <-p.done:
	case <-time.After(pluginShutdownWait):
		p.terminate()
	}
}

func (p *pluginProcess) terminate() {
	if p.kill != nil {
		p.kill()
		return
	}
	p.killGroup()
}

func (p *pluginProcess) killGroup() {
	if p.cmd == nil || p.cmd.Process == nil {
		return
	}
	pid := p.cmd.Process.Pid
	_ = syscall.Kill(-pid, syscall.SIGKILL)
}
