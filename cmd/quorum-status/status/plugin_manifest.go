package status

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"net"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"runtime"
	"sort"
	"strings"
)

const (
	pluginSchemaVersion = 1
	pluginProtocol      = 1
	maxIconBytes        = 128 * 1024
)

var pluginIDPattern = regexp.MustCompile(`^[a-zA-Z0-9._-]+$`)

type PluginProbe struct {
	Kind         string              `json:"kind"`      // json | jsonl | sqlite
	Path         string              `json:"path"`      // 支持 ~ 前缀
	Query        string              `json:"query"`     // sqlite only
	TailBytes    int                 `json:"tailBytes"` // jsonl only，默认 64KiB
	Fields       PluginProbeFields   `json:"fields"`
	Map          map[string][]string `json:"map"`
	allowedPaths []string            // 加载时 canonical 后的 permissions.fs，供每轮运行时复核
}

type PluginProbeFields struct {
	State string `json:"state"`
	Since string `json:"since"`
	Pid   string `json:"pid"`
}

type PluginManifest struct {
	SchemaVersion int               `json:"schemaVersion"`
	ID            string            `json:"id"`
	Runtime       string            `json:"runtime"`
	DisplayName   string            `json:"displayName"`
	Version       string            `json:"version"`
	Capabilities  []string          `json:"capabilities"`
	Engines       PluginEngines     `json:"engines"`
	UI            PluginUI          `json:"ui"`
	Entry         *PluginEntry      `json:"entry"`
	Probe         *PluginProbe      `json:"probe"`
	Native        *PluginNative     `json:"native"`
	Permissions   PluginPermissions `json:"permissions"`
}

type PluginEngines struct {
	Quorum   string `json:"quorum"`
	Protocol int    `json:"protocol"`
}

type PluginUI struct {
	Aliases         []string `json:"aliases"`
	Color           string   `json:"color"`
	Mark            string   `json:"mark"`
	Icon            string   `json:"icon"`
	IconDark        string   `json:"iconDark"`
	DefaultTerminal string   `json:"defaultTerminal"`
}

type PluginEntry struct {
	Runtime string            `json:"runtime"`
	Targets map[string]string `json:"targets"`
	Command string            `json:"command"`
	Args    []string          `json:"args"`
}

type PluginNative struct {
	Desktop  *PluginDesktop  `json:"desktop"`
	Terminal *PluginTerminal `json:"terminal"`
	Web      *PluginWeb      `json:"web"`
}

type PluginDesktop struct {
	AppName     string `json:"appName"`
	ProcessName string `json:"processName"`
	BundleID    string `json:"bundleId"`
}

type PluginTerminal struct {
	Command string `json:"command"`
}

type PluginWeb struct {
	URL string `json:"url"`
}

type PluginPermissions struct {
	FS      []string `json:"fs"`
	Process []string `json:"process"`
	Network bool     `json:"network"`
}

type PluginLock struct {
	Version int               `json:"version"`
	Plugins []PluginLockEntry `json:"plugins"`
}

type PluginLockEntry struct {
	ID              string          `json:"id"`
	InstallID       string          `json:"installId,omitempty"`
	Active          bool            `json:"active,omitempty"`
	Version         string          `json:"version"`
	ManifestSHA256  string          `json:"manifestSha256"`
	EntrySHA256     string          `json:"entrySha256"`
	Permissions     json.RawMessage `json:"permissions"`
	WebURL          string          `json:"webUrl,omitempty"`
	OverrideBuiltin bool            `json:"overrideBuiltin,omitempty"`
	Order           int             `json:"order,omitempty"`
	Disabled        bool            `json:"disabled,omitempty"`
}

type PluginRecord struct {
	Manifest  PluginManifest
	Dir       string
	Entry     string
	EntryRun  string // binary | node
	EntryArgs []string
	Lock      PluginLockEntry
	Trusted   bool
	Error     string
}

func pluginDir(home, id string) string {
	return filepath.Join(home, "plugins", id)
}

