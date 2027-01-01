/**
 * Hub 配置：<home>/hub.json 是唯一事实源（Agent 注册表 + 限额）。
 * home 默认 ~/.agent-hub，可用 --home 或 AGENT_HUB_HOME 覆盖。
 */
import { mkdirSync, readFileSync, writeFileSync, existsSync, statSync, chmodSync, renameSync, unlinkSync, openSync, closeSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { newToken, nowIso } from './util.js';
import type { Agent, AgentCapabilities, AgentRole, HostSpec, HubConfig, QuorumBrowseConfig, QuorumConfig, Runtime, WakeSpec } from './types.js';
import { isTerminalId, type TerminalId } from './host-discovery.js';
import { findCatalogEntry } from './agent-catalog.js';
import { canonicalRuntime, resolveBundledDesktopCli } from './desktop-runtime.js';

export const HUB_VERSION = '0.3.1-beta.3';

/** hub.json 指纹：mtime + size + 内容哈希，粗粒度 mtime 同 tick 写入也能被热重载发现。 */
export function configFingerprint(p: string, text?: string): string {
  try {
    const st = statSync(p);
    const body = text ?? readFileSync(p, 'utf8');
    const hash = createHash('sha1').update(body).digest('hex').slice(0, 16);
    return st.mtimeMs + ':' + st.size + ':' + hash;
  } catch { return ''; }
}

export function defaultHome(): string {
  return process.env.AGENT_HUB_HOME ?? join(homedir(), '.agent-hub');
}

/**
 * 从源码构建的 pi CLI 路径（vendor/pi），不依赖本机全局安装的 pi。
 * 可用 AGENT_HUB_PI_CLI 覆盖（测试或换路径时用）。
 */
export function piCliPath(): string {
  if (process.env.AGENT_HUB_PI_CLI) return process.env.AGENT_HUB_PI_CLI;
  // 两种布局都要支持：
  // - 仓库：<repo>/dist/config.js → 上一级是仓库根 → <repo>/vendor/pi/...
  // - 打包：Contents/Resources/hub/config.js → 同级就是 hub → <hub>/vendor/pi/...
  const here = dirname(fileURLToPath(import.meta.url));
  const rel = join('vendor', 'pi', 'packages', 'coding-agent', 'dist', 'bundle', 'cli.js');
  const beside = join(here, rel);
  if (existsSync(beside)) return beside;
  return join(here, '..', rel);
}

export function defaultQuorumConfig(home = defaultHome()): QuorumConfig {
  return {
    enabled: false,
    agentId: 'quorum',
    mode: 'auto',
    intervalS: 60,
    debounceMs: 3000,
    reviewTimeoutS: 180,
    maxActions: 3,
    maxDispatchesPerHour: 20,
    maxReviewsPerHour: 12,
    maxMentionsPerHour: 30,
    dispatchCooldownS: 600,
    maxOpenThreads: 20,
    maxSnapshotThreads: 30,
    agentDir: join(home, 'pi'),
    cwd: join(home, 'quorum-workspace'),
    browse: {
      enabled: false,
      allowHosts: ['chat.deepseek.com'],
      maxPerHour: 3,
      maxToolCallsPerReview: 12,
      chromeProfileDir: join(home, 'chrome-profile'),
    },
  };
}

/**
 * 归一化 browser 中继配置：缺字段补默认值，越界值夹到合法区间，脏数据（非数组/非数字）回退默认。
 * hub.json 是手可改的文件，这里保证下游拿到的形状一定可用。
 */
export function normalizeBrowse(base: QuorumBrowseConfig, raw: Partial<QuorumBrowseConfig> | undefined): QuorumBrowseConfig {
  // 显式给了数组（哪怕是空数组）就按它来：空数组 = 一个都不许去，fail-closed。
  // 只有没给/给错类型时才回退默认值，避免手改 hub.json 时把白名单悄悄打开。
  const hosts = Array.isArray(raw?.allowHosts)
    ? raw!.allowHosts.filter((h): h is string => typeof h === 'string').map((h) => h.trim().toLowerCase()).filter(Boolean)
    : base.allowHosts;
  const clamp = (v: unknown, lo: number, hi: number, dflt: number): number => {
    const n = typeof v === 'number' && Number.isFinite(v) ? Math.round(v) : dflt;
    return Math.max(lo, Math.min(hi, n));
  };
  return {
    enabled: raw?.enabled === true,
    // 空数组保持为空（一个域名都不允许），由上层判为「白名单为空」而禁用浏览
    allowHosts: hosts,
    maxPerHour: clamp(raw?.maxPerHour, 0, 100, base.maxPerHour),
    maxToolCallsPerReview: clamp(raw?.maxToolCallsPerReview, 1, 200, base.maxToolCallsPerReview),
    chromeProfileDir: typeof raw?.chromeProfileDir === 'string' && raw.chromeProfileDir.trim()
      ? raw.chromeProfileDir.trim()
      : base.chromeProfileDir,
    ...(typeof raw?.model === 'string' && raw.model.trim() ? { model: raw.model.trim() } : {}),
    ...(typeof raw?.provider === 'string' && raw.provider.trim() ? { provider: raw.provider.trim() } : {}),
  };
}

/**
 * hub.json 的 hosts 段归一：首项恒为 local；丢弃非法项（非 local 的 id 叫 local、ssh 缺 target）；id 去重保留先出现者。
 * 脏数据不能让 Hub 起不来——非法项静默丢弃，只保留可用宿主。
 */
export function normalizeHosts(raw: unknown): HostSpec[] {
  const list: HostSpec[] = [{ id: 'local', kind: 'local', displayName: '本机' }];
  if (!Array.isArray(raw)) return list;
  const seen = new Set(['local']);
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const r = item as Record<string, unknown>;
    const id = typeof r.id === 'string' ? r.id.trim() : '';
    const kind = r.kind === 'ssh' ? 'ssh' : r.kind === 'local' ? 'local' : null;
    if (!id) { console.warn('[agent-hub] 丢弃 host 条目：缺少 id'); continue; }
    if (id === 'local') continue; // 本机恒在首位；默认配置也声明 local，重复视为无害，静默跳过
    if (seen.has(id)) { console.warn('[agent-hub] 丢弃 host 条目：id 重复 ' + id); continue; }
    if (!kind) { console.warn('[agent-hub] 丢弃 host 条目 ' + id + '：kind 必须是 local 或 ssh'); continue; }
    if (kind === 'ssh') {
      const target = typeof r.target === 'string' ? r.target.trim() : '';
      if (!target) { console.warn('[agent-hub] 丢弃 host 条目 ' + id + '：ssh 宿主必须有 target（user@host）'); continue; }
      list.push({
        id, kind, target,
        cwd: typeof r.cwd === 'string' && r.cwd.trim() ? r.cwd.trim() : undefined,
        displayName: typeof r.displayName === 'string' && r.displayName.trim() ? r.displayName.trim() : id,
      });
    } else {
      list.push({ id, kind, displayName: typeof r.displayName === 'string' && r.displayName.trim() ? r.displayName.trim() : id });
    }
    seen.add(id);
  }
  return list;
}

