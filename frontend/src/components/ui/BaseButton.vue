<script setup lang="ts">
defineProps<{
  variant?: 'primary' | 'secondary'
  disabled?: boolean
}>()
</script>

<template>
  <button
    class="base-btn"
    :class="variant || 'secondary'"
    :disabled="disabled"
  >
    <slot />
  </button>
</template>

<style scoped>
.base-btn {
  font-family: var(--font-mono);
  font-size: 14px;
  font-weight: 500;
  line-height: 2;
  padding: 2px 14px;
  border: none;
  border-radius: var(--rounded-sm);
  cursor: pointer;
}

.base-btn.primary {
  background: var(--surface-dark);
  color: var(--on-dark);
}

.base-btn.secondary {
  background: var(--canvas);
  color: var(--ink);
  border: 1px solid var(--hairline);
}

.base-btn:disabled {
  opacity: 0.4;
  cursor: not-allowed;
}
</style>
