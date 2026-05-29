import http from './http'
import type { Agent, AgentCreate } from '@/types/agent'

export const agentsApi = {
  list(): Promise<Agent[]> {
    return http.get('/agents')
  },

  get(roleKey: string): Promise<Agent> {
    return http.get(`/agents/${roleKey}`)
  },

  create(data: AgentCreate): Promise<Agent> {
    return http.post('/agents', data)
  },
}
