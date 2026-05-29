<script setup lang="ts">
import { ref, computed } from 'vue'
import type { AgentTask } from '@/stores/taskStore'
import type { ToolCallEntry } from '@/composables/useToolCallTracker'

export interface ToolExecution {
  tool_call_id: string
  tool_name: string
  tool_label: string
  args: Record<string, unknown>
  result?: string
  success?: boolean
  elapsed_ms?: number
  status: 'running' | 'completed' | 'failed'
}

const props = defineProps<{
  tasks: AgentTask[]
  toolCallsByTask: Record<string, ToolCallEntry[]>
  currentTaskId: string | null
  toolExecutions?: ToolExecution[]
}>()

const expandedTasks = ref<Set<string>>(new Set())

function toggleTask(taskId: string) {
  if (expandedTasks.value.has(taskId)) {
    expandedTasks.value.delete(taskId)
  } else {
    expandedTasks.value.add(taskId)
  }
}

function statusIcon(status: string): string {
  switch (status) {
    case 'completed': return '✓'
    case 'running': return '⟳'
    case 'failed': return '✗'
    default: return '○'
  }
}

const completedCount = computed(() => props.tasks.filter(t => t.status === 'completed').length)

const toolColor = (name: string) => {
  if (name.includes('write') || name.includes('edit')) return 'var(--success)'
  if (name.includes('read') || name.includes('list') || name.includes('search') || name.includes('find')) return 'var(--accent)'
  if (name.includes('command') || name.includes('shell') || name.includes('run') || name.includes('bash')) return 'var(--warning)'
  return 'var(--mute)'
}

function formatArgs(args: Record<string, unknown>): string {
  const s = JSON.stringify(args)
  return s.length > 80 ? s.slice(0, 80) + '...' : s
}

function formatTime(ms: number): string {
  return ms < 1000 ? ms + 'ms' : (ms / 1000).toFixed(1) + 's'
}
</script>

<template>
  <div class="execution-panel">
    <div class="exec-header">
      <span class="exec-title">执行进度</span>
      <div class="exec-progress">
        <div class="progress-bar">
          <div class="progress-fill" :style="{ width: tasks.length ? (completedCount / tasks.length * 100) + '%' : '0%' }" />
        </div>
        <span class="progress-text">{{ completedCount }}/{{ tasks.length }}</span>
      </div>
    </div>
    <div class="exec-tasks">
      <div
        v-for="task in tasks"
        :key="task.task_id"
        :class="['exec-task', task.status, { current: task.task_id === currentTaskId }]"
      >
        <div class="task-row" @click="toggleTask(task.task_id)">
          <span :class="['task-icon', task.status]">{{ statusIcon(task.status) }}</span>
          <span class="task-title">{{ task.title }}</span>
          <span class="task-agent">{{ task.assigned_agent }}</span>
          <span v-if="toolCallsByTask[task.task_id]?.length" class="task-expand">
            {{ expandedTasks.has(task.task_id) ? '▾' : '▸' }}
          </span>
        </div>
        <div v-if="expandedTasks.has(task.task_id) && toolCallsByTask[task.task_id]" class="task-tools">
          <div v-for="(tc, i) in toolCallsByTask[task.task_id]" :key="i" class="tool-call">
            <span class="tool-connector">{{ i === toolCallsByTask[task.task_id].length - 1 ? '└─' : '├─' }}</span>
            <span class="tool-name" :style="{ color: toolColor(tc.tool) }">{{ tc.tool }}</span>
            <span class="tool-input">{{ tc.input.slice(0, 50) }}{{ tc.input.length > 50 ? '...' : '' }}</span>
          </div>
        </div>
      </div>
    </div>
    <!-- pi-style real-time tool execution -->
    <div v-if="toolExecutions?.length" class="exec-tools-live">
      <div class="exec-header">
        <span class="exec-title">工具调用</span>
        <span class="progress-text">{{ toolExecutions.filter(t => t.status === 'completed').length }}/{{ toolExecutions.length }}</span>
      </div>
      <div
        v-for="te in toolExecutions"
        :key="te.tool_call_id"
        :class="['tool-exec', te.status]"
      >
        <span :class="['tool-status-icon', te.status]">
          {{ te.status === 'completed' ? (te.success ? '✓' : '✗') : '⟳' }}
        </span>
        <span class="tool-exec-name" :style="{ color: toolColor(te.tool_name) }">{{ te.tool_label || te.tool_name }}</span>
        <span class="tool-exec-args">{{ formatArgs(te.args) }}</span>
        <span v-if="te.elapsed_ms" class="tool-exec-time">{{ formatTime(te.elapsed_ms) }}</span>
      </div>
    </div>
  </div>
