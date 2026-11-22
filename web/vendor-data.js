/**
 * 各厂商标准 Agent 元数据与浏览器预览默认群聊。
 */
(function () {
  'use strict';

  const VENDOR_AGENTS = [
    {
      id: 'claude-consult',
      runtime: 'claude',
      displayName: 'Claude 会诊实例',
      vendor: 'Anthropic',
      wakeMode: 'consult',
      iconSvg: 'assets/claude.svg',
      desc: '无头会诊进程 · 只读运行 · 答完即退',
      webUrl: 'https://claude.ai',
      configFile: '~/.claude.json',
    },
    {
      id: 'dsh-main',
      runtime: 'dsh',
      displayName: 'DeepSeek Harness 主会话',
      vendor: 'DeepSeek',
      wakeMode: 'manual',
      iconChar: 'D',
      desc: '当前主交互会话 · 深度思考 R1',
      webUrl: 'https://chat.deepseek.com',
      configFile: '~/.dsh/profiles/desktop/cordis.patch.yml',
    },
    {
      id: 'claude-main',
      runtime: 'claude',
      displayName: 'Claude 桌面端主会话',
      vendor: 'Anthropic',
      wakeMode: 'manual',
      iconSvg: 'assets/claude.svg',
      desc: 'Claude Desktop 宿主会话',
      webUrl: 'https://claude.ai',
      configFile: '~/.claude.json',
    },
    {
      id: 'opencode-main',
      runtime: 'opencode',
      displayName: 'OpenCode CLI Agent',
      vendor: 'OpenCode / Warp',
      wakeMode: 'manual',
      iconSvg: 'assets/terminal.svg',
      desc: '终端轻量 CLI Agent',
      webUrl: 'https://opencode.ai',
      configFile: '~/.config/opencode/opencode.json',
    },
    {
      id: 'chatgpt-web',
      runtime: 'generic',
      displayName: 'ChatGPT (网页版 AI)',
      vendor: 'OpenAI',
      wakeMode: 'manual',
      iconSvg: 'assets/agentmode.svg',
      desc: '网页版 AI · 人工中继接入',
      webUrl: 'https://chatgpt.com',
      configFile: '无 (人工中继)',
    },
    {
      id: 'human',
      runtime: 'human',
      displayName: '人类观察员',
      vendor: 'Human',
      wakeMode: 'manual',
      iconChar: 'H',
      desc: '人类指挥官与审批',
      webUrl: '',
      configFile: '内置受信',
    },
    {
      id: 'pi-consult',
      runtime: 'pi',
      displayName: 'pi 会诊实例',
      vendor: 'pi (vendor/pi 源码构建)',
      wakeMode: 'consult',
      iconSvg: 'assets/terminal.svg',
      desc: '只读会诊 · --no-tools · 经 OpenRouter 免费模型',
      webUrl: '',
      configFile: 'vendor/pi（随仓库构建）',
    },
    {
      id: 'deepseek-web',
      runtime: 'generic',
      displayName: 'DeepSeek 网页版',
      vendor: 'DeepSeek',
      wakeMode: 'manual',
      iconSvg: 'assets/agentmode.svg',
      desc: '网页版 AI · 人工中继：控制台开网页版提问，答案贴回线程',
      webUrl: 'https://chat.deepseek.com',
      configFile: '无（人工中继）',
    },
  ];

  const DEFAULT_GROUPS = [
    {
      id: 'group_general_consult',
      name: '跨厂商联合会诊群',
      pinned: true,
      members: ['dsh-main', 'claude-consult', 'opencode-main', 'human'],
      messages: [],
    },
  ];

  window.__quorumDefaults = { VENDOR_AGENTS, DEFAULT_GROUPS };
})();
