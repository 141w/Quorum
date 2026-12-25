package status

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"os"
	"os/exec"
	"os/signal"
	"path/filepath"
	"strconv"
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
	pluginHealthyMin    = 5 * time.Second
	// pluginStderrTail 是错误串里允许带出的 stderr 尾巴长度。
	pluginStderrTail = 256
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
	closed    bool
	reloadCh  chan struct{}
	signature string
	mu        sync.RWMutex
	wg        sync.WaitGroup
}

func NewPluginHost(home, version string, allowDev bool, builtins []string) (*PluginHost, error) {
	// 先采样签名再做发现/校验：签名与 records 必须来自同一轮文件系统状态，
	// 否则校验期间被篡改的 entry 会落进初始签名，reloadOnce 永远看不到变化。
	signature := pluginSignature(home)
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
		reloadCh: make(chan struct{}, 1),
	}
	for _, b := range builtins {
		h.builtins[b] = true
	}
	h.buildRecordsLocked(records)
	h.signature = signature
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
	if h.ctx != nil || h.closed {
		h.mu.Unlock()
		return
	}
	if h.reloadCh == nil {
		h.reloadCh = make(chan struct{}, 1)
	}
	h.ctx, h.cancel = context.WithCancel(ctx)
	h.mu.Unlock()
	go h.reloadLoop(h.ctx)
}

// SetActiveRuntimes updates which runtime sidecars should run. Called from
// Engine.Apply; discovery I/O is queued to a background worker so the main
// refresh path never blocks on plugin filesystem I/O.
func (h *PluginHost) SetActiveRuntimes(wanted map[string]bool, agents map[string][]PluginAgent) {
	h.mu.RLock()
	started := h.ctx != nil && !h.closed
	h.mu.RUnlock()
	if !started {
		return
	}

	h.mu.Lock()
	if h.ctx == nil || h.closed {
		h.mu.Unlock()
		return
	}
	h.wanted = make(map[string]bool, len(wanted))
	for k, v := range wanted {
		h.wanted[k] = v
	}
	h.agents = make(map[string][]PluginAgent, len(agents))
	for k, v := range agents {
		h.agents[k] = append([]PluginAgent{}, v...)
	}
	h.syncRunnersLocked()
	h.mu.Unlock()
	select {
	case h.reloadCh <- struct{}{}:
	default:
	}
}

func (h *PluginHost) reloadLoop(ctx context.Context) {
	ticker := time.NewTicker(time.Second)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
		case <-h.reloadCh:
		}
		h.reloadOnce(ctx)
	}
}

func (h *PluginHost) reloadOnce(ctx context.Context) {
	h.mu.RLock()
	home, signature := h.home, h.signature
	closed := h.closed
	h.mu.RUnlock()
	if closed || ctx.Err() != nil {
		return
	}
	current := pluginSignature(home)
	if current == signature {
		return
	}
	records, err := discoverPluginRecordsVersion(home, h.allowDev, h.version)
	h.mu.Lock()
	defer h.mu.Unlock()
	if h.closed || current == h.signature {
		return
	}
	h.reloadRecordsLocked(records, err, current)
	h.syncRunnersLocked()
}

func (h *PluginHost) syncRunnersLocked() {
	for id, rec := range h.byID {
		runtimeID := rec.Manifest.Runtime
		if h.wanted[runtimeID] {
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
		if !entry.IsDir() {
			continue
		}
		dir := filepath.Join(root, entry.Name())
		manifestPath := filepath.Join(dir, "plugin.json")
		stat(manifestPath)
		// 只比 mtime/size 会漏掉"同大小、同时间戳替换 entry"的篡改；
		// 签入 resolved entry 的内容 hash，变化必然触发重新发现与校验。
		raw, err := os.ReadFile(manifestPath)
		if err != nil {
			continue
		}
		var m PluginManifest
		if json.Unmarshal(raw, &m) != nil || m.Entry == nil {
			continue
		}
		rec := PluginRecord{Manifest: m, Dir: dir}
		if resolvePluginEntry(&rec) != nil || rec.Entry == "" {
			continue
		}
		info, err := os.Stat(rec.Entry)
		if err != nil {
			continue
		}
		hash, err := fileSHA256(rec.Entry)
		if err != nil {
			hash = "hash-error"
		}
		fmt.Fprintf(&b, "%s:%d:%d:%s;", rec.Entry, info.ModTime().UnixNano(), info.Size(), hash)
	}
	return b.String()
}

// reloadRecordsLocked 只在持锁交换记录；发现和签名 I/O 由调用方在锁外完成。
func (h *PluginHost) reloadRecordsLocked(records []PluginRecord, err error, signature string) {
	for id, cancel := range h.runners {
		cancel()
		delete(h.runners, id)
	}
	h.states = map[string]pluginCached{}
	h.records = nil
	h.byID = map[string]PluginRecord{}
	h.overrides = map[string]bool{}
	h.disabled = map[string]string{}
	h.runnerGen = map[string]uint64{}
	if err == nil {
		h.buildRecordsLocked(records)
	} else {
		h.disabled = map[string]string{"*": err.Error()}
	}
	h.signature = signature
}

func (h *PluginHost) startRunnerLocked(id string, rec PluginRecord) {
	if h.closed || h.ctx == nil {
		return
	}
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
		h.runLoop(ctx, rec, gen)
	}()
}

