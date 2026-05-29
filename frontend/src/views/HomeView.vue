<script setup lang="ts">
import { ref, onMounted, computed } from 'vue'
import { useRouter } from 'vue-router'
import { useSessionStore } from '@/stores/sessionStore'
import { useProjectStore } from '@/stores/projectStore'
import { apiFetch } from '@/api/fetch'
import type { FileNode } from '@/stores/projectStore'
import { agentsApi } from '@/api/agents'
import FileTree from '@/components/file-tree/FileTree.vue'
import type { Agent } from '@/types/agent'
import { useI18n } from '@/i18n'
const router = useRouter()
const sessionStore = useSessionStore()
const projectStore = useProjectStore()

const { t } = useI18n()

const agents = ref<Agent[]>([])
const requirement = ref('')
const selectedAgents = ref<string[]>(['architect', 'security_expert', 'summarizer'])
const decisionMode = ref('threshold')
const isCreating = ref(false)
const projectPath = ref('')
const showFileTree = ref(false)
const showContext = ref(false)
const showTerminal = ref(false)
const previewFile = ref<FileNode | null>(null)
const previewContent = ref('')
const error = ref('')
const isTestingModels = ref(false)
const modelResults = ref<any[]>([])

async function openProject() {
  const p = projectPath.value.trim()
  if (!p) return
  await projectStore.openProject(p)
  if (projectStore.root) showFileTree.value = true
}

async function onSelectFile(node: FileNode) {
  previewFile.value = node
  try {
    const resp = await apiFetch(`/api/project/file?path=${encodeURIComponent(node.path)}`)
    const data = await resp.json()
    previewContent.value = data.content || data.error || ''
  } catch { previewContent.value = '(failed to load)' }
}

const browseDirs = ref<any[]>([])
const browsePath = ref('')
const browseParent = ref<string | null>(null)
const showBrowser = ref(false)

async function browseDirectory(path?: string) {
  const q = (window as any).quorum
  if (q?.isDesktop && q?.selectFolder) {
    try {
      const folder = await q.selectFolder()
      if (folder) { projectPath.value = folder; await openProject() }
    } catch { /* ignore */ }
    return
  }
  const p = path || ''
  try {
    const resp = await apiFetch(`/api/project/browse?path=${encodeURIComponent(p)}`)
    const data = await resp.json()
    browsePath.value = data.path
    browseParent.value = data.parent || null
    browseDirs.value = data.directories || []
    showBrowser.value = true
  } catch { browseDirs.value = [] }
}

function selectBrowseDir(path: string) {
  projectPath.value = path
  showBrowser.value = false
  openProject()
}

const cmdInput = ref('')
const cmdOutput = ref('')
const cmdRunning = ref(false)

const coloredOutput = computed(() => {
  const raw = cmdOutput.value
  if (!raw) return ''
  return raw.split('\n').map(line => {
    if (line.startsWith('+') && !line.startsWith('+++')) return `<span class="diff-add">${escapeHtml(line)}</span>`
    if (line.startsWith('-') && !line.startsWith('---')) return `<span class="diff-del">${escapeHtml(line)}</span>`
    if (line.startsWith('@@')) return `<span class="diff-hunk">${escapeHtml(line)}</span>`
    if (line.startsWith('diff ') || line.startsWith('index ')) return `<span class="diff-meta">${escapeHtml(line)}</span>`
    return escapeHtml(line)
  }).join('\n')
})

function escapeHtml(s: string) { return s.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;') }

async function runCommand() {
  const cmd = cmdInput.value.trim()
  if (!cmd) return
  cmdRunning.value = true; cmdOutput.value = ''
  try {
    const resp = await apiFetch('/api/commands/run', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ cmd, cwd: projectStore.root || undefined }),
    })
    const data = await resp.json()
    cmdOutput.value = data.stdout || data.stderr || data.error || JSON.stringify(data)
  } catch (e: unknown) { cmdOutput.value = String(e) }
  finally { cmdRunning.value = false }
}

async function testModels() {
  isTestingModels.value = true; modelResults.value = []
  try {
    const resp = await apiFetch('/health/models')
    const data = await resp.json()
    modelResults.value = data.models || []
  } catch (e: unknown) {
    error.value = String(e instanceof Error ? e.message : 'unknown')
  } finally { isTestingModels.value = false }
}

