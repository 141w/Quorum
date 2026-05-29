<script setup lang="ts">
import { ref, onMounted, onUnmounted, watch } from 'vue'
import { createEditor, setModel, detectLanguage } from '@/composables/useMonaco'
import * as monaco from 'monaco-editor'
import { apiFetch } from '@/api/fetch'

const props = defineProps<{
  filePath: string
  editable?: boolean
}>()

const emit = defineEmits<{
  saved: [path: string]
}>()

const editorContainer = ref<HTMLElement | null>(null)
const loading = ref(true)
const error = ref('')
const unsaved = ref(false)
const saveStatus = ref('')
let editor: monaco.editor.IStandaloneCodeEditor | null = null
let originalContent = ''

async function loadFile() {
  if (!props.filePath) return
  loading.value = true
  error.value = ''
  unsaved.value = false

  try {
    const resp = await apiFetch(`/api/project/file?path=${encodeURIComponent(props.filePath)}`)
    const data = await resp.json()
    const content = data.content || ''
    originalContent = content
    const lang = detectLanguage(props.filePath)
    const readOnly = !props.editable

    if (editor) {
      setModel(editor, content, lang)
      editor.updateOptions({ readOnly })
    } else if (editorContainer.value) {
      editor = createEditor(editorContainer.value, {
        readOnly,
        value: content,
        language: lang,
      })
      editor.onDidChangeModelContent(() => {
        if (editor) {
          unsaved.value = editor.getValue() !== originalContent
        }
      })
      // Ctrl+S / Cmd+S to save
      editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS, () => {
        saveFile()
      })
    }
  } catch (e: any) {
    error.value = e.message || 'Failed to load file'
  } finally {
    loading.value = false
  }
}

async function saveFile() {
  if (!editor || !unsaved.value) return
  const content = editor.getValue()
  try {
    await apiFetch(`/api/commands/write-file`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path: props.filePath, content }),
    })
    originalContent = content
    unsaved.value = false
    saveStatus.value = 'saved'
    emit('saved', props.filePath)
    setTimeout(() => { saveStatus.value = '' }, 2000)
  } catch {
    saveStatus.value = 'error'
    setTimeout(() => { saveStatus.value = '' }, 3000)
  }
}

watch(() => props.filePath, loadFile)

onMounted(loadFile)
onUnmounted(() => {
  editor?.dispose()
  editor = null
})
</script>

<template>
  <div class="file-viewer">
    <div class="viewer-header">
      <span class="viewer-path">{{ filePath }}</span>
      <span v-if="unsaved" class="viewer-unsaved">modified</span>
      <span v-if="saveStatus === 'saved'" class="viewer-saved">saved</span>
      <span v-if="saveStatus === 'error'" class="viewer-error-status">save failed</span>
      <button v-if="editable && unsaved" class="viewer-save-btn" @click="saveFile">Save</button>
    </div>
    <div v-if="loading" class="viewer-loading">Loading...</div>
    <div v-else-if="error" class="viewer-error">{{ error }}</div>
    <div v-else ref="editorContainer" class="viewer-editor"></div>
  </div>
</template>

<style scoped>
.file-viewer {
  display: flex;
  flex-direction: column;
  height: 100%;
}
.viewer-header {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 4px 8px;
  font-size: 12px;
  font-family: var(--font-mono);
  color: var(--ink);
  opacity: 0.6;
  border-bottom: 1px solid var(--hairline);
}
.viewer-path { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.viewer-unsaved {
  color: #f59e0b;
  font-size: 10px;
  font-weight: 700;
  text-transform: uppercase;
}
.viewer-saved {
  color: #3fb950;
  font-size: 10px;
  font-weight: 700;
}
.viewer-error-status {
  color: #f85149;
  font-size: 10px;
  font-weight: 700;
}
.viewer-save-btn {
  background: rgba(46, 160, 67, 0.15);
  color: #3fb950;
  border: 1px solid rgba(46, 160, 67, 0.3);
  padding: 1px 8px;
  border-radius: 3px;
  cursor: pointer;
  font-size: 11px;
  font-weight: 600;
}
.viewer-save-btn:hover { background: rgba(46, 160, 67, 0.3); }
.viewer-loading, .viewer-error {
  padding: 16px;
  color: var(--ink);
  opacity: 0.5;
  font-size: 13px;
}
.viewer-error { color: var(--danger); }
.viewer-editor {
  flex: 1;
  min-height: 300px;
}
</style>