func loadPluginLock(home string) (PluginLock, error) {
	path := filepath.Join(home, "plugins-lock.json")
	info, err := os.Stat(path)
	if err != nil {
		if os.IsNotExist(err) {
			return PluginLock{Version: 1}, nil
		}
		return PluginLock{}, err
	}
	// 历史上编辑器/备份恢复会把 lock 文件写成 0644（全局可读但不可写）。
	// 只拒绝组/其他可写，避免一次纯元数据变化就让所有已信任插件突然失效。
	if info.Mode().Perm()&0o022 != 0 {
		return PluginLock{}, fmt.Errorf("plugins-lock.json 权限必须是 0600，当前为 %o", info.Mode().Perm())
	}
	raw, err := os.ReadFile(path)
	if err != nil {
		return PluginLock{}, err
	}
	var lock PluginLock
	if err := json.Unmarshal(raw, &lock); err != nil {
		return PluginLock{}, fmt.Errorf("plugins-lock.json 解析失败: %w", err)
	}
	if lock.Version == 0 {
		lock.Version = 1
	}
	return lock, nil
}

func fileSHA256(path string) (string, error) {
	f, err := os.Open(path)
	if err != nil {
		return "", err
	}
	defer f.Close()
	h := sha256.New()
	if _, err := io.Copy(h, f); err != nil {
		return "", err
	}
	return hex.EncodeToString(h.Sum(nil)), nil
}

func validatePluginManifest(m PluginManifest, dir string) error {
	if m.SchemaVersion != pluginSchemaVersion {
		return fmt.Errorf("schemaVersion 必须为 %d", pluginSchemaVersion)
	}
	if !pluginIDPattern.MatchString(m.ID) {
		return fmt.Errorf("id 非法: %q", m.ID)
	}
	base := filepath.Base(dir)
	if base != m.ID && base != m.ID+"@"+m.Version {
		return fmt.Errorf("插件目录名 %q 与 id %q 不一致", base, m.ID)
	}
	if !pluginIDPattern.MatchString(m.Runtime) {
		return fmt.Errorf("runtime 非法: %q", m.Runtime)
	}
	if strings.TrimSpace(m.DisplayName) == "" {
		return fmt.Errorf("displayName 不能为空")
	}
	if len(m.Capabilities) == 0 {
		return fmt.Errorf("capabilities 不能为空")
	}
	hasStatus := false
	for _, c := range m.Capabilities {
		if c == "status" {
			hasStatus = true
		}
	}
	if hasStatus {
		if m.Entry == nil && m.Probe == nil {
			return fmt.Errorf("capabilities 含 status 时必须提供 entry 或 probe")
		}
		if m.Entry != nil && m.Probe != nil {
			return fmt.Errorf("entry 与 probe 不能同时存在")
		}
		if m.Probe != nil {
			if err := validatePluginProbe(m.Probe, m.Permissions.FS); err != nil {
				return err
			}
		}
		if m.Entry != nil {
			if m.Entry.Runtime != "binary" && m.Entry.Runtime != "node" && m.Entry.Runtime != "wasi" {
				return fmt.Errorf("entry.runtime 只支持 binary / node / wasi")
			}
			if m.Entry.Runtime == "node" {
				if err := validateNodeEntryArgs(m.Entry.Args); err != nil {
					return err
				}
			}
		}
	}
	if m.Native != nil && m.Native.Web != nil {
		if err := validatePluginWebURL(m.Native.Web.URL); err != nil {
			return err
		}
	}
	return nil
}

func validateNodeEntryArgs(args []string) error {
	for _, arg := range args {
		if arg == "--" {
			return nil
		}
		if arg == "-e" || arg == "-p" || arg == "-r" || arg == "-pe" {
			return fmt.Errorf("entry.args 禁止解释器内联执行参数: %q", arg)
		}
		for _, flag := range []string{"--eval", "--print", "--require", "--import", "--loader", "--experimental-loader", "--env-file", "--env-file-if-exists"} {
			if arg == flag || strings.HasPrefix(arg, flag+"=") {
				return fmt.Errorf("entry.args 禁止解释器内联执行参数: %q", arg)
			}
		}
	}
	return nil
}

func validatePluginWebURL(raw string) error {
	if raw == "" {
		return fmt.Errorf("native.web.url 不能为空")
	}
	u, err := url.Parse(raw)
	if err != nil {
		return fmt.Errorf("native.web.url 非法: %w", err)
	}
	if u.Scheme != "https" {
		return fmt.Errorf("native.web.url 必须为 https")
	}
	host := strings.ToLower(u.Hostname())
	if host == "" {
		return fmt.Errorf("native.web.url 缺少 host")
	}
	if host == "localhost" || strings.HasSuffix(host, ".localhost") {
		return fmt.Errorf("native.web.url 禁止 localhost")
	}
	if ip := net.ParseIP(host); ip != nil {
		if ip.IsLoopback() || ip.IsPrivate() || ip.IsUnspecified() || ip.IsLinkLocalUnicast() {
			return fmt.Errorf("native.web.url 禁止私网/环回地址")
		}
	}
	return nil
}

