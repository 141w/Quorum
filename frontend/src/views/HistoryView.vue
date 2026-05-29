<script setup lang="ts">
import { ref, onMounted, computed } from 'vue'
import { useRouter } from 'vue-router'
import { useI18n } from '@/i18n'
import { useSessionStore } from '@/stores/sessionStore'
import type { Session } from '@/types/session'


const { t } = useI18n()
const router = useRouter()
const sessionStore = useSessionStore()

const sessions = ref<Session[]>([])
const isLoading = ref(false)
const skip = ref(0)
const limit = ref(20)
const hasMore = ref(true)
const deletingUuid = ref<string | null>(null)
const searchQuery = ref('')

const filteredSessions = computed(() => {
  if (!searchQuery.value.trim()) return sessions.value
  const q = searchQuery.value.toLowerCase()
  return sessions.value.filter(s =>
    s.title.toLowerCase().includes(q) ||
    s.requirement.toLowerCase().includes(q)
  )
})

const statusLabels: Record<string, string> = {
  pending: 'pending',
  running: 'running',
  paused: 'paused',
  completed: 'completed',
  failed: 'failed',
}

async function loadSessions(reset = false) {
  if (isLoading.value) return
  if (reset) {
    skip.value = 0
    sessions.value = []
    hasMore.value = true
  }
  if (!hasMore.value) return

  isLoading.value = true
  try {
    const newSessions = await sessionStore.fetchSessionsWithParams(skip.value, limit.value)
    if (newSessions.length < limit.value) {
      hasMore.value = false
    }
    if (reset) {
      sessions.value = newSessions
    } else {
      sessions.value = [...sessions.value, ...newSessions]
    }
    skip.value += limit.value
  } catch {
    // Error handled by store
  } finally {
    isLoading.value = false
  }
}

async function deleteSession(uuid: string) {
  if (deletingUuid.value) return
  deletingUuid.value = uuid
  try {
    await sessionStore.deleteSession(uuid)
    sessions.value = sessions.value.filter(s => s.session_uuid !== uuid)
  } catch {
    // Error handled by store
  } finally {
    deletingUuid.value = null
  }
}

function navigateToSession(uuid: string) {
  router.push(`/session/${uuid}`)
}

function formatDate(dateStr: string): string {
  const d = new Date(dateStr)
  return d.toLocaleDateString('zh-CN', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  })
}

onMounted(() => {
  loadSessions(true)
})
</script>

<template>
  <div class="history">
    <div class="container">
      <section class="section">
        <h1 class="section-label">{{ t('history.title') }}</h1>
        <div class="divider"></div>

        <div class="search-row">
          <input
            v-model="searchQuery"
            type="text"
            class="search-input"
            placeholder="search by title or requirement..."
          />
          <span v-if="searchQuery" class="search-count">
            {{ filteredSessions.length }} results
          </span>
        </div>

        <div v-if="filteredSessions.length === 0 && !isLoading" class="empty-state">
          <p>{{ t('history.no_sessions') }}</p>
          <router-link to="/" class="link-inline">create one →</router-link>
        </div>

        <div v-else class="session-list">
          <div
            v-for="session in filteredSessions"
            :key="session.session_uuid"
            class="session-row"
          >
            <div class="session-info" @click="navigateToSession(session.session_uuid)">
              <span class="session-marker">[+]</span>
              <span class="session-title">{{ session.title }}</span>
              <span class="session-date">{{ formatDate(session.created_at) }}</span>
              <span class="session-status" :class="session.status">
                {{ statusLabels[session.status] || session.status }}
              </span>
            </div>
            <button
              class="btn-delete"
              :disabled="deletingUuid === session.session_uuid"
              @click.stop="deleteSession(session.session_uuid)"
            >
              {{ deletingUuid === session.session_uuid ? '...' : '[x]' }}
            </button>
          </div>
        </div>

        <div v-if="isLoading" class="loading-row">
          <span>{{ t('history.loading') }}</span>
        </div>

        <div v-if="hasMore && sessions.length > 0" class="load-more">
          <button class="btn-secondary" @click="loadSessions()">
            load more
          </button>
        </div>
      </section>
    </div>

        </div>