/** hub.json 的 shell 段归一：只认已知终端 id，脏数据回退默认 warp（fail-closed 到最常用终端）。 */
export function normalizeShell(raw: Partial<{ defaultTerminal: unknown }> | undefined): { defaultTerminal: TerminalId } {
  return { defaultTerminal: isTerminalId(raw?.defaultTerminal) ? raw!.defaultTerminal : 'warp' };
}

export function defaultWakeSpec(runtime: Runtime): WakeSpec {
  switch (runtime) {
    case 'claude':
      // 已验证（本机，2026-10-25）：claude -p 无头模式经 stdin 收提示词，
      // --output-format json 返回 { result, total_cost_usd, usage... }；
      // --disallowedTools 关闭写/执行/联网，保证会诊实例只读。
      // --strict-mcp-config：忽略 ~/.claude.json 等全局 MCP 配置，会诊实例不挂任何 MCP。
      // 这是防失控的结构性闸门——否则会诊实例自己也会拿到 agenthub 工具，可能递归求助。
      return {
        command: 'claude',
        // Task / ToolSearch 必须禁用：会诊实例拿不到 submit_output 时会去「找工具」
        // 或派生 Explore 子任务，实测能把 0.5 美元预算烧穿并让任务 failed。
        // 禁用后它只能走提示词里的 ```json 兜底路径。
        args: ['-p', '--output-format', 'json', '--strict-mcp-config', '--disallowedTools', 'Edit,Write,NotebookEdit,Bash,WebFetch,WebSearch,Task,ToolSearch'],
        stdinPrompt: true,
        parse: 'claude-json',
      };
    case 'dsh':
      // dsh headless profile：任务文本经 stdin（-）送入，JSONL 事件/最终答案走 stdout，诊断走 stderr。
      // 优先使用 DeepSeek Harness 随包 CLI，避免依赖用户 PATH；找不到时回退 PATH 里的 dsh。
      return {
        command: 'dsh', // 不持久化随包绝对路径；wake 时由 waker.resolveCommand 解析随包 CLI 兜底
        args: ['--profile', 'headless', '--json', '-'],
        stdinPrompt: true,
        parse: 'jsonl',
      };
    case 'codex':
      return { command: 'codex', args: ['exec', '--full-auto'], stdinPrompt: true, parse: 'raw' };
    case 'opencode':
      return { command: 'opencode', args: ['run'], stdinPrompt: true, parse: 'raw' };
    case 'pi':
      // 从 vendor/pi 源码构建的 CLI；--print 走一次性、答案走 stdout。
      // Quorum（群主）只做决策，不需要文件/命令工具，因此关闭工具、扩展与 MCP，
      // 既降低成本，也避免群状态里夹带的文本诱导它执行命令。
      return {
        command: piCliPath(),
        args: ['--print', '--no-session', '--no-tools', '--no-extensions', '--no-mcp'],
        stdinPrompt: true,
        parse: 'raw',
      };
    default:
      return { command: '', args: [], stdinPrompt: true, parse: 'raw' };
  }
}

