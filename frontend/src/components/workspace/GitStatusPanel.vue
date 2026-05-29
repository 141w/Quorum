<script setup lang="ts">
import { ref, onMounted } from 'vue'
import { apiFetch } from '@/api/fetch'

interface GitStatus {
  branch: string
  is_dirty: boolean
  staged: string[]
  unstaged: string[]
  untracked: string[]
  ahead: number
  behind: number
}

const status = ref<GitStatus | null>(null)
const loading = ref(false)
const commitMsg = ref('')
const committing = ref(false)
const staging = ref(false)

async function refresh() {
  loading.value = true
  try {
    const resp = await apiFetch('/api/commands/git/status')
    if (resp.ok) {
      status.value = await resp.json()
    }
  } catch { /* ignore */ }
  loading.value = false
}

async function stageAll() {
  if (!status.value) return
  staging.value = true
  const paths = [...status.value.unstaged, ...status.value.untracked]
  if (paths.length === 0) { staging.value = false; return }
  try {
    await apiFetch('/api/commands/git/stage', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ paths }),
    })
    await refresh()
  } catch { /* ignore */ }
  staging.value = false
}

async function stageFile(path: string) {
  try {
    await apiFetch('/api/commands/git/stage', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ paths: [path] }),
    })
    await refresh()
  } catch { /* ignore */ }
}

async function commit() {
  if (!commitMsg.value.trim()) return
  committing.value = true
  try {
    await apiFetch('/api/commands/git/commit', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: commitMsg.value }),
    })
    commitMsg.value = ''
    await refresh()
  } catch { /* ignore */ }
  committing.value = false
}

onMounted(refresh)
</script>

<template>
  <div class="git-status-panel">
    <div class="git-header">
      <span class="git-title">Git</span>
      <button class="git-refresh-btn" @click="refresh" :disabled="loading">↻</button>
    </div>

    <div v-if="!status" class="git-empty">
      {{ loading ? 'Loading...' : 'No git repo' }}
    </div>

    <template v-else>
      <div class="git-branch">
        <span class="git-branch-icon">⎇</span>
        <span class="git-branch-name">{{ status.branch }}</span>
        <span v-if="status.ahead" class="git-ahead">↑{{ status.ahead }}</span>
        <span v-if="status.behind" class="git-behind">↓{{ status.behind }}</span>
      </div>

      <!-- Staged -->
      <div v-if="status.staged.length > 0" class="git-section">
        <div class="git-section-header">
          <span class="git-section-label">Staged ({{ status.staged.length }})</span>
        </div>
        <div v-for="f in status.staged" :key="f" class="git-file staged" :title="f">
          <span class="git-file-icon">✓</span>
          <span class="git-file-path">{{ f.split('/').pop() }}</span>
        </div>
      </div>

      <!-- Unstaged -->
      <div v-if="status.unstaged.length > 0" class="git-section">
        <div class="git-section-header">
          <span class="git-section-label">Modified ({{ status.unstaged.length }})</span>
          <button class="git-stage-all" @click="stageAll" :disabled="staging">stage all</button>
        </div>
        <div v-for="f in status.unstaged" :key="f" class="git-file unstaged" :title="f" @click="stageFile(f)">
          <span class="git-file-icon">M</span>
          <span class="git-file-path">{{ f.split('/').pop() }}</span>
        </div>
      </div>

      <!-- Untracked -->
      <div v-if="status.untracked.length > 0" class="git-section">
        <div class="git-section-header">
          <span class="git-section-label">Untracked ({{ status.untracked.length }})</span>
        </div>
        <div v-for="f in status.untracked" :key="f" class="git-file untracked" :title="f" @click="stageFile(f)">
          <span class="git-file-icon">?</span>
          <span class="git-file-path">{{ f.split('/').pop() }}</span>
        </div>
      </div>

      <!-- Commit -->
      <div v-if="status.staged.length > 0" class="git-commit-area">
        <input
          v-model="commitMsg"
          class="git-commit-input"
          placeholder="Commit message..."
          @keydown.enter="commit"
        />
        <button class="git-commit-btn" :disabled="!commitMsg.trim() || committing" @click="commit">
          {{ committing ? '...' : 'Commit' }}
        </button>
      </div>
    </template>
  </div>
</template>

<style scoped>
.git-status-panel {
  font-size: 13px;
  padding: 0;
}
.git-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 6px 0;
  border-bottom: 1px solid var(--hairline, #2f3549);
}
.git-title {
  font-weight: 700;
  font-size: 11px;
  text-transform: uppercase;
  color: var(--ink);
  letter-spacing: 0.5px;
}
.git-refresh-btn {
  background: none;
  border: none;
  color: var(--ink);
  opacity: 0.4;
  cursor: pointer;
  font-size: 14px;
  padding: 0 4px;
}
.git-refresh-btn:hover { opacity: 0.8; }
.git-empty { padding: 12px 0; color: var(--ink); opacity: 0.4; font-size: 12px; }
.git-branch {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 6px 0;
  font-family: var(--font-mono);
  font-size: 12px;
}
.git-branch-icon { color: var(--ink); opacity: 0.4; }
.git-branch-name { color: #79c0ff; font-weight: 600; }
.git-ahead { color: #3fb950; font-size: 11px; }
.git-behind { color: #f59e0b; font-size: 11px; }
.git-section { margin-top: 4px; }
.git-section-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 2px 0;
}
.git-section-label { font-size: 11px; color: var(--ink); opacity: 0.5; }
.git-stage-all {
  background: none;
  border: none;
  color: #6b8cff;
  font-size: 10px;
  cursor: pointer;
  padding: 0;
}
.git-stage-all:hover { text-decoration: underline; }
.git-file {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 2px 4px;
  cursor: pointer;
  border-radius: 3px;
}
.git-file:hover { background: rgba(255,255,255,0.04); }
.git-file-icon {
  font-family: var(--font-mono);
  font-size: 11px;
  font-weight: 700;
  width: 14px;
  text-align: center;
}
.git-file.staged .git-file-icon { color: #3fb950; }
.git-file.unstaged .git-file-icon { color: #f59e0b; }
.git-file.untracked .git-file-icon { color: #8b949e; }
.git-file-path {
  font-family: var(--font-mono);
  font-size: 12px;
  color: var(--ink);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.git-commit-area {
  display: flex;
  gap: 6px;
  margin-top: 8px;
  padding-top: 8px;
  border-top: 1px solid var(--hairline, #2f3549);
}
.git-commit-input {
  flex: 1;
  background: var(--canvas, #1a1b26);
  border: 1px solid var(--hairline, #2f3549);
  color: var(--ink);
  padding: 4px 8px;
  border-radius: 4px;
  font-size: 12px;
  font-family: var(--font-mono);
  outline: none;
}
.git-commit-input:focus { border-color: #4f6bff; }
.git-commit-btn {
  background: rgba(79, 107, 255, 0.15);
  color: #6b8cff;
  border: 1px solid rgba(79, 107, 255, 0.3);
  padding: 4px 12px;
  border-radius: 4px;
  cursor: pointer;
  font-size: 12px;
  font-weight: 600;
  white-space: nowrap;
}
.git-commit-btn:disabled { opacity: 0.4; cursor: default; }
.git-commit-btn:hover:not(:disabled) { background: rgba(79, 107, 255, 0.3); }
</style>
