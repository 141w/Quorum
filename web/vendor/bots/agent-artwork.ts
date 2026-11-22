/**
 * agent-artwork 垫片（移植自 refs/agent-hud-open/src/packages/hud/src/agent-artwork.ts）。
 *
 * C8：用户明确授权解除「不引第三方商标图」约束。素材改为参考项目原厂多色 PNG
 * （C7 已复制到 web/assets/），bot 动画因此能保留 logo 的完整形状与配色——
 * 原版的 bot 系统本来就是用这些 256×256 多色图驱动程序化绘制的。
 *
 * 原版的 vendors 映射表、aliases、agentArtworkKey 归一化逻辑逐行保留——那部分是
 * 纯字符串逻辑，与素材无关。
 */

/** Quorum 的 vendor key → 原厂多色 PNG（C7 已复制进 web/assets/）。
 *  深/浅处理照参考源码 agent-artwork.ts:145-147：opencode 深色栏用 dark 版。 */
const QUIORUM_ART: Record<string, string> = {
  claude: 'assets/claude.png',
  opencode: 'assets/opencode-dark.png',
  pi: 'assets/pi.png',
  openai: 'assets/chatgpt.png',
  deepseek: 'assets/deepseek.png',
};

export interface AgentArtwork {
  key: string;
  vendor: string;
  file: string;
  url: string;
  template: boolean;
  tint: string | null;
}

/** 原版 agent-artwork.ts:112-115 的归一化 + aliases，逐行保留。 */
const aliases: Readonly<Record<string, string>> = {
  'claude-code': 'claude',
  anthropic: 'claude',
  chatgpt: 'openai',
  codex: 'openai',
  'codex-cli': 'openai',
  'github-copilot': 'copilot',
  'grok-cli': 'grok',
  'opencode-go': 'opencode',
  'opencode-dark': 'opencode',
  qoderwork: 'qoder-work',
  'qoder-dark': 'qoder',
};
const normalize = (source: string) =>
  source.trim().toLowerCase().replace(/[\s_]+/g, '-');

export function agentArtworkKey(source: string): string {
  const key = normalize(source);
  return aliases[key] ?? key;
}

export function agentVendorName(source: string): string {
  const key = agentArtworkKey(source);
  return key === 'openai' ? 'OpenAI' : source;
}

/**
 * 原版返回 { url, tint }；tint 的取值规则保留原版语义：
 *   template 类 → 主题前景色（dark #ffffff / light #1d1d1f）
 *   ChatGPT     → 固定品牌色 #10a37f
 *   其余        → null（保留原图每一像素）
 * Quorum 侧改为：有 SVG 的一律 template（用 tint 上色，让 logo 承载状态色），
 * 没有 SVG 的返回 null → BotMark 走 renderLogo/HUDArtwork 的通用图标回落。
 */
/**
 * Quorum 的 agent id 形如 claude-consult / claude-main / opencode-main / pi-consult /
 * chatgpt-web / deepseek-web——带用途后缀。参考项目的 vendor key 是 claude / opencode /
 * pi / openai / deepseek。先按 Quorum 的后缀规则归一再查表。
 */
const QUIORUM_IDS: Record<string, string> = {
  'claude-consult': 'claude',
  'claude-main': 'claude',
  'claude-code': 'claude',
  'opencode-main': 'opencode',
  'opencode-consult': 'opencode',
  'pi-consult': 'pi',
  'chatgpt-web': 'openai',
  'deepseek-web': 'deepseek',
  'quorum': 'pi',       // Quorum 群主跑在 pi runtime 上
  'steward': 'pi',      // 旧名
  'grok-main': 'grok',
  'qwen-main': 'qwen',
  'kimi-main': 'kimi',
  'cursor-main': 'cursor',
  'glm-main': 'glm',
};

/** 解析出真正的 vendor key：Quorum id → 参考项目 key。loadArtwork 与 makeForm 必须用同一个。 */
export function resolveVendorKey(source: string): string {
  const raw = source.trim().toLowerCase();
  const key = QUIORUM_IDS[raw] ?? agentArtworkKey(source);
  if (QUIORUM_ART[key]) return key;
  const stripped = raw.replace(/-(consult|main|web|cli|agent)$/, '');
  return QUIORUM_ART[stripped] ? stripped : key;
}

export function agentArtwork(source: string, light = false): AgentArtwork | null {
  const raw = source.trim().toLowerCase();
  const key = resolveVendorKey(raw);
  const file = QUIORUM_ART[key];
  if (!file) {
    // 兜底：剥掉 Quorum 的用途后缀再试一次（-consult / -main / -web / -cli）
    const stripped = raw.replace(/-(consult|main|web|cli|agent)$/, '');
    const alt = QUIORUM_ART[stripped] ? stripped : null;
    if (!alt) return null;
    const t = alt === 'openai' ? '#10a37f' : alt === 'pi' ? (light ? '#1d1d1f' : '#ffffff') : null;
    return { key: alt, vendor: alt, file: QUIORUM_ART[alt], url: QUIORUM_ART[alt], template: t !== null, tint: t };
  }
  // C8：tint 口径完全照参考源码 agent-artwork.ts:156-163——
  //   ChatGPT(openai) → 固定品牌色 #10a37f
  //   template 类(pi) → 主题前景色（深 #ffffff / 浅 #1d1d1f）
  //   其余(claude/deepseek/opencode) → null，保留原图每一像素（多色 bot 的关键）
  const isChatGPT = key === 'openai';
  const isTemplateKey = key === 'pi';
  const tint = isChatGPT
    ? '#10a37f'
    : isTemplateKey
      ? (light ? '#1d1d1f' : '#ffffff')
      : null;
  return {
    key,
    vendor: key,
    file,
    url: file,
    template: isChatGPT || isTemplateKey,
    tint,
  };
}
