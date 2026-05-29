import { defineStore } from 'pinia'
import { ref } from 'vue'
import type { Message } from '@/types/message'

export const useMessageStore = defineStore('message', () => {
  const messages = ref<Message[]>([])
  const streamingMessage = ref('')
  const isStreaming = ref(false)
  const streamingFromAgent = ref('')

  function addMessage(msg: Message) {
    messages.value.push(msg)
  }

  function setMessages(msgs: Message[]) {
    messages.value = msgs.sort((a, b) => a.sequence - b.sequence)
  }

  function clearMessages() {
    messages.value = []
    streamingMessage.value = ''
    isStreaming.value = false
  }

  function startStreaming(fromAgent: string) {
    isStreaming.value = true
    streamingMessage.value = ''
    streamingFromAgent.value = fromAgent
  }

  function appendStream(chunk: string) {
    streamingMessage.value += chunk + ' '
  }

  function endStreaming() {
    isStreaming.value = false
    streamingMessage.value = ''
    streamingFromAgent.value = ''
  }

  return {
    messages,
    streamingMessage,
    isStreaming,
    streamingFromAgent,
    addMessage,
    setMessages,
    clearMessages,
    startStreaming,
    appendStream,
    endStreaming,
  }
})
