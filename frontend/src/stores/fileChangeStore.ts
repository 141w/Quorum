import { defineStore } from 'pinia'
import { ref, computed } from 'vue'
import { apiFetch } from '@/api/fetch'

export interface FileChangeEntry {
  path: string
  action: 'created' | 'modified'
  old_content: string | null
  new_content: string
  truncated?: boolean
  accepted: boolean | null  // null=pending, true=accepted, false=rejected
  timestamp: string
  task_id?: string
}

export const useFileChangeStore = defineStore('fileChange', () => {
  const changes = ref<FileChangeEntry[]>([])

  const pendingCount = computed(() =>
    changes.value.filter(c => c.accepted === null).length,
  )

  const pendingChanges = computed(() =>
    changes.value.filter(c => c.accepted === null),
  )

  const changedPaths = computed(() =>
    changes.value.filter(c => c.accepted === null).map(c => c.path),
  )

  function addChange(entry: FileChangeEntry) {
    const existing = changes.value.findIndex(c => c.path === entry.path && c.accepted === null)
    if (existing >= 0) {
      changes.value[existing] = entry
    } else {
      changes.value.push(entry)
    }
  }

  function acceptChange(path: string) {
    const entry = changes.value.find(c => c.path === path && c.accepted === null)
    if (entry) entry.accepted = true
  }

  async function rejectChange(path: string) {
    const entry = changes.value.find(c => c.path === path && c.accepted === null)
    if (!entry) return
    try {
      if (entry.action === 'modified' && entry.old_content !== null) {
        await apiFetch(`/api/project/revert-file?path=${encodeURIComponent(path)}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ old_content: entry.old_content }),
        })
      } else if (entry.action === 'created') {
        // For created files, rejection means deletion (best-effort)
        // No endpoint for this yet — just mark rejected
      }
      entry.accepted = false
    } catch {
      entry.accepted = false
    }
  }

  function clearChanges() {
    changes.value = []
  }

  return {
    changes, pendingCount, pendingChanges, changedPaths,
    addChange, acceptChange, rejectChange, clearChanges,
  }
})