async function loadAgents() {
  try { agents.value = await agentsApi.list() }
  catch { error.value = 'Failed to load agents' }
}

function toggleAgent(roleKey: string) {
  const idx = selectedAgents.value.indexOf(roleKey)
  if (idx === -1) selectedAgents.value.push(roleKey)
  else selectedAgents.value.splice(idx, 1)
}

async function startSession() {
  if (!requirement.value.trim()) { error.value = t('home.error.empty'); return }
  if (selectedAgents.value.length === 0) { error.value = t('home.error.agents'); return }
  isCreating.value = true; error.value = ''
  try {
    const resp = await sessionStore.createSession({
      requirement: requirement.value,
      agent_roles: selectedAgents.value,
      scenario: 'software_dev',
      decision_mode: decisionMode.value,
      workspace_path: projectStore.root || projectPath.value.trim() || undefined,
    })
    router.push(`/session/${resp.session_uuid}`)
  } catch (e: unknown) {
    error.value = e instanceof Error ? e.message : t('home.error.create')
  } finally { isCreating.value = false }
}

onMounted(() => { loadAgents() })
</script>

<template>
  <div class="home">
    <div class="container">
      <section class="section project-bar">
        <div class="project-row">
          <span class="project-label">{{ t('home.project') }}</span>
          <input v-model="projectPath" class="input mono" type="text"
            :placeholder="projectStore.root || t('home.project.placeholder')"
            @keydown.enter="openProject" />
          <button class="btn-browse" @click="browseDirectory(projectPath || undefined)">{{ t('home.browse') }}</button>
          <button class="btn-project" @click="openProject">{{ t('home.open') }}</button>
          <div v-if="showBrowser && browseDirs.length" class="browser-panel">
            <div class="ft-header">
              <span>{{ browsePath }}</span>
              <button class="ft-close" @click="showBrowser = false">x</button>
            </div>
            <div v-if="browseParent" class="browser-row" @click="browseDirectory(browseParent)">
              <span>..</span>
            </div>
            <div v-for="d in browseDirs" :key="d.path" class="browser-row" @click="browseDirectory(d.path)">
              <span>{{ d.name }}</span>
              <button class="btn-sel" @click.stop="selectBrowseDir(d.path)">{{ t('home.select') }}</button>
            </div>
          </div>
          <div v-if="projectStore.root">
            <span class="project-info">{{ projectStore.root }}</span>
            <span class="project-type">{{ projectStore.projectType.join(', ') }}</span>
            <button class="btn-toggle" :class="{ on: showFileTree }" @click="showFileTree = !showFileTree; showTerminal = false;">{{ t('home.files') }}</button>
            <button class="btn-toggle" :class="{ on: showContext }" @click="showContext = !showContext; showTerminal = false;">{{ t('home.context') }}</button>
            <button class="btn-toggle" :class="{ on: showTerminal }" @click="showTerminal = !showTerminal; showFileTree = false; showContext = false;">{{ t('home.terminal') }}</button>
          </div>
        </div>
      </section>

      <div v-if="showFileTree && projectStore.tree.length" class="expand-panel">
        <FileTree :nodes="projectStore.tree" @select-file="onSelectFile" />
      </div>
      <div v-if="previewFile && showFileTree" class="file-preview">
        <div class="ft-header">
          <span>{{ previewFile.name }}</span>
          <button class="ft-close" @click="previewFile = null; previewContent = ''">x</button>
        </div>
        <pre class="preview-content">{{ previewContent.slice(0, 3000) }}</pre>
      </div>

      <div v-if="showContext && projectStore.context" class="expand-panel">
        <div class="ft-header">
          <span>{{ t('home.context.title') }} ({{ projectStore.contextFiles.join(', ') }})</span>
        </div>
        <pre class="preview-content-ctx">{{ projectStore.context.slice(0, 2000) }}{{ projectStore.context.length > 2000 ? '...' : '' }}</pre>
      </div>

      <div v-if="showTerminal" class="expand-panel">
        <div class="cmd-row">
          <span class="prompt-sign">$</span>
          <input v-model="cmdInput" class="input mono" type="text" :placeholder="projectStore.root || ''" style="flex:1; font-size:13px;" @keydown.enter="runCommand" :disabled="cmdRunning" />
          <button class="btn-project" @click="runCommand" :disabled="cmdRunning">{{ cmdRunning ? '...' : 'Run' }}</button>
        </div>
        <div v-if="cmdOutput" class="cmd-output">
          <pre v-html="coloredOutput"></pre>
        </div>
      </div>

      <section class="hero-tui-mockup">
        <pre class="tui-wordmark">
 ██████╗║║   ║║██████╗██████╗║║   ║║██╗  ██╗
