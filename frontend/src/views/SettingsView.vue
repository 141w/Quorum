<script setup lang="ts">
import { ref, onMounted } from 'vue'
import { apiFetch } from '@/api/fetch'
import { useI18n } from '@/i18n'


const { t } = useI18n()
const providers: Record<string, string> = {

  openai: 'OpenAI',
  anthropic: 'Anthropic',
  openrouter: 'OpenRouter',
  deepseek: 'DeepSeek',
  siliconflow: 'SiliconFlow',
  together: 'Together AI',
  groq: 'Groq',
  ollama: 'Ollama (local)',
  lmstudio: 'LM Studio (local)',
  vllm: 'vLLM (local)',
  custom: 'Custom',
}

const config = ref<Record<string, string>>({})
const env = ref<Record<string, string>>({})
const hasApiKey = ref(false)
const isSaving = ref(false)
const isTesting = ref(false)
const saveMsg = ref('')
const modelResults = ref<any[]>([])

async function loadConfig() {
  try {
    const resp = await apiFetch('/api/admin/config')
    if (!resp.ok) {
      console.error('Config API returned', resp.status)
      return
    }
    const data = await resp.json()
    if (!data || !data.config) {
      console.error('Config API returned unexpected data')
      return
    }
    for (const [k, v] of Object.entries(data.config)) {
      config.value[k] = v as string
    }
    env.value = data.env || {}
    hasApiKey.value = data.config?.has_api_key || false
  } catch (e) {
    console.error('Failed to load config', e)
  }
}

async function saveConfig() {
  isSaving.value = true
  saveMsg.value = ''
  try {
    const resp = await apiFetch('/api/admin/config', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(config.value),
    })
    if (!resp.ok) {
      saveMsg.value = 'Save failed: API returned ' + resp.status
      return
    }
    const data = await resp.json()
    saveMsg.value = 'Saved: ' + (data.saved || []).join(', ')
    setTimeout(() => { saveMsg.value = '' }, 3000)
  } catch (e: unknown) {
    saveMsg.value = 'Save failed: ' + (e instanceof Error ? e.message : '')
  } finally {
    isSaving.value = false
  }
}

async function testModels() {
  isTesting.value = true
  modelResults.value = []
  try {
    const resp = await apiFetch('/health/models')
    if (!resp.ok) {
      modelResults.value = [{ label: 'error', model: 'HTTP ' + resp.status, ok: false, error: 'Backend may not be restarted yet' }]
      return
    }
    const data = await resp.json()
    modelResults.value = data.models || []
  } catch (e: unknown) {
    modelResults.value = [{ label: 'error', model: '-', ok: false, error: String(e) }]
  } finally {
    isTesting.value = false
  }
}

function onProviderChange() {
  config.value.llm_base_url = ''
}

const agentLabels: Record<string, string> = {
  architect: 'Architect',
  security_expert: 'Security Expert',
  summarizer: 'Summarizer',
}

const knowledgeDocs = ref<any[]>([])
const isUploading = ref(false)
const uploadFile = ref<File | null>(null)

async function loadKnowledge() {
  try {
    const resp = await apiFetch('/api/knowledge')
    if (resp.ok) {
      const data = await resp.json()
      knowledgeDocs.value = data.documents || data || []
    }
  } catch { knowledgeDocs.value = [] }
}

async function uploadKnowledge() {
  if (!uploadFile.value) return
  isUploading.value = true
  try {
    const form = new FormData()
    form.append('file', uploadFile.value)
    const resp = await apiFetch('/api/knowledge/upload', {
      method: 'POST',
      body: form,
    })
    if (!resp.ok) throw new Error('Upload failed')
    uploadFile.value = null
    await loadKnowledge()
  } catch (e: unknown) {
    console.error('Knowledge upload failed', e)
  } finally {
    isUploading.value = false
  }
}

async function deleteKnowledge(filename: string) {
  try {
    await apiFetch(`/api/knowledge/${encodeURIComponent(filename)}`, { method: 'DELETE' })
    await loadKnowledge()
  } catch { /* ignore */ }
}

