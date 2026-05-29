<script setup lang="ts">
import { ref, onMounted, onUnmounted, computed } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useSessionStore } from '@/stores/sessionStore'
import { useMessageStore } from '@/stores/messageStore'
import { useWsStore } from '@/stores/wsStore'
import { agentsApi } from '@/api/agents'
import type { Agent } from '@/types/agent'
import { apiFetch } from '@/api/fetch'
import type { WsEvent, WsAgentMessagePayload, WsVoteStartedPayload, WsVoteResultPayload, WsFileChangePayload } from '@/types/websocket'
import ChatFeed from '@/components/chat/ChatFeed.vue'
import DecisionTreeChart from '@/components/decision-tree/DecisionTreeChart.vue'
import ConfidenceMeter from '@/components/decision-tree/ConfidenceMeter.vue'
import NodeDetailPanel from '@/components/decision-tree/NodeDetailPanel.vue'
import SessionControls from '@/components/session/SessionControls.vue'
import ChatInputBar from '@/components/chat/ChatInputBar.vue'
import GitPanel from '@/components/workspace/GitPanel.vue'
import TasksPanel from '@/components/workspace/TasksPanel.vue'
import WorkspaceBinder from '@/components/workspace/WorkspaceBinder.vue'
import FileDiffPanel from '@/components/workspace/FileDiffPanel.vue'
import FileViewer from '@/components/workspace/FileViewer.vue'
import FileTree from '@/components/file-tree/FileTree.vue'
import GitStatusPanel from '@/components/workspace/GitStatusPanel.vue'
import { useProjectStore } from '@/stores/projectStore'
import { useFileChangeStore } from '@/stores/fileChangeStore'
import { useTaskStore } from '@/stores/taskStore'
import ExecutionPanel from '@/components/workspace/ExecutionPanel.vue'
import { useToolCallTracker } from '@/composables/useToolCallTracker'
import { useI18n } from '@/i18n'

const route = useRoute()
const router = useRouter()
const sessionStore = useSessionStore()
const messageStore = useMessageStore()
const wsStore = useWsStore()
const projectStore = useProjectStore()
const fileChangeStore = useFileChangeStore()
const taskStore = useTaskStore()
const toolCallTracker = useToolCallTracker()
const toolExecutions = ref<Array<{

  tool_call_id: string
  tool_name: string
  tool_label: string
  args: Record<string, unknown>
  result?: string
  success?: boolean
  elapsed_ms?: number
  status: 'running' | 'completed' | 'failed'
}>>([])

const { t } = useI18n()

const agents = ref<Agent[]>([])
const error = ref('')
const thinkingAgent = ref<string | null>(null)
const sessionUuid = computed(() => route.params.uuid as string)
const selectedNodeData = ref<any>(null)
const isSendingChat = ref(false)
const decisionTreeVersion = ref(0)
const currentPhase = ref('planning')
const showIntervene = ref(false)
const interveneContent = ref('')
const interveneTarget = ref<string | null>(null)
const isSendingIntervene = ref(false)
const voteState = ref<{
  active: boolean
  voters: string[]
  votes: Record<string, string>
  round: number
  result: { for: number; against: number; passed: boolean; weighted_for: number } | null
}>({
  active: false,
  voters: [],
  votes: {},
  round: 1,
  result: null,
})

type RightPanel = 'decision-tree' | 'git' | 'tasks' | 'workspace' | 'files'
const rightPanel = ref<RightPanel>('decision-tree')
const selectedFilePath = ref<string | null>(null)
const showSummonModal = ref(false)
const summonTarget = ref('')
const summonReason = ref('')
const isSendingSummon = ref(false)

const activeAgentKeys = computed(() => sessionStore.selectedRoleKeys)
const displayedAgents = computed(() =>
  agents.value.filter(a => activeAgentKeys.value.includes(a.role_key))
)

function getAgentColor(roleKey: string): string {
  const agent = agents.value.find(a => a.role_key === roleKey)
  return agent?.color_hex || '#6B7280'
}

function getAgentName(roleKey: string): string {
  const agent = agents.value.find(a => a.role_key === roleKey)
  return agent?.name || roleKey
}