║║╔═══║║║║  ║║║╔═══║║╔═══║║║║  ║║║║╔╗╔══║
║║║  ║║║║  ║║║  ║║║╔═════╗║║  ║║║╔██╔══║
║║║╜╜║║║║  ║║║  ║║║╔══║║║║  ║║║║╔╩╔═║
╚█████═══╗╚█████══╗╚█████══╗║║  ║║╚██══╗║║ ══║
 ╚══╩══╗  ╚══════╗ ╚══════╗ ╚══════╗ ╚══╗;
        </pre>
        <div class="tui-prompt-row">
          <span class="tui-prompt">$</span>
          <span class="tui-cmd">quorum run "Build a REST API with auth"</span>
          <span class="tui-model">gpt-4.1</span>
        </div>
        <div class="tui-hints">
          <span>{{ t('home.hero.tab') }}</span>
          <span>{{ t('home.hero.ctrlp') }}</span>
          <span>{{ t('home.hero.ctrln') }}</span>
        </div>
      </section>

      <section class="section">
        <h2 class="section-label">{{ t('home.requirement') }}</h2>
        <div class="divider"></div>
        <textarea v-model="requirement" class="textarea" :placeholder="t('home.requirement.placeholder')" rows="4" />
      </section>

      <section class="section">
        <h2 class="section-label">{{ t('home.agents') }}</h2>
        <div class="divider"></div>
        <div class="agent-list">
          <div v-for="agent in agents" :key="agent.role_key" class="agent-row"
            :class="{ active: selectedAgents.includes(agent.role_key) }"
            @click="toggleAgent(agent.role_key)">
            <span class="agent-marker">{{ selectedAgents.includes(agent.role_key) ? '[x]' : '[ ]' }}</span>
            <span class="agent-name">{{ agent.name }}</span>
            <span class="agent-desc">{{ agent.description }}</span>
            <span class="agent-score">{{ agent.authority_score.toFixed(1) }}</span>
          </div>
        </div>
      </section>

      <section class="section">
        <h2 class="section-label">{{ t('home.mode') }}</h2>
        <div class="divider"></div>
        <div class="decision-mode-options">
          <label class="mode-option" :class="{ active: decisionMode === 'threshold' }">
            <input type="radio" v-model="decisionMode" value="threshold" />
            <span class="mode-marker">{{ decisionMode === 'threshold' ? '[x]' : '[ ]' }}</span>
            <span class="mode-name">{{ t('home.mode.threshold.name') }}</span>
            <span class="mode-desc">{{ t('home.mode.threshold') }}</span>
          </label>
          <label class="mode-option" :class="{ active: decisionMode === 'weighted_vote' }">
            <input type="radio" v-model="decisionMode" value="weighted_vote" />
            <span class="mode-marker">{{ decisionMode === 'weighted_vote' ? '[x]' : '[ ]' }}</span>
            <span class="mode-name">{{ t('home.mode.weighted_vote.name') }}</span>
            <span class="mode-desc">{{ t('home.mode.weighted_vote') }}</span>
          </label>
          <label class="mode-option" :class="{ active: decisionMode === 'debate' }">
            <input type="radio" v-model="decisionMode" value="debate" />
            <span class="mode-marker">{{ decisionMode === 'debate' ? '[x]' : '[ ]' }}</span>
            <span class="mode-name">{{ t('home.mode.debate.name') }}</span>
            <span class="mode-desc">{{ t('home.mode.debate') }}</span>
          </label>
        </div>
      </section>

      <div v-if="error" class="error-row">
        <span class="error-marker">[!]</span>
        <span>{{ error }}</span>
      </div>

      <div class="actions">
        <button class="btn-primary" :disabled="isCreating" @click="startSession">
          {{ isCreating ? t('home.starting') : t('home.start') }}
        </button>
      </div>

      <section class="section">
        <h2 class="section-label">{{ t('home.model_test') }}</h2>
        <div class="divider"></div>
        <div class="list-row">
          <span class="marker">[?]</span>
          <span class="label">{{ t('settings.provider.label') }}</span>
          <span class="desc">{{ modelResults.length > 0 ? t('home.model.see_below') : t('home.model.click_test') }}</span>
        </div>
        <button class="btn-secondary" :disabled="isTestingModels" @click="testModels" style="margin-top: 8px;">
          {{ isTestingModels ? t('home.testing') : t('home.test_btn') }}
        </button>
        <div v-for="r in modelResults" :key="r.label" class="model-result-row" :class="{ ok: r.ok, fail: !r.ok }">
          <span :class="r.ok ? 'marker' : 'error-marker'">{{ r.ok ? '[ok]' : '[!!]' }}</span>
          <span class="label">{{ r.label }}</span>
          <span class="desc">{{ r.model }}</span>
          <span v-if="r.ok" class="hint">{{ r.ms }}ms</span>
          <span v-else class="hint">{{ r.error }}</span>
        </div>
      </section>
    </div>
  </div>
