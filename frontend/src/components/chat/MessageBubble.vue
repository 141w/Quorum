<script setup lang="ts">
import { computed } from 'vue'
import { marked } from 'marked'
import type { Message } from '@/types/message'
import AgentAvatar from './AgentAvatar.vue'

const props = defineProps<{
  message: Message
  agentColor?: string
}>()

marked.setOptions({
  breaks: true,
  gfm: true,
})

const renderedContent = computed(() => {
  const raw = props.message.content || ''
  return marked.parse(raw) as string
})

const agentIcons: Record<string, string> = {
  architect: '⬡', security_expert: '◈', summarizer: '¶',
  frontend_dev: '▣', performance_expert: '⚡', code_reviewer: '◉',
  human: '◆', system: '·',
}
const agentColors: Record<string, string> = {
  architect: '#4F6BFF', security_expert: '#F59E0B', summarizer: '#6B7280',
  frontend_dev: '#10B981', performance_expert: '#8B5CF6', code_reviewer: '#EF4444',
  human: '#06B6D4', system: '#9a9898',
}
const agentNames: Record<string, string> = {
  architect: 'Architect', security_expert: 'Security', summarizer: 'Summarizer',
  human: 'You', system: 'System',
}

const typeColors: Record<string, string> = {
  PROPOSE: 'var(--accent)',
  CHALLENGE: 'var(--danger)',
  SUPPORT: 'var(--success)',
  QUESTION: 'var(--warning)',
  RESPOND: 'var(--accent)',
  CONCLUDE: '#8B5CF6',
  HUMAN: '#06B6D4',
  SYSTEM: 'var(--mute)',
}

const typeLabels: Record<string, string> = {
  PROPOSE: 'PROPOSE', CHALLENGE: 'CHALLENGE', SUPPORT: 'SUPPORT',
  QUESTION: 'QUESTION', RESPOND: 'RESPOND', CONCLUDE: 'CONCLUDE',
  HUMAN: 'HUMAN', SYSTEM: 'SYSTEM',
}

const agentName = agentNames[props.message.from_agent] || props.message.from_agent
const agentIcon = agentIcons[props.message.from_agent] || '·'
const agentColorVal = props.agentColor || agentColors[props.message.from_agent] || '#9a9898'
const parsedToolCalls = computed(() => {
  if (!props.message.tool_calls) return []
  try { return JSON.parse(props.message.tool_calls) } catch { return [] }
})

const borderColor = typeColors[props.message.message_type] || 'var(--mute)'
const typeLabel = typeLabels[props.message.message_type] || props.message.message_type
</script>

<template>
  <div class="message-bubble" :style="{ borderLeftColor: borderColor }">
    <div class="message-header">
      <span class="agent-badge" :style="{ color: agentColorVal, borderColor: agentColorVal }">
        {{ agentIcon }}
      </span>
      <span class="agent-name" :style="{ color: agentColorVal }">{{ agentName }}</span>
      <span class="message-type" :style="{ color: borderColor }">[{{ typeLabel }}]</span>
      <span class="message-time">{{ new Date(message.created_at).toLocaleTimeString() }}</span>
    </div>
    <!-- eslint-disable-next-line vue/no-v-html -->
    <div class="message-content markdown-body" v-html="renderedContent" />
    <div v-if="message.evidence" class="message-evidence">
      <details>
        <summary>evidence</summary>
        <p>{{ message.evidence }}</p>
      </details>
    </div>
    <div v-if="parsedToolCalls.length > 0" class="message-tools">
      <details>
        <summary>{{ parsedToolCalls.length }} tool call(s)</summary>
        <div v-for="(tc, i) in parsedToolCalls" :key="i" class="tool-item">
          <span class="tool-name">{{ tc.tool || tc.tool_name }}</span>
          <span v-if="tc.input" class="tool-input">{{ tc.input?.slice(0, 200) }}</span>
        </div>
      </details>
    </div>
    <div v-if="message.severity" class="message-severity">
      severity: {{ message.severity }}
    </div>
  </div>
</template>

<style scoped>
.message-bubble {
  border-left: 3px solid var(--mute);
  padding: var(--spacing-sm) var(--spacing-md);
  background: var(--canvas);
  font-family: var(--font-mono);
  margin-bottom: var(--spacing-xs);
}

.message-header {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-bottom: var(--spacing-sm);
}

.agent-badge {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 22px;
  height: 22px;
  border: 1px solid;
  border-radius: var(--rounded-sm);
  font-size: 11px;
  flex-shrink: 0;
}

.agent-name {
  font-size: 13px;
  font-weight: 700;
}

.message-type {
  font-size: 11px;
  font-weight: 700;
  opacity: 0.7;
}

.message-time {
  font-size: 11px;
  color: var(--ash);
  margin-left: auto;
}

.message-content {
  font-size: 14px;
  line-height: 1.6;
  color: var(--body);
}

.markdown-body :deep(h1),
.markdown-body :deep(h2),
.markdown-body :deep(h3) {
  font-size: 16px;
  font-weight: 700;
  color: var(--ink);
  margin: 12px 0 6px;
}

.markdown-body :deep(p) { margin: 4px 0; }
.markdown-body :deep(ul), .markdown-body :deep(ol) { padding-left: 20px; margin: 4px 0; }
.markdown-body :deep(li) { margin: 2px 0; }
.markdown-body :deep(code) {
  background: var(--surface-card); padding: 1px 6px;
  border-radius: var(--rounded-sm); font-size: 13px;
}
.markdown-body :deep(pre) {
  background: var(--surface-dark); color: var(--on-dark);
  padding: var(--spacing-sm) var(--spacing-md); border-radius: var(--rounded-sm);
  overflow-x: auto; margin: 8px 0;
}
.markdown-body :deep(pre code) { background: none; padding: 0; color: inherit; }
.markdown-body :deep(strong) { font-weight: 700; color: var(--ink); }
.markdown-body :deep(blockquote) {
  border-left: 2px solid var(--ash); padding-left: var(--spacing-sm);
  margin: 6px 0; color: var(--mute);
}
.markdown-body :deep(hr) { border: none; border-top: 1px solid var(--hairline); margin: 12px 0; }

.message-evidence { margin-top: var(--spacing-xs); font-size: 12px; color: var(--mute); }
.message-evidence summary { cursor: pointer; color: var(--stone); }
.message-evidence p { margin-top: var(--spacing-xs); padding-left: var(--spacing-sm); }
.message-tools { margin-top: var(--spacing-xs); font-size: 12px; }
.message-tools summary { cursor: pointer; color: var(--accent); font-weight: 500; }
.tool-item { display: flex; gap: 8px; padding: 3px 0 3px 12px; border-left: 2px solid var(--accent); margin: 4px 0; }
.tool-name { font-weight: 700; color: var(--accent); flex-shrink: 0; }
.tool-input { color: var(--mute); font-size: 11px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.message-severity { margin-top: var(--spacing-xs); font-size: 12px; font-weight: 700; color: var(--danger); }
</style>
