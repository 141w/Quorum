const agentIcons: Record<string, string> = {
  architect: '⬡',
  security_expert: '◈',
  frontend_dev: '▣',
  performance_expert: '⚡',
  code_reviewer: '◉',
  summarizer: '¶',
  human: '◆',
  system: '·',
}

const agentColors: Record<string, string> = {
  architect: '#4F6BFF',
  security_expert: '#F59E0B',
  frontend_dev: '#10B981',
  performance_expert: '#8B5CF6',
  code_reviewer: '#EF4444',
  summarizer: '#6B7280',
  human: '#06B6D4',
  system: '#9a9898',
}

const agentNames: Record<string, string> = {
  architect: 'Architect',
  security_expert: 'Security',
  frontend_dev: 'Frontend',
  performance_expert: 'Performance',
  code_reviewer: 'Reviewer',
  summarizer: 'Summarizer',
  human: 'You',
  system: 'System',
}

export function useAgentColor() {
  function getIcon(key: string) { return agentIcons[key] || '·' }
  function getColor(key: string) { return agentColors[key] || '#9a9898' }
  function getName(key: string) { return agentNames[key] || key }
  return { getIcon, getColor, getName }
}

export { agentIcons, agentColors, agentNames }
