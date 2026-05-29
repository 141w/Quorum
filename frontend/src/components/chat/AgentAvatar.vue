<script setup lang="ts">
const props = defineProps<{
  agentKey: string
}>()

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

const icon = agentIcons[props.agentKey] || '·'
const color = agentColors[props.agentKey] || '#9a9898'
</script>

<template>
  <span class="agent-avatar" :style="{ color, borderColor: color }">
    {{ icon }}
  </span>
</template>

<style scoped>
.agent-avatar {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  border: 1px solid;
  border-radius: var(--rounded-sm);
  font-size: 12px;
  font-family: var(--font-mono);
  flex-shrink: 0;
}
</style>
