<script setup lang="ts">
import { ref } from 'vue'
import { useI18n } from '@/i18n'
const activeSection = ref('quickstart')
const { t } = useI18n()

const sections = [
  { id: 'quickstart', labelKey: 'docs.install' },
  { id: 'cli', labelKey: 'docs.cli' },
  { id: 'web', labelKey: 'docs.webui' },
  { id: 'decisions', labelKey: 'docs.decision_mode' },
  { id: 'execution', labelKey: 'docs.execution' },
  { id: 'workspace', labelKey: 'docs.workspace' },
  { id: 'hotkeys', labelKey: 'docs.hotkeys' },
  { id: 'config', labelKey: 'docs.config' },
]

function scrollTo(id: string) {
  activeSection.value = id
  document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
}
</script>

<template>
  <div class="docs">
    <nav class="docs-sidebar">
      <div class="sidebar-title">{{ t('docs.title') }}</div>
      <a v-for="s in sections" :key="s.id"
        :class="['sidebar-link', { active: activeSection === s.id }]"
        @click="scrollTo(s.id)">{{ t(s.labelKey) }}</a>
    </nav>

    <div class="docs-content">
      <h1 class="docs-heading">{{ t('docs.guide') }}</h1>

      <section id="quickstart" class="doc-section">
        <h2>{{ t('docs.install') }}</h2>
        <h3>1. {{ t('docs.qs.install') }}</h3>
        <pre class="code-block">pip install -e .
# or
pipx install -e .</pre>
        <h3>2. {{ t('docs.qs.configure') }}</h3>
        <pre class="code-block">cp .env.example .env
# edit .env, fill in LLM_API_KEY</pre>
        <p>{{ t('docs.qs.providers') }}</p>
        <h3>3. {{ t('docs.qs.launch') }}</h3>
        <pre class="code-block"># TUI mode (recommended)
quorum

# Specify requirement
quorum "Design a user login system"

# Web UI mode
cd backend && uvicorn main:app --reload --port 8000
cd frontend && npm run dev</pre>
      </section>

      <section id="cli" class="doc-section">
        <h2>{{ t('docs.cli') }}</h2>
        <pre class="code-block">quorum                          # TUI mode (default)
