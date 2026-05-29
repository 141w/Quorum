export type WsEventType =
  | 'session.status'
  | 'agent.thinking'
  | 'agent.message.start'
  | 'agent.message.chunk'
  | 'agent.message.done'
  | 'agent.tool_call'
  | 'context.injected'
  | 'decision.node.created'
  | 'decision.node.updated'
  | 'confidence.updated'
  | 'phase.changed'
  | 'vote.started'
  | 'vote.result'
  | 'session.paused'
  | 'session.completed'
  | 'session.tasks_decomposed'
  | 'task.started'
  | 'task.completed'
  | 'task.failed'
  | 'execution.started'
  | 'execution.completed'
  | 'file.changed'
  | 'tool.execution.start'
  | 'tool.execution.update'
  | 'tool.execution.end'
  | 'session.compacted'
  | 'steering.injected'
  | 'error'

export interface WsEvent {
  type: WsEventType
  session_uuid: string
  timestamp: string
  payload: Record<string, unknown>
}

export interface WsAgentMessagePayload {
  from_agent: string
  message_type: string
  content: string
  node_id: string
  confidence_score: number
}

export interface WsVoteStartedPayload {
  proposal_node_id: string
  voters: string[]
  vote_round: number
}

export interface WsVoteResultPayload {
  for: number
  against: number
  passed: boolean
  votes: Record<string, string>
  weighted_for: number
  vote_round: number
}

export interface WsToolExecutionStartPayload {
  tool_call_id: string
  tool_name: string
  tool_label: string
  args: Record<string, unknown>
}

export interface WsToolExecutionEndPayload {
  tool_call_id: string
  tool_name: string
  result: string
  success: boolean
  elapsed_ms: number
}

export interface WsCompactedPayload {
  summary: string
  messages_removed: number
  tokens_saved: number
}

export interface WsSteeringPayload {
  content: string
}

export interface WsFileChangePayload {
  path: string
  action: 'created' | 'modified'
  old_content: string | null
  new_content: string
  truncated?: boolean
}