function handleWsEvent(event: WsEvent) {
  switch (event.type) {
    case 'agent.thinking': {
      thinkingAgent.value = (event.payload as any).agent
      break
    }
    case 'agent.message.start': {
      thinkingAgent.value = null
      messageStore.startStreaming((event.payload as any).from_agent || '')
      break
    }
    case 'agent.message.chunk': {
      messageStore.appendStream((event.payload as any).chunk || '')
      break
    }
    case 'agent.tool_call': {
      const p = event.payload as any
      const lastMsg = messageStore.messages[messageStore.messages.length - 1]
      if (lastMsg) {
        const existing: any[] = lastMsg.tool_calls ? JSON.parse(lastMsg.tool_calls) : []
        existing.push({ tool: p.tool || p.tool_name || '', input: p.input || '', output: p.output || '' })
        lastMsg.tool_calls = JSON.stringify(existing)
      }
      toolCallTracker.addToolCall({
        tool: p.tool || p.tool_name || '',
        input: p.input || '',
        output: p.output || '',
        timestamp: event.timestamp,
      })
      break
    }
    case 'agent.message.done': {
      thinkingAgent.value = null
      messageStore.endStreaming()
      const payload = event.payload as unknown as WsAgentMessagePayload
      messageStore.addMessage({
        id: Date.now(),
        session_uuid: event.session_uuid,
        from_agent: payload.from_agent,
        to_agent: null,
        message_type: payload.message_type as any,
        content: payload.content,
        evidence: null,
        severity: null,
        requires_response: false,
        response_to_id: null,
        confidence_delta: null,
        node_id: payload.node_id,
        created_at: event.timestamp,
        sequence: messageStore.messages.length + 1,
      })
      break
    }
    case 'context.injected': {
      messageStore.addMessage({
        id: Date.now(),
        session_uuid: event.session_uuid,
        from_agent: 'system',
        to_agent: null,
        message_type: 'SYSTEM' as any,
        content: '[Project context injected]\n' + ((event.payload as any).context || '').slice(0, 500),
        evidence: null, severity: null, requires_response: false,
        response_to_id: null, confidence_delta: null, node_id: null,
        created_at: event.timestamp, sequence: messageStore.messages.length + 1, tool_calls: null,
      })
      break
    }
    case 'session.status': {
      sessionStore.updateSessionStatus((event.payload as any).status)
      break
    }
    case 'session.completed': {
      sessionStore.updateSessionStatus('completed')
      loadArtifacts()
      break
    }
    case 'session.paused': {
      sessionStore.updateSessionStatus('paused')
      break
    }
    case 'error': {
      error.value = (event.payload as any).message || 'Unknown error'
      sessionStore.updateSessionStatus('failed')
      break
    }
    case 'confidence.updated': {
      if (sessionStore.currentSession) {
        sessionStore.currentSession.confidence_score = (event.payload as any).confidence_score
      }
      break
    }
    case 'vote.started': {
      const vp = event.payload as unknown as WsVoteStartedPayload
      voteState.value = {
        active: true,
        voters: vp.voters,
        votes: {},
        round: vp.vote_round,
        result: null,
      }
      break
    }
    case 'vote.result': {
      const vr = event.payload as unknown as WsVoteResultPayload
      voteState.value.votes = vr.votes
      voteState.value.result = {
        for: vr.for,
        against: vr.against,
        passed: vr.passed,
        weighted_for: vr.weighted_for,
      }
      break
    }
    case 'decision.node.updated': {
      decisionTreeVersion.value++
      break
    }
    case 'decision.node.created': {
      decisionTreeVersion.value++
      break
    }
    case 'phase.changed': {
      currentPhase.value = (event.payload as any).new_phase || currentPhase.value
      break
    }
    case 'file.changed': {
      const fc = event.payload as unknown as WsFileChangePayload
      fileChangeStore.addChange({
        path: fc.path,
        action: fc.action,
        old_content: fc.old_content,
        new_content: fc.new_content,
        truncated: fc.truncated,
        accepted: null,
        timestamp: event.timestamp,
      })
      if (projectStore.root) {
        projectStore.refreshTree()
      }
      break
    }
    case 'session.tasks_decomposed': {
      const tasks = (event.payload as any).tasks || []
      taskStore.setTasks(tasks)
      break
    }
    case 'task.started': {
      const tp = event.payload as any
      taskStore.updateTaskStatus(tp.task_id, 'running')
      toolCallTracker.setTaskStarted(tp.task_id)
      break
    }
    case 'task.completed': {
      const tc = event.payload as any
      taskStore.updateTaskStatus(tc.task_id, 'completed', tc.output)
      toolCallTracker.setTaskCompleted(tc.task_id)
      break
    }
    case 'task.failed': {
      const tf = event.payload as any
      taskStore.updateTaskStatus(tf.task_id, 'failed', tf.output)
      toolCallTracker.setTaskCompleted(tf.task_id)
      break
    }
    case 'execution.started': {
      messageStore.addMessage({
        id: Date.now(), session_uuid: event.session_uuid,
        from_agent: 'system', to_agent: null, message_type: 'SYSTEM' as any,
        content: `[Execution started] ${(event.payload as any).task_count || 0} tasks`,
        evidence: null, severity: null, requires_response: false,
        response_to_id: null, confidence_delta: null, node_id: null,
        created_at: event.timestamp, sequence: messageStore.messages.length + 1, tool_calls: null,
      })
      break
    }
    case 'execution.completed': {
      messageStore.addMessage({
        id: Date.now(), session_uuid: event.session_uuid,
        from_agent: 'system', to_agent: null, message_type: 'SYSTEM' as any,
        content: `[Execution completed] passed: ${(event.payload as any).passed ?? 'unknown'}`,
        evidence: null, severity: null, requires_response: false,
        response_to_id: null, confidence_delta: null, node_id: null,
        created_at: event.timestamp, sequence: messageStore.messages.length + 1, tool_calls: null,
      })
      break
    }
    case 'tool.execution.start': {
      const ts = event.payload as any
      toolExecutions.value.push({
        tool_call_id: ts.tool_call_id,
        tool_name: ts.tool_name,
        tool_label: ts.tool_label || ts.tool_name,
        args: ts.args || {},
        status: 'running',
      })
      break
    }
    case 'tool.execution.end': {
      const te = event.payload as any
      const existing = toolExecutions.value.find(t => t.tool_call_id === te.tool_call_id)
      if (existing) {
        existing.result = te.result
        existing.success = te.success
        existing.elapsed_ms = te.elapsed_ms
        existing.status = te.success ? 'completed' : 'failed'
      }
      break
    }
    case 'session.compacted': {
      const cp = event.payload as any
      messageStore.addMessage({
        id: Date.now(), session_uuid: event.session_uuid,
        from_agent: 'system', to_agent: null, message_type: 'SYSTEM' as any,
        content: `[Context compacted] ${cp.messages_removed} messages →summary (saved ~${cp.tokens_saved} tokens)`,
        evidence: null, severity: null, requires_response: false,
        response_to_id: null, confidence_delta: null, node_id: null,
        created_at: event.timestamp, sequence: messageStore.messages.length + 1, tool_calls: null,
      })
      break
    }
    case 'steering.injected': {
      const si = event.payload as any
      messageStore.addMessage({
        id: Date.now(), session_uuid: event.session_uuid,
        from_agent: 'human', to_agent: null, message_type: 'HUMAN' as any,
        content: si.content,
        evidence: null, severity: null, requires_response: false,
        response_to_id: null, confidence_delta: null, node_id: null,
        created_at: event.timestamp, sequence: messageStore.messages.length + 1, tool_calls: null,
      })
      break
    }
  }
}

