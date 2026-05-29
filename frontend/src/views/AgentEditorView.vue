<script setup lang="ts">
import { ref, reactive, computed, onMounted } from 'vue'
import { apiFetch } from '@/api/fetch'
import { useI18n } from '@/i18n'

const COLORS = ['#4F6BFF','#F59E0B','#10B981','#8B5CF6','#EF4444','#6B7280','#06B6D4','#F97316','#EC4899','#84CC16']
const ICONS: Record<string, string> = {

  '#4F6BFF':'\u26a1','#F59E0B':'\u2b50','#10B981':'\u2705','#8B5CF6':'\u2b50','#EF4444':'\u274c',
  '#6B7280':'\u26aa','#06B6D4':'\u2b50','#F97316':'\U0001f525','#EC4899':'\u2764\ufe0f','#84CC16':'\u2705',
}

const { t } = useI18n()


interface AgentInfo {
  name: string; role_key: string; description: string; color_hex: string; icon: string;
  is_builtin: boolean; authority_score: number; expertise: string[]; trigger_keywords: string[];
}

const agents = ref<AgentInfo[]>([])
const form = reactive({
  name: '', role_key: '', description: '',
  color: '#4F6BFF', personality: '',
  authority: 7,
})
const expertiseTags = ref<string[]>([])
const keywordTags = ref<string[]>([])
const expertiseInput = ref('')
const keywordInput = ref('')
const showPrompt = ref(false)
const promptText = ref('')
const roleKeyError = ref('')
const isSaving = ref(false)
const saveMsg = ref('')

const isEditing = ref(false)
const editingBuiltin = ref(false)

const systemPrompt = computed(() => {
  const name = form.name || 'New Agent'
  const personality = form.personality || '(no personality defined)'
  const exp = expertiseTags.value.join(', ') || '(not specified)'
  return `You are the ${name} in an AI development team.
[Personality] ${personality}

[Expertise] ${exp}

[Responsibility] Provide expert opinions based on ${name}'s area of expertise.
[Output Format] Your response must be valid JSON:
{
  "message_type": "PROPOSE|CHALLENGE|SUPPORT|QUESTION|RESPOND|CONCLUDE",
  "content": "Your specific viewpoint (detailed, professional)",
  "evidence": "Standards/best practices you cite (optional)",
  "severity": "LOW|MEDIUM|HIGH|CRITICAL (only for CHALLENGE type)",
  "requires_response": true|false,
  "confidence_assessment": your confidence score 0-100,
  "reasoning": "reasons for your score (1-2 sentences)"
}

[Behavior Rules]
- Only speak within your area of expertise, do not overstep
- Challenge based on evidence, not for the sake of it
- If a previous proposal is already good, use SUPPORT to endorse it
- Use CONCLUDE only when you confirm all issues are resolved`
})

async function loadAgents() {
  try {
    const resp = await apiFetch('/api/agents')
    agents.value = await resp.json()
  } catch { agents.value = [] }
}

async function checkRoleKey(key: string) {
  if (!key || editingBuiltin.value) { roleKeyError.value = ''; return }
  if (!/^[a-z][a-z0-9_]*$/.test(key)) {
    roleKeyError.value = 'Lowercase start, letters/numbers/underscores only'
    return
  }
  const builtin = ['architect','security_expert','summarizer','frontend_dev','performance_expert','code_reviewer']
  if (builtin.includes(key)) {
    roleKeyError.value = 'Conflicts with built-in agent'
    return
  }
  try {
    const resp = await apiFetch(`/api/agents/${key}`)
    if (resp.ok && !isEditing.value) {
      roleKeyError.value = 'Already exists'
    } else {
      roleKeyError.value = ''
    }
  } catch { roleKeyError.value = '' }
}

async function fetchPrompt() {
  if (!form.role_key) return
  try {
    const resp = await apiFetch(`/api/agents/${form.role_key}/prompt`)
    if (resp.ok) {
      const data = await resp.json()
      promptText.value = data.system_prompt
    } else {
      promptText.value = systemPrompt.value
    }
  } catch { promptText.value = systemPrompt.value }
}

