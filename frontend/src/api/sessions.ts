import http from './http'
import type { Session, SessionCreate, SessionResponse } from '@/types/session'

export const sessionsApi = {
  create(data: SessionCreate): Promise<SessionResponse> {
    return http.post('/sessions', data)
  },

  list(skip = 0, limit = 20): Promise<Session[]> {
    return http.get('/sessions', { params: { skip, limit } })
  },

  get(uuid: string): Promise<Session> {
    return http.get(`/sessions/${uuid}`)
  },

  updateStatus(uuid: string, status: Session['status']): Promise<Session> {
    return http.patch(`/sessions/${uuid}/status`, { status })
  },

  start(uuid: string): Promise<Session> {
    return http.post(`/sessions/${uuid}/start`)
  },

  pause(uuid: string): Promise<Session> {
    return http.post(`/sessions/${uuid}/pause`)
  },

  resume(uuid: string): Promise<Session> {
    return http.post(`/sessions/${uuid}/resume`)
  },

  delete(uuid: string): Promise<void> {
    return http.delete(`/sessions/${uuid}`)
  },

  getMessages(uuid: string) {
    return http.get(`/sessions/${uuid}/messages`)
  },

  getDecisions(uuid: string) {
    return http.get(`/sessions/${uuid}/decisions`)
  },

  intervene(uuid: string, data: { content: string; target_agent?: string | null }) {
    return http.post(`/sessions/${uuid}/intervene`, data)
  },

  chat(uuid: string, data: { content: string; target_agent?: string | null }) {
    return http.post(`/sessions/${uuid}/chat`, data)
  },

  forceAdvance(uuid: string) {
    return http.post(`/sessions/${uuid}/force-advance`)
  },
}
