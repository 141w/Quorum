<script setup lang="ts">
import { ref, watch } from 'vue'
import { apiFetch } from '@/api/fetch'

const props = defineProps<{
  nodeData: any
  sessionUuid: string
}>()

const emit = defineEmits<{ close: [] }>()

const relatedMessages = ref<any[]>([])

watch(() => props.nodeData, async (node) => {
  if (!node?.name) return
  try {
    const resp = await apiFetch(`/api/sessions/${props.sessionUuid}/messages`)
    if (resp.ok) {
      const msgs = await resp.json()
      // Filter messages that relate to this node
      relatedMessages.value = (msgs || []).filter((m: any) =>
        m.node_id === node.name || m.node_id === node.node_id
      ).slice(-5)
    }
  } catch { relatedMessages.value = [] }
}, { immediate: true })
</script>

<template>
  <div class="node-panel">
    <div class="np-header">
      <span>Node detail</span>
      <button class="np-close" @click="emit('close')">x</button>
    </div>
    <div v-if="nodeData" class="np-body">
      <div class="np-row"><span class="np-label">ID</span><span>{{ nodeData.name || nodeData.node_id }}</span></div>
      <div class="np-row"><span class="np-label">Title</span><span>{{ nodeData.title }}</span></div>
      <div class="np-row"><span class="np-label">Confidence</span><span>{{ nodeData.confidence }}%</span></div>
      <div class="np-row"><span class="np-label">Status</span><span>{{ nodeData.status }}</span></div>

      <div v-if="relatedMessages.length > 0" style="margin-top: 12px">
        <p class="np-label">Related messages</p>
        <div v-for="m in relatedMessages" :key="m.id" class="np-msg">
          <span class="np-msg-agent">{{ m.from_agent }}</span>
          <span class="np-msg-text">{{ m.content?.slice(0, 120) }}</span>
        </div>
      </div>
    </div>
    <div v-else class="np-empty">click a node to see details</div>
  </div>
</template>

<style scoped>
.node-panel { font-family: var(--font-mono); }
.np-header { display: flex; justify-content: space-between; align-items: center; margin-bottom: var(--spacing-sm); }
.np-header span { font-size: 12px; font-weight: 700; color: var(--ink); text-transform: uppercase; }
.np-close { background: none; border: none; cursor: pointer; font-size: 14px; color: var(--mute); }
.np-body { font-size: 12px; }
.np-row { display: flex; justify-content: space-between; padding: 4px 0; border-bottom: 1px solid var(--hairline); color: var(--body); }
.np-label { font-size: 11px; color: var(--mute); text-transform: uppercase; margin-bottom: 4px; }
.np-empty { color: var(--mute); font-size: 12px; text-align: center; padding: var(--spacing-lg) 0; }
.np-msg { padding: 4px 0; border-bottom: 1px solid var(--hairline); }
.np-msg-agent { font-size: 10px; font-weight: 700; color: var(--ink); display: block; }
.np-msg-text { font-size: 11px; color: var(--body); display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
</style>