onMounted(() => {
  loadConfig()
  loadKnowledge()
})
</script>

<template>
  <div class="settings-page">
    <div class="container">
      <h1 class="page-title">{{ t('settings.title') }}</h1>

      <!-- Section: Provider -->
      <section class="section">
        <h2 class="section-label">{{ t('settings.provider') }}</h2>
        <div class="divider"></div>

        <div class="form-row">
          <label class="form-label">{{ t('settings.provider.label') }}</label>
          <select v-model="config.llm_provider" class="form-select" @change="onProviderChange">
            <option v-for="(name, key) in providers" :key="key" :value="key">{{ name }}</option>
          </select>
        </div>

        <div class="form-row">
          <label class="form-label">{{ t('settings.api_key') }}</label>
          <input
            v-model="config.llm_api_key"
            class="form-input mono"
            type="password"
            :placeholder="hasApiKey ? '鈥⑩€⑩€⑩€?(saved, enter new to overwrite)' : 'sk-...'"
          />
        </div>

        <div class="form-row">
          <label class="form-label">{{ t('settings.base_url') }}</label>
          <input
            v-model="config.llm_base_url"
            class="form-input mono"
            type="text"
            :placeholder="env.llm_base_url || 'auto-detected from provider'"
          />
          <span class="form-hint">hint</span>
        </div>
      </section>

      <!-- Section: Models -->
      <section class="section">
        <h2 class="section-label">{{ t('settings.model_slots') }}</h2>
        <div class="divider"></div>

        <div class="form-row">
          <label class="form-label">{{ t('settings.model.primary') }}</label>
          <input v-model="config.llm_model" class="form-input mono" type="text" :placeholder="env.llm_model || 'gpt-4o'" />
          <span class="form-hint">desc</span>
        </div>

        <div class="form-row">
          <label class="form-label">{{ t('settings.model.fast') }}</label>
          <input v-model="config.llm_model_fast" class="form-input mono" type="text" :placeholder="env.llm_model_fast || 'gpt-4o-mini'" />
          <span class="form-hint">desc</span>
        </div>

        <div class="form-row">
          <label class="form-label">{{ t('settings.model.reasoning') }}</label>
          <input v-model="config.llm_model_reasoning" class="form-input mono" type="text" :placeholder="env.llm_model_reasoning || 'o1'" />
          <span class="form-hint">desc</span>
        </div>
      </section>

      <!-- Section: Pricing -->
      <section class="section">
        <h2 class="section-label">Model Pricing ($ per 1K tokens)</h2>
        <div class="divider"></div>
        <p class="form-hint" style="margin-bottom: 12px;">
          desc
        </p>

        <div class="form-row">
          <label class="form-label">{{ t('settings.price.input') }}</label>
          <input v-model="config.input_price_per_1k" class="form-input mono" type="text" placeholder="0.005" style="max-width:200px" />
          <span class="form-hint">e.g. gpt-4o: $0.005, deepseek: $0.00014</span>
        </div>

        <div class="form-row">
          <label class="form-label">{{ t('settings.price.output') }}</label>
          <input v-model="config.output_price_per_1k" class="form-input mono" type="text" placeholder="0.015" style="max-width:200px" />
          <span class="form-hint">e.g. gpt-4o: $0.015, deepseek: $0.00028</span>
        </div>
      </section>

      <!-- Section: Agent assignments -->
      <section class="section">
        <h2 class="section-label">{{ t('settings.agent_model') }}</h2>
        <div class="divider"></div>
        <p class="form-hint" style="margin-bottom: 12px;">
          desc
        </p>

        <div v-for="(_, roleKey) in agentLabels" :key="roleKey" class="form-row">
          <label class="form-label">{{ agentLabels[roleKey] }}</label>
          <select v-model="config['agent_' + roleKey + '_model']" class="form-select" style="width: 200px;">
            <option value="primary">Primary ({{ config.llm_model || env.llm_model || 'gpt-4o' }})</option>
            <option value="fast">Fast ({{ config.llm_model_fast || env.llm_model_fast || 'gpt-4o-mini' }})</option>
            <option value="reasoning">Reasoning ({{ config.llm_model_reasoning || env.llm_model_reasoning || 'o1' }})</option>
          </select>
        </div>
      </section>

      <!-- Feature flags -->
      <section class="section">
        <h2 class="section-label">{{ t('settings.features') }}</h2>
        <div class="divider"></div>
        <div class="form-row">
          <label class="form-label">Agent Tools (CrewAI)</label>
          <select v-model="config.enable_agent_tools" class="form-select" style="width:200px">
            <option value="false">Disabled</option>
            <option value="true">Enabled 鈥?search/code/file tools</option>
          </select>
          <span class="form-hint">Enable CrewAI tool calling. Requires <code>SERPER_API_KEY</code> and <code>crewai-tools</code> installed.</span>
        </div>
        <div class="form-row">
          <label class="form-label">{{ t('settings.feature.decompose') }}</label>
          <select v-model="config.enable_task_decompose" class="form-select" style="width:200px">
            <option value="false">Disabled</option>
            <option value="true">Enabled 鈥?auto-split requirements</option>
          </select>
          <span class="form-hint">desc</span>
        </div>
        <div class="form-row">
          <label class="form-label">Agent Memory (CrewAI)</label>
          <select v-model="config.enable_memory" class="form-select" style="width:200px">
            <option value="false">Disabled</option>
            <option value="true">Enabled 鈥?persistent memory</option>
          </select>
          <span class="form-hint">desc</span>
        </div>
        <div class="form-row">
          <label class="form-label">Artifacts (Files)</label>
          <select v-model="config.enable_artifacts" class="form-select" style="width:200px">
            <option value="false">Disabled</option>
            <option value="true">Enabled 鈥?output files</option>
          </select>
          <span class="form-hint">desc</span>
        </div>
      </section>

      <!-- Actions -->
      <div class="actions">
        <button class="btn-primary" :disabled="isSaving" @click="saveConfig">
          {{ isSaving ? t('settings.saving') : 'Save configuration' }}
        </button>
        <span v-if="saveMsg" class="save-msg">{{ saveMsg }}</span>
      </div>

      <!-- Knowledge base -->
      <section class="section">
        <h2 class="section-label">{{ t('settings.knowledge') }}</h2>
        <div class="divider"></div>
        <p class="form-hint" style="margin-bottom: 12px;">Upload documents for agents to reference during discussions.</p>
        <div class="form-row">
          <input type="file" class="form-input" @change="(e: any) => uploadFile = e.target.files?.[0] || null" />
          <button class="btn-secondary" :disabled="!uploadFile || isUploading" @click="uploadKnowledge">
            {{ isUploading ? 'Uploading...' : 'Upload' }}
          </button>
        </div>
        <div v-if="knowledgeDocs.length > 0" class="knowledge-list">
          <div v-for="doc in knowledgeDocs" :key="doc.filename || doc.name" class="knowledge-row">
            <span class="marker">[doc]</span>
            <span class="label">{{ doc.filename || doc.name }}</span>
            <span class="desc">{{ doc.size ? Math.round(doc.size / 1024) + 'k' : '' }}</span>
            <button class="btn-delete-knowledge" @click="deleteKnowledge(doc.filename || doc.name)">[x]</button>
          </div>
        </div>
        <div v-else class="form-hint">No documents uploaded yet.</div>
      </section>

      <!-- Model test -->
      <section class="section">
        <h2 class="section-label">Test Connection</h2>
        <div class="divider"></div>
        <button class="btn-secondary" :disabled="isTesting" @click="testModels">
          {{ isTesting ? t('settings.testing') : 'Test all models' }}
        </button>
        <div v-for="r in modelResults" :key="r.label" class="test-row" :class="r.ok ? 'ok' : 'fail'">
          <span class="marker">{{ r.ok ? '[ok]' : '[!!]' }}</span>
          <span class="label">{{ r.label }}</span>
          <span class="desc">{{ r.model }}</span>
          <span v-if="r.ok" class="time">{{ r.ms }}ms</span>
          <span v-else class="time">{{ r.error }}</span>
        </div>
      </section>
    </div>

    </div>
