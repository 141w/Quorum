<script setup lang="ts">
import { ref, computed } from 'vue'

const props = defineProps<{
  agentRoles: string[]
  disabled?: boolean
}>()

const emit = defineEmits<{
  send: [payload: { content: string; target_agent: string | null }]
}>()

const input = ref('')
const showMention = ref(false)
const mentionFilter = ref('')

const filteredAgents = computed(() => {
  if (!mentionFilter.value) return props.agentRoles
  return props.agentRoles.filter(r => r.includes(mentionFilter.value.toLowerCase()))
})

function onInput(e: Event) {
  const val = (e.target as HTMLTextAreaElement).value
  input.value = val

  const cursorPos = (e.target as HTMLTextAreaElement).selectionStart
  const textBeforeCursor = val.slice(0, cursorPos)
  const atMatch = textBeforeCursor.match(/@(\w*)$/)

  if (atMatch) {
    showMention.value = true
    mentionFilter.value = atMatch[1]
  } else {
    showMention.value = false
    mentionFilter.value = ''
  }
}

function selectMention(roleKey: string) {
  const cursorPos = (document.getElementById('chat-input') as HTMLTextAreaElement)?.selectionStart || 0
  const textBeforeCursor = input.value.slice(0, cursorPos)
  const textAfterCursor = input.value.slice(cursorPos)
  const atIdx = textBeforeCursor.lastIndexOf('@')
  const beforeAt = textBeforeCursor.slice(0, atIdx)
  input.value = beforeAt + '@' + roleKey + ' ' + textAfterCursor
  showMention.value = false
  document.getElementById('chat-input')?.focus()
}

function send() {
  const val = input.value.trim()
  if (!val) return

  let targetAgent: string | null = null
  let content = val

  const atMatch = val.match(/^@(\w+)\s+(.+)/)
  if (atMatch) {
    targetAgent = atMatch[1]
    content = atMatch[2]
  }

  showMention.value = false
  input.value = ''

  emit('send', { content: val, target_agent: targetAgent })
}

function onKeydown(e: KeyboardEvent) {
  if (e.key === 'Enter' && !e.shiftKey) {
    if (showMention.value && filteredAgents.value.length === 1) {
      selectMention(filteredAgents.value[0])
      e.preventDefault()
      return
    }
    e.preventDefault()
    send()
  }
}
</script>

<template>
  <div class="chat-input-bar">
    <!-- @mention dropdown -->
    <div v-if="showMention && filteredAgents.length > 0" class="mention-dropdown">
      <div
        v-for="role in filteredAgents"
        :key="role"
        class="mention-item"
        @click="selectMention(role)"
      >
        @{{ role }}
      </div>
    </div>

    <div class="input-row">
      <span class="prompt">human</span>
      <textarea
        id="chat-input"
        ref="textareaRef"
        v-model="input"
        class="chat-textarea"
        :disabled="disabled"
        placeholder="@architect ask something... (Enter to send, Shift+Enter for newline)"
        rows="1"
        @input="onInput"
        @keydown="onKeydown"
      />
      <button
        class="send-btn"
        :disabled="disabled || !input.trim()"
        @click="send"
      >
        send
      </button>
    </div>
  </div>
</template>

<style scoped>
.chat-input-bar {
  position: relative;
  border-top: 1px solid var(--hairline);
  background: var(--canvas);
  padding: var(--spacing-sm) var(--spacing-lg);
  flex-shrink: 0;
}

.input-row {
  display: flex;
  align-items: flex-end;
  gap: var(--spacing-sm);
}

.prompt {
  font-family: var(--font-mono);
  font-size: 14px;
  font-weight: 700;
  color: #06B6D4;
  flex-shrink: 0;
  padding-bottom: 6px;
}

.chat-textarea {
  flex: 1;
  font-family: var(--font-mono);
  font-size: 14px;
  line-height: 1.5;
  color: var(--ink);
  background: var(--surface-soft);
  border: 1px solid var(--hairline);
  border-radius: var(--rounded-sm);
  padding: 6px 10px;
  resize: none;
  min-height: 32px;
  max-height: 120px;
}

.chat-textarea:focus {
  outline: none;
  border-color: var(--ink);
}

.chat-textarea:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.send-btn {
  font-family: var(--font-mono);
  font-size: 14px;
  font-weight: 500;
  line-height: 2;
  background: var(--surface-dark);
  color: var(--on-dark);
  padding: 2px 14px;
  border: none;
  border-radius: var(--rounded-sm);
  cursor: pointer;
  flex-shrink: 0;
}

.send-btn:disabled {
  background: var(--surface-card);
  color: var(--ash);
  cursor: not-allowed;
}

.mention-dropdown {
  position: absolute;
  bottom: 100%;
  left: var(--spacing-lg);
  background: var(--canvas);
  border: 1px solid var(--hairline);
  border-radius: var(--rounded-sm);
  box-shadow: 0 2px 8px rgba(0,0,0,0.1);
  margin-bottom: 4px;
  min-width: 200px;
  z-index: 100;
}

.mention-item {
  font-family: var(--font-mono);
  font-size: 14px;
  padding: 6px 12px;
  cursor: pointer;
  color: var(--ink);
}

.mention-item:hover {
  background: var(--surface-soft);
}

.mention-item:first-child {
  border-radius: var(--rounded-sm) var(--rounded-sm) 0 0;
}

.mention-item:last-child {
  border-radius: 0 0 var(--rounded-sm) var(--rounded-sm);
}
</style>
