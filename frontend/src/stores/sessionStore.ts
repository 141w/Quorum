import { defineStore } from 'pinia'
import { ref } from 'vue'
import type { Session, SessionCreate } from '@/types/session'
import { sessionsApi } from '@/api/sessions'

export const useSessionStore = defineStore('session', () => {
  const currentSession = ref<Session | null>(null)
  const sessions = ref<Session[]>([])
  const isLoading = ref(false)
  const selectedRoleKeys = ref<string[]>([])

  async function fetchSessions() {
    isLoading.value = true
    try {
      sessions.value = await sessionsApi.list()
    } finally {
      isLoading.value = false
    }
  }

  async function fetchSessionsWithParams(skip: number, limit: number): Promise<Session[]> {
    isLoading.value = true
    try {
      return await sessionsApi.list(skip, limit)
    } finally {
      isLoading.value = false
    }
  }

  async function createSession(data: SessionCreate) {
    isLoading.value = true
    try {
      selectedRoleKeys.value = data.agent_roles || ['architect', 'security_expert', 'summarizer']
      const resp = await sessionsApi.create(data)
      return resp
    } finally {
      isLoading.value = false
    }
  }

  async function loadSession(uuid: string) {
    isLoading.value = true
    try {
      currentSession.value = await sessionsApi.get(uuid)
      // Restore agent roles from persisted data
      if (currentSession.value?.agent_roles) {
        try {
          const roles = typeof currentSession.value.agent_roles === 'string'
            ? JSON.parse(currentSession.value.agent_roles)
            : currentSession.value.agent_roles
          if (Array.isArray(roles) && roles.length > 0) {
            selectedRoleKeys.value = roles
          }
        } catch { /* ignore parse error */ }
      }
    } finally {
      isLoading.value = false
    }
  }

  async function startSession(uuid: string) {
    currentSession.value = await sessionsApi.start(uuid)
  }

  async function pauseSession(uuid: string) {
    currentSession.value = await sessionsApi.pause(uuid)
  }

  async function resumeSession(uuid: string) {
    currentSession.value = await sessionsApi.resume(uuid)
  }

  async function deleteSession(uuid: string) {
    await sessionsApi.delete(uuid)
  }

  function updateSessionStatus(status: Session['status']) {
    if (currentSession.value) {
      currentSession.value.status = status
    }
  }

  return {
    currentSession,
    sessions,
    isLoading,
    fetchSessions,
    fetchSessionsWithParams,
    createSession,
    loadSession,
    startSession,
    pauseSession,
    resumeSession,
    selectedRoleKeys,
    deleteSession,
    updateSessionStatus,
  }
})