func resolvePluginEntry(record *PluginRecord) error {
	m := record.Manifest
	if m.Entry == nil {
		return nil
	}
	rel := strings.TrimSpace(m.Entry.Command)
	if len(m.Entry.Targets) > 0 {
		key := runtime.GOOS + "-" + goArchName(runtime.GOARCH)
		if v := strings.TrimSpace(m.Entry.Targets[key]); v != "" {
			rel = v
		} else {
			return fmt.Errorf("缺少 entry.targets[%s]", key)
		}
	}
	if rel == "" {
		return fmt.Errorf("entry.command 为空")
	}
	if filepath.IsAbs(rel) {
		return fmt.Errorf("entry 不能是绝对路径")
	}
	clean := filepath.Clean(rel)
	if clean == ".." || strings.HasPrefix(clean, ".."+string(filepath.Separator)) {
		return fmt.Errorf("entry 越界")
	}
	dir, err := filepath.Abs(record.Dir)
	if err != nil {
		return fmt.Errorf("插件目录解析失败: %w", err)
	}
	dirResolved, err := filepath.EvalSymlinks(dir)
	if err != nil {
		return fmt.Errorf("插件目录解析失败: %w", err)
	}
	target := filepath.Join(dirResolved, clean)
	resolved, err := filepath.EvalSymlinks(target)
	if err != nil {
		return fmt.Errorf("entry 不存在: %w", err)
	}
	if resolved != dirResolved && !strings.HasPrefix(resolved, dirResolved+string(filepath.Separator)) {
		return fmt.Errorf("entry 解析后越出插件目录")
	}
	info, err := os.Stat(resolved)
	if err != nil || info.IsDir() {
		return fmt.Errorf("entry 不是文件")
	}
	if m.Entry.Runtime == "binary" && info.Mode().Perm()&0o111 == 0 {
		return fmt.Errorf("entry 不是可执行文件")
	}
	if m.Entry.Runtime == "wasi" && !strings.HasSuffix(strings.ToLower(resolved), ".wasm") {
		return fmt.Errorf("WASI entry 必须是 .wasm 文件")
	}
	record.Entry = resolved
	record.EntryRun = m.Entry.Runtime
	record.EntryArgs = append([]string{}, m.Entry.Args...)
	return nil
}

func goArchName(arch string) string {
	switch arch {
	case "amd64":
		return "x64"
	default:
		return arch
	}
}

func discoverPluginRecords(home string, allowDev bool) ([]PluginRecord, error) {
	return discoverPluginRecordsVersion(home, allowDev, "")
}