function addTag(type: 'expertise' | 'keyword') {
  const inputRef = type === 'expertise' ? expertiseInput : keywordInput
  const tagsRef = type === 'expertise' ? expertiseTags : keywordTags
  const val = inputRef.value.trim()
  if (!val) return
  if (!tagsRef.value.includes(val)) tagsRef.value.push(val)
  inputRef.value = ''
}

function removeTag(type: 'expertise' | 'keyword', idx: number) {
  const tagsRef = type === 'expertise' ? expertiseTags : keywordTags
  tagsRef.value.splice(idx, 1)
}

async function saveAgent() {
  if (!form.name.trim() || !form.role_key.trim()) { saveMsg.value = 'Please fill in name and role key'; return }
  if (roleKeyError.value) { saveMsg.value = 'Invalid role key'; return }
  isSaving.value = true; saveMsg.value = ''
  try {
    const body = {
      name: form.name.trim(), role_key: form.role_key.trim(),
      description: form.description.trim(), personality: form.personality.trim(),
      expertise: expertiseTags.value, authority_score: form.authority,
      color_hex: form.color, icon: ICONS[form.color] || '\u26a1',
      trigger_keywords: keywordTags.value,
    }
    const resp = await apiFetch('/api/agents', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    })
    if (!resp.ok) {
      const err = await resp.json()
      saveMsg.value = 'Save failed: ' + (err.detail || 'Unknown')
      return
    }
    saveMsg.value = `Saved "${form.name}"`
    isEditing.value = true
    editingBuiltin.value = false
    await loadAgents()
    setTimeout(() => { saveMsg.value = '' }, 3000)
  } catch (e: unknown) {
    saveMsg.value = 'Save failed: ' + (e instanceof Error ? e.message : '')
  } finally { isSaving.value = false }
}

function editAgent(agent: AgentInfo) {
  form.name = agent.name; form.role_key = agent.role_key
  form.description = agent.description || ''; form.color = agent.color_hex
  form.authority = agent.authority_score
  expertiseTags.value = [...(agent.expertise || [])]
  keywordTags.value = [...(agent.trigger_keywords || [])]
  form.personality = (agent as any).personality || ''
  isEditing.value = true
  editingBuiltin.value = agent.is_builtin
  roleKeyError.value = ''
  showPrompt.value = false
}

async function deleteAgent(agent: AgentInfo) {
  if (!confirm(`Delete "${agent.name}"?`)) return
  try {
    await apiFetch(`/api/agents/${agent.role_key}`, { method: 'DELETE' })
    await loadAgents()
  } catch { saveMsg.value = 'Delete failed' }
}

function resetForm() {
  form.name = ''; form.role_key = ''; form.description = ''; form.color = '#4F6BFF'
  form.personality = ''; form.authority = 7
  expertiseTags.value = []; keywordTags.value = []
  isEditing.value = false; editingBuiltin.value = false
  roleKeyError.value = ''; showPrompt.value = false
}

onMounted(loadAgents)
</script>

