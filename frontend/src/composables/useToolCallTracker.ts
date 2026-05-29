import { ref } from 'vue'

export interface ToolCallEntry {
  tool: string
  input: string
  output: string
  timestamp: string
}

export function useToolCallTracker() {
  const toolCallsByTask = ref<Record<string, ToolCallEntry[]>>({})
  const currentTaskId = ref<string | null>(null)

  function setTaskStarted(taskId: string) {
    currentTaskId.value = taskId
    toolCallsByTask.value[taskId] = []
  }

  function addToolCall(entry: ToolCallEntry) {
    if (currentTaskId.value) {
      if (!toolCallsByTask.value[currentTaskId.value]) {
        toolCallsByTask.value[currentTaskId.value] = []
      }
      toolCallsByTask.value[currentTaskId.value].push(entry)
    }
  }

  function setTaskCompleted(_taskId: string) {
    currentTaskId.value = null
  }

  function clearAll() {
    toolCallsByTask.value = {}
    currentTaskId.value = null
  }

  return { toolCallsByTask, currentTaskId, setTaskStarted, addToolCall, setTaskCompleted, clearAll }
}