/** 能力解析：显式声明 > 目录声明 > 运行时推断（借鉴 T3 Code ProviderCapabilities）。 */
export function resolveCapabilities(agent: Pick<Agent, 'runtime' | 'wakeMode' | 'wake' | 'capabilities'>): AgentCapabilities {
  const explicit = agent.capabilities ?? {};
  const runtime = canonicalRuntime(agent.runtime);
  const catalog = findCatalogEntry(runtime)?.capabilities ?? {};
  return {
    // steer 必须由真实 stdin 能力决定：catalog.steer 只是展示元数据，不能凭它 keepStdinOpen，
    // 否则以 stdin EOF 结束的 CLI 会永远不退出（thread-send-smoke 的 fake-claude 回归）。
    steer: explicit.steer ?? (agent.wake.steerable === true),
    sessionResume: explicit.sessionResume ?? catalog.sessionResume ?? (runtime === 'claude'),
    worktree: explicit.worktree ?? catalog.worktree ?? (runtime === 'claude' || runtime === 'codex' || runtime === 'opencode' || runtime === 'pi'),
    structuredOutput: explicit.structuredOutput ?? (agent.wakeMode === 'consult'),
    mcp: explicit.mcp ?? false,
    fork: explicit.fork ?? false,
  };
}

/** 角色归一：steward（旧名）→ quorum；无法识别时返回 undefined 交给推断 */
function normalizeRole(role: string | undefined): AgentRole | undefined {
  if (role === 'steward') return 'quorum';
  if (role === 'quorum' || role === 'human' || role === 'member') return role;
  return undefined;
}

/** 会诊实例必须结构性禁用的工具：写/执行/联网 + 派生子任务 + 工具检索。 */
const CONSULT_BLOCKED_TOOLS = ['Task', 'ToolSearch'];

/**
 * 读时迁移：老 hub.json 里的 claude wake 没有 Task/ToolSearch 禁用项。
 * 只要带了 --strict-mcp-config（= 只读会诊实例），就把这两个补进 --disallowedTools，
 * 防止 Agent 为了找 submit_output 而派生 Explore 子任务把预算烧穿。
 * 不写回文件；下次 saveConfig 时自然持久化。
 */
