export type SessionStatus = 'pending' | 'running' | 'paused' | 'completed' | 'failed'

export interface Session {
  id: number
  session_uuid: string
  title: string
  requirement: string
  status: SessionStatus
  scenario: string
  decision_mode: string
  agent_roles: string | null
  final_output: string | null
  confidence_score: number | null
  created_at: string
  updated_at: string
  completed_at: string | null
  workspace_path?: string
}

export interface SessionCreate {
  requirement: string
  agent_roles?: string[]
  scenario?: string
  decision_mode?: string
  workspace_path?: string
}

export interface SessionResponse {
  session_uuid: string
  title: string
  status: SessionStatus
  websocket_url: string
  created_at: string
}
