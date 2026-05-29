<script setup lang="ts">
const content = defineModel<string>({ required: true })

const emit = defineEmits<{
  send: []
  cancel: []
}>()
</script>

<template>
  <div class="intervention-panel">
    <div class="panel-header">
      <span class="panel-title">[+] human intervention</span>
      <button class="btn-close" @click="emit('cancel')">×</button>
    </div>
    <textarea
      v-model="content"
      class="intervention-input"
      placeholder="type your message to the agents..."
      rows="3"
    />
    <div class="panel-actions">
      <button class="btn-secondary" @click="emit('cancel')">cancel</button>
      <button class="btn-primary" :disabled="!content.trim()" @click="emit('send')">
        send
      </button>
    </div>
  </div>
</template>

<style scoped>
.intervention-panel {
  border-top: 1px solid var(--hairline-strong);
  padding: var(--spacing-md) var(--spacing-lg);
  background: var(--surface-soft);
}

.panel-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: var(--spacing-sm);
}

.panel-title {
  font-family: var(--font-mono);
  font-size: 14px;
  font-weight: 700;
  color: var(--ink);
}

.btn-close {
  font-family: var(--font-mono);
  font-size: 18px;
  color: var(--mute);
  background: none;
  border: none;
  cursor: pointer;
  padding: 0 4px;
}

.intervention-input {
  width: 100%;
  background: var(--surface-soft);
  color: var(--ink);
  font-family: var(--font-mono);
  font-size: 14px;
  line-height: 1.5;
  padding: 8px 12px;
  border: 1px solid var(--hairline);
  border-radius: var(--rounded-sm);
  resize: none;
  margin-bottom: var(--spacing-sm);
}

.intervention-input:focus {
  outline: none;
  background: var(--canvas);
  border-color: var(--ink);
}

.panel-actions {
  display: flex;
  justify-content: flex-end;
  gap: var(--spacing-sm);
}

.btn-primary {
  font-family: var(--font-mono);
  font-size: 14px;
  font-weight: 500;
  line-height: 2;
  background: var(--surface-dark);
  color: var(--on-dark);
  padding: 4px 12px;
  height: 32px;
  border-radius: var(--rounded-sm);
  border: none;
  cursor: pointer;
}

.btn-primary:disabled {
  background: var(--surface-card);
  color: var(--ash);
  cursor: not-allowed;
}

.btn-secondary {
  font-family: var(--font-mono);
  font-size: 14px;
  font-weight: 500;
  line-height: 2;
  background: var(--canvas);
  color: var(--ink);
  padding: 4px 12px;
  height: 32px;
  border-radius: var(--rounded-sm);
  border: 1px solid var(--hairline-strong);
  cursor: pointer;
}
</style>