function hardenConsultWake(wake: WakeSpec): WakeSpec {
  const ensureJson = (next: WakeSpec): WakeSpec => {
    const cmd = String(next.command || '');
    if (next.parse !== 'jsonl' || next.args.includes('--json') || !(cmd === 'dsh' || cmd.endsWith('/dsh'))) return next;
    const dash = next.args.lastIndexOf('-');
    const args = dash >= 0 ? [...next.args.slice(0, dash), '--json', ...next.args.slice(dash)] : [...next.args, '--json'];
    return {...next, args};
  };
  let args = Array.isArray(wake.args) ? [...wake.args] : [];
  // 用户要求不设成本上限：去掉旧的 --max-budget-usd，避免每次会诊被 0.5 美元截断。
  const budgetIndex = args.indexOf('--max-budget-usd');
  if (budgetIndex >= 0) args.splice(budgetIndex, budgetIndex + 1 < args.length ? 2 : 1);
  if (!args.includes('--strict-mcp-config')) return ensureJson({...wake, args});
  const i = args.indexOf('--disallowedTools');
  if (i < 0 || i + 1 >= args.length) return ensureJson({...wake, args});
  const current = String(args[i + 1]).split(',').map((s) => s.trim()).filter(Boolean);
  const merged = Array.from(new Set([...current, ...CONSULT_BLOCKED_TOOLS]));
  if (merged.length === current.length) return ensureJson({...wake, args});
  args[i + 1] = merged.join(',');
  return ensureJson({ ...wake, args });
}

export function makeAgent(partial: Partial<Agent> & { id: string; runtime: Runtime }, opts: {legacyDshMigration?: boolean} = {}): Agent {
  // 桌面 Agent 老配置里常见 wakeMode=manual + wake.command=''：本机一旦探测到随包
  // DSH CLI，就把这些条目迁移成可无头唤醒的成员。显式非空 wake.command 永远优先。
  const bundledDsh = resolveBundledDesktopCli('dsh');
  const wakeCommand = typeof partial.wake?.command === 'string' ? partial.wake.command.trim() : '';
  const wakeArgs = Array.isArray(partial.wake?.args) ? partial.wake.args.map(String) : [];
  // 上一版本落盘的 dsh 默认 wake（command 'dsh' + headless/- + parse raw）也算「未配置」，需要迁移。
  const isLegacyDshDefaultWake = wakeCommand === 'dsh'
    && partial.wake?.parse === 'raw'
    && wakeArgs.length === 2 && wakeArgs[0] === 'headless' && wakeArgs[1] === '-';
  const hasExplicitCommand = wakeCommand.length > 0 && !isLegacyDshDefaultWake;
  const runtimeIsDsh = canonicalRuntime(partial.runtime) === 'dsh';
  const dshIdentity = runtimeIsDsh && ['dsh-desktop', 'dsh-main'].some((key) => key === partial.runtime || key === partial.id);
  const dshFamilyManual = partial.wakeMode === 'manual' && runtimeIsDsh
    && wakeArgs.length === 0 && (!partial.wake?.parse || partial.wake.parse === 'raw');
  // 只做 loadConfig 的老配置迁移：POST /v1/agents 的显式 wake_mode 不能被悄悄改写；id 不再单独决定 runtime 家族。
  const dshFamily = runtimeIsDsh;
  const useBundledDshWake = opts.legacyDshMigration === true && !!bundledDsh && !hasExplicitCommand
    && (dshIdentity || dshFamilyManual || (isLegacyDshDefaultWake && dshFamily));
  if (useBundledDshWake) console.warn('[agent-hub] legacy 配置迁移: ' + partial.id + ' 升级 wake 配置（保留 wakeMode/dispatchable）');
  // 迁移只升级可识别的旧 wake 配置；用户显式选择的 manual 与 dispatchable:false 必须保留。
  const wakeMode = partial.wakeMode ?? 'consult';
  // 旧配置里的 role: 'steward' 在这里归一成 'quorum'（读时迁移，写回即新名）
  const role: AgentRole = normalizeRole(partial.role)
    ?? (partial.runtime === 'human' || partial.id === 'human' ? 'human'
      : partial.id === 'steward' || partial.id === 'quorum' ? 'quorum' : 'member');
  const wake = hardenConsultWake(
    useBundledDshWake
      ? {...(partial.wake ?? {}), ...defaultWakeSpec('dsh')}
      : partial.wake ?? (wakeMode === 'consult' ? defaultWakeSpec(canonicalRuntime(partial.runtime) as Runtime) : { command: '', args: [], stdinPrompt: true, parse: 'raw' }),
  );
  return {
    id: partial.id,
    runtime: partial.runtime,
    displayName: partial.displayName ?? partial.id,
    cwd: partial.cwd ?? process.cwd(),
    skills: partial.skills ?? [],
    wakeMode,
    wake,
    role,
    dispatchable: partial.dispatchable ?? role === 'member',
    capabilities: partial.capabilities,
    token: partial.token ?? newToken(),
    createdAt: partial.createdAt ?? nowIso(),
  };
}