</template>

<style scoped>
.execution-panel {
  background: var(--surface-soft);
  border-bottom: 1px solid var(--hairline);
  font-family: var(--font-mono);
  font-size: 12px;
  max-height: 300px;
  overflow-y: auto;
}
.exec-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: var(--spacing-sm) var(--spacing-md);
  border-bottom: 1px solid var(--hairline);
  position: sticky;
  top: 0;
  background: var(--surface-soft);
  z-index: 1;
}
.exec-title {
  font-weight: 600;
  color: var(--ink);
  font-size: 11px;
  text-transform: uppercase;
  letter-spacing: 0.5px;
}
.exec-progress {
  display: flex;
  align-items: center;
  gap: var(--spacing-sm);
}
.progress-bar {
  width: 60px;
  height: 4px;
  background: var(--hairline);
  border-radius: 2px;
  overflow: hidden;
}
.progress-fill {
  height: 100%;
  background: var(--accent);
  border-radius: 2px;
  transition: width 0.3s ease;
}
.progress-text {
  font-variant-numeric: tabular-nums;
  color: var(--mute);
  font-size: 11px;
}
.exec-tasks { padding: var(--spacing-xs) 0; }
.exec-task {
  border-left: 2px solid transparent;
  transition: background 0.15s, border-color 0.15s;
}
.exec-task.completed { border-left-color: var(--success); }
.exec-task.running { border-left-color: var(--accent); }
.exec-task.failed { border-left-color: var(--danger); }
.exec-task.pending { border-left-color: var(--ash); }
.exec-task.current { background: rgba(0, 122, 255, 0.06); }

.task-row {
  display: flex;
  align-items: center;
  gap: var(--spacing-sm);
  padding: 5px var(--spacing-md);
  cursor: pointer;
}
.task-row:hover { background: var(--surface-card); }
.task-icon {
  font-size: 11px;
  flex-shrink: 0;
  width: 14px;
  text-align: center;
}
.task-icon.completed { color: var(--success); }
.task-icon.running { color: var(--accent); animation: pulse 1.5s infinite; }
.task-icon.failed { color: var(--danger); }
.task-icon.pending { color: var(--ash); }
.task-title {
  flex: 1;
  color: var(--ink);
  font-weight: 500;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.task-agent {
  font-size: 10px;
  color: var(--mute);
  flex-shrink: 0;
}
.task-expand {
  color: var(--mute);
  font-size: 10px;
  flex-shrink: 0;
}
.task-tools {
  padding: 2px var(--spacing-md) 6px;
  padding-left: calc(14px + var(--spacing-md) + var(--spacing-sm));
}
.tool-call {
  display: flex;
  align-items: baseline;
  gap: 4px;
  padding: 1px 0;
  font-size: 11px;
}
.tool-connector { color: var(--ash); font-size: 10px; }
.tool-name { font-weight: 600; flex-shrink: 0; }
.tool-input {
  color: var(--mute);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* pi-style real-time tool execution */
.exec-tools-live {
  border-top: 1px solid var(--hairline);
  padding-bottom: var(--spacing-xs);
}
.tool-exec {
  display: flex;
  align-items: center;
  gap: var(--spacing-sm);
  padding: 3px var(--spacing-md);
  font-size: 11px;
  border-left: 2px solid transparent;
}
.tool-exec.running { border-left-color: var(--accent); background: rgba(0, 122, 255, 0.04); }
.tool-exec.completed { border-left-color: var(--success); }
.tool-exec.failed { border-left-color: var(--danger); }
.tool-status-icon {
  font-size: 10px;
  flex-shrink: 0;
  width: 14px;
  text-align: center;
}
.tool-status-icon.running { color: var(--accent); animation: pulse 1.5s infinite; }
.tool-status-icon.completed { color: var(--success); }
.tool-status-icon.failed { color: var(--danger); }
.tool-exec-name {
  font-weight: 600;
  flex-shrink: 0;
}
.tool-exec-args {
  color: var(--mute);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  flex: 1;
}
.tool-exec-time {
  color: var(--ash);
  font-variant-numeric: tabular-nums;
  flex-shrink: 0;
}
@keyframes pulse {
  0%, 100% { opacity: 1; }
  50% { opacity: 0.4; }
}
</style>