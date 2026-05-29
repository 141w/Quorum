<script setup lang="ts">
import { useI18n } from '@/i18n'
const { t } = useI18n()

defineProps<{
  sessionUuid: string
  status: string
}>()

const emit = defineEmits<{
  pause: []
  resume: []
  forceAdvance: []
}>()
</script>

<template>
  <div class="session-controls">
    <button v-if="status === 'running'" class="btn-secondary" @click="emit('pause')">
      {{ t('session.pause') }}
    </button>
    <button v-if="status === 'paused'" class="btn-primary" @click="emit('resume')">
      {{ t('session.resume') }}
    </button>
    <button v-if="status !== 'pending'" class="btn-secondary" @click="emit('forceAdvance')">
      {{ t('session.advance') }}
    </button>
  </div>
</template>

<style scoped>
.session-controls { display: flex; gap: var(--spacing-sm); }
.btn-primary {
  font-family: var(--font-mono); font-size: 14px; font-weight: 500; line-height: 2;
  background: var(--surface-dark); color: var(--on-dark);
  padding: 4px 12px; height: 32px; border-radius: var(--rounded-sm); border: none; cursor: pointer;
}
.btn-secondary {
  font-family: var(--font-mono); font-size: 14px; font-weight: 500; line-height: 2;
  background: var(--canvas); color: var(--ink);
  padding: 4px 12px; height: 32px; border-radius: var(--rounded-sm);
  border: 1px solid var(--hairline-strong); cursor: pointer;
}
</style>