const artifacts = ref<any[]>([])

async function loadArtifacts() {
  if (!sessionUuid.value) return
  try {
    const resp = await apiFetch(`/api/sessions/${sessionUuid.value}/artifacts`)
    if (resp.ok) {
      const data = await resp.json()
      artifacts.value = data.artifacts || []
    }
  } catch { artifacts.value = [] }
}

async function handleForceAdvance() {
  if (!sessionUuid.value) return
  try {
    const { sessionsApi } = await import('@/api/sessions')
    await sessionsApi.forceAdvance(sessionUuid.value)
  } catch {
    error.value = 'Force advance failed'
  }
}

async function exportMarkdown() {
  if (!sessionUuid.value) return
  try {
    const resp = await apiFetch(`/api/sessions/${sessionUuid.value}/export?format=markdown`)
    if (!resp.ok) throw new Error('Export failed')
    const blob = await resp.blob()
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `quorum-${sessionUuid.value.slice(0, 8)}.md`
    a.click()
    URL.revokeObjectURL(url)
  } catch {
    error.value = 'Export failed'
  }
}

async function sendIntervene() {
  if (!sessionUuid.value || !interveneContent.value.trim()) return
  isSendingIntervene.value = true
  try {
    const { sessionsApi } = await import('@/api/sessions')
    await sessionsApi.intervene(sessionUuid.value, {
      content: interveneContent.value,
      target_agent: interveneTarget.value,
    })
    interveneContent.value = ''
    showIntervene.value = false
    sessionStore.updateSessionStatus('paused')
  } catch (e: unknown) {
    error.value = 'Intervene failed: ' + (e instanceof Error ? e.message : String(e))
  } finally {
    isSendingIntervene.value = false
  }
}

async function sendChat(payload: { content: string; target_agent: string | null }) {
  if (!sessionUuid.value) return
  isSendingChat.value = true
  error.value = ''
  try {
    const { sessionsApi } = await import('@/api/sessions')
    await sessionsApi.chat(sessionUuid.value, {
      content: payload.content,
      target_agent: payload.target_agent,
    })
  } catch (e: unknown) {
    error.value = 'Failed: ' + (e instanceof Error ? e.message : String(e))
  } finally {
    isSendingChat.value = false
  }
}