quorum "your requirement"       # one-shot run
quorum run "requirement"        # same as above
quorum repl                     # interactive REPL
quorum tui                      # explicit TUI launch
quorum tui -p /path/to/project  # TUI + bind project
quorum agents                   # list available agents
quorum history                  # session history
quorum tokens                   # token usage stats</pre>
        <h3>{{ t('docs.options') }}</h3>
        <table class="docs-table">
          <thead><tr><th>{{ t('docs.options') }}</th><th>{{ t('docs.description') }}</th></tr></thead>
          <tbody>
            <tr><td><code>-p, --project</code></td><td>{{ t('docs.opt.project') }}</td></tr>
            <tr><td><code>-a, --agents</code></td><td>{{ t('docs.opt.agents') }}</td></tr>
            <tr><td><code>-h, --host</code></td><td>{{ t('docs.opt.host') }}</td></tr>
            <tr><td><code>-P, --port</code></td><td>{{ t('docs.opt.port') }}</td></tr>
          </tbody>
        </table>
      </section>

      <section id="web" class="doc-section">
        <h2>{{ t('docs.webui') }}</h2>
        <p>{{ t('docs.web.areas') }}</p>
        <ul>
          <li><strong>{{ t('docs.left') }}</strong> {{ t('docs.web.left_desc') }}</li>
          <li><strong>{{ t('docs.center') }}</strong> {{ t('docs.web.center_desc') }}</li>
          <li><strong>{{ t('docs.right') }}</strong> {{ t('docs.web.right_desc') }}</li>
        </ul>
        <h3>{{ t('docs.web.create') }}</h3>
        <ol>
          <li>{{ t('docs.web.step1') }}</li>
          <li>{{ t('docs.web.step2') }}</li>
          <li>{{ t('docs.web.step3') }}</li>
          <li>{{ t('docs.web.step4') }}</li>
        </ol>
        <h3>{{ t('docs.web.files') }}</h3>
        <ul>
          <li>{{ t('docs.web.file_tree') }}</li>
          <li>{{ t('docs.web.diff_editor') }}</li>
          <li>{{ t('docs.web.file_edit') }}</li>
        </ul>
      </section>

      <section id="decisions" class="doc-section">
        <h2>{{ t('docs.decision_mode') }}</h2>
        <table class="docs-table">
          <thead><tr><th>{{ t('docs.mode') }}</th><th>{{ t('docs.description') }}</th></tr></thead>
          <tbody>
            <tr><td><strong>threshold</strong></td><td>{{ t('docs.dec.threshold') }}</td></tr>
            <tr><td><strong>weighted_vote</strong></td><td>{{ t('docs.dec.weighted') }}</td></tr>
            <tr><td><strong>debate</strong></td><td>{{ t('docs.dec.debate') }}</td></tr>
          </tbody>
        </table>
      </section>

      <section id="execution" class="doc-section">
        <h2>{{ t('docs.execution') }}</h2>
        <p>{{ t('docs.exec.desc') }}</p>
        <h3>{{ t('docs.flow') }}</h3>
        <ol>
          <li><strong>decompose_tasks</strong> {{ t('docs.exec.decompose') }}</li>
          <li><strong>execute_task</strong> {{ t('docs.exec.execute') }}</li>
          <li><strong>verify</strong> {{ t('docs.exec.verify') }}</li>
          <li><strong>conclude</strong> {{ t('docs.exec.conclude') }}</li>
        </ol>
        <h3>{{ t('docs.exec.triggers') }}</h3>
        <table class="docs-table">
          <thead><tr><th>{{ t('docs.exec.condition') }}</th><th>{{ t('docs.description') }}</th></tr></thead>
          <tbody>
            <tr><td>{{ t('docs.exec.has_ws') }}</td><td>{{ t('docs.exec.has_ws_desc') }}</td></tr>
            <tr><td>{{ t('docs.exec.no_ws') }}</td><td>{{ t('docs.exec.no_ws_desc') }}</td></tr>
          </tbody>
        </table>
      </section>

      <section id="workspace" class="doc-section">
        <h2>{{ t('docs.workspace') }}</h2>
        <p>{{ t('docs.ws.desc') }}</p>
        <ul>
          <li><strong>{{ t('docs.ws.context') }}</strong> {{ t('docs.ws.context_desc') }}</li>
          <li><strong>{{ t('docs.ws.dir') }}</strong> {{ t('docs.ws.dir_desc') }}</li>
          <li><strong>{{ t('docs.ws.rw') }}</strong> {{ t('docs.ws.rw_desc') }}</li>
          <li><strong>{{ t('docs.ws.cmd') }}</strong> {{ t('docs.ws.cmd_desc') }}</li>
          <li><strong>{{ t('docs.ws.tracking') }}</strong> {{ t('docs.ws.tracking_desc') }}</li>
          <li><strong>{{ t('docs.ws.git') }}</strong> {{ t('docs.ws.git_desc') }}</li>
        </ul>
      </section>

      <section id="hotkeys" class="doc-section">
        <h2>{{ t('docs.hotkeys') }}</h2>
        <table class="docs-table">
          <thead><tr><th>{{ t('docs.hk.key') }}</th><th>{{ t('docs.hk.func') }}</th></tr></thead>
          <tbody>
            <tr><td><code>i</code></td><td>{{ t('docs.hk.intervene') }}</td></tr>
            <tr><td><code>space</code></td><td>{{ t('docs.hk.pause') }}</td></tr>
            <tr><td><code>f</code></td><td>{{ t('docs.hk.force') }}</td></tr>
            <tr><td><code>d</code></td><td>{{ t('docs.hk.diff') }}</td></tr>
            <tr><td><code>g</code></td><td>{{ t('docs.hk.git') }}</td></tr>
            <tr><td><code>q</code></td><td>{{ t('docs.hk.quit') }}</td></tr>
          </tbody>
        </table>
      </section>

      <section id="config" class="doc-section">
        <h2>{{ t('docs.config') }}</h2>
        <table class="docs-table">
          <thead><tr><th>{{ t('docs.cfg.var') }}</th><th>{{ t('docs.cfg.default') }}</th><th>{{ t('docs.description') }}</th></tr></thead>
          <tbody>
            <tr><td><code>LLM_API_KEY</code></td><td>—</td><td>{{ t('docs.cfg.api_key') }}</td></tr>
            <tr><td><code>LLM_BASE_URL</code></td><td>—</td><td>{{ t('docs.cfg.base_url') }}</td></tr>
            <tr><td><code>LLM_MODEL</code></td><td>—</td><td>{{ t('docs.cfg.model') }}</td></tr>
            <tr><td><code>CONFIDENCE_AUTO_APPROVE</code></td><td>85</td><td>{{ t('docs.cfg.auto_approve') }}</td></tr>
            <tr><td><code>CONFIDENCE_EXPERT_THRESHOLD</code></td><td>40</td><td>{{ t('docs.cfg.expert') }}</td></tr>
            <tr><td><code>ENABLE_EXECUTION_PHASE</code></td><td>false</td><td>{{ t('docs.cfg.exec_phase') }}</td></tr>
            <tr><td><code>EXECUTION_MAX_RETRIES</code></td><td>1</td><td>{{ t('docs.cfg.retries') }}</td></tr>
            <tr><td><code>EXECUTION_TASK_TIMEOUT</code></td><td>300</td><td>{{ t('docs.cfg.timeout') }}</td></tr>
          </tbody>
        </table>
      </section>
    </div>
  </div>