</template>

<style scoped>
.settings-page {
  background: var(--canvas);
  min-height: calc(100vh - 72px);
  padding-bottom: var(--spacing-section);
}

.container {
  max-width: 720px;
  margin: 0 auto;
  padding: var(--spacing-xl) var(--spacing-lg);
}

.page-title {
  font-family: var(--font-mono);
  font-size: 24px;
  font-weight: 700;
  color: var(--ink);
  margin-bottom: var(--spacing-xl);
}

.section {
  padding: var(--spacing-lg) 0;
  border-bottom: 1px solid var(--hairline);
}

.section-label {
  font-family: var(--font-mono);
  font-size: 16px;
  font-weight: 700;
  color: var(--ink);
  margin-bottom: var(--spacing-sm);
}

.divider {
  height: 1px;
  background: var(--hairline);
  margin-bottom: var(--spacing-lg);
}

.form-row {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: var(--spacing-sm);
  padding: 8px 0;
}

.form-label {
  font-family: var(--font-mono);
  font-size: 14px;
  font-weight: 700;
  color: var(--ink);
  min-width: 160px;
  flex-shrink: 0;
}

.form-input {
  flex: 1;
  min-width: 260px;
  background: var(--surface-soft);
  color: var(--ink);
  font-size: 14px;
  padding: 6px 10px;
  border: 1px solid var(--hairline);
  border-radius: var(--rounded-sm);
}