</template>

<style scoped>
.history {
  background: var(--canvas);
}

.search-row {
  display: flex;
  align-items: center;
  gap: var(--spacing-md);
  margin-bottom: var(--spacing-lg);
}

.search-input {
  flex: 1;
  padding: 8px 12px;
  font-family: var(--font-mono);
  font-size: 14px;
  background: var(--surface-soft);
  border: 1px solid var(--hairline);
  border-radius: var(--rounded-sm);
  color: var(--ink);
}

.search-input:focus {
  outline: none;
  border-color: var(--ink);
}

.search-count {
  font-family: var(--font-mono);
  font-size: 12px;
  color: var(--mute);
  flex-shrink: 0;
}

.container {
  max-width: 960px;
  margin: 0 auto;
}

.section {
  padding: var(--spacing-lg) 0 var(--spacing-section) 0;
}

.section-label {
  font-family: var(--font-mono);
  font-size: 16px;
  font-weight: 700;
  color: var(--ink);
  margin-bottom: var(--spacing-sm);
}

.divider {
  height: 1px;
  background: var(--hairline);
  margin-bottom: var(--spacing-lg);
}

.empty-state {
  text-align: center;
  padding: var(--spacing-xxl) 0;
  color: var(--mute);
  font-family: var(--font-mono);
  font-size: 16px;
}

.link-inline {
  display: inline-block;
  margin-top: var(--spacing-sm);
  color: var(--ink);
  text-decoration: underline;
  font-family: var(--font-mono);
  font-size: 16px;
}

.session-list {
  display: flex;
  flex-direction: column;
}

.session-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: var(--spacing-sm) 0;
  border-bottom: 1px solid var(--hairline);
}

.session-row:last-child {
  border-bottom: none;
}

.session-info {
  display: flex;
  align-items: center;
  gap: var(--spacing-sm);
  flex: 1;
  cursor: pointer;
  min-width: 0;
}

.session-info:hover .session-title {
  text-decoration: underline;
}

.session-marker {
  color: var(--ink);
  font-weight: 700;
  flex-shrink: 0;
}

.session-title {
  font-family: var(--font-mono);
  font-size: 16px;
  font-weight: 500;
  color: var(--ink);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  flex: 1;
  min-width: 0;
}

.session-date {
  font-family: var(--font-mono);
  font-size: 14px;
  color: var(--mute);
  flex-shrink: 0;
}

.session-status {
  font-family: var(--font-mono);
  font-size: 12px;
  padding: 2px 8px;
  border-radius: var(--rounded-sm);
  background: var(--surface-card);
  color: var(--mute);
  flex-shrink: 0;
}

.session-status.running {
  background: var(--surface-dark);
  color: var(--on-dark);
}

.session-status.paused {
  background: var(--warning);
  color: var(--on-dark);
}

.session-status.completed {
  background: var(--success);
  color: var(--on-dark);
}

.session-status.failed {
  background: var(--danger);
  color: var(--on-dark);
}

.btn-delete {
  font-family: var(--font-mono);
  font-size: 16px;
  font-weight: 700;
  color: var(--danger);
  background: none;
  border: none;
  cursor: pointer;
  padding: 4px 8px;
  flex-shrink: 0;
}

.btn-delete:disabled {
  color: var(--ash);
  cursor: not-allowed;
}

.loading-row {
  text-align: center;
  padding: var(--spacing-md) 0;
  color: var(--mute);
  font-family: var(--font-mono);
  font-size: 14px;
}

.load-more {
  text-align: center;
  padding: var(--spacing-lg) 0;
}

.btn-secondary {
  font-family: var(--font-mono);
  font-size: 16px;
  font-weight: 500;
  line-height: 2;
  background: var(--canvas);
  color: var(--ink);
  padding: 4px 20px;
  height: 36px;
  border-radius: var(--rounded-sm);
  border: 1px solid var(--hairline-strong);
  cursor: pointer;
}
</style>



