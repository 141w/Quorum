<script setup lang="ts">
import { computed } from 'vue'

const props = defineProps<{
  confidence: number
}>()

const radius = 54
const circumference = 2 * Math.PI * radius
const offset = computed(() => circumference - (props.confidence / 100) * circumference)

const color = computed(() => {
  if (props.confidence >= 85) return '#30d158'
  if (props.confidence >= 50) return '#ff9f0a'
  return '#ff3b30'
})
</script>

<template>
  <div class="confidence-meter">
    <svg viewBox="0 0 140 140" class="ring">
      <circle
        cx="70" cy="70" :r="radius"
        fill="none" stroke="var(--hairline)" stroke-width="8"
      />
      <circle
        cx="70" cy="70" :r="radius"
        fill="none" :stroke="color" stroke-width="8"
        stroke-linecap="round"
        :stroke-dasharray="circumference"
        :stroke-dashoffset="offset"
        style="transform: rotate(-90deg); transform-origin: 50% 50%; transition: stroke-dashoffset 0.6s ease, stroke 0.3s;"
      />
    </svg>
    <div class="center-value">
      <span class="value" :style="{ color }">{{ Math.round(confidence) }}</span>
      <span class="suffix">%</span>
    </div>
    <div class="thresholds">
      <span class="t85" :class="{ active: confidence >= 85 }">85 auto</span>
      <span class="t40" :class="{ active: confidence < 40 }">40 alert</span>
    </div>
  </div>
</template>

<style scoped>
.confidence-meter {
  display: flex;
  flex-direction: column;
  align-items: center;
  position: relative;
}

.ring {
  width: 140px;
  height: 140px;
}

.center-value {
  position: absolute;
  top: 50%;
  left: 50%;
  transform: translate(-50%, -50%);
  text-align: center;
  line-height: 1;
}

.value {
  font-family: var(--font-mono);
  font-size: 32px;
  font-weight: 700;
  transition: color 0.3s;
}

.suffix {
  font-family: var(--font-mono);
  font-size: 16px;
  color: var(--mute);
  display: block;
}

.thresholds {
  display: flex;
  gap: 24px;
  margin-top: 8px;
  font-family: var(--font-mono);
  font-size: 11px;
}

.t85 { color: var(--mute); }
.t85.active { color: #30d158; }
.t40 { color: var(--mute); }
.t40.active { color: #ff3b30; }
</style>