.form-input:focus {
  outline: none;
  border-color: var(--ink);
}

.form-input.mono {
  font-family: var(--font-mono);
}

.form-select {
  font-family: var(--font-mono);
  font-size: 14px;
  background: var(--surface-soft);
  color: var(--ink);
  padding: 6px 8px;
  border: 1px solid var(--hairline);
  border-radius: var(--rounded-sm);
  cursor: pointer;
}

.form-select:focus {
  outline: none;
  border-color: var(--ink);
}

.form-hint {
  font-family: var(--font-mono);
  font-size: 12px;
  color: var(--mute);
  flex-basis: 100%;
  margin-left: 168px;
}

.actions {
  padding: var(--spacing-xl) 0;
  display: flex;
  align-items: center;
  gap: var(--spacing-md);
}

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
}

.btn-primary:disabled {
  background: var(--surface-card);
  color: var(--ash);
  cursor: not-allowed;
}

.save-msg {
  font-family: var(--font-mono);
  font-size: 14px;
  color: var(--success);
}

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
  margin-bottom: var(--spacing-md);
}

.btn-secondary:disabled {
  color: var(--ash);
  cursor: not-allowed;
}

.test-row {
  display: flex;
  align-items: center;
  gap: var(--spacing-sm);
  padding: 6px 0;
  font-family: var(--font-mono);
  font-size: 14px;
  border-bottom: 1px solid var(--hairline);
}

.test-row.ok { color: var(--body); }
.test-row.fail { color: var(--danger); }

.test-row .marker { font-weight: 700; }
.test-row .label { font-weight: 700; min-width: 80px; }
.test-row .desc { flex: 1; }
.test-row .time { color: var(--mute); font-size: 12px; }

.knowledge-list {
  display: flex;
  flex-direction: column;
  gap: var(--spacing-xs);
}

.knowledge-row {
  display: flex;
  align-items: center;
  gap: var(--spacing-sm);
  padding: 6px 0;
  border-bottom: 1px solid var(--hairline);
  font-family: var(--font-mono);
  font-size: 14px;
}

.btn-delete-knowledge {
  font-family: var(--font-mono);
  font-size: 14px;
  color: var(--danger);
  background: none;
  border: none;
  cursor: pointer;
}
</style>