async function handleSummon() {
  if (!summonTarget.value || !sessionUuid.value) return
  isSendingSummon.value = true
  try {
    const { workspaceApi } = await import('@/api/git')
    await workspaceApi.summonAgent(sessionUuid.value, summonTarget.value, summonReason.value)
    showSummonModal.value = false
    summonTarget.value = ''
    summonReason.value = ''
  } catch (e: unknown) {
    error.value = 'Summon failed: ' + (e instanceof Error ? e.message : String(e))
  } finally {
    isSendingSummon.value = false
  }
}

onMounted(async () => {
  try {
    agents.value = await agentsApi.list()
  } catch {
    // Use defaults
  }

  await sessionStore.loadSession(sessionUuid.value)

  if (sessionStore.currentSession?.status === 'pending') {
    await sessionStore.startSession(sessionUuid.value)
  }

  wsStore.connect(sessionUuid.value, handleWsEvent)

  // Load existing messages
  try {
    const { sessionsApi } = await import('@/api/sessions')
    const msgs = await sessionsApi.getMessages(sessionUuid.value)
    messageStore.setMessages(msgs as any)
  } catch {
    // No messages yet
  }
})

onUnmounted(() => {
  wsStore.close()
})
</script>

<template>
  <div class="session-view">
    <div v-if="error" class="error-bar">
      <span class="error-marker">[!]</span> {{ error }}
    </div>

    <header class="session-header">
      <div class="header-left">
        <button class="btn-back" @click="router.push('/')">{{ t('session.back') }}</button>
        <span class="session-title">{{ sessionStore.currentSession?.title || t('session.title') }}</span>
        <span class="status-badge" :class="sessionStore.currentSession?.status">
          {{ sessionStore.currentSession?.status || t('common.loading') }}
        </span>
        <span class="phase-badge">{{ currentPhase }}</span>
      </div>
      <div class="header-right">
        <SessionControls
          :session-uuid="sessionUuid"
          :status="sessionStore.currentSession?.status || 'pending'"
          @pause="sessionStore.pauseSession(sessionUuid)"
          @resume="sessionStore.resumeSession(sessionUuid)"
          @force-advance="handleForceAdvance"
        />
        <button class="btn-export" @click="exportMarkdown" title="Export as Markdown">↓.md</button>
        <button class="btn-export" @click="showIntervene = !showIntervene" title="{{ t('session.intervene') }}">[+] </button>
        <button class="btn-export" @click="showSummonModal = true" :disabled="sessionStore.currentSession?.status !== 'running'" title="{{ t('session.summon.title') }}">[&#64;] </button>
      </div>
    </header>

    <div class="three-col">
      <!-- Left: Agent list -->
      <aside class="col-left">
        <h3 class="col-label">{{ t('session.agents') }}</h3>
        <div class="agent-list">
          <div
            v-for="agent in displayedAgents"
            :key="agent.role_key"
            class="agent-item active"
          >
            <span
              class="agent-dot"
              :class="{ thinking: thinkingAgent === agent.role_key }"
              :style="{ backgroundColor: agent.color_hex }"
            ></span>
            <span class="agent-name">{{ agent.name }}</span>
            <span v-if="thinkingAgent === agent.role_key" class="agent-thinking">...</span>
            <span class="agent-role">{{ agent.role_key }}</span>
          </div>
        </div>

        <div class="col-label" style="margin-top: 24px;">{{ t('session.confidence') }}</div>
        <ConfidenceMeter
          :confidence="sessionStore.currentSession?.confidence_score ?? 50"
        />

        <div v-if="voteState.active || voteState.result" class="vote-box">
          <p class="col-label">vote · round {{ voteState.round }}</p>
          <div v-if="voteState.active && !voteState.result" class="vote-progress">
            <div v-for="voter in voteState.voters" :key="voter" class="vote-row">
              <span class="vote-agent">{{ getAgentName(voter) }}</span>
              <span class="vote-status">{{ voteState.votes[voter] ? (voteState.votes[voter] === 'for' ? '鉁?for' : '鉁?against') : 'waiting...' }}</span>
            </div>
          </div>
          <div v-if="voteState.result" class="vote-result">
            <div class="vote-bar-track">
              <div class="vote-bar-for" :style="{ width: (voteState.result.weighted_for * 100) + '%' }"></div>
            <div class="vote-summary">
              <span :class="voteState.result.passed ? 'vote-pass' : 'vote-fail'">
                {{ voteState.result.passed ? 'PASSED' : 'REJECTED' }}
              </span>
              <span class="vote-pct">{{ (voteState.result.weighted_for * 100).toFixed(0) }}% for</span>
            </div>
            <div v-for="(vote, agent) in voteState.votes" :key="agent" class="vote-row">
              <span class="vote-agent">{{ getAgentName(agent) }}</span>
              <span :class="vote === 'for' ? 'vote-for' : 'vote-against'">{{ vote }}</span>
            </div>
          </div>
        </div>
        </div>

        <div v-if="artifacts.length > 0" class="artifacts-box">
          <p class="col-label">{{ t('session.artifacts') }}</p>
          <div v-for="a in artifacts" :key="a.filename" class="artifact-row">
            <span class="art-icon">{{ a.file_type === 'md' ? '馃摑' : a.file_type === 'py' ? '馃悕' : a.file_type === 'vue' ? '馃挌' : '馃搫' }}</span>
            <a :href="a.download_url" :download="a.filename" class="art-link">{{ a.filename }}</a>
            <span class="art-size">{{ a.file_size > 1024 ? Math.round(a.file_size/1024)+'k' : a.file_size+'b' }}</span>
          </div>
        </div>

        <div class="stop-rules">
          <p class="col-label" style="margin-top:0;">{{ t('session.stop_rules') }}</p>
          <p class="rule">> 85% &rarr; auto-conclude</p>
          <p class="rule">15 rounds &rarr; force stop</p>
          <p class="rule">no challenges &rarr; conclude</p>
        </div>
      </aside>

      <!-- Center: Chat feed -->
      <main class="col-center">
        
        <ChatFeed
          :messages="messageStore.messages"
          :is-streaming="messageStore.isStreaming"
          :streaming-message="messageStore.streamingMessage"
          :thinking-agent="thinkingAgent"
        />

        <ChatInputBar
          :agent-roles="activeAgentKeys"
          :disabled="isSendingChat"
          @send="sendChat"
        />

        <div v-if="showIntervene" class="intervene-panel">
          <div class="intervene-header">
            <span class="intervene-title">{{ t('session.rule.human') }}</span>
            <button class="btn-close-intervene" @click="showIntervene = false">脳</button>
          </div>
          <select v-model="interveneTarget" class="intervene-target">
            <option :value="null">{{ t('session.all_agents') }}</option>
            <option v-for="a in activeAgentKeys" :key="a" :value="a">{{ a }}</option>
          </select>
          <textarea
            v-model="interveneContent"
            class="intervene-input"
            placeholder="type your directive..."
            rows="3"
          />
          <div class="intervene-actions">
            <button class="btn-intervene-cancel" @click="showIntervene = false">{{ t('session.cancel') }}</button>
            <button class="btn-intervene-send" :disabled="!interveneContent.trim() || isSendingIntervene" @click="sendIntervene">
              {{ isSendingIntervene ? '...' : 'send' }}
            </button>
          </div>
        </div>
      </main>

      <!-- Right: Tabbed panel -->
      <aside class="col-right">
        <div class="right-tabs">
          <button
            v-for="p in (['decision-tree', 'git', 'tasks', 'workspace', 'files'] as RightPanel[])"
            :key="p"
            :class="['right-tab', { active: rightPanel === p }]"
            @click="rightPanel = p"
          >{{ { 'decision-tree': t('session.panel.decision_tree'), git: 'Git', tasks: t('session.panel.tasks'), workspace: t('session.panel.workspace'), files: t('session.panel.files') }[p] }}</button>
        </div>

        <div v-if="rightPanel === 'decision-tree'" class="tab-body">
          <DecisionTreeChart :key="decisionTreeVersion" :session-uuid="sessionUuid" @node-click="(data) => selectedNodeData = data" />
          <NodeDetailPanel
            v-if="selectedNodeData"
            :node-data="selectedNodeData"
            :session-uuid="sessionUuid"
            @close="selectedNodeData = null"
          />
        </div>
        <div v-if="rightPanel === 'git'" class="tab-body">
          <GitPanel :session-uuid="sessionUuid" />
        </div>
        <div v-if="rightPanel === 'tasks'" class="tab-body">
          <TasksPanel :session-uuid="sessionUuid" />
          <ExecutionPanel
            :tasks="taskStore.tasks"
            :tool-calls-by-task="toolCallTracker.toolCallsByTask"
            :current-task-id="toolCallTracker.currentTaskId"
            :tool-executions="toolExecutions"
          />
        </div>
        <div v-if="rightPanel === 'workspace'" class="tab-body">
          <WorkspaceBinder :session-uuid="sessionUuid"  />
        </div>
        <div v-if="rightPanel === 'files'" class="tab-body files-tab">
          <template v-if="!projectStore.root">
            <WorkspaceBinder :session-uuid="sessionUuid"  />
          </template>
          
          <template v-else>
            <FileTree
              :nodes="projectStore.tree"
              :highlight-paths="fileChangeStore.changedPaths"
              @select-file="(f: any) => selectedFilePath = f.path"
            />
            <GitStatusPanel />
            <FileDiffPanel
              v-if="fileChangeStore.pendingCount > 0"
              :changes="fileChangeStore.pendingChanges"
              @accept="fileChangeStore.acceptChange($event)"
              @reject="fileChangeStore.rejectChange($event)"
            />
            <FileViewer
              v-if="selectedFilePath"
              :file-path="selectedFilePath"
              :editable="true"
            />
          </template>
        </div>
      </aside>
    </div>
    <!-- Summon Agent Modal -->
    <div v-if="showSummonModal" class="modal-overlay" @click.self="showSummonModal = false">
      <div class="modal-box">
        <div class="modal-header">
          <span class="modal-title">{{ t('session.summon.title') }}</span>
          <button class="btn-close-modal" @click="showSummonModal = false">&times;</button>
        </div>
        <div class="modal-body">
          <div class="field">
            <label class="field-label">{{ t('session.summon.select') }}</label>
            <select v-model="summonTarget" class="field-select">
              <option value="">-- Please select --</option>
              <option v-for="agent in agents" :key="agent.role_key" :value="agent.role_key">{{ agent.name }}</option>
            </select>
          </div>
          <div class="field">
            <label class="field-label">{{ t('session.summon.reason') }}</label>
            <textarea v-model="summonReason" class="field-textarea" placeholder="e.g., need security audit perspective" rows="3"></textarea>
          </div>
        <div class="modal-actions">
          <button class="btn-cancel" @click="showSummonModal = false">{{ t('common.cancel') }}</button>
          <button class="btn-confirm" :disabled="!summonTarget || isSendingSummon" @click="handleSummon">
            {{ isSendingSummon ? 'Summoning...' : 'Confirm Summon' }}
          </button>
        </div>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.error-bar {
  background: var(--danger);
  color: var(--on-dark);
  font-family: var(--font-mono);
  font-size: 14px;
  padding: 8px 16px;
  display: flex;
  align-items: center;
  gap: 8px;
}

.error-marker {
  font-weight: 700;
}

.session-view {
  display: flex;
  flex-direction: column;
  height: calc(100vh - 72px);
  background: var(--canvas);
}

.session-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 0 var(--spacing-lg);
  height: 48px;
  border-bottom: 1px solid var(--hairline);
  background: var(--canvas);
  flex-shrink: 0;
}