</template>
<style scoped>
.home { background: var(--canvas); }
.container { max-width: 960px; margin: 0 auto; padding: 0 var(--spacing-xl); }

/* Hero TUI Mockup */
.hero-tui-mockup {
  background: var(--surface-dark);
  padding: 64px 32px;
  margin: 0 calc(-1 * var(--spacing-xl));
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 24px;
}
.tui-wordmark {
  font-family: var(--font-mono);
  font-size: 10px;
  line-height: 1.15;
  color: var(--on-dark);
  margin: 0;
  text-align: center;
  letter-spacing: 0;
}
.tui-prompt-row {
  display: flex;
  align-items: center;
  gap: 8px;
  background: var(--surface-dark-elevated);
  padding: 8px 16px;
  border-radius: var(--rounded-sm);
  font-family: var(--font-mono);
  font-size: 14px;
  width: 100%;
  max-width: 600px;
}
.tui-prompt { color: var(--success); font-weight: 700; }
.tui-cmd { color: var(--on-dark); flex: 1; }
.tui-model { color: var(--on-dark-mute); font-size: 12px; padding: 2px 8px; border: 1px solid var(--hairline); border-radius: var(--rounded-sm); }
.tui-hints { display: flex; gap: 24px; font-family: var(--font-mono); font-size: 12px; color: var(--on-dark-mute); }

.section { padding: var(--spacing-lg) 0; border-bottom: 1px solid var(--hairline); }
.section-label { font-family: var(--font-mono); font-size: 16px; font-weight: 700; line-height: 1.5; color: var(--ink); margin-bottom: var(--spacing-sm); }
.divider { height: 1px; background: var(--hairline); margin-bottom: var(--spacing-lg); }

.textarea {
  width: 100%;
  font-family: var(--font-mono);
  font-size: 16px;
  line-height: 1.5;
  color: var(--ink);
  background: var(--surface-soft);
  border: 1px solid var(--hairline);
  border-radius: var(--rounded-sm);
  padding: var(--spacing-md);
  resize: vertical;
}
.textarea:focus { outline: none; border-color: var(--ink); background: var(--canvas); }
.textarea::placeholder { color: var(--ash); }

.agent-list { display: flex; flex-direction: column; }
.agent-row {
  display: flex;
  align-items: center;
  gap: var(--spacing-sm);
  padding: 8px 0;
  cursor: pointer;
  border-bottom: 1px solid var(--hairline);
  font-family: var(--font-mono);
  font-size: 16px;
  line-height: 1.5;
  color: var(--body);
}
.agent-row:last-child { border-bottom: none; }
.agent-row:hover { color: var(--ink); }
.agent-row.active { color: var(--ink); }
.agent-marker { font-weight: 700; flex-shrink: 0; width: 3ch; }
.agent-row.active .agent-marker { color: var(--accent); }
.agent-name { font-weight: 700; color: var(--ink); min-width: 140px; flex-shrink: 0; }
.agent-desc { flex: 1; }
.agent-score { color: var(--mute); font-size: 14px; flex-shrink: 0; }