</template>

<style scoped>
.docs {
  display: flex;
  min-height: calc(100vh - 72px);
  background: var(--canvas);
  align-items: flex-start;
}

.docs-sidebar {
  position: sticky;
  top: 72px;
  width: 200px;
  flex-shrink: 0;
  padding: var(--spacing-lg);
  border-right: 1px solid var(--hairline);
  display: flex;
  flex-direction: column;
  gap: 4px;
  max-height: calc(100vh - 72px);
  overflow-y: auto;
}

.sidebar-title {
  font-family: var(--font-mono);
  font-size: 13px;
  font-weight: 700;
  color: var(--ink);
  margin-bottom: var(--spacing-md);
}

.sidebar-link {
  font-family: var(--font-mono);
  font-size: 13px;
  color: var(--mute);
  text-decoration: none;
  padding: 4px 8px;
  border-radius: var(--rounded-sm);
  cursor: pointer;
}

.sidebar-link:hover { color: var(--ink); background: var(--surface-soft); }
.sidebar-link.active { color: var(--ink); font-weight: 600; }

.docs-content {
  flex: 1;
  padding: var(--spacing-xl) var(--spacing-xxl);
  max-width: 800px;
}

.docs-heading {
  font-family: var(--font-mono);
  font-size: 24px;
  font-weight: 700;
  color: var(--ink);
  margin-bottom: var(--spacing-xl);
}

.doc-section { margin-bottom: var(--spacing-xxl); }
.doc-section h2 { font-family: var(--font-mono); font-size: 18px; font-weight: 700; color: var(--ink); margin-bottom: var(--spacing-md); }
.doc-section h3 { font-family: var(--font-mono); font-size: 14px; font-weight: 600; color: var(--ink); margin: var(--spacing-md) 0 var(--spacing-sm); }
.doc-section p { font-family: var(--font-mono); font-size: 13px; color: var(--body); line-height: 1.8; margin-bottom: var(--spacing-sm); }
.doc-section ul, .doc-section ol { font-family: var(--font-mono); font-size: 13px; color: var(--body); line-height: 1.8; padding-left: var(--spacing-lg); margin-bottom: var(--spacing-sm); }
.doc-section li { margin-bottom: 4px; }

.code-block {
  font-family: var(--font-mono);
  font-size: 12px;
  background: var(--surface-dark);
  color: var(--on-dark);
  padding: var(--spacing-md);
  border-radius: var(--rounded-sm);
  overflow-x: auto;
  margin-bottom: var(--spacing-sm);
  white-space: pre;
}

.docs-table {
  width: 100%;
  border-collapse: collapse;
  font-family: var(--font-mono);
  font-size: 13px;
  margin-bottom: var(--spacing-sm);
}

.docs-table th {
  text-align: left;
  padding: 6px 12px;
  border-bottom: 2px solid var(--hairline-strong);
  color: var(--ink);
  font-weight: 600;
}

.docs-table td {
  padding: 6px 12px;
  border-bottom: 1px solid var(--hairline);
  color: var(--body);
}

.docs-table code {
  background: var(--surface-soft);
  padding: 1px 4px;
  border-radius: 2px;
  font-size: 12px;
}

@media (max-width: 850px) {
  .docs-sidebar { display: none; }
  .docs-content { padding: var(--spacing-lg); }
}
</style>
