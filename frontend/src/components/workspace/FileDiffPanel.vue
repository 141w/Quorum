<script setup lang="ts">
import { ref, watch, onMounted, onUnmounted, computed, nextTick } from 'vue'
import type { FileChangeEntry } from '@/stores/fileChangeStore'
import {
  createDiffEditor, createEditor, setDiffModel, setModel, detectLanguage,
} from '@/composables/useMonaco'
import type * as monaco from 'monaco-editor'

const props = defineProps<{
  changes: FileChangeEntry[]
}>()

const emit = defineEmits<{
  accept: [path: string]
  reject: [path: string]
}>()

const currentIndex = ref(0)
const editorContainer = ref<HTMLElement | null>(null)
let diffEditor: monaco.editor.IStandaloneDiffEditor | null = null
let singleEditor: monaco.editor.IStandaloneCodeEditor | null = null

const currentChange = computed(() => {
  const pending = props.changes.filter(c => c.accepted === null)
  if (currentIndex.value >= pending.length) currentIndex.value = Math.max(0, pending.length - 1)
  return pending[currentIndex.value] || null
})

const pendingList = computed(() => props.changes.filter(c => c.accepted === null))
const reviewedCount = computed(() => props.changes.filter(c => c.accepted !== null).length)

function disposeEditors() {
  diffEditor?.dispose()
  diffEditor = null
  singleEditor?.dispose()
  singleEditor = null
}

async function renderChange() {
  disposeEditors()
  if (!editorContainer.value || !currentChange.value) return

  await nextTick()
  const change = currentChange.value
  const lang = detectLanguage(change.path)

  if (change.action === 'modified' && change.old_content !== null) {
    diffEditor = createDiffEditor(editorContainer.value, { readOnly: true })
    setDiffModel(diffEditor, change.old_content, change.new_content, lang)
  } else {
    singleEditor = createEditor(editorContainer.value, {
      readOnly: true,
      value: change.new_content,
      language: lang,
    })
  }
}

watch(currentChange, renderChange)

function navigate(dir: number) {
  const newIdx = currentIndex.value + dir
  if (newIdx >= 0 && newIdx < pendingList.value.length) {
    currentIndex.value = newIdx
  }
}

function accept() {
  if (!currentChange.value) return
  emit('accept', currentChange.value.path)
}

function reject() {
  if (!currentChange.value) return
  emit('reject', currentChange.value.path)
}

onMounted(renderChange)
onUnmounted(disposeEditors)
</script>

<template>
  <div class="file-diff-panel" v-if="changes.length > 0">
    <div class="diff-header">
      <div class="diff-nav">
        <button class="diff-btn" :disabled="currentIndex <= 0" @click="navigate(-1)">&larr;</button>
        <span class="diff-counter">{{ reviewedCount }}/{{ changes.length }} reviewed</span>
        <button class="diff-btn" :disabled="currentIndex >= pendingList.length - 1" @click="navigate(1)">&rarr;</button>
      </div>
      <div v-if="currentChange" class="diff-file-info">
        <span class="diff-path">{{ currentChange.path }}</span>
        <span :class="['diff-badge', currentChange.action]">
          {{ currentChange.action === 'created' ? 'NEW' : 'MODIFIED' }}
        </span>
      </div>
      <div v-if="currentChange" class="diff-actions">
        <button class="diff-accept" @click="accept">Accept</button>
        <button class="diff-reject" @click="reject">Reject</button>
      </div>
    </div>
    <div ref="editorContainer" class="diff-editor-area"></div>
  </div>
</template>

<style scoped>
.file-diff-panel {
  display: flex;
  flex-direction: column;
  border-top: 1px solid var(--hairline);
  background: var(--surface);
  min-height: 200px;
}
.diff-header {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 6px 12px;
  background: var(--surface);
  border-bottom: 1px solid var(--hairline);
  font-size: 13px;
}
.diff-nav {
  display: flex;
  align-items: center;
  gap: 6px;
}
.diff-btn {
  background: var(--canvas);
  border: 1px solid var(--hairline);
  color: var(--ink);
  padding: 2px 8px;
  border-radius: 4px;
  cursor: pointer;
  font-size: 13px;
}
.diff-btn:disabled { opacity: 0.4; cursor: default; }
.diff-counter { color: var(--ink); opacity: 0.6; font-family: var(--font-mono); }
.diff-file-info { flex: 1; display: flex; align-items: center; gap: 8px; min-width: 0; }
.diff-path {
  font-family: var(--font-mono);
  font-size: 12px;
  color: var(--ink);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.diff-badge {
  font-size: 10px;
  font-weight: 700;
  padding: 1px 6px;
  border-radius: 3px;
  text-transform: uppercase;
  flex-shrink: 0;
}
.diff-badge.created { background: rgba(46, 160, 67, 0.2); color: #3fb950; }
.diff-badge.modified { background: rgba(79, 107, 255, 0.2); color: #6b8cff; }
.diff-actions { display: flex; gap: 6px; }
.diff-accept {
  background: rgba(46, 160, 67, 0.15);
  color: #3fb950;
  border: 1px solid rgba(46, 160, 67, 0.3);
  padding: 3px 10px;
  border-radius: 4px;
  cursor: pointer;
  font-size: 12px;
  font-weight: 600;
}
.diff-accept:hover { background: rgba(46, 160, 67, 0.3); }
.diff-reject {
  background: rgba(248, 81, 73, 0.1);
  color: #f85149;
  border: 1px solid rgba(248, 81, 73, 0.3);
  padding: 3px 10px;
  border-radius: 4px;
  cursor: pointer;
  font-size: 12px;
  font-weight: 600;
}
.diff-reject:hover { background: rgba(248, 81, 73, 0.25); }
.diff-editor-area {
  flex: 1;
  min-height: 180px;
  max-height: 400px;
}
</style>