<template>
  <div class="editor-page">
    <div class="container">
      <div class="page-header">
        <h1 class="page-title">{{ t('agents.title') }}</h1>
        <button class="btn-reset" @click="resetForm">+ New Agent</button>
      </div>

      <div class="layout">
        <!-- Left: Form -->
        <div class="form-col">
          <div class="card">
            <p class="section-label">{{ t('agents.identity') }}</p>
            <div class="field">
              <label>{{ t('agents.name') }}</label>
              <input v-model="form.name" class="input" placeholder="e.g., Security Expert">
            </div>
            <div class="row2">
              <div class="field">
                <label>Role key <span class="hint-inline">(unique ID)</span></label>
                <input v-model="form.role_key" class="input mono" :disabled="editingBuiltin"
                  placeholder="e.g., security_expert" @blur="checkRoleKey(form.role_key)">
                <p v-if="roleKeyError" class="field-err">{{ roleKeyError }}</p>
                <p v-else class="hint">lowercase + underscores, no duplicates</p>
              </div>
              <div class="field">
                <label>{{ t('agents.color') }}</label>
                <div class="color-row">
                  <button v-for="c in COLORS" :key="c" class="color-dot" :class="{ active: form.color === c }"
                    :style="{ background: c }" @click="form.color = c" />
                </div>
              </div>
            </div>
            <div class="field">
              <label>{{ t('agents.description') }}</label>
              <textarea v-model="form.description" class="input textarea" placeholder="What does this agent do?"></textarea>
            </div>
          </div>

          <div class="card">
            <p class="section-label">{{ t('agents.personality.label') }}</p>
            <div class="field">
              <textarea v-model="form.personality" class="input textarea"
                placeholder="Rigorous and conservative, precise wording, prone to pointing out risks..."></textarea>
            </div>
          </div>

          <div class="card">
            <p class="section-label">{{ t('agents.expertise') }}</p>
            <div class="tag-row">
              <span v-for="(t, i) in expertiseTags" :key="i" class="tag">
                {{ t }}<button @click="removeTag('expertise', i)" class="tag-remove">x</button>
              </span>
            </div>
            <div class="tag-input-row">
              <input v-model="expertiseInput" class="input tag-input" type="text"
                placeholder="e.g., compliance, privacy" @keydown.enter.prevent="addTag('expertise')">
              <button class="btn-add-tag" @click="addTag('expertise')">+ add</button>
            </div>
          </div>

          <div class="card">
            <p class="section-label">{{ t('agents.authority') }}</p>
            <div class="field">
              <label>Authority: {{ form.authority }} / 10</label>
              <input v-model.number="form.authority" type="range" min="1" max="10" step="1" class="slider">
            </div>
          </div>

          <div class="card">
            <p class="section-label">{{ t('agents.activation') }}</p>
            <div class="field">
              <label>Trigger keywords <span class="hint-inline">auto-activate on match</span></label>
              <div class="tag-row">
                <span v-for="(t, i) in keywordTags" :key="i" class="tag">
                  {{ t }}<button @click="removeTag('keyword', i)" class="tag-remove">x</button>
                </span>
              </div>
              <div class="tag-input-row">
                <input v-model="keywordInput" class="input tag-input" type="text"
                  placeholder="e.g., compliance, privacy" @keydown.enter.prevent="addTag('keyword')">
                <button class="btn-add-tag" @click="addTag('keyword')">+ add</button>
              </div>
              <p class="hint">Enter * to always activate</p>
            </div>
            <hr class="divider">
            <p class="section-label">System prompt preview</p>
            <button class="prompt-toggle" @click="showPrompt = !showPrompt; if (showPrompt) { promptText = systemPrompt; fetchPrompt() }">
              {{ showPrompt ? 'Hide' : 'View' }} generated system prompt
            </button>
            <div v-if="showPrompt" class="system-prompt-preview">
              <pre>{{ promptText || systemPrompt }}</pre>
            </div>
          </div>
        </div>

        <!-- Right: Preview + Roster -->
        <div class="preview-col">
          <div class="preview-card">
            <p class="section-label" style="text-align:center">Live preview</p>
            <div class="preview-avatar" :style="{ background: form.color + '22', color: form.color }">
              {{ ICONS[form.color] || '\u26a1' }}
            </div>
            <p class="preview-name">{{ form.name || 'New Agent' }}</p>
            <p class="preview-desc">{{ form.description || 'description pending' }}</p>
            <div class="authority-bar">
              <div class="authority-fill" :style="{ width: form.authority * 10 + '%', background: form.color }"></div>
            </div>
            <div class="preview-row"><span class="preview-row-label">{{ t('agents.role_key') }}</span><span class="preview-row-val mono">{{ form.role_key || 'new_agent' }}</span></div>
            <div class="preview-row"><span class="preview-row-label">Authority</span><span class="preview-row-val">{{ form.authority }} / 10</span></div>
            <div class="preview-row"><span class="preview-row-label">Expertise</span><span class="preview-row-val">{{ expertiseTags.length }} areas</span></div>
            <div class="preview-row"><span class="preview-row-label">Triggers</span><span class="preview-row-val">{{ keywordTags.length }} keywords</span></div>
            <div class="save-row">
              <button class="btn-save" :disabled="isSaving || !!roleKeyError || editingBuiltin" @click="saveAgent">
                {{ isSaving ? 'Saving...' : 'Save Agent' }}
              </button>
            </div>
            <p v-if="saveMsg" class="save-msg" :class="{ err: saveMsg.includes('fail') }">{{ saveMsg }}</p>
          </div>

          <div class="card" style="margin-top:14px">
            <p class="section-label">Agent roster</p>
            <div class="agent-list">
              <div v-for="a in agents" :key="a.role_key" class="agent-item">
                <span class="agent-dot" :style="{ background: a.color_hex }"></span>
                <div style="flex:1;min-width:0">
                  <div class="agent-item-top">
                    <span class="agent-item-name">{{ a.name }}</span>
                    <span v-if="a.is_builtin" class="builtin-badge">built-in</span>
                  </div>
                  <div class="agent-item-desc">{{ a.description || a.role_key }}</div>
                </div>
                <div class="agent-item-acts">
                  <button class="icon-btn" title="edit" @click="editAgent(a)">edit</button>
                  <button v-if="!a.is_builtin" class="icon-btn danger" title="delete" @click="deleteAgent(a)">del</button>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.editor-page { background: var(--canvas); min-height: calc(100vh - 72px); padding-bottom: var(--spacing-section); }
