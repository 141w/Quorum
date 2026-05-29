/* ============================================================
   Quorum Desktop — i18n Module
   Simple key-based translation with zh/en support
   ============================================================ */

const _locales = {
  en: {
    // Nav
    'nav.home': 'New Session',
    'nav.history': 'Sessions',
    'nav.agents': 'Agents',
    'nav.stats': 'Token Stats',
    'nav.settings': 'Settings',
    'nav.workspace': 'Workspace',
    'nav.file_explorer': 'File Explorer',
    'nav.git': 'Git',
    'nav.tasks': 'Tasks',
    'nav.recent': 'Recent',
    'nav.lang': 'EN',

    // Home
    'home.title': 'New Session',
    'home.badge': 'desktop v0.1',
    'home.cmd': 'History',
    'home.hero.title': 'What do you want to build?',
    'home.hero.sub': 'Describe your requirement. Agents will collaborate, debate, and execute.',
    'home.project': '[+] Project Directory',
    'home.browse': 'Browse',
    'home.requirement': '[x] Requirement',
    'home.requirement.placeholder': 'Describe what you want to build...',
    'home.requirement.hint': 'Tip: be specific about tech stack, constraints, and acceptance criteria',
    'home.agents': '[x] Agent Team',
    'home.mode': '[x] Decision Mode',
    'home.mode.threshold.desc': 'Auto-advance at 85%+ confidence',
    'home.mode.weighted_vote.desc': 'Weighted voting after discussion',
    'home.mode.debate.desc': 'Structured debate for critical items',
    'home.start': '\u25B8 Start Collaboration',
    'home.starting': 'Creating...',
    'home.recent': 'Recent Sessions',
    'home.no_recent': 'No sessions yet.',
    'home.error.empty': 'Requirement cannot be empty',
    'home.error.agents': 'Select at least one agent',
    'home.project.placeholder': '/path/to/your/project',

    // Session
    'session.title': 'Session',
    'session.confidence': 'Confidence',
    'session.tools': 'Tools',
    'session.files': 'Files',
    'session.tasks': 'Tasks',
    'session.no_tools': 'No tool calls yet.',
    'session.tool_calls': 'Tool Calls',
    'session.file_changes': 'File Changes',
    'session.no_messages': 'No messages yet.',
    'session.chat.placeholder': 'Type a message or @mention an agent... (Esc to cancel)',
    'session.send': 'Send',
    'session.pause': '\u23F8 Pause',
    'session.resume': '\u25B6 Resume',
    'session.advance': '\u23E9 Advance',
    'session.thinking': 'is thinking...',
    'session.compacted': 'Context compacted \u2014 history shortened to fit context window',
    'session.file_changes_empty': 'File changes will appear here during execution.',
    'session.tasks_empty': 'Tasks will appear here after decomposition.',

    // History
    'history.title': 'Session History',
    'history.uuid': 'UUID',
    'history.title_col': 'Title',
    'history.status': 'Status',
    'history.conf': 'Conf',
    'history.created': 'Created',
    'history.no_sessions': 'No sessions found.',

    // Agents
    'agents.title': 'Agent Team',
    'agents.authority': 'Authority',
    'agents.builtin': 'Built-in',
    'agents.custom': 'Custom',

    // Stats
    'stats.title': 'Token Statistics',
    'stats.session': 'Session',
    'stats.agent': 'Agent',
    'stats.msgs': 'Msgs',
    'stats.prompt': 'Prompt',
    'stats.compl': 'Compl.',
    'stats.total': 'Total',
    'stats.model': 'Model',
    'stats.no_data': 'No token data yet. Run a session first.',

    // Settings
    'settings.title': 'Settings',
    'settings.model_test': '[x] Model Test',
    'settings.test_btn': 'Test LLM Connection',
    'settings.testing': 'Testing...',
    'settings.api_key': '[x] API Key',
    'settings.api_key.placeholder': 'Enter API key for authentication',
    'settings.api_key.save': 'Save',
    'settings.api_key.saved': 'Saved. Reload to apply.',
    'settings.about': '[x] About',
    'settings.about.desc': 'Quorum \u2014 multi-agent consensus engine',
    'settings.about.version': 'Desktop v0.1 \u00B7 Backend:',
    'settings.backend.connected': 'connected',
    'settings.backend.disconnected': 'disconnected',
    'settings.backend.checking': 'checking...',
  },

  zh: {
    // Nav
    'nav.home': '\u65B0\u5EFA\u4F1A\u8BDD',
    'nav.history': '\u4F1A\u8BDD\u5217\u8868',
    'nav.agents': '\u667A\u80FD\u4F53',
    'nav.stats': 'Token \u7EDF\u8BA1',
    'nav.settings': '\u8BBE\u7F6E',
    'nav.workspace': '\u5DE5\u4F5C\u533A',
    'nav.file_explorer': '\u6587\u4EF6\u6D4F\u89C8',
    'nav.git': 'Git',
    'nav.tasks': '\u4EFB\u52A1',
    'nav.recent': '\u6700\u8FD1',
    'nav.lang': '\u4E2D',

    // Home
    'home.title': '\u65B0\u5EFA\u4F1A\u8BDD',
    'home.badge': '\u684C\u9762\u7248 v0.1',
    'home.cmd': '\u5386\u53F2',
    'home.hero.title': '\u4F60\u60F3\u6784\u5EFA\u4EC0\u4E48\uFF1F',
    'home.hero.sub': '\u63CF\u8FF0\u4F60\u7684\u9700\u6C42\uFF0C\u667A\u80FD\u4F53\u5C06\u534F\u4F5C\u3001\u8FA9\u8BBA\u3001\u6267\u884C\u3002',
    'home.project': '[+] \u9879\u76EE\u76EE\u5F55',
    'home.browse': '\u6D4F\u89C8',
    'home.requirement': '[x] \u9700\u6C42',
    'home.requirement.placeholder': '\u63CF\u8FF0\u4F60\u60F3\u6784\u5EFA\u4EC0\u4E48...',
    'home.requirement.hint': '\u63D0\u793A\uFF1A\u8BF7\u5177\u4F53\u8BF4\u660E\u6280\u672F\u6808\u3001\u7EA6\u675F\u6761\u4EF6\u548C\u9A8C\u6536\u6807\u51C6',
    'home.agents': '[x] \u667A\u80FD\u4F53\u56E2\u961F',
    'home.mode': '[x] \u51B3\u7B56\u6A21\u5F0F',
    'home.mode.threshold.desc': '\u7F6E\u4FE1\u5EA6 \u2265 85% \u81EA\u52A8\u63A8\u8FDB',
    'home.mode.weighted_vote.desc': '\u8BA8\u8BBA\u540E\u52A0\u6743\u6295\u7968',
    'home.mode.debate.desc': '\u5173\u952E\u9879\u76EE\u7ED3\u6784\u5316\u8FA9\u8BBA',
    'home.start': '\u25B8 \u5F00\u59CB\u534F\u4F5C',
    'home.starting': '\u521B\u5EFA\u4E2D...',
    'home.recent': '\u6700\u8FD1\u4F1A\u8BDD',
    'home.no_recent': '\u6682\u65E0\u4F1A\u8BDD',
    'home.error.empty': '\u9700\u6C42\u4E0D\u80FD\u4E3A\u7A7A',
    'home.error.agents': '\u8BF7\u81F3\u5C11\u9009\u62E9\u4E00\u4E2A\u667A\u80FD\u4F53',
    'home.project.placeholder': '\u8DEF\u5F84/\u5230/\u4F60\u7684\u9879\u76EE',

    // Session
    'session.title': '\u4F1A\u8BDD',
    'session.confidence': '\u7F6E\u4FE1\u5EA6',
    'session.tools': '\u5DE5\u5177',
    'session.files': '\u6587\u4EF6',
    'session.tasks': '\u4EFB\u52A1',
    'session.no_tools': '\u6682\u65E0\u5DE5\u5177\u8C03\u7528',
    'session.tool_calls': '\u5DE5\u5177\u8C03\u7528',
    'session.file_changes': '\u6587\u4EF6\u53D8\u66F4',
    'session.no_messages': '\u6682\u65E0\u6D88\u606F',
    'session.chat.placeholder': '\u8F93\u5165\u6D88\u606F\u6216 @\u63D0\u53CA\u667A\u80FD\u4F53...\uFF08Esc \u53D6\u6D88\uFF09',
    'session.send': '\u53D1\u9001',
    'session.pause': '\u23F8 \u6682\u505C',
    'session.resume': '\u25B6 \u6062\u590D',
    'session.advance': '\u23E9 \u63A8\u8FDB',
    'session.thinking': '\u6B63\u5728\u601D\u8003...',
    'session.compacted': '\u4E0A\u4E0B\u6587\u5DF2\u538B\u7F29 \u2014 \u5386\u53F2\u8BB0\u5F55\u5DF2\u7F29\u77ED\u4EE5\u9002\u5E94\u4E0A\u4E0B\u6587\u7A97\u53E3',
    'session.file_changes_empty': '\u6267\u884C\u8FC7\u7A0B\u4E2D\u7684\u6587\u4EF6\u53D8\u66F4\u5C06\u663E\u793A\u5728\u8FD9\u91CC\u3002',
    'session.tasks_empty': '\u5206\u89E3\u540E\u7684\u4EFB\u52A1\u5C06\u663E\u793A\u5728\u8FD9\u91CC\u3002',

    // History
    'history.title': '\u4F1A\u8BDD\u5386\u53F2',
    'history.uuid': 'UUID',
    'history.title_col': '\u6807\u9898',
    'history.status': '\u72B6\u6001',
    'history.conf': '\u7F6E\u4FE1',
    'history.created': '\u521B\u5EFA',
    'history.no_sessions': '\u6682\u65E0\u4F1A\u8BDD\u3002',

    // Agents
    'agents.title': '\u667A\u80FD\u4F53\u56E2\u961F',
    'agents.authority': '\u6743\u5A01\u5EA6',
    'agents.builtin': '\u5185\u7F6E',
    'agents.custom': '\u81EA\u5B9A\u4E49',

    // Stats
    'stats.title': 'Token \u7EDF\u8BA1',
    'stats.session': '\u4F1A\u8BDD',
    'stats.agent': '\u667A\u80FD\u4F53',
    'stats.msgs': '\u6D88\u606F',
    'stats.prompt': '\u8F93\u5165',
    'stats.compl': '\u8F93\u51FA',
    'stats.total': '\u603B\u8BA1',
    'stats.model': '\u6A21\u578B',
    'stats.no_data': '\u6682\u65E0 token \u6570\u636E\u3002\u8BF7\u5148\u8FD0\u884C\u4F1A\u8BDD\u3002',

    // Settings
    'settings.title': '\u8BBE\u7F6E',
    'settings.model_test': '[x] \u6A21\u578B\u6D4B\u8BD5',
    'settings.test_btn': '\u6D4B\u8BD5 LLM \u8FDE\u63A5',
    'settings.testing': '\u6D4B\u8BD5\u4E2D...',
    'settings.api_key': '[x] API \u5BC6\u94A5',
    'settings.api_key.placeholder': '\u8F93\u5165 API \u5BC6\u94A5\u4EE5\u542F\u7528\u8BA4\u8BC1',
    'settings.api_key.save': '\u4FDD\u5B58',
    'settings.api_key.saved': '\u5DF2\u4FDD\u5B58\uFF0C\u91CD\u65B0\u52A0\u8F7D\u751F\u6548\u3002',
    'settings.about': '[x] \u5173\u4E8E',
    'settings.about.desc': 'Quorum \u2014 \u591A\u667A\u80FD\u4F53\u5171\u8BC6\u5F15\u64CE',
    'settings.about.version': '\u684C\u9762\u7248 v0.1 \u00B7 \u540E\u7AEF\uFF1A',
    'settings.backend.connected': '\u5DF2\u8FDE\u63A5',
    'settings.backend.disconnected': '\u672A\u8FDE\u63A5',
    'settings.backend.checking': '\u68C0\u67E5\u4E2D...',
  },
}

let _currentLocale = localStorage.getItem('quorum-locale') || 'zh'

const I18n = {
  get locale() { return _currentLocale },
  set locale(v) { _currentLocale = v; localStorage.setItem('quorum-locale', v); },

  t(key) {
    return (_locales[_currentLocale] && _locales[_currentLocale][key])
      || _locales['en'][key]
      || key
  },

  toggle() {
    this.locale = _currentLocale === 'zh' ? 'en' : 'zh'
    return this.locale
  },

  isZh() { return _currentLocale === 'zh' },
}

window.I18n = I18n