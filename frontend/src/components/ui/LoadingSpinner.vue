<script setup lang="ts">
defineProps<{ text?: string }>()
</script>

<template>
  <div class="loading-spinner">
    <span class="spinner-dot" />
    <span v-if="text" class="spinner-text">{{ text }}</span>
    <span v-else class="spinner-text">loading...</span>
  </div>
</template>

<style scoped>
.loading-spinner {
  display: flex;
  align-items: center;
  gap: var(--spacing-sm);
  padding: var(--spacing-md);
  font-family: var(--font-mono);
  font-size: 14px;
  color: var(--mute);
}

.spinner-dot {
  width: 8px;
  height: 8px;
  border-radius: var(--rounded-full);
  background: var(--accent);
  animation: pulse 1s infinite;
}

.spinner-text { color: var(--mute); }

@keyframes pulse {
  0%, 100% { opacity: 1; }
  50% { opacity: 0.3; }
}
</style>
