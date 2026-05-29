import { defineStore } from 'pinia'
import { ref } from 'vue'
import { apiFetch } from '@/api/fetch'

export interface FileNode {
  name: string
  type: 'file' | 'directory'
  path: string
  size?: number
  ext?: string
  children?: FileNode[] | null
}

export const useProjectStore = defineStore('project', () => {
  const root = ref('')
  const projectType = ref<string[]>([])
  const tree = ref<FileNode[]>([])
  const context = ref('')
  const contextFiles = ref<string[]>([])
  const isLoading = ref(false)

  async function openProject(dirPath: string) {
    isLoading.value = true
    try {
      const resp = await apiFetch(`/api/project/open?path=${encodeURIComponent(dirPath)}`, { method: 'POST' })
      const data = await resp.json()
      root.value = data.root
      projectType.value = data.type
      contextFiles.value = data.context_files || []
      await refreshTree()
      await loadContext()
    } catch { /* ignore */ }
    finally { isLoading.value = false }
  }

  async function refreshTree() {
    if (!root.value) return
    const resp = await apiFetch(`/api/project/tree`)
    const data = await resp.json()
    tree.value = data.tree || []
  }

  async function loadContext() {
    if (!root.value) return
    const resp = await apiFetch('/api/project/context')
    const data = await resp.json()
    context.value = data.context || ''
  }

  return { root, projectType, tree, context, contextFiles, isLoading, openProject, refreshTree, loadContext }
})