.container { max-width: 1100px; margin: 0 auto; padding: var(--spacing-xl) var(--spacing-lg); }
.page-header { display: flex; align-items: center; justify-content: space-between; margin-bottom: var(--spacing-xl); }
.page-title { font-family: var(--font-mono); font-size: 20px; font-weight: 700; color: var(--ink); }
.btn-reset { font-family: var(--font-mono); font-size: 13px; color: var(--accent); background: none; border: 1px solid var(--hairline); border-radius: var(--rounded-sm); padding: 4px 12px; cursor: pointer; }
.layout { display: grid; grid-template-columns: 1fr 320px; gap: 16px; align-items: start; }
.card { background: var(--canvas); border: 1px solid var(--hairline); border-radius: var(--rounded-sm); padding: var(--spacing-lg); margin-bottom: 14px; }
.section-label { font-family: var(--font-mono); font-size: 11px; font-weight: 700; color: var(--mute); text-transform: uppercase; letter-spacing: 0.02em; margin: 0 0 10px; }
.field { margin-bottom: 1rem; }
.field label { display: block; font-family: var(--font-mono); font-size: 13px; color: var(--body); margin-bottom: 5px; }
.input { width: 100%; font-family: var(--font-mono); font-size: 13px; color: var(--ink); background: var(--surface-soft); border: 1px solid var(--hairline); border-radius: var(--rounded-sm); padding: 6px 10px; }
.input:focus { outline: none; border-color: var(--ink); }
.input.mono { font-size: 12px; }
.textarea { resize: vertical; min-height: 72px; }
.input:disabled { opacity: 0.5; background: var(--surface-card); }
.hint { font-family: var(--font-mono); font-size: 11px; color: var(--mute); margin-top: 4px; }
.hint-inline { font-family: var(--font-mono); font-size: 11px; color: var(--mute); }
.field-err { font-family: var(--font-mono); font-size: 11px; color: var(--danger); margin-top: 4px; }
.row2 { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; }
.color-row { display: flex; gap: 6px; flex-wrap: wrap; }
.color-dot { width: 22px; height: 22px; border-radius: 50%; border: 2px solid transparent; cursor: pointer; transition: border-color 0.15s; }
.color-dot.active { border-color: var(--ink); }
.slider { width: 100%; accent-color: var(--accent); }
.tag-row { display: flex; flex-wrap: wrap; gap: 6px; margin-bottom: 8px; }
.tag { font-family: var(--font-mono); font-size: 12px; background: var(--surface-card); color: var(--body); padding: 3px 8px; border-radius: var(--rounded-sm); display: flex; align-items: center; gap: 4px; }
.tag-remove { font-size: 11px; background: none; border: none; color: var(--danger); cursor: pointer; }
.tag-input-row { display: flex; gap: 6px; }
.tag-input { flex: 1; }
.btn-add-tag { font-family: var(--font-mono); font-size: 12px; color: var(--accent); background: none; border: 1px solid var(--hairline); border-radius: var(--rounded-sm); padding: 4px 10px; cursor: pointer; }
.divider { border: none; border-top: 1px solid var(--hairline); margin: var(--spacing-md) 0; }
.prompt-toggle { font-family: var(--font-mono); font-size: 12px; color: var(--accent); background: none; border: none; cursor: pointer; padding: 0; }
.system-prompt-preview { background: var(--surface-dark); color: var(--on-dark); padding: var(--spacing-md); border-radius: var(--rounded-sm); margin-top: 8px; max-height: 300px; overflow-y: auto; }
.system-prompt-preview pre { font-family: var(--font-mono); font-size: 12px; white-space: pre-wrap; margin: 0; }
.preview-card { background: var(--canvas); border: 1px solid var(--hairline); border-radius: var(--rounded-sm); padding: var(--spacing-lg); text-align: center; }
.preview-avatar { width: 64px; height: 64px; border-radius: 50%; margin: 0 auto var(--spacing-md); display: flex; align-items: center; justify-content: center; font-size: 28px; }
.preview-name { font-family: var(--font-mono); font-size: 16px; font-weight: 700; color: var(--ink); margin: 0 0 4px; }
.preview-desc { font-family: var(--font-mono); font-size: 12px; color: var(--mute); margin: 0 0 var(--spacing-md); }
.authority-bar { height: 4px; background: var(--surface-card); border-radius: 2px; margin-bottom: var(--spacing-md); overflow: hidden; }
.authority-fill { height: 100%; border-radius: 2px; transition: width 0.3s; }
.preview-row { display: flex; justify-content: space-between; padding: 4px 0; font-family: var(--font-mono); font-size: 12px; }
.preview-row-label { color: var(--mute); }
.preview-row-val { color: var(--ink); font-weight: 600; }
.preview-row-val.mono { font-size: 11px; }
.save-row { margin-top: var(--spacing-md); }
.btn-save { width: 100%; font-family: var(--font-mono); font-size: 14px; font-weight: 500; background: var(--surface-dark); color: var(--on-dark); padding: 6px 0; border: none; border-radius: var(--rounded-sm); cursor: pointer; }
.btn-save:disabled { background: var(--surface-card); color: var(--ash); cursor: not-allowed; }
.save-msg { font-family: var(--font-mono); font-size: 12px; color: var(--success); text-align: center; margin: 8px 0 0; }
.save-msg.err { color: var(--danger); }
.agent-list { margin-top: 0; }
.agent-item { display: flex; align-items: center; gap: 10px; padding: 10px 0; border-bottom: 1px solid var(--hairline); }
.agent-item:last-child { border-bottom: none; }
.agent-dot { width: 10px; height: 10px; border-radius: 50%; flex-shrink: 0; }
.agent-item-top { display: flex; align-items: center; gap: 6px; }
.agent-item-name { font-family: var(--font-mono); font-size: 13px; font-weight: 700; color: var(--ink); }
.agent-item-desc { font-family: var(--font-mono); font-size: 11px; color: var(--mute); }
.agent-item-acts { display: flex; gap: 4px; }
.icon-btn { font-family: var(--font-mono); font-size: 11px; background: none; border: 1px solid var(--hairline); border-radius: var(--rounded-sm); padding: 3px 6px; cursor: pointer; color: var(--body); }
.icon-btn:hover { background: var(--surface-soft); }
.icon-btn.danger { color: var(--danger); }
.builtin-badge { font-family: var(--font-mono); font-size: 10px; color: var(--ash); background: var(--surface-card); padding: 1px 6px; border-radius: var(--rounded-sm); }
@media (max-width: 850px) { .layout { grid-template-columns: 1fr; } }
</style>
