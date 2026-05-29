<script setup lang="ts">
import { ref, onMounted, onUnmounted } from 'vue'
import { gitApi } from '@/api/git'
import type { GitStatus, GitLog, GitDiff } from '@/types/git'

type Tab = 'status' | 'diff' | 'log'
const activeTab = ref<Tab>('status')
const status = ref<GitStatus | null>(null)
const log = ref<GitLog | null>(null)
const diff = ref<GitDiff | null>(null)
const isLoading = ref(false)

async function loadStatus() {
  isLoading.value = true
  try {
    const res = await gitApi.status()
    status.value = res.data as unknown as GitStatus
  } catch {
    status.value = null
  } finally {
    isLoading.value = false
  }
}

async function loadLog() {
  try {
    const res = await gitApi.log()
    log.value = res.data as unknown as GitLog
  } catch {
    log.value = null
  }
}

async function loadDiff(staged?: boolean) {
  try {
    const res = await gitApi.diff(staged)
    diff.value = res.data as unknown as GitDiff
  } catch {
    diff.value = null
  }
}

async function switchTab(tab: Tab) {
  activeTab.value = tab
  if (tab === 'status' && !status.value) await loadStatus()
  if (tab === 'log' && !log.value) await loadLog()
  if (tab === 'diff') await loadDiff()
}

let timer: ReturnType<typeof setInterval>
onMounted(() => {
  loadStatus()
  timer = setInterval(loadStatus, 30000)
})
onUnmounted(() => clearInterval(timer))

const tabLabels: Record<Tab, string> = { status: '状态', diff: 'Diff', log: '历史' }
</script>

<template>
  <div class="git-panel">
    <div class="tabs">
      <button
        v-for="tab in (['status', 'diff', 'log'] as Tab[])"
        :key="tab"
        :class="['tab-btn', { active: activeTab === tab }]"
        @click="switchTab(tab)"
      >{{ tabLabels[tab] }}</button>
      <button class="refresh-btn" @click="loadStatus" title="刷新">&#x21BB;</button>
    </div>

    <!-- STATUS TAB -->
    <div v-if="activeTab === 'status' && status" class="tab-content">
      <div class="branch-bar">
        <span class="branch-icon">&#x2307;</span>
        <span class="branch-name">{{ status.branch }}</span>
        <span v-if="status.ahead > 0" class="ahead">&uarr;{{ status.ahead }}</span>
        <span v-if="status.behind > 0" class="behind">&darr;{{ status.behind }}</span>
        <span :class="['dirty-badge', status.is_dirty ? 'dirty' : 'clean']">
          {{ status.is_dirty ? '有修改' : '干净' }}
        </span>
      </div>

      <div v-if="status.staged.length" class="file-group">
        <p class="group-label staged-label">已暂存 ({{ status.staged.length }})</p>
        <div v-for="f in status.staged" :key="f" class="file-row" @click="loadDiff(true); switchTab('diff')">
          <span class="file-status staged">M</span>
          <span class="file-path">{{ f }}</span>
        </div>
      </div>

      <div v-if="status.unstaged.length" class="file-group">
        <p class="group-label unstaged-label">未暂存 ({{ status.unstaged.length }})</p>
        <div v-for="f in status.unstaged" :key="f" class="file-row" @click="loadDiff(); switchTab('diff')">
          <span class="file-status unstaged">M</span>
          <span class="file-path">{{ f }}</span>
        </div>
      </div>

      <div v-if="status.untracked.length" class="file-group">
        <p class="group-label untracked-label">未追踪 ({{ status.untracked.length }})</p>
        <div v-for="f in status.untracked" :key="f" class="file-row">
          <span class="file-status untracked">U</span>
          <span class="file-path">{{ f }}</span>
        </div>
      </div>

      <div v-if="!status.is_dirty" class="empty-state">工作区干净，没有修改</div>
    </div>

    <!-- DIFF TAB -->
    <div v-if="activeTab === 'diff' && diff" class="tab-content">
      <div class="diff-stats">
        <span class="insertions">+{{ diff.total_insertions }}</span>
        <span class="deletions">-{{ diff.total_deletions }}</span>
      </div>
      <div v-for="file in diff.files" :key="file.path" class="diff-file">
        <div class="diff-file-header">
          <span class="diff-path">{{ file.path }}</span>
          <span class="diff-stat">
            <span class="ins">+{{ file.insertions }}</span>
            <span class="del">-{{ file.deletions }}</span>
          </span>
        </div>
        <div class="diff-content">
          <div
            v-for="(line, i) in file.diff.split('\n')"
            :key="i"
            :class="[
              'diff-line',
              line.startsWith('+') && !line.startsWith('+++') ? 'add' :
              line.startsWith('-') && !line.startsWith('---') ? 'remove' :
              line.startsWith('@@') ? 'hunk' : ''
            ]"
          >{{ line }}</div>
        </div>
      </div>
    </div>

    <!-- LOG TAB -->
    <div v-if="activeTab === 'log' && log" class="tab-content">
      <div v-for="commit in log.commits" :key="commit.hash" class="commit-row">
        <span class="commit-hash">{{ commit.hash }}</span>
        <span class="commit-msg">{{ commit.message }}</span>
        <div class="commit-meta">
          <span>{{ commit.author }}</span>
          <span>{{ commit.date }}</span>
          <span>{{ commit.files_changed }} 文件</span>
        </div>
      </div>
    </div>

    <div v-if="isLoading" class="empty-state">加载中...</div>
    <div v-if="!status && !isLoading" class="empty-state">未绑定 Git 仓库或工作区未打开</div>
  </div>
