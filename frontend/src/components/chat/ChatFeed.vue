<script setup lang="ts">
import { ref, watch, nextTick } from 'vue'
import type { Message } from '@/types/message'
import MessageBubble from './MessageBubble.vue'

const props = defineProps<{
  messages: Message[]
  isStreaming: boolean
  streamingMessage: string
  thinkingAgent: string | null
}>()

const bottomRef = ref<HTMLElement>()

function scrollToBottom() {
  nextTick(() => {
    bottomRef.value?.scrollIntoView({ behavior: 'smooth' })
  })
}

watch(() => props.messages.length, scrollToBottom)
watch(() => props.streamingMessage, scrollToBottom)
watch(() => props.thinkingAgent, scrollToBottom)
</script>

<template>
  <div class="chat-feed">
    <div v-if="messages.length === 0 && !isStreaming && !thinkingAgent" class="chat-empty">
      <p>waiting for agents to respond...</p>
    </div>

    <div v-if="thinkingAgent" class="thinking-row">
      <span class="thinking-dot"></span>
      <span class="thinking-text">{{ thinkingAgent }} is thinking<span class="dots">...</span></span>
    </div>

    <div
      v-for="msg in messages"
      :key="msg.id"
      class="message-wrapper"
    >
      <MessageBubble :message="msg" />
    </div>

    <div v-if="isStreaming && streamingMessage" class="message-wrapper streaming">
      <div class="streaming-bubble">
        <span class="streaming-indicator">●</span>
        <span>{{ streamingMessage }}</span>
      </div>
    </div>

    <div ref="bottomRef" />
  </div>
</template>

<style scoped>
.chat-feed {
  flex: 1;
  overflow-y: auto;
  padding: var(--spacing-lg);
  display: flex;
  flex-direction: column;
  gap: var(--spacing-sm);
}

.chat-empty {
  display: flex;
  align-items: center;
  justify-content: center;
  flex: 1;
  color: var(--mute);
  font-family: var(--font-mono);
  font-size: 14px;
}

.message-wrapper {
  animation: fadeIn 0.2s ease;
}

.message-wrapper:last-child {
  margin-bottom: auto;
}

@keyframes fadeIn {
  from { opacity: 0; transform: translateY(4px); }
  to { opacity: 1; transform: translateY(0); }
}

.streaming {
  color: var(--mute);
  font-family: var(--font-mono);
  font-size: 14px;
}

.thinking-row {
  display: flex;
  align-items: center;
  gap: var(--spacing-sm);
  padding: var(--spacing-sm) var(--spacing-md);
  color: var(--mute);
  font-family: var(--font-mono);
  font-size: 14px;
}

.thinking-dot {
  width: 8px;
  height: 8px;
  border-radius: var(--rounded-full);
  background: var(--accent);
  animation: pulse 1s infinite;
}

.thinking-text {
  color: var(--mute);
}

.dots {
  animation: ellipsis 1.2s infinite;
}

@keyframes pulse {
  0%, 100% { opacity: 1; }
  50% { opacity: 0.3; }
}

@keyframes ellipsis {
  0% { opacity: 0; }
  25% { opacity: 1; }
  75% { opacity: 1; }
  100% { opacity: 0; }
}

.streaming-indicator {
  display: inline-block;
  animation: pulse 1s infinite;
  margin-right: var(--spacing-xs);
}
</style>