export function defaultConfig(home: string): HubConfig {
  return {
    port: 7676,
    host: '127.0.0.1',
    home,
    shell: { defaultTerminal: 'warp' },
    hosts: [{ id: 'local', kind: 'local', displayName: '本机' }],
    connectors: [],
    quorum: defaultQuorumConfig(home),
    limits: {
      maxHops: 4,
      budgetTokens: 200000,
      ratePerMin: 10,
      humanMentionRatePerMin: 30,
      consultTimeoutS: 120,
      maxConcurrentPerAgent: 1,
      maxReplyChars: 20000,
    },
    agents: [],
  };
}

export function configPath(home: string): string {
  return join(home, 'hub.json');
}

/**
 * 只读地取端口：文件不存在或读坏了都回默认值，绝不创建 hub.json。
 * 服务化的 dry-run / print / status 只需要端口号；用 loadConfig 会在一个
 * 还没初始化的 home 里顺手落下带 token 的文件，属于"检查动作产生副作用"。
 */
export function peekPort(home: string): number {
  const fallback = defaultConfig(home).port;
  try {
    const p = configPath(home);
    if (!existsSync(p)) return fallback;
    const raw = JSON.parse(readFileSync(p, 'utf8')) as { port?: unknown };
    const n = Number(raw.port);
    return Number.isInteger(n) && n > 0 && n <= 65535 ? n : fallback;
  } catch {
    return fallback;
  }
}

/**
 * 只读读取配置：文件不存在时返回 null，不创建目录也不写文件。
 * doctor 这类诊断路径必须用它——否则「检查空 home」这个动作本身就会创建 hub.json。
 */
export function peekConfig(home: string): HubConfig | null {
  const p = configPath(home);
  if (!existsSync(p)) return null;
  let text = '';
  try { text = readFileSync(p, 'utf8'); } catch { return null; }
  if (!text.trim()) return null;
  // 先只读校验 JSON：loadConfig 在解析失败时会把 hub.json 改名成
  // hub.json.corrupt-<ts>，doctor 只是「看看配置」不该改动用户文件。
  try {
    JSON.parse(text);
  } catch {
    return null;
  }
  try {
    return loadConfig(home);
  } catch {
    return null;
  }
}