</template>

<style scoped>
.git-panel { font-family: var(--font-mono); font-size: 12px; height: 100%; display: flex; flex-direction: column; }
.tabs { display: flex; gap: 2px; padding: 6px 8px; border-bottom: 1px solid var(--hairline); }
.tab-btn { background: none; border: none; padding: 4px 10px; border-radius: var(--rounded-sm); cursor: pointer; color: var(--mute); font-family: var(--font-mono); font-size: 12px; }
.tab-btn.active { background: var(--surface-soft); color: var(--ink); }
.refresh-btn { margin-left: auto; background: none; border: none; cursor: pointer; color: var(--mute); font-size: 14px; }
.tab-content { flex: 1; overflow-y: auto; padding: 8px; }
.branch-bar { display: flex; align-items: center; gap: 6px; padding: 6px 4px; margin-bottom: 8px; }
.branch-name { font-weight: 500; color: var(--ink); }
.ahead { color: var(--success); }
.behind { color: var(--warning, #f59e0b); }
.dirty-badge { margin-left: auto; padding: 2px 6px; border-radius: var(--rounded-sm); font-size: 10px; }
.dirty-badge.dirty { background: rgba(245, 158, 11, 0.15); color: var(--warning, #f59e0b); }
.dirty-badge.clean { background: rgba(16, 185, 129, 0.15); color: var(--success); }
.group-label { font-size: 10px; font-weight: 500; text-transform: uppercase; letter-spacing: 0.06em; margin: 8px 0 4px; }
.staged-label { color: var(--success); }
.unstaged-label { color: var(--warning, #f59e0b); }
.untracked-label { color: var(--mute); }
.file-row { display: flex; align-items: center; gap: 8px; padding: 3px 4px; border-radius: var(--rounded-sm); cursor: pointer; }
.file-row:hover { background: var(--surface-soft); }
.file-status { font-weight: 500; width: 12px; text-align: center; }
.file-status.staged { color: var(--success); }
.file-status.unstaged { color: var(--warning, #f59e0b); }
.file-status.untracked { color: var(--mute); }
.file-path { color: var(--body); }
.diff-stats { display: flex; gap: 8px; padding: 4px; margin-bottom: 8px; }
.insertions { color: var(--success); }
.deletions { color: var(--danger); }
.diff-file { margin-bottom: 16px; }
.diff-file-header { display: flex; justify-content: space-between; padding: 4px 6px; background: var(--surface-soft); border-radius: var(--rounded-sm) var(--rounded-sm) 0 0; }
.diff-path { font-weight: 500; color: var(--ink); }
.ins { color: var(--success); margin-right: 4px; }
.del { color: var(--danger); }
.diff-content { font-size: 11px; line-height: 1.6; overflow-x: auto; }
.diff-line { padding: 0 6px; white-space: pre; }
.diff-line.add { background: rgba(16,185,129,0.1); color: var(--success); }
.diff-line.remove { background: rgba(239,68,68,0.1); color: var(--danger); }
.diff-line.hunk { color: var(--mute); background: var(--surface-soft); }
.commit-row { padding: 8px 4px; border-bottom: 1px solid var(--hairline); }
.commit-hash { color: #79b8ff; margin-right: 8px; }
.commit-msg { color: var(--ink); }
.commit-meta { display: flex; gap: 12px; margin-top: 3px; color: var(--mute); font-size: 11px; }
.empty-state { text-align: center; color: var(--mute); padding: 24px; }
</style>