func discoverPluginRecordsVersion(home string, allowDev bool, hostVersion string) ([]PluginRecord, error) {
	lock, err := loadPluginLock(home)
	if err != nil {
		return nil, err
	}
	lockByID := map[string]PluginLockEntry{}
	for _, e := range lock.Plugins {
		key := e.ID
		if e.InstallID != "" {
			key = e.InstallID
		}
		lockByID[key] = e
		if e.InstallID == "" {
			lockByID[e.ID] = e
		}
	}
	root := filepath.Join(home, "plugins")
	entries, err := os.ReadDir(root)
	if err != nil {
		if os.IsNotExist(err) {
			return nil, nil
		}
		return nil, err
	}
	records := make([]PluginRecord, 0, len(entries))
	revoked, err := loadRevokedPlugins(home)
	if err != nil {
		return nil, err
	}
	for _, entry := range entries {
		if !entry.IsDir() {
			continue
		}
		dir := filepath.Join(root, entry.Name())
		raw, err := os.ReadFile(filepath.Join(dir, "plugin.json"))
		if err != nil {
			continue
		}
		var m PluginManifest
		if err := json.Unmarshal(raw, &m); err != nil {
			records = append(records, PluginRecord{Dir: dir, Error: "plugin.json 解析失败: " + err.Error()})
			continue
		}
		if err := validatePluginManifest(m, dir); err != nil {
			records = append(records, PluginRecord{Manifest: m, Dir: dir, Error: err.Error()})
			continue
		}
		rec := PluginRecord{Manifest: m, Dir: dir}
		if isPluginRevoked(revoked, m.ID, m.Version) {
			rec.Error = "插件已被索引撤回"
			records = append(records, rec)
			continue
		}
		if err := checkEngines(m, hostVersion); err != nil {
			rec.Error = err.Error()
			records = append(records, rec)
			continue
		}
		if err := resolvePluginEntry(&rec); err != nil {
			rec.Error = err.Error()
			records = append(records, rec)
			continue
		}
		if rec.EntryRun == "binary" && isMachOFile(rec.Entry) {
			sig := verifyMachOSignature(rec.Entry)
			if (requireSignedPlugins() && !sig.Signed) || (requireNotarizedPlugins() && !sig.Notarized) {
				rec.Error = "二进制插件未通过签名/公证校验: " + sig.Detail
				records = append(records, rec)
				continue
			}
		}
		locked, ok := lockByID[entry.Name()]
		if !ok {
			locked, ok = lockByID[m.ID]
		}
		if !ok {
			if allowDev {
				rec.Trusted = true
				records = append(records, rec)
				continue
			}
			rec.Error = "未在 plugins-lock.json 中信任"
			records = append(records, rec)
			continue
		}
		// 锁文件里显式禁用（disabled: true）的插件必须跳过，不能当成已信任加载。
		if locked.Disabled {
			rec.Error = "在 plugins-lock.json 中被禁用"
			records = append(records, rec)
			continue
		}
		if locked.Version != m.Version {
			rec.Error = "版本与信任锁不一致"
			records = append(records, rec)
			continue
		}
		manifestHash, err := sha256Hex(raw)
		if err != nil {
			rec.Error = "plugin.json 哈希计算失败: " + err.Error()
			records = append(records, rec)
			continue
		}
		if !strings.EqualFold(manifestHash, locked.ManifestSHA256) {
			rec.Error = "plugin.json 哈希与信任锁不一致"
			records = append(records, rec)
			continue
		}
		if rec.Entry != "" {
			entryHash, err := fileSHA256(rec.Entry)
			if err != nil {
				rec.Error = "entry 哈希计算失败: " + err.Error()
				records = append(records, rec)
				continue
			}
			if !strings.EqualFold(entryHash, locked.EntrySHA256) {
				rec.Error = "entry 哈希与信任锁不一致"
				records = append(records, rec)
				continue
			}
		}
		if !permissionsEqual(m.Permissions, locked.Permissions) {
			rec.Error = "权限与信任锁不一致"
			records = append(records, rec)
			continue
		}
		webURL := ""
		if m.Native != nil && m.Native.Web != nil {
			webURL = m.Native.Web.URL
		}
		if webURL != locked.WebURL {
			rec.Error = "native.web.url 与信任锁不一致"
			records = append(records, rec)
			continue
		}
		rec.Lock = locked
		rec.Trusted = true
		records = append(records, rec)
	}
	sort.SliceStable(records, func(i, j int) bool {
		if records[i].Lock.Order != records[j].Lock.Order {
			return records[i].Lock.Order < records[j].Lock.Order
		}
		return records[i].Manifest.ID < records[j].Manifest.ID
	})
	return records, nil
}

func sha256Hex(raw []byte) (string, error) {
	h := sha256.Sum256(raw)
	return hex.EncodeToString(h[:]), nil
}

func permissionsEqual(a PluginPermissions, locked json.RawMessage) bool {
	// A lock entry must declare permissions explicitly; missing/null cannot
	// prove consistency and must fail closed.
	if len(locked) == 0 || strings.TrimSpace(string(locked)) == "null" {
		return false
	}
	var b PluginPermissions
	if err := json.Unmarshal(locked, &b); err != nil {
		return false
	}
	ja, _ := json.Marshal(a)
	jb, _ := json.Marshal(b)
	return string(ja) == string(jb)
}

var probeSQLiteQueryPattern = regexp.MustCompile(`(?is)^\s*select\s+\*\s+from\s+([a-z_][a-z0-9_]*(?:\.[a-z_][a-z0-9_]*)?)\s*(?:limit\s+1)?\s*$`)

func normalizePluginSQLiteQuery(query string) (string, error) {
	match := probeSQLiteQueryPattern.FindStringSubmatch(query)
	if match == nil {
		return "", fmt.Errorf("probe.query 只允许 SELECT * FROM <table> [LIMIT 1]")
	}
	parts := strings.Split(match[1], ".")
	for i, part := range parts {
		parts[i] = `"` + part + `"`
	}
	return "SELECT * FROM " + strings.Join(parts, ".") + " LIMIT 1", nil
}