.decision-mode-options { display: flex; flex-direction: column; }
.mode-option {
  display: flex;
  align-items: center;
  gap: var(--spacing-sm);
  padding: 8px 0;
  border-bottom: 1px solid var(--hairline);
  cursor: pointer;
  font-family: var(--font-mono);
  font-size: 16px;
  line-height: 1.5;
  color: var(--body);
}
.mode-option:last-child { border-bottom: none; }
.mode-option input[type="radio"] { display: none; }
.mode-marker { color: var(--ink); font-weight: 700; flex-shrink: 0; width: 3ch; }
.mode-option.active .mode-marker { color: var(--accent); }
.mode-name { font-weight: 700; color: var(--ink); flex-shrink: 0; min-width: 130px; }
.mode-desc { flex: 1; color: var(--body); }

.error-row { display: flex; align-items: center; gap: var(--spacing-sm); padding: var(--spacing-md) 0; color: var(--danger); font-family: var(--font-mono); font-size: 16px; }
.error-marker { font-weight: 700; }
.actions { padding: var(--spacing-xl) 0 var(--spacing-section) 0; }

.btn-primary {
  display: inline-block;
  background: var(--surface-dark);
  color: var(--on-dark);
  font-family: var(--font-mono);
  font-size: 16px;
  font-weight: 500;
  line-height: 2;
  padding: 4px 20px;
  height: 36px;
  border-radius: var(--rounded-sm);
  border: none;
  cursor: pointer;
}
.btn-primary:disabled { background: var(--surface-card); color: var(--ash); cursor: not-allowed; }

.btn-secondary {
  display: inline-block;
  background: var(--canvas);
  color: var(--ink);
  font-family: var(--font-mono);
  font-size: 14px;
  line-height: 2;
  padding: 2px 14px;
  border: 1px solid var(--hairline);
  border-radius: var(--rounded-sm);
  cursor: pointer;
}
.btn-secondary:disabled { color: var(--ash); cursor: not-allowed; }

.list-row { display: flex; align-items: baseline; gap: var(--spacing-sm); padding: 8px 0; background: var(--canvas); color: var(--body); font-family: var(--font-mono); font-size: 16px; line-height: 1.5; }
.marker { color: var(--ink); font-weight: 700; flex-shrink: 0; }
.model-result-row { display: flex; align-items: center; gap: var(--spacing-sm); padding: 6px 0; font-family: var(--font-mono); font-size: 14px; border-bottom: 1px solid var(--hairline); }
.model-result-row.ok { color: var(--body); }
.model-result-row.fail { color: var(--danger); }
.model-result-row .hint { color: var(--mute); font-size: 12px; margin-left: auto; }

