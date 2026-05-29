import { defineStore } from 'pinia'
import { ref, computed } from 'vue'

export interface AgentTask {
  task_id: string
  title: string
  description: string
  assigned_agent: string
  expected_output: string
  actual_output: string | null
  output_file: string | null
  status: 'pending' | 'running' | 'completed' | 'failed'
  depends_on: string
  created_at: string | null
}

export const useTaskStore = defineStore('task', () => {
  const tasks = ref<AgentTask[]>([])
  const isDecomposing = ref(false)

  function setTasks(newTasks: AgentTask[]) {
    tasks.value = newTasks
  }

  function updateTaskStatus(taskId: string, status: AgentTask['status'], output?: string) {
    const task = tasks.value.find(t => t.task_id === taskId)
    if (task) {
      task.status = status
      if (output) task.actual_output = output
    }
  }

  const completedCount = computed(() => tasks.value.filter(t => t.status === 'completed').length)
  const progressPercent = computed(() =>
    tasks.value.length > 0
      ? Math.round((tasks.value.filter(t => t.status === 'completed').length / tasks.value.length) * 100)
      : 0
  )

  return { tasks, isDecomposing, setTasks, updateTaskStatus, completedCount, progressPercent }
})
