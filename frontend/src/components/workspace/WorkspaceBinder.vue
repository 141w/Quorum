<script setup lang="ts">
import { ref, onMounted } from 'vue'
import { workspaceApi } from '@/api/git'
import { sessionsApi } from '@/api/sessions'

const props = defineProps<{ sessionUuid: string }>()
const emit = defineEmits<{ bound: [path: string] }>()

const inputPath = ref('')
const isBinding = ref(false)
const error = ref('')
const bound = ref(false)

onMounted(async () => {
  try {
    const session = await sessionsApi.get(props.sessionUuid)
    if (session.workspace_path) {
      inputPath.value = session.workspace_path
      bound.value = true
    }
  } catch { /* ignore */ }
})

async function handleBind() {
  if (!inputPath.value.trim()) return
  isBinding.value = true
  error.value = ''
  try {
    await workspaceApi.bindWorkspace(props.sessionUuid, inputPath.value.trim())
    bound.value = true
    emit('bound', inputPath.value)
  } catch (e: any) {
    error.value = e?.response?.data?.detail || e?.message || 'Bind failed'
  } finally {
    isBinding.value = false
  }
}
</script>

<template>
  <div class="workspace-binder">
    <p v-if="!bound" class="label">Bind workspace directory</p>
    <p v-else class="label bound">Bound: {{ inputPath }}</p>
    <div v-if="!bound" class="input-row">
      <input v-model="inputPath" placeholder="/path/to/project" @keydown.enter="handleBind" />
      <button @click="handleBind" :disabled="isBinding">
        {{ isBinding ? 'Binding...' : 'Bind' }}
      </button>
    </div>
    <p v-if="error" class="error">{{ error }}</p>
    <p class="hint">After binding, agents can read/write files in this directory</p>
  </div>
</template>

<style scoped>
.workspace-binder { font-family: var(--font-mono); padding: 12px; }
.label { font-size: 13px; font-weight: 600; color: var(--ink); margin-bottom: 8px; }
.label.bound { color: var(--success); }
.input-row { display: flex; gap: 8px; }
.input-row input {
  flex: 1; padding: 6px 10px; font-family: var(--font-mono); font-size: 13px;
  background: var(--surface-soft); border: 1px solid var(--hairline); border-radius: var(--rounded-sm); color: var(--ink);
}
.input-row input:focus { outline: none; border-color: var(--ink); }
.input-row button {
  padding: 6px 16px; font-family: var(--font-mono); font-size: 13px;
  background: var(--surface-dark); color: var(--on-dark); border: none; border-radius: var(--rounded-sm); cursor: pointer;
}
.input-row button:disabled { opacity: 0.5; cursor: not-allowed; }
.error { color: var(--danger); font-size: 12px; margin-top: 6px; }
.hint { color: var(--mute); font-size: 11px; margin-top: 6px; }
</style>
