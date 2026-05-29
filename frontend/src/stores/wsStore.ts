import { defineStore } from 'pinia'
import { ref } from 'vue'
import type { WsEvent } from '@/types/websocket'

export const useWsStore = defineStore('ws', () => {
  const connection = ref<WebSocket | null>(null)
  const status = ref<'connecting' | 'connected' | 'disconnected' | 'error' | 'reconnecting'>('disconnected')
  const lastEvent = ref<WsEvent | null>(null)
  let reconnectAttempts = 0
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null
  let intentionalClose = false

  function connect(sessionUuid: string, onEvent: (event: WsEvent) => void) {
    intentionalClose = false
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:'
    const host = window.location.host
    const apiKey = localStorage.getItem('quorum_api_key')
      || import.meta.env.VITE_QUORUM_API_KEY
    let url = `${protocol}//${host}/ws/${sessionUuid}`
    if (apiKey) {
      url += `?api_key=${encodeURIComponent(apiKey)}`
    }

    close()
    status.value = 'connecting'

    const ws = new WebSocket(url)
    connection.value = ws

    ws.onopen = () => {
      status.value = 'connected'
      reconnectAttempts = 0
    }

    ws.onmessage = (event) => {
      try {
        const data = JSON.parse(event.data) as WsEvent
        lastEvent.value = data
        onEvent(data)
      } catch (err) {
        console.error('Failed to parse WS message:', event.data, err)
      }
    }

    ws.onclose = (event) => {
      if (intentionalClose) {
        status.value = 'disconnected'
        connection.value = null
        return
      }
      // 重连逻辑：前5次指数退避，之后每30秒定期重试
      const maxAttempts = 5
      if (reconnectAttempts < maxAttempts) {
        const delay = Math.min(1000 * Math.pow(2, reconnectAttempts), 16000)
        reconnectAttempts++
        status.value = 'reconnecting'
        reconnectTimer = setTimeout(() => {
          connect(sessionUuid, onEvent)
        }, delay)
      } else {
        // 耗尽后每30秒重试一次
        status.value = 'reconnecting'
        reconnectTimer = setTimeout(() => {
          reconnectAttempts = 0 // 重置计数器
          connect(sessionUuid, onEvent)
        }, 30000)
      }
    }

    ws.onerror = (err) => {
      console.error('WebSocket error:', err)
      status.value = 'error'
    }
  }

  function close() {
    intentionalClose = true
    if (reconnectTimer) {
      clearTimeout(reconnectTimer)
      reconnectTimer = null
    }
    if (connection.value) {
      connection.value.close()
      connection.value = null
    }
    status.value = 'disconnected'
    reconnectAttempts = 0
  }

  return {
    connection,
    status,
    lastEvent,
    connect,
    close,
  }
})
