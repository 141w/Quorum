export type MessageType =
  | 'PROPOSE'
  | 'CHALLENGE'
  | 'SUPPORT'
  | 'QUESTION'
  | 'RESPOND'
  | 'CONCLUDE'
  | 'HUMAN'
  | 'SYSTEM'

export type MessageSeverity = 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL'

export interface Message {
  id: number
  session_uuid: string
  from_agent: string
  to_agent: string | null
  message_type: MessageType
  content: string
  evidence: string | null
  severity: MessageSeverity | null
  requires_response: boolean
  response_to_id: number | null
  confidence_delta: number | null
  node_id: string | null
  tool_calls?: string | null  // JSON array of tool invocations
  created_at: string
  sequence: number
}
