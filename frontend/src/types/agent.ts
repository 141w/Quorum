export interface Agent {
  id: number
  name: string
  role_key: string
  description: string
  personality: string
  expertise: string[]
  authority_score: number
  color_hex: string
  icon: string
  is_builtin: boolean
  trigger_keywords: string[]
}

export interface AgentCreate {
  name: string
  role_key: string
  description: string
  personality: string
  expertise: string[]
  authority_score?: number
  color_hex?: string
  icon?: string
  trigger_keywords?: string[]
}