@media (max-width: 768px) {
  .session-header {
    flex-direction: column;
    height: auto;
    padding: var(--spacing-sm) var(--spacing-md);
    gap: var(--spacing-sm);
  }

  .header-left,
  .header-right {
    width: 100%;
    justify-content: space-between;
  }
}

.header-left {
  display: flex;
  align-items: center;
  gap: var(--spacing-md);
}

.btn-back {
  font-family: var(--font-mono);
  font-size: 14px;
  color: var(--mute);
  background: none;
  border: none;
  cursor: pointer;
  padding: 4px 8px;
}

.session-title {
  font-family: var(--font-mono);
  font-size: 16px;
  font-weight: 700;
  color: var(--ink);
}

.status-badge {
  font-family: var(--font-mono);
  font-size: 12px;
  padding: 2px 8px;
  border-radius: var(--rounded-sm);
  background: var(--surface-card);
  color: var(--mute);
}

.status-badge.running {
  background: var(--surface-dark);
  color: var(--on-dark);
}

.status-badge.paused {
  background: var(--warning);
  color: var(--on-dark);
}

.status-badge.completed {
  background: var(--success);
  color: var(--on-dark);
}

.phase-badge {
  font-family: var(--font-mono);
  font-size: 11px;
  padding: 2px 8px;
  border-radius: var(--rounded-sm);
  background: var(--surface-soft);
  color: var(--mute);
  border: 1px solid var(--hairline);
}