/** 归一连接器：只认 webhook；id/agentId/secret 不合法就丢弃该条并告警（不拖垮 Hub）。 */
export function normalizeConnectors(raw: unknown): import('./types.js').ConnectorConfig[] {
  if (!Array.isArray(raw)) return [];
  const out: import('./types.js').ConnectorConfig[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    const r = item as Partial<import('./types.js').ConnectorConfig>;
    const id = typeof r.id === 'string' ? r.id.trim() : '';
    if (!/^[a-zA-Z0-9._-]+$/.test(id) || seen.has(id)) continue;
    if (r.kind !== 'webhook') continue;
    const agentId = typeof r.agentId === 'string' ? r.agentId.trim() : '';
    const secret = typeof r.secret === 'string' ? r.secret : '';
    if (!agentId || secret.length < 16) {
      console.warn('[agent-hub] 连接器 ' + id + ' 缺少 agentId 或 secret 少于 16 字符，已忽略');
      continue;
    }
    const replyUrl = typeof r.replyUrl === 'string' ? r.replyUrl.trim() : '';
    // 只接受 http(s)：避免把签名 POST 到 file:// 之类的本地协议。
    if (replyUrl && !/^https?:\/\//i.test(replyUrl)) {
      console.warn('[agent-hub] 连接器 ' + id + ' 的 replyUrl 不是 http(s)，已忽略回帖地址');
    }
    seen.add(id);
    out.push({ id, kind: 'webhook', agentId, secret, ...(replyUrl && /^https?:\/\//i.test(replyUrl) ? { replyUrl } : {}) });
  }
  return out;
}

export function loadConfig(home: string): HubConfig {
  const p = configPath(home);
  if (!existsSync(p)) {
    const cfg = defaultConfig(home);
    mkdirSync(home, { recursive: true });
    // 首次创建就要 0600：hub.json 里是全部 Agent token，默认 0644 会有一段时间可被同机他人读取。
    writeFileSync(p, JSON.stringify(cfg, null, 2) + '\n', { mode: 0o600 });
    cfg.__stamp = configFingerprint(p);
    return withBaseline(cfg);
  }
  let text = '';
  try { text = readFileSync(p, 'utf8'); } catch { text = ''; }
  if (!text.trim()) {
    // 空文件/读取失败也要给出指纹，否则 maybeReload 的条件恒成立，会每个请求都重载一次。
    const cfg = defaultConfig(home);
    cfg.__stamp = configFingerprint(p);
    return withBaseline(cfg);
  }
  let raw: Partial<HubConfig> & { steward?: Partial<QuorumConfig> };
  try { raw = JSON.parse(text) as Partial<HubConfig> & { steward?: Partial<QuorumConfig> }; } catch (err) {
    // 配置损坏时不要把 Hub 打死：退到默认配置，把损坏文件留成 .corrupt 供人工排查。
    try { renameSync(p, p + '.corrupt-' + Date.now()); } catch { /* 尽力而为 */ }
    console.error('[agent-hub] hub.json 损坏，已备份并回退默认配置: ' + String(err instanceof Error ? err.message : err));
    // 损坏文件已被 rename 走，此处 p 不存在、指纹必然为空串；不写 __stamp，
    // 让 maybeReload 的 `stamp &&` 短路，避免用空串参与比较。
    return withBaseline(defaultConfig(home));
  }
  const cfg = defaultConfig(home);
  cfg.port = raw.port ?? cfg.port;
  cfg.host = raw.host ?? cfg.host;
  cfg.shell = normalizeShell(raw.shell);
  cfg.hosts = normalizeHosts((raw as { hosts?: unknown }).hosts);
  cfg.connectors = normalizeConnectors((raw as { connectors?: unknown }).connectors);
  cfg.limits = { ...cfg.limits, ...(raw.limits ?? {}) };
  // 配置键 quorum 为主；steward 是旧键，仍能读（写回时统一成 quorum）
  const quorumRaw = raw.quorum ?? raw.steward;
  cfg.quorum = { ...defaultQuorumConfig(home), ...(quorumRaw ?? {}), enabled: quorumRaw?.enabled === true };
  cfg.quorum.browse = normalizeBrowse(defaultQuorumConfig(home).browse!, quorumRaw?.browse);
  cfg.agents = (raw.agents ?? []).map((a) => makeAgent(a as Agent, {legacyDshMigration: true}));
  cfg.__stamp = configFingerprint(p, text);
  return withBaseline(cfg);
}

// __mtime 已由 __stamp（mtime + size + 内容哈希）取代，不再保留写而不读的死字段。
const INTERNAL_CONFIG_KEYS = new Set(['__baseline', '__stamp']);

function stripInternal(cfg: HubConfig): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(cfg)) {
    if (!INTERNAL_CONFIG_KEYS.has(k)) out[k] = v;
  }
  return out;
}

function withBaseline(cfg: HubConfig): HubConfig {
  cfg.__baseline = JSON.stringify(stripInternal(cfg));
  return cfg;
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}

/** agents 是数组，按 id 做三方合并，避免两个进程各加一个 Agent 时互相覆盖。 */
function mergeAgentList(base: Agent[], latest: Agent[], next: Agent[]): Agent[] {
  const out = [...latest];
  const index = new Map(out.map((a, i) => [a.id, i]));
  const nextById = new Map(next.map((a) => [a.id, a]));
  for (const b of base) {
    const n = nextById.get(b.id);
    const at = index.get(b.id);
    if (!n) {
      if (at !== undefined) {
        out.splice(at, 1);
        index.clear();
        out.forEach((a, i) => index.set(a.id, i));
      }
      continue;
    }
    if (JSON.stringify(b) !== JSON.stringify(n) && at !== undefined) out[at] = n;
  }
  const baseIds = new Set(base.map((a) => a.id));
  for (const n of next) {
    if (!baseIds.has(n.id) && !index.has(n.id)) {
      index.set(n.id, out.length);
      out.push(n);
    }
  }
  return out;
}

/** 三方合并：以 latest 为底，只把本进程相对 baseline 改过的字段覆盖上去。 */
function mergePlain(
  base: Record<string, unknown>,
  latest: Record<string, unknown>,
  next: Record<string, unknown>,
): Record<string, unknown> {
  const out: Record<string, unknown> = { ...latest };
  const keys = new Set([...Object.keys(base), ...Object.keys(next)]);
  for (const key of keys) {
    if (INTERNAL_CONFIG_KEYS.has(key)) continue;
    const b = base[key];
    const l = latest[key];
    const n = next[key];
    if (JSON.stringify(b) === JSON.stringify(n)) continue; // 本进程没改这个字段
    if (key === 'agents' && Array.isArray(b) && Array.isArray(n) && Array.isArray(l)) {
      out[key] = mergeAgentList(b as Agent[], l as Agent[], n as Agent[]);
      continue;
    }
    if (isPlainObject(b) && isPlainObject(n) && isPlainObject(l)) {
      out[key] = mergePlain(b, l, n);
      continue;
    }
    out[key] = n;
  }
  return out;
}

function writeConfigFile(p: string, plain: Record<string, unknown>): void {
  // 先写同目录临时文件再 rename：rename 在同一文件系统上是原子的。
  const tmp = p + '.tmp-' + process.pid + '-' + Date.now();
  // 一开始就按 0600 创建：hub.json 含全部 token，默认 0644 落盘会有权限窗口。
  writeFileSync(tmp, JSON.stringify(plain, null, 2) + '\n', { mode: 0o600 });
  try { renameSync(tmp, p); } catch (err) {
    try { unlinkSync(tmp); } catch { /* 清理失败不阻塞 */ }
    // mode 只在「创建」时生效：文件已存在时这里写出来还是原权限。
    // 先写完再显式 chmod，最后才抛错 —— 否则用户既拿不到新配置，
    // 又留下一个 0644 的旧文件（里面有全部 token）。
    try {
      writeFileSync(p, JSON.stringify(plain, null, 2) + '\n', { mode: 0o600 });
      chmodSync(p, 0o600);
    } catch { /* 落盘失败：保留原始 err 更有诊断价值 */ }
    throw err;
  }
  try { chmodSync(p, 0o600); } catch { /* 忽略：文件系统不支持 */ }
}

/** cross-process 写锁：mkdir/open wx 都是原子的；超过 10s 的锁视为陈旧。 */
function withConfigLock<T>(p: string, fn: () => T): T {
  const lock = p + '.lock';
  const deadline = Date.now() + 5000;
  for (;;) {
    try {
      const fd = openSync(lock, 'wx');
      try { writeFileSync(fd, String(process.pid)); } finally { closeSync(fd); }
      break;
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (code !== 'EEXIST') throw err;
      try {
        const st = statSync(lock);
        if (Date.now() - st.mtimeMs > 10_000) { unlinkSync(lock); continue; }
      } catch { /* 锁刚被释放 */ }
      if (Date.now() > deadline) throw new Error('hub.json 配置锁超时: ' + lock);
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50);
    }
  }
  try { return fn(); } finally { try { unlinkSync(lock); } catch { /* 已释放 */ } }
}

