import { describe, it, expect } from 'vitest'
import { mount } from '@vue/test-utils'
import MessageBubble from '@/components/chat/MessageBubble.vue'
import type { Message } from '@/types/message'

function makeMsg(overrides: Partial<Message> = {}): Message {
  return {
    id: 1,
    session_uuid: 'test-uuid',
    from_agent: 'architect',
    to_agent: null,
    message_type: 'PROPOSE',
    content: 'JWT 方案建议',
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

describe('MessageBubble', () => {
  it('renders message content', () => {
    const wrapper = mount(MessageBubble, {
      props: { message: makeMsg({ content: 'JWT 方案建议' }) },
    })
    expect(wrapper.text()).toContain('JWT 方案建议')
  })

  it('CHALLENGE message has correct border color', () => {
    const wrapper = mount(MessageBubble, {
      props: { message: makeMsg({ message_type: 'CHALLENGE', severity: 'HIGH' }) },
    })
    const bubble = wrapper.find('.message-bubble')
    const style = bubble.attributes('style')
    expect(style).toContain('var(--danger)')
  })

  it('SUPPORT message has correct border color', () => {
    const wrapper = mount(MessageBubble, {
      props: { message: makeMsg({ message_type: 'SUPPORT' }) },
    })
    const bubble = wrapper.find('.message-bubble')
    expect(bubble.attributes('style')).toContain('var(--success)')
  })

  it('HUMAN message has distinct border color', () => {
    const wrapper = mount(MessageBubble, {
      props: { message: makeMsg({ message_type: 'HUMAN', from_agent: 'human' }) },
    })
    const bubble = wrapper.find('.message-bubble')
    const style = bubble.attributes('style')
    // HUMAN uses #06B6D4 (rendered as rgb by browser)
    expect(style).toContain('border-left-color')
    expect(style).not.toContain('var(--mute)')
  })

  it('displays message type label', () => {
    const wrapper = mount(MessageBubble, {
      props: { message: makeMsg({ message_type: 'CHALLENGE' }) },
    })
    expect(wrapper.find('.message-type').text()).toBe('[CHALLENGE]')
  })

  it('shows severity when present', () => {
    const wrapper = mount(MessageBubble, {
      props: { message: makeMsg({ message_type: 'CHALLENGE', severity: 'HIGH' }) },
    })
    expect(wrapper.find('.message-severity').text()).toContain('HIGH')
  })

  it('hides severity when not present', () => {
    const wrapper = mount(MessageBubble, {
      props: { message: makeMsg({ message_type: 'PROPOSE', severity: null }) },
    })
    expect(wrapper.find('.message-severity').exists()).toBe(false)
  })

  it('shows evidence details when evidence is present', () => {
    const wrapper = mount(MessageBubble, {
      props: { message: makeMsg({ evidence: 'OWASP 推荐最长24小时' }) },
    })
    expect(wrapper.find('.message-evidence').exists()).toBe(true)
    expect(wrapper.find('details').exists()).toBe(true)
    expect(wrapper.text()).toContain('OWASP 推荐最长24小时')
  })

  it('hides evidence section when null', () => {
    const wrapper = mount(MessageBubble, {
      props: { message: makeMsg({ evidence: null }) },
    })
    expect(wrapper.find('.message-evidence').exists()).toBe(false)
  })

  it('renders agent badge with correct icon', () => {
    const wrapper = mount(MessageBubble, {
      props: { message: makeMsg({ from_agent: 'security_expert' }) },
    })
    const badge = wrapper.find('.agent-badge')
    expect(badge.exists()).toBe(true)
    expect(badge.text()).toBe('◈')
  })

  it('formats created_at as time string', () => {
    const wrapper = mount(MessageBubble, {
      props: { message: makeMsg({ created_at: '2025-01-01T12:00:00Z' }) },
    })
    const timeEl = wrapper.find('.message-time')
    expect(timeEl.exists()).toBe(true)
  })
})