.header-right {
  display: flex;
  align-items: center;
  gap: var(--spacing-sm);
}

.btn-export {
  font-family: var(--font-mono);
  font-size: 12px;
  color: var(--mute);
  background: var(--surface-card);
  border: 1px solid var(--hairline);
  border-radius: var(--rounded-sm);
  cursor: pointer;
  padding: 3px 10px;
}

.btn-export:hover {
  color: var(--ink);
  border-color: var(--ink);
}

.three-col {
  display: flex;
  flex: 1;
  overflow: hidden;
}

.col-left {
  width: 25%;
  min-width: 200px;
  border-right: 1px solid var(--hairline);
  padding: var(--spacing-lg);
  overflow-y: auto;
  background: var(--canvas);
}

.col-center {
  width: 50%;
  border-right: 1px solid var(--hairline);
  display: flex;
  flex-direction: column;
  overflow: hidden;
  background: var(--canvas);
}

.col-right {
  width: 25%;
  min-width: 200px;
  padding: var(--spacing-lg);
  overflow-y: auto;
  background: var(--canvas);
}

.col-label {
  font-family: var(--font-mono);
  font-size: 14px;
  font-weight: 700;
  color: var(--ink);
  text-transform: uppercase;
  letter-spacing: 0;
  margin-bottom: var(--spacing-md);
}