func (h *PluginHost) runProbeLoop(ctx context.Context, rec PluginRecord, gen ...uint64) (bool, error) {
	return h.runProbeLoopGen(ctx, rec, firstRunnerGen(gen))
}

func (h *PluginHost) runProbeLoopGen(ctx context.Context, rec PluginRecord, gen uint64) (bool, error) {
	probe := rec.Manifest.Probe
	ticker := time.NewTicker(pluginPollInterval)
	defer ticker.Stop()
	poll := func() {
		state, err := readProbeState(ctx, *probe, time.Now())
		h.applyResultForRunner(rec.Manifest.ID, rec.Manifest.Runtime, gen, state, err, time.Now())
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

func (h *PluginHost) runLoop(ctx context.Context, rec PluginRecord, gen ...uint64) {
	h.runLoopGen(ctx, rec, firstRunnerGen(gen))
}

func firstRunnerGen(gen []uint64) uint64 {
	if len(gen) == 0 {
		return 0
	}
	return gen[0]
}

func (h *PluginHost) runLoopGen(ctx context.Context, rec PluginRecord, gen uint64) {
	backoff := time.Second
	for {
		if ctx.Err() != nil || !h.isWanted(rec.Manifest.Runtime) {
			return
		}
		started, err := h.runOnce(ctx, rec, gen)
		if ctx.Err() != nil || !h.isWanted(rec.Manifest.Runtime) {
			return
		}
		if started {
			backoff = time.Second
		}
		h.applyResultForRunner(rec.Manifest.ID, rec.Manifest.Runtime, gen, nil, err, time.Now())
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

func (h *PluginHost) runOnce(ctx context.Context, rec PluginRecord, gen ...uint64) (bool, error) {
	return h.runOnceGen(ctx, rec, firstRunnerGen(gen))
}

func (h *PluginHost) runOnceGen(ctx context.Context, rec PluginRecord, gen uint64) (bool, error) {
	if rec.Manifest.Probe != nil {
		return h.runProbeLoopGen(ctx, rec, gen)
	}
	proc, err := startPluginProcess(rec)
	if err != nil {
		return false, err
	}
	defer proc.close(ctx)
	if err := proc.initialize(pluginInitTimeout, rec.Manifest.Runtime); err != nil {
		return false, err
	}
	if !h.isWanted(rec.Manifest.Runtime) {
		return true, nil
	}
	startedAt := time.Now()
	h.applyResultForRunner(rec.Manifest.ID, rec.Manifest.Runtime, gen, nil, nil, time.Now()) // no-op, keeps cache
	ticker := time.NewTicker(pluginPollInterval)
	defer ticker.Stop()
	// First poll immediately.
	if res, err := proc.status(pluginStatusTimeout, h.agentsFor(rec.Manifest.Runtime)); err == nil {
		h.applyResultForRunner(rec.Manifest.ID, rec.Manifest.Runtime, gen, res, nil, time.Now())
	} else {
		h.applyResultForRunner(rec.Manifest.ID, rec.Manifest.Runtime, gen, nil, err, time.Now())
	}
	for {
		select {
		case <-ctx.Done():
			proc.shutdown(ctx, pluginShutdownWait)
			return true, nil
		case <-proc.done:
			return time.Since(startedAt) >= pluginHealthyMin, proc.exitError()
		case <-proc.readerDoneChan():
			return time.Since(startedAt) >= pluginHealthyMin, proc.exitOrReadError()
		case <-ticker.C:
			if !h.isWanted(rec.Manifest.Runtime) {
				proc.shutdown(ctx, pluginShutdownWait)
				return true, nil
			}
			res, err := proc.status(pluginStatusTimeout, h.agentsFor(rec.Manifest.Runtime))
			h.applyResultForRunner(rec.Manifest.ID, rec.Manifest.Runtime, gen, res, err, time.Now())
		}
	}
}

func (h *PluginHost) applyResult(runtimeID string, state *ProcessState, err error, now time.Time) {
	h.applyResultGen(runtimeID, 0, state, err, now)
}

func (h *PluginHost) applyResultGen(runtimeID string, gen uint64, state *ProcessState, err error, now time.Time) {
	h.applyResultForRunner(runtimeID, runtimeID, gen, state, err, now)
}

// applyResultForRunner 用 pluginID 校验 runner 代次（startRunnerLocked 以 pluginID 为键），
// 用 runtimeID 写入状态缓存（HUD 按 runtime 取状态）：两者不相等时不能混用。
func (h *PluginHost) applyResultForRunner(pluginID, runtimeID string, gen uint64, state *ProcessState, err error, now time.Time) {
	h.mu.Lock()
	defer h.mu.Unlock()
	// reloadRecordsLocked 会清空 runnerGen；旧 runner 的迟到结果不得写回新一代缓存。
	if gen > 0 && h.runnerGen[pluginID] != gen {
		return
	}
	cur, ok := h.states[runtimeID]
	if err != nil {
		if !ok {
			return
		}
		cur.errors++
		if cur.errors >= 2 || now.Sub(cur.lastOK) > pluginFailureTTL {
			delete(h.states, runtimeID)
			// 失败细节必须留痕：删除缓存后 HUD 只看到 idle，
			// 没有日志就分不清「插件没跑」和「插件起不来/崩了」。
			log.Printf("插件 %s 状态失效：%v", runtimeID, err)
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

func (h *PluginHost) Snapshot() map[string]ProcessState {
	h.mu.Lock()
	defer h.mu.Unlock()
	out := make(map[string]ProcessState, len(h.states))
	now := time.Now()
	for k, v := range h.states {
		if now.Sub(v.lastOK) > pluginFailureTTL {
			delete(h.states, k)
			continue
		}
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
	h.closed = true
	if h.cancel != nil {
		h.cancel()
	}
	cancel := h.cancel
	h.cancel = nil
	h.mu.Unlock()
	_ = cancel
	// probe 读取必须可取消；即便底层 I/O 卡住也不能把 Close 永久钉死。
	done := make(chan struct{})
	go func() { h.wg.Wait(); close(done) }()
	select {
	case <-done:
	case <-time.After(pluginShutdownWait):
	}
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
	cmd            *exec.Cmd
	stdin          io.WriteCloser
	done           chan struct{}
	kill           func()
	killOnce       sync.Once
	stdinCloseOnce sync.Once
	exitErr        error
	mu             sync.Mutex
	pending        map[int64]chan rpcResponse
	nextID         int64
	fatal          error
	stderr         ringBuffer
	readerDone     chan struct{}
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
	var err error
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
		cmd, err = newPluginCommand(nodeBin, args)
	} else {
		cmd, err = newPluginCommand(rec.Entry, rec.EntryArgs)
	}
	if err != nil {
		return nil, err
	}
	env := cleanPluginEnv()
	// 壳用 Electron 内置 Node 跑脚本时必须显式打开 ELECTRON_RUN_AS_NODE，
	// 否则会走 Electron 主进程逻辑弹出一个新 GUI 窗口（打包版二进制名是 Quorum，
	// 原来只匹配 "electron" 会漏掉，于是插件一跑就弹窗死循环）。
	if rec.EntryRun == "node" && isElectronNodeBin(nodeBinPath()) {
		env = append(env, "ELECTRON_RUN_AS_NODE=1")
	}
	cmd.Env = env
	configurePluginProcessGroup(cmd)
	configurePluginParentDeath(cmd)
	parentPID := os.Getpid()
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
	if !pluginParentRunning(parentPID) {
		killProcessGroup(cmd.Process.Pid)
		_ = cmd.Wait()
		return nil, errors.New("parent exited before plugin start completed")
	}
	p := &pluginProcess{cmd: cmd, stdin: stdin, done: make(chan struct{}), pending: map[int64]chan rpcResponse{}}
	go p.readLoop(stdout)
	go func() { _, _ = io.Copy(&p.stderr, stderr) }()
	go func() {
		// Wait 的错误必须在 close(p.done) 之前落库：等待方看到 done 关闭后
		// 才能读到它，否则「起不来 / 被信号杀掉 / 自己报错退出」全都退化成
		// 一句 plugin exited，日志与退避策略都无从判断。
		err := cmd.Wait()
		p.mu.Lock()
		p.exitErr = err
		p.mu.Unlock()
		close(p.done)
	}()
	return p, nil
}

// exitError 把进程退出原因翻译成 runner 错误。exitErr 由 Wait goroutine
// 在 close(done) 之前写入，因此 done 关闭后读取是安全的。
func (p *pluginProcess) exitError() error {
	p.mu.Lock()
	err := p.exitErr
	fatal := p.fatal
	p.mu.Unlock()
	if fatal != nil {
		return fatal
	}
	stderr := sanitizeStderrTail(p.stderr.String())
	if err != nil {
		if stderr != "" {
			return fmt.Errorf("plugin exited: %w (stderr: %s)", err, stderr)
		}
		return fmt.Errorf("plugin exited: %w", err)
	}
	if stderr != "" {
		return fmt.Errorf("plugin exited (stderr: %s)", stderr)
	}
	return errors.New("plugin exited")
}

// sanitizeStderrTail 把 stderr 尾巴压成一行可安全放进错误串的诊断信息：
// 去掉控制字符、折叠空白、截断到 pluginStderrTail 字节。
func sanitizeStderrTail(raw string) string {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return ""
	}
	cleaned := strings.Map(func(r rune) rune {
		if r == '\n' || r == '\r' || r == '\t' {
			return ' '
		}
		if r < 0x20 || r == 0x7f {
			return -1
		}
		return r
	}, raw)
	cleaned = strings.Join(strings.Fields(cleaned), " ")
	if len(cleaned) > pluginStderrTail {
		cleaned = cleaned[len(cleaned)-pluginStderrTail:]
	}
	return cleaned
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
	// 路径名不能证明可执行文件是 Electron；只信任壳显式注入的声明。
	return false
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
	p.mu.Lock()
	if p.readerDone == nil {
		p.readerDone = make(chan struct{})
	}
	readerDone := p.readerDone
	p.mu.Unlock()
	defer close(readerDone)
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

func (p *pluginProcess) readerDoneChan() chan struct{} {
	p.mu.Lock()
	defer p.mu.Unlock()
	if p.readerDone == nil {
		p.readerDone = make(chan struct{})
	}
	return p.readerDone
}

func (p *pluginProcess) readError() error {
	p.mu.Lock()
	defer p.mu.Unlock()
	if p.fatal != nil {
		return p.fatal
	}
	return errors.New("plugin stdout closed")
}

// exitOrReadError 处理「stdout 先关、进程随后退出」的常见顺序：等一小段时间
// 让 Wait 落库真实退出原因，别把退出码/信号压成一句 plugin stdout closed。
func (p *pluginProcess) exitOrReadError() error {
	select {
	case <-p.done:
		return p.exitError()
	case <-time.After(250 * time.Millisecond):
	}
	select {
	case <-p.done:
		return p.exitError()
	default:
	}
	return p.readError()
}

func (p *pluginProcess) write(raw []byte, timeout time.Duration) error {
	if timeout <= 0 {
		return errors.New("stdin write timeout")
	}
	written := make(chan error, 1)
	go func() {
		defer close(written)
		p.mu.Lock()
		defer p.mu.Unlock()
		if p.stdin == nil {
			written <- errors.New("stdin closed")
			return
		}
		_, err := p.stdin.Write(raw)
		written <- err
	}()
	timer := time.NewTimer(timeout)
	defer timer.Stop()
	select {
	case err, ok := <-written:
		if !ok {
			return errors.New("stdin writer closed")
		}
		return err
	case <-timer.C:
		p.closeStdin()
		p.terminate()
		// 等写入 goroutine 真正退出，避免重试时 cleanup 与尚未返回的 Write 并发。
		select {
		case <-written:
		case <-time.After(250 * time.Millisecond):
		}
		return errors.New("stdin write timeout")
	case <-p.done:
		p.closeStdin()
		select {
		case <-written:
		case <-time.After(250 * time.Millisecond):
		}
		return errors.New("plugin exited")
	}
}

func (p *pluginProcess) call(method string, params any, timeout time.Duration) (json.RawMessage, error) {
	select {
	case <-p.readerDoneChan():
		return nil, p.readError()
	default:
	}
	p.mu.Lock()
	p.nextID++
	id := p.nextID
	ch := make(chan rpcResponse, 1)
	p.pending[id] = ch
	p.mu.Unlock()
	payload := map[string]any{"jsonrpc": "2.0", "id": id, "method": method, "params": params}
	defer func() {
		p.mu.Lock()
		delete(p.pending, id)
		p.mu.Unlock()
	}()
	raw, err := json.Marshal(payload)
	if err != nil {
		return nil, err
	}
	raw = append(raw, byte(10))
	deadline := time.Now().Add(timeout)
	if err := p.write(raw, time.Until(deadline)); err != nil {
		return nil, err
	}
	remaining := time.Until(deadline)
	if remaining <= 0 {
		return nil, fmt.Errorf("%s timeout", method)
	}
	timer := time.NewTimer(remaining)
	defer timer.Stop()
	select {
	case resp := <-ch:
		if resp.Error != nil {
			return nil, fmt.Errorf("%s: %s", method, resp.Error.Message)
		}
		return resp.Result, nil
	case <-timer.C:
		return nil, fmt.Errorf("%s timeout", method)
	case <-p.done:
		return nil, fmt.Errorf("%s: plugin exited", method)
	case <-p.readerDoneChan():
		return nil, p.readError()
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

func (p *pluginProcess) closeStdin() {
	p.stdinCloseOnce.Do(func() {
		if p.stdin != nil {
			_ = p.stdin.Close()
		}
	})
}

func (p *pluginProcess) shutdown(ctx context.Context, wait time.Duration) {
	_, _ = p.call("shutdown", map[string]any{}, wait)
	p.closeStdin()
	select {
	case <-p.done:
	case <-ctx.Done():
		p.terminate()
	case <-time.After(wait):
		p.terminate()
	}
}

func (p *pluginProcess) close(ctx context.Context) {
	p.closeStdin()
	select {
	case <-p.done:
	case <-ctx.Done():
		p.terminate()
	case <-time.After(pluginShutdownWait):
		p.terminate()
	}
}

func (p *pluginProcess) terminate() {
	p.killOnce.Do(func() {
		if p.kill != nil {
			p.kill()
			return
		}
		p.killGroup()
	})
}

func (p *pluginProcess) killGroup() {
	if p.cmd == nil || p.cmd.Process == nil {
		return
	}
	killProcessGroup(p.cmd.Process.Pid)
}

const pluginSupervisorFlag = "--quorum-plugin-supervisor"

// parentWatchResult 区分「确认父进程退出」与「watcher 自身失败」：
// 后者也需要 fail-closed 终止插件，但不能伪装成父进程死亡。
type parentWatchResult struct {
	exited bool
	err    error
}

func sendParentWatchResult(result chan<- parentWatchResult, value parentWatchResult) {
	select {
	case result <- value:
	default:
	}
}

// RunPluginSupervisorIfRequested 让当前二进制以监督进程身份运行，供无 PDEATHSIG 的平台复用。
func RunPluginSupervisorIfRequested() bool {
	if len(os.Args) < 4 || os.Args[1] != pluginSupervisorFlag {
		return false
	}
	if err := runPluginSupervisor(os.Args[2:]); err != nil {
		_, _ = fmt.Fprintln(os.Stderr, err)
		os.Exit(supervisorExitCode(err))
	}
	return true
}

// supervisorExitCode 把子进程的退出码透传给宿主：监督进程一律 exit 1 会把
// 「插件自己以 3 退出」「被信号杀掉」压成同一种现象，runner 无法判断原因。
func supervisorExitCode(err error) int {
	var exitErr *exec.ExitError
	if errors.As(err, &exitErr) {
		if code := exitErr.ExitCode(); code > 0 {
			return code
		}
	}
	return 1
}

func runPluginSupervisor(args []string) error {
	if len(args) < 2 {
		return errors.New("plugin supervisor arguments invalid")
	}
	parentPID, err := strconv.Atoi(args[0])
	if err != nil || parentPID <= 0 {
		return errors.New("plugin supervisor parent pid invalid")
	}
	child := exec.Command(args[1], args[2:]...)
	child.Env = cleanPluginEnv()
	if os.Getenv("ELECTRON_RUN_AS_NODE") == "1" {
		child.Env = append(child.Env, "ELECTRON_RUN_AS_NODE=1")
	}
	child.Stdin, child.Stdout, child.Stderr = os.Stdin, os.Stdout, os.Stderr
	if err := child.Start(); err != nil {
		return err
	}
	signal.Ignore(syscall.SIGTERM)
	done := make(chan error, 1)
	go func() { done <- child.Wait() }()
	watchCtx, cancelWatch := context.WithCancel(context.Background())
	defer cancelWatch()
	parentGone := make(chan parentWatchResult, 1)
	go watchParentPID(watchCtx, parentPID, parentGone)
	select {
	case err := <-done:
		return err
	case result := <-parentGone:
		killOwnProcessGroup()
		_ = child.Process.Kill()
		if result.err != nil {
			return fmt.Errorf("父进程监视失败: %w", result.err)
		}
		if result.exited {
			return errors.New("plugin parent exited")
		}
		return errors.New("plugin parent watcher stopped unexpectedly")
	}
}
