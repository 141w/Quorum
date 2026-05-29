import { describe, it, expect, beforeEach } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'
import { useMessageStore } from '@/stores/messageStore'
import type { Message } from '@/types/message'

function makeMsg(overrides: Partial<Message> = {}): Message {
  return {
    id: 1,
    session_uuid: 'test-uuid',
    from_agent: 'architect',
    to_agent: null,
    message_type: 'PROPOSE',
    content: 'test content',
    evidence: null,
    severity: null,
    requires_response: false,
    response_to_id: null,
    confidence_delta: null,
    node_id: null,
    created_at: '2025-01-01T00:00:00Z',
    sequence: 1,
    ...overrides,
  }
}

describe('messageStore', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
  })

  describe('addMessage', () => {
    it('adds a message to the messages array', () => {
      const store = useMessageStore()
      store.addMessage(makeMsg({ id: 1, content: 'Hello' }))
      expect(store.messages).toHaveLength(1)
      expect(store.messages[0].content).toBe('Hello')
    })

    it('does not deduplicate messages with same id', () => {
      const store = useMessageStore()
      const msg = makeMsg({ id: 1 })
      store.addMessage(msg)
      store.addMessage(msg)
      expect(store.messages).toHaveLength(2)
    })

    it('preserves insertion order', () => {
      const store = useMessageStore()
      store.addMessage(makeMsg({ id: 2, sequence: 2, content: 'B' }))
      store.addMessage(makeMsg({ id: 1, sequence: 1, content: 'A' }))
      expect(store.messages[0].content).toBe('B')
      expect(store.messages[1].content).toBe('A')
    })
  })

  describe('setMessages', () => {
    it('replaces messages and sorts by sequence', () => {
      const store = useMessageStore()
      store.setMessages([
        makeMsg({ id: 2, sequence: 2, content: 'second' }),
        makeMsg({ id: 1, sequence: 1, content: 'first' }),
      ])
      expect(store.messages[0].sequence).toBe(1)
      expect(store.messages[1].sequence).toBe(2)
    })
  })

  describe('clearMessages', () => {
    it('clears messages and streaming state', () => {
      const store = useMessageStore()
      store.addMessage(makeMsg())
      store.startStreaming('architect')
      store.appendStream('chunk')

      store.clearMessages()
      expect(store.messages).toHaveLength(0)
      expect(store.streamingMessage).toBe('')
      expect(store.isStreaming).toBe(false)
    })
  })

  describe('streaming', () => {
    it('startStreaming sets isStreaming and clears streamingMessage', () => {
      const store = useMessageStore()
      store.appendStream('old')
      store.startStreaming('architect')
      expect(store.isStreaming).toBe(true)
      expect(store.streamingMessage).toBe('')
    })

    it('appendStream accumulates chunks with spaces', () => {
      const store = useMessageStore()
      store.appendStream('Hello')
      store.appendStream('World')
      expect(store.streamingMessage).toBe('Hello World ')
    })

    it('endStreaming clears streaming state', () => {
      const store = useMessageStore()
      store.startStreaming('architect')
      store.appendStream('content')
      store.endStreaming()
      expect(store.isStreaming).toBe(false)
      expect(store.streamingMessage).toBe('')
    })
  })
})