.agent-list {
  display: flex;
  flex-direction: column;
  gap: var(--spacing-xs);
}

.agent-item {
  display: flex;
  align-items: center;
  gap: var(--spacing-sm);
  padding: var(--spacing-sm) 0;
  font-family: var(--font-mono);
  font-size: 14px;
  border-bottom: 1px solid var(--hairline);
}

.agent-item:last-child {
  border-bottom: none;
}

.agent-item.active {
  color: var(--ink);
}

.agent-dot {
  width: 8px;
  height: 8px;
  border-radius: var(--rounded-full);
  flex-shrink: 0;
  transition: transform 0.2s;
}

.agent-dot.thinking {
  animation: pulse-glow 0.8s infinite;
}

.agent-thinking {
  font-size: 12px;
  color: var(--accent);
  animation: ellipsis 1.2s infinite;
  min-width: 24px;
}

@keyframes pulse-glow {
  0%, 100% { transform: scale(1); opacity: 0.6; }
  50% { transform: scale(1.8); opacity: 1; }
}

@keyframes ellipsis {
  0% { opacity: 0; }
  25% { opacity: 1; }
  75% { opacity: 1; }
  100% { opacity: 0; }
}

.agent-name {
  font-weight: 500;
  flex: 1;
}

.agent-role {
  color: var(--mute);
  font-size: 12px;
}

.confidence-display {
  padding: var(--spacing-md) 0;
}

.confidence-value {
  font-family: var(--font-mono);
  font-size: 38px;
  font-weight: 700;
  color: var(--ink);
  line-height: 1.5;
}

.vote-box {
  margin-top: var(--spacing-lg);
  padding-top: var(--spacing-md);
  border-top: 1px solid var(--hairline);
}

.vote-progress, .vote-result {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.vote-row {
  display: flex;
  justify-content: space-between;
  align-items: center;
  font-family: var(--font-mono);
  font-size: 13px;
  padding: 3px 0;
}

.vote-agent {
  color: var(--ink);
  font-weight: 500;
}

.vote-status {
  color: var(--mute);
  font-size: 12px;
}

.vote-bar-track {
  height: 6px;
  background: var(--surface-soft);
  border-radius: 3px;
  margin: 6px 0 4px;
  overflow: hidden;
}

.vote-bar-for {
  height: 100%;
  background: var(--success);
  border-radius: 3px;
  transition: width 0.4s ease;
}

.vote-summary {
  display: flex;
  justify-content: space-between;
  align-items: center;
  font-family: var(--font-mono);
  font-size: 14px;
  font-weight: 700;
  margin-bottom: 6px;
}

.vote-pass { color: var(--success); }
.vote-fail { color: var(--danger); }
.vote-pct { color: var(--mute); font-weight: 400; font-size: 13px; }
.vote-for { color: var(--success); font-size: 12px; }
.vote-against { color: var(--danger); font-size: 12px; }

.intervene-panel {
  border-top: 1px solid var(--hairline-strong);
  padding: var(--spacing-md) var(--spacing-lg);
  background: var(--surface-soft);
}

.intervene-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: var(--spacing-sm);
}

.intervene-title {
  font-family: var(--font-mono);
  font-size: 12px;
  font-weight: 700;
  color: var(--warning);
}

.btn-close-intervene {
  font-family: var(--font-mono);
  font-size: 16px;
  color: var(--mute);
  background: none;
  border: none;
  cursor: pointer;
}

.intervene-target {
  width: 100%;
  margin-bottom: var(--spacing-sm);
  padding: 4px 8px;
  font-family: var(--font-mono);
  font-size: 12px;
  background: var(--canvas);
  color: var(--ink);
  border: 1px solid var(--hairline);
  border-radius: var(--rounded-sm);
}