export function saveConfig(cfg: HubConfig): void {
  mkdirSync(cfg.home, { recursive: true });
  const p = configPath(cfg.home);
  withConfigLock(p, () => {
    // 锁内重新读最新文件，以它为底做三方合并：
    // 别的进程改过的字段保留，只覆盖本进程相对 baseline 改过的字段。
    let latest: HubConfig | null = null;
    try {
      const text = readFileSync(p, 'utf8');
      if (text.trim()) latest = JSON.parse(text) as HubConfig;
    } catch { latest = null; }
    let merged = cfg;
    if (latest && cfg.__baseline) {
      try {
        const base = JSON.parse(cfg.__baseline) as HubConfig;
        merged = mergePlain(
          base as unknown as Record<string, unknown>,
          latest as unknown as Record<string, unknown>,
          cfg as unknown as Record<string, unknown>,
        ) as unknown as HubConfig;
      } catch { merged = cfg; }
    }
    writeConfigFile(p, stripInternal(merged));
    Object.assign(cfg, merged);
    cfg.__baseline = JSON.stringify(stripInternal(cfg));
    cfg.__stamp = configFingerprint(p);
  });
}

/** 按 id / 运行时 / 显示名解析目标 Agent */
export function resolveAgent(cfg: HubConfig, ref: string): Agent | undefined {
  return cfg.agents.find((a) => a.id === ref)
    ?? cfg.agents.find((a) => a.runtime === ref)
    ?? cfg.agents.find((a) => a.displayName === ref);
}
