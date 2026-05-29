<script setup lang="ts">
import { ref, onMounted } from 'vue'
import { workspaceApi } from '@/api/git'

const props = defineProps<{ sessionUuid: string }>()

interface Task {
  task_id: string
  title: string
  description: string
  assigned_agent: string
  expected_output: string
  actual_output: string | null
  status: string
  depends_on: string | null
  created_at: string | null
}

const tasks = ref<Task[]>([])
const isLoading = ref(false)
const expandedId = ref<string | null>(null)

async function loadTasks() {
  isLoading.value = true
  try {
    const res = await workspaceApi.getTasks(props.sessionUuid)
    tasks.value = (res.data as any) || []
  } catch {
    tasks.value = []
  } finally {
    isLoading.value = false
  }
}

onMounted(loadTasks)

const statusConfig: Record<string, { label: string; icon: string }> = {
  pending: { label: '待处理', icon: '○' },
  in_progress: { label: '进行中', icon: '⟳' },
  running: { label: '执行中', icon: '⟳' },
  completed: { label: '已完成', icon: '✓' },
  failed: { label: '失败', icon: '✗' },
}

function toggleExpand(id: string) {
  expandedId.value = expandedId.value === id ? null : id
}

const agentColor = (key: string) => `var(--agent-${key}, var(--accent))`
</script>

<template>
  <div class="tasks-panel">
    <div class="panel-header">
      <span class="panel-title">任务列表</span>
      <span v-if="tasks.length" class="panel-badge">{{ tasks.filter(t => t.status === 'completed').length }}/{{ tasks.length }}</span>
      <button class="refresh-btn" @click="loadTasks" title="刷新">↻</button>
    </div>

    <div v-if="isLoading" class="empty-state">加载中...</div>
    <div v-else-if="tasks.length === 0" class="empty-state">暂无任务</div>

    <div v-else class="task-list">
      <div
        v-for="task in tasks"
        :key="task.task_id"
        :class="['task-card', task.status]"
        @click="toggleExpand(task.task_id)"
      >
        <div class="task-main">
          <span :class="['status-icon', task.status]">{{ statusConfig[task.status]?.icon || '○' }}</span>
          <span class="task-title">{{ task.title }}</span>
          <span class="task-agent-badge" :style="{ color: agentColor(task.assigned_agent) }">
            {{ task.assigned_agent }}
          </span>
        </div>
        <div v-if="expandedId === task.task_id" class="task-detail">
          <p class="task-desc">{{ task.description }}</p>
          <p v-if="task.actual_output" class="task-output">{{ task.actual_output }}</p>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.tasks-panel {
  height: 100%;
  display: flex;
  flex-direction: column;
  font-family: var(--font-mono);
  font-size: 12px;
}
.panel-header {
  display: flex;
  align-items: center;
  gap: var(--spacing-sm);
  padding: var(--spacing-sm) var(--spacing-md);
  border-bottom: 1px solid var(--hairline);
}
.panel-title {
  font-weight: 600;
  color: var(--ink);
  font-size: 11px;
  text-transform: uppercase;
  letter-spacing: 0.5px;
}
.panel-badge {
  font-size: 11px;
  color: var(--mute);
  font-variant-numeric: tabular-nums;
}
.refresh-btn {
  margin-left: auto;
  background: none;
  border: none;
  cursor: pointer;
  color: var(--mute);
  font-size: 14px;
  padding: 0 2px;
}
.refresh-btn:hover { color: var(--ink); }
.task-list {
  flex: 1;
  overflow-y: auto;
  padding: var(--spacing-xs);
}
.task-card {
  padding: var(--spacing-sm) var(--spacing-sm);
  border-radius: var(--rounded-sm);
  cursor: pointer;
  transition: background 0.15s;
  border-left: 2px solid transparent;
}
.task-card:hover { background: var(--surface-card); }
.task-card.completed { border-left-color: var(--success); }
.task-card.failed { border-left-color: var(--danger); }
.task-card.running, .task-card.in_progress { border-left-color: var(--accent); }
.task-card.pending { border-left-color: var(--ash); }

.task-main {
  display: flex;
  align-items: center;
  gap: var(--spacing-sm);
}
.status-icon {
  font-size: 11px;
  flex-shrink: 0;
  width: 14px;
  text-align: center;
}
.status-icon.completed { color: var(--success); }
.status-icon.failed { color: var(--danger); }
.status-icon.running, .status-icon.in_progress { color: var(--accent); animation: pulse 1.5s infinite; }
.status-icon.pending { color: var(--ash); }
.task-title {
  flex: 1;
  color: var(--ink);
  font-weight: 500;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.task-agent-badge {
  font-size: 10px;
  flex-shrink: 0;
  opacity: 0.7;
}
.task-detail {
  padding: var(--spacing-xs) 0 0 calc(14px + var(--spacing-sm));
}
.task-desc {
  color: var(--body);
  font-size: 11px;
  line-height: 1.5;
}
.task-output {
  color: var(--mute);
  font-size: 11px;
  margin-top: var(--spacing-xs);
  padding: var(--spacing-xs) var(--spacing-sm);
  background: var(--surface-card);
  border-radius: var(--rounded-sm);
}
.empty-state {
  text-align: center;
  color: var(--mute);
  padding: var(--spacing-xl);
  font-size: 12px;
}
@keyframes pulse {
  0%, 100% { opacity: 1; }
  50% { opacity: 0.4; }
}
</style>