func validatePluginProbe(p *PluginProbe, allowed []string) error {
	switch p.Kind {
	case "json", "jsonl":
	case "sqlite":
		if strings.TrimSpace(p.Query) == "" {
			return fmt.Errorf("probe.query 不能为空")
		}
		if _, err := normalizePluginSQLiteQuery(p.Query); err != nil {
			return err
		}
	default:
		return fmt.Errorf("probe.kind 只支持 json / jsonl / sqlite")
	}
	if strings.TrimSpace(p.Path) == "" {
		return fmt.Errorf("probe.path 不能为空")
	}
	resolved, err := resolveProbePath(p.Path)
	if err != nil {
		return err
	}
	// permissions.fs 为空表示未声明任何可读路径：此时必须拒绝，而不是放行。
	if len(allowed) == 0 {
		return fmt.Errorf("probe.path 需要 permissions.fs 显式声明可读目录")
	}
	allowedPaths := canonicalProbePaths(allowed)
	if !probePathAllowed(resolved, allowedPaths) {
		return fmt.Errorf("probe.path 超出 permissions.fs 声明范围")
	}
	fields := p.Fields
	if strings.TrimSpace(fields.State) == "" {
		return fmt.Errorf("probe.fields.state 不能为空")
	}
	if p.Kind == "jsonl" && p.TailBytes < 0 {
		return fmt.Errorf("probe.tailBytes 不能为负")
	}
	p.allowedPaths = allowedPaths
	return nil
}

func resolveProbePath(raw string) (string, error) {
	path := strings.TrimSpace(raw)
	if strings.HasPrefix(path, "~") {
		home, err := os.UserHomeDir()
		if err != nil {
			return "", err
		}
		path = filepath.Join(home, strings.TrimPrefix(path, "~"))
	}
	if !filepath.IsAbs(path) {
		return "", fmt.Errorf("probe.path 必须是绝对路径或 ~ 前缀")
	}
	cleaned := filepath.Clean(path)
	// 解析符号链接后再做 containment 校验，否则 /tmp/link -> /etc 能绕过前缀检查。
	if resolved, err := filepath.EvalSymlinks(cleaned); err == nil {
		return resolved, nil
	}
	// 目标还不存在（尚未创建的状态文件）时，解析父目录的链接。
	if dir, err := filepath.EvalSymlinks(filepath.Dir(cleaned)); err == nil {
		return filepath.Join(dir, filepath.Base(cleaned)), nil
	}
	return cleaned, nil
}

func canonicalProbePaths(allowed []string) []string {
	paths := make([]string, 0, len(allowed))
	for _, raw := range allowed {
		entry := expandTilde(strings.TrimSpace(raw))
		if entry != "" {
			paths = append(paths, filepath.Clean(resolveLinks(entry)))
		}
	}
	return paths
}

func probePathAllowed(path string, allowed []string) bool {
	// allowed 是加载时 canonical 后的根目录；运行时只解析目标，
	// 避免白名单根本身被换成 symlink 后与目标一起逃逸。
	target := resolveLinks(path)
	for _, resolved := range allowed {
		resolved = filepath.Clean(resolved)
		if target == resolved || strings.HasPrefix(target, resolved+string(os.PathSeparator)) {
			return true
		}
	}
	return false
}

// resolveLinks 尽力解析符号链接；路径不存在时回退原值。
// expandTilde 把开头的 ~ 换成用户主目录；其它路径原样返回。
// 目标路径与白名单条目都要过这一层，否则 ~ 形式的条目永远匹配不上。
func expandTilde(p string) string {
	if p == "~" {
		if home, err := os.UserHomeDir(); err == nil {
			return home
		}
		return p
	}
	if strings.HasPrefix(p, "~/") {
		if home, err := os.UserHomeDir(); err == nil {
			return filepath.Join(home, p[2:])
		}
	}
	return p
}

func resolveLinks(p string) string {
	if resolved, err := filepath.EvalSymlinks(p); err == nil {
		return resolved
	}
	if dir, err := filepath.EvalSymlinks(filepath.Dir(p)); err == nil {
		return filepath.Join(dir, filepath.Base(p))
	}
	return p
}