.intervene-input {
  width: 100%;
  background: var(--canvas);
  color: var(--ink);
  font-family: var(--font-mono);
  font-size: 13px;
  line-height: 1.5;
  padding: 8px;
  border: 1px solid var(--hairline);
  border-radius: var(--rounded-sm);
  resize: none;
  margin-bottom: var(--spacing-sm);
}

.intervene-input:focus {
  outline: none;
  border-color: var(--ink);
}

.intervene-actions {
  display: flex;
  justify-content: flex-end;
  gap: var(--spacing-sm);
}

.btn-intervene-cancel {
  font-family: var(--font-mono);
  font-size: 12px;
  padding: 4px 12px;
  background: var(--canvas);
  color: var(--ink);
  border: 1px solid var(--hairline);
  border-radius: var(--rounded-sm);
  cursor: pointer;
}

.btn-intervene-send {
  font-family: var(--font-mono);
  font-size: 12px;
  padding: 4px 12px;
  background: var(--warning);
  color: var(--on-dark);
  border: none;
  border-radius: var(--rounded-sm);
  cursor: pointer;
}

.btn-intervene-send:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.artifacts-box { margin-top: var(--spacing-lg); padding-top: var(--spacing-md); border-top: 1px solid var(--hairline); }
.artifact-row { display: flex; align-items: center; gap: 6px; padding: 3px 0; font-family: var(--font-mono); font-size: 12px; }
.art-icon { flex-shrink: 0; font-size: 11px; }
.art-link { color: var(--accent); text-decoration: none; flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.art-link:hover { text-decoration: underline; }
.art-size { color: var(--mute); font-size: 10px; flex-shrink: 0; }

.stop-rules {
  margin-top: var(--spacing-xl);
  padding-top: var(--spacing-md);
  border-top: 1px solid var(--hairline);
}

.stop-rules .rule {
  font-family: var(--font-mono);
  font-size: 13px;
  color: var(--mute);
  line-height: 1.8;
}

.right-tabs {
  display: flex;
  gap: 2px;
  padding: 6px 8px;
  border-bottom: 1px solid var(--hairline);
}

.right-tab {
  font-family: var(--font-mono);
  font-size: 11px;
  padding: 4px 10px;
  background: none;
  border: none;
  border-radius: var(--rounded-sm);
  cursor: pointer;
  color: var(--mute);
}

.right-tab.active {
  background: var(--surface-soft);
  color: var(--ink);
}

.tab-body {
  flex: 1;
  overflow-y: auto;
}

/* Summon modal */
.modal-overlay {
  position: fixed;
  top: 0;
  left: 0;
  right: 0;
  bottom: 0;
  background: rgba(0,0,0,0.5);
  display: flex;
  align-items: center;
  justify-content: center;
  z-index: 100;
}

.modal-box {
  background: var(--canvas);
  border: 1px solid var(--hairline);
  border-radius: var(--rounded);
  width: 400px;
  max-width: 90vw;
}

.modal-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 12px 16px;
  border-bottom: 1px solid var(--hairline);
}

.modal-title {
  font-family: var(--font-mono);
  font-size: 14px;
  font-weight: 700;
  color: var(--ink);
}

.btn-close-modal {
  font-size: 16px;
  color: var(--mute);
  background: none;
  border: none;
  cursor: pointer;
}

.modal-body {
  padding: 16px;
}

.field {
  margin-bottom: 12px;
}

.field-label {
  display: block;
  font-family: var(--font-mono);
  font-size: 12px;
  font-weight: 600;
  color: var(--ink);
  margin-bottom: 4px;
}

.field-select, .field-textarea {
  width: 100%;
  font-family: var(--font-mono);
  font-size: 13px;
  padding: 6px 8px;
  background: var(--surface-soft);
  color: var(--ink);
  border: 1px solid var(--hairline);
  border-radius: var(--rounded-sm);
}

.field-textarea {
  resize: none;
}

.field-select:focus, .field-textarea:focus {
  outline: none;
  border-color: var(--ink);
}

.modal-actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  padding: 12px 16px;
  border-top: 1px solid var(--hairline);
}

.btn-cancel {
  font-family: var(--font-mono);
  font-size: 12px;
  padding: 6px 16px;
  background: var(--canvas);
  color: var(--ink);
  border: 1px solid var(--hairline);
  border-radius: var(--rounded-sm);
  cursor: pointer;
}

.btn-confirm {
  font-family: var(--font-mono);
  font-size: 12px;
  padding: 6px 16px;
  background: var(--surface-dark);
  color: var(--on-dark);
  border: none;
  border-radius: var(--rounded-sm);
  cursor: pointer;
}

.btn-confirm:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}
</style>












