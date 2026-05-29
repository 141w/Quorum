<script setup lang="ts">
import { ref } from 'vue'
import type { FileNode } from '@/stores/projectStore'

defineProps<{ nodes: FileNode[]; depth?: number; highlightPaths?: string[] }>()

const emit = defineEmits<{ 'select-file': [file: FileNode] }>()

const expanded = ref<Record<string, boolean>>({})

function toggle(path: string) {
  expanded.value[path] = !expanded.value[path]
}

function getIcon(node: FileNode): string {
  if (node.type === 'directory') return expanded.value[node.path] ? '▼' : '▷'
  const ext = node.ext || ''
  const icons: Record<string, string> = {
    '.py': '🐍', '.ts': '🔷', '.js': '🟨', '.vue': '💚', '.json': '📋',
    '.md': '📝', '.toml': '⚙️', '.yml': '⚙️', '.yaml': '⚙️', '.css': '🎨',
    '.html': '🌐', '.txt': '📄', '.env': '🔑', '.gitignore': '🙈',
    '.db': '🗄️', '.sql': '💾',
  }
  return icons[ext] || '·'
}
</script>

<template>
  <div class="file-tree">
    <div v-for="node in nodes" :key="node.path">
      <div
        class="tree-row"
        :style="{ paddingLeft: ((depth || 0) * 16 + 8) + 'px' }"
        :class="{ 'is-file': node.type === 'file', 'highlighted': highlightPaths?.includes(node.path) }"
        @click="node.type === 'directory' ? toggle(node.path) : emit('select-file', node)"
      >
        <span class="tree-icon">{{ getIcon(node) }}</span>
        <span class="tree-name">{{ node.name }}</span>
        <span v-if="node.size" class="tree-size">{{ node.size > 1024 ? Math.round(node.size/1024)+'k' : node.size+'b' }}</span>
      </div>
      <FileTree
        v-if="node.type === 'directory' && expanded[node.path] && node.children"
        :nodes="node.children"
        :depth="(depth || 0) + 1"
        :highlight-paths="highlightPaths"
        @select-file="emit('select-file', $event)"
      />
    </div>
  </div>
</template>

<style scoped>
.file-tree { font-family: var(--font-mono); font-size: 13px; }
.tree-row { display: flex; align-items: center; gap: 5px; padding: 4px 0; cursor: pointer; color: var(--body); border-radius: var(--rounded-sm); }
.tree-row:hover { background: var(--surface-soft); }
.tree-row.is-file:hover { color: var(--ink); }
.tree-row.highlighted { border-left: 2px solid var(--accent, #4F6BFF); background: rgba(79, 107, 255, 0.08); }
.tree-icon { width: 18px; text-align: center; flex-shrink: 0; font-size: 11px; }
.tree-name { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.tree-size { font-size: 10px; color: var(--mute); flex-shrink: 0; }
</style>