.project-bar { padding: var(--spacing-sm) 0 var(--spacing-md); position: relative; }
.project-label { font-family: var(--font-mono); font-size: 12px; color: var(--mute); font-weight: 700; text-transform: uppercase; letter-spacing: 0.02em; flex-shrink: 0; }
.project-row { display: flex; align-items: center; gap: var(--spacing-sm); flex-wrap: wrap; }
.project-row .input { flex: 1; min-width: 200px; font-size: 13px; }
.project-row .input::placeholder { color: var(--ash); }
.btn-project { font-family: var(--font-mono); font-size: 13px; padding: 6px 14px; background: var(--surface-dark); color: var(--on-dark); border: none; border-radius: var(--rounded-sm); cursor: pointer; white-space: nowrap; }
.btn-browse { font-family: var(--font-mono); font-size: 13px; padding: 6px 12px; background: var(--canvas); color: var(--ink); border: 1px solid var(--hairline); border-radius: var(--rounded-sm); cursor: pointer; white-space: nowrap; }
.browser-panel { position: absolute; top: 100%; left: 0; right: 0; margin-top: 4px; background: var(--canvas); border: 1px solid var(--hairline); border-radius: var(--rounded-sm); padding: var(--spacing-sm); max-height: 280px; overflow-y: auto; z-index: 50; box-shadow: 0 2px 8px rgba(0,0,0,0.08); }
.browser-row { display: flex; align-items: center; justify-content: space-between; padding: 4px 6px; cursor: pointer; font-family: var(--font-mono); font-size: 13px; color: var(--body); border-radius: var(--rounded-sm); }
.browser-row:hover { background: var(--surface-soft); }
.btn-sel { font-family: var(--font-mono); font-size: 11px; padding: 2px 8px; background: var(--accent); color: white; border: none; border-radius: var(--rounded-sm); cursor: pointer; }
.project-info { font-family: var(--font-mono); font-size: 11px; color: var(--ink); font-weight: 500; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 300px; }
.project-type { font-family: var(--font-mono); font-size: 11px; color: var(--success); flex-shrink: 0; }
.btn-toggle { font-family: var(--font-mono); font-size: 11px; padding: 3px 10px; background: var(--canvas); color: var(--mute); border: 1px solid var(--hairline); border-radius: var(--rounded-sm); cursor: pointer; }
.btn-toggle.on { background: var(--surface-dark); color: var(--on-dark); border-color: var(--surface-dark); }
.expand-panel { margin-top: 6px; background: var(--surface-soft); border: 1px solid var(--hairline); border-radius: var(--rounded-sm); padding: var(--spacing-sm); max-height: 240px; overflow-y: auto; }
.file-preview { margin-top: 4px; background: var(--surface-dark); border-radius: var(--rounded-sm); padding: var(--spacing-sm); max-height: 280px; overflow: auto; }
.ft-header { display: flex; justify-content: space-between; align-items: center; font-family: var(--font-mono); font-size: 12px; color: var(--mute); margin-bottom: var(--spacing-xs); }
.ft-close { background: none; border: none; cursor: pointer; font-size: 14px; color: var(--mute); }
.preview-content { font-family: var(--font-mono); font-size: 12px; color: var(--on-dark); line-height: 1.5; white-space: pre; margin: 0; }
.cmd-row { display: flex; gap: 6px; align-items: center; }
.prompt-sign { font-family: var(--font-mono); font-size: 14px; color: var(--mute); flex-shrink: 0; }
.cmd-output { margin-top: 6px; background: var(--surface-dark); color: var(--on-dark); border-radius: var(--rounded-sm); padding: var(--spacing-sm); font-family: var(--font-mono); font-size: 12px; line-height: 1.4; max-height: 260px; overflow: auto; }
.cmd-output pre { margin: 0; white-space: pre-wrap; }
:deep(.diff-add) { color: #30d158; }
:deep(.diff-del) { color: #ff3b30; }
:deep(.diff-hunk) { color: #4F6BFF; }
:deep(.diff-meta) { color: #F59E0B; font-weight: 700; }
.context-preview { margin-top: var(--spacing-sm); background: var(--surface-soft); border: 1px solid var(--hairline); border-radius: var(--rounded-sm); padding: var(--spacing-sm); max-height: 200px; overflow-y: auto; }
.preview-content-ctx { font-family: var(--font-mono); font-size: 11px; color: var(--body); line-height: 1.4; white-space: pre-wrap; margin: var(--spacing-xs) 0 0; }
.hint-sm { font-family: var(--font-mono); font-size: 11px; color: var(--success); }

.input {
  font-family: var(--font-mono);
  font-size: 16px;
  line-height: 1.5;
  color: var(--ink);
  background: var(--surface-soft);
  border: 1px solid var(--hairline);
  border-radius: var(--rounded-sm);
  padding: 4px 8px;
}
.input:focus { outline: none; border-color: var(--ink); background: var(--canvas); }

@media (max-width: 768px) {
  .hero-tui-mockup { padding: 32px 16px; }
  .tui-wordmark { font-size: 8px; }
  .agent-row { flex-wrap: wrap; gap: var(--spacing-xs); }
  .agent-desc { width: 100%; order: 3; margin-top: var(--spacing-xs); }
  .mode-option { flex-wrap: wrap; }
  .mode-desc { width: 100%; order: 3; margin-top: var(--spacing-xs); }
  .project-row { flex-direction: column; align-items: stretch; }
  .project-row .input { min-width: auto; }
}
</style>
