<script setup lang="ts">
import { ref, computed, onMounted, watch } from 'vue'
import { apiFetch } from '@/api/fetch'
import VChart from 'vue-echarts'
import { use } from 'echarts/core'
import { CanvasRenderer } from 'echarts/renderers'
import { BarChart, PieChart } from 'echarts/charts'
import { GridComponent, TooltipComponent, LegendComponent } from 'echarts/components'
import { useI18n } from '@/i18n'

use([CanvasRenderer, BarChart, PieChart, GridComponent, TooltipComponent, LegendComponent])

interface AgentStats {
  agent: string
  messages: number
  prompt_tokens: number
  completion_tokens: number
  total_tokens: number
  model_name: string
}

interface SessionSummary {
  session_uuid: string
  total_tokens: number
  agents: AgentStats[]
}

interface SessionInfo {
  session_uuid: string
  title: string
  status: string
  created_at: string
}

const sessions = ref<SessionInfo[]>([])
const selectedUuid = ref('')
const agentStats = ref<AgentStats[]>([])
const totalPrompt = ref(0)
const totalCompletion = ref(0)
const isLoading = ref(false)

const { t } = useI18n()

const agentColor = (key: string) => {
  const colors: Record<string, string> = {
    architect: '#4F6BFF', security_expert: '#F59E0B', frontend_dev: '#10B981',
    performance_expert: '#8B5CF6', code_reviewer: '#EF4444', summarizer: '#6B7280',
    human: '#06B6D4',
  }
  return colors[key] || '#9a9898'
}

const agentName = (key: string) => {
  const names: Record<string, string> = {
    architect: 'Architect', security_expert: 'Security', frontend_dev: 'Frontend',
    performance_expert: 'Performance', code_reviewer: 'Reviewer', summarizer: 'Summarizer',
    human: 'You',
  }
  return names[key] || key
}

const inputPrice = ref(0.005)
const outputPrice = ref(0.015)

const totalTokens = computed(() => totalPrompt.value + totalCompletion.value)
const estCost = computed(() => {
  const inputCost = (totalPrompt.value / 1000) * inputPrice.value
  const outputCost = (totalCompletion.value / 1000) * outputPrice.value
  return inputCost + outputCost
})

const barOption = computed(() => ({
  tooltip: { trigger: 'axis' as const },
  legend: { show: false },
  grid: { left: 8, right: 8, top: 8, bottom: 24 },
  xAxis: {
    type: 'category' as const,
    data: agentStats.value.map(a => agentName(a.agent)),
    axisLabel: { fontSize: 11, color: '#646262', fontFamily: 'JetBrains Mono, monospace' },
  },
  yAxis: {
    type: 'value' as const,
    axisLabel: { fontSize: 11, color: '#646262', fontFamily: 'JetBrains Mono, monospace',
      formatter: (v: number) => v >= 1000 ? (v / 1000).toFixed(0) + 'k' : String(v) },
    splitLine: { lineStyle: { color: 'rgba(15,0,0,0.06)' } },
  },
  series: [
    {
      name: 'Input', type: 'bar' as const, stack: 'tokens',
      data: agentStats.value.map(a => a.prompt_tokens),
      itemStyle: { color: (p: any) => agentColor(agentStats.value[p.dataIndex]?.agent || '') + 'AA', borderRadius: [3, 3, 0, 0] },
    },
    {
      name: 'Output', type: 'bar' as const, stack: 'tokens',
      data: agentStats.value.map(a => a.completion_tokens),
      itemStyle: { color: (p: any) => agentColor(agentStats.value[p.dataIndex]?.agent || ''), borderRadius: [3, 3, 0, 0] },
    },
  ],
}))

const donutOption = computed(() => ({
  tooltip: { trigger: 'item' as const },
  legend: { show: false },
  series: [{
    type: 'pie' as const,
    radius: ['55%', '75%'],
    center: ['50%', '50%'],
    label: { show: false },
    emphasis: { scaleSize: 6 },
    data: [
      { value: totalPrompt.value, name: 'Input tokens', itemStyle: { color: '#4F6BFF' } },
      { value: totalCompletion.value, name: 'Output tokens', itemStyle: { color: '#10B981' } },
    ],
  }],
}))

function getShare(agentTotal: number) {
  if (totalTokens.value === 0) return 0
  return Math.round((agentTotal / totalTokens.value) * 100)
}

function getCost(prompt: number, completion: number) {
  return ((prompt / 1000) * inputPrice.value + (completion / 1000) * outputPrice.value).toFixed(4)
}

async function loadSessions() {
  try {
    const resp = await apiFetch('/api/sessions')
    const data = await resp.json()
    sessions.value = data || []
  } catch { sessions.value = [] }
}

async function loadStats(uuid: string) {
  isLoading.value = true
  try {
    const url = uuid ? `/api/sessions/${uuid}/token-stats` : '/api/sessions/-/token-stats'
    const resp = await apiFetch(url)
    const data = await resp.json()

    if (uuid) {
      agentStats.value = data.agents || []
      totalPrompt.value = data.total_prompt_tokens || 0
      totalCompletion.value = data.total_completion_tokens || 0
    } else {
      // all sessions: flatten all agents
      const allAgents: Record<string, AgentStats> = {}
      for (const s of (data || [])) {
        for (const a of (s.agents || [])) {
          if (!allAgents[a.agent]) {
            allAgents[a.agent] = { ...a }
          } else {
            allAgents[a.agent].messages += a.messages
            allAgents[a.agent].prompt_tokens += a.prompt_tokens
            allAgents[a.agent].completion_tokens += a.completion_tokens
            allAgents[a.agent].total_tokens += a.total_tokens
          }
        }
      }
      agentStats.value = Object.values(allAgents)
      totalPrompt.value = agentStats.value.reduce((s, a) => s + a.prompt_tokens, 0)
      totalCompletion.value = agentStats.value.reduce((s, a) => s + a.completion_tokens, 0)
    }
  } catch {
    agentStats.value = []
    totalPrompt.value = 0
    totalCompletion.value = 0
  } finally {
    isLoading.value = false
  }
}

async function loadPricing() {
  try {
    const resp = await apiFetch('/api/admin/config')
    const data = await resp.json()
    if (data?.config?.input_price_per_1k) inputPrice.value = parseFloat(data.config.input_price_per_1k) || 0.005
    if (data?.config?.output_price_per_1k) outputPrice.value = parseFloat(data.config.output_price_per_1k) || 0.015
  } catch { /* keep defaults */ }
}

watch(selectedUuid, (v) => loadStats(v))
onMounted(() => { loadSessions(); loadStats(''); loadPricing() })
</script>

<template>
  <div class="stats-page">
    <div class="container">
      <div class="top-bar">
        <h1 class="page-title">{{ t('stats.title') }}</h1>
        <select v-model="selectedUuid" class="session-select">
          <option value="">{{ t('stats.all_sessions') }}</option>
          <option v-for="s in sessions" :key="s.session_uuid" :value="s.session_uuid">
            {{ s.title || s.session_uuid?.slice(0, 8) }} ({{ new Date(s.created_at).toLocaleDateString() }})
          </option>
        </select>
      </div>

      <div class="metric-grid">
        <div class="metric-card">
          <p class="metric-label">{{ t('stats.total') }}</p>
          <p class="metric-value">{{ totalTokens.toLocaleString() }}</p>
          <p class="metric-sub">across {{ agentStats.length }} agents</p>
        </div>
        <div class="metric-card">
          <p class="metric-label">{{ t('stats.input') }}</p>
          <p class="metric-value">{{ totalPrompt.toLocaleString() }}</p>
          <p class="metric-sub">{{ totalTokens > 0 ? Math.round(totalPrompt / totalTokens * 100) : 0 }}% of total</p>
        </div>
        <div class="metric-card">
          <p class="metric-label">{{ t('stats.output') }}</p>
          <p class="metric-value">{{ totalCompletion.toLocaleString() }}</p>
          <p class="metric-sub">{{ totalTokens > 0 ? Math.round(totalCompletion / totalTokens * 100) : 0 }}% of total</p>
        </div>
        <div class="metric-card">
          <p class="metric-label">{{ t('stats.cost') }}</p>
          <p class="metric-value">${{ estCost.toFixed(3) }}</p>
          <p class="metric-sub">{{ t('stats.pricing') }}</p>
        </div>

      <div class="charts-row" v-if="agentStats.length > 0">
        <div class="chart-card">
          <h3>{{ t('stats.by_agent') }}</h3>
          <div class="legend">
            <span v-for="a in agentStats" :key="a.agent" class="legend-item">
              <span class="legend-dot" :style="{ background: agentColor(a.agent) }"></span>
              {{ agentName(a.agent) }}
            </span>
          </div>
          <v-chart :option="barOption" style="height: 240px" autoresize />
        <div class="chart-card">
          <h3>{{ t('stats.split') }}</h3>
          <div class="donut-wrap">
            <v-chart :option="donutOption" style="height: 220px" />
            <div class="donut-center">
              <span class="donut-val">{{ totalTokens.toLocaleString() }}</span>
              <span class="donut-sub">{{ t('stats.total_label') }}</span>
            </div>

      <div v-if="agentStats.length > 0" class="table-card">
        <h3>{{ t('stats.breakdown') }}</h3>
        <table>
          <thead>
            <tr>
              <th class="th-agent">{{ t('stats.agent') }}</th>
              <th class="th-num">{{ t('stats.msgs') }}</th>
              <th class="th-model">{{ t('stats.model') }}</th>
              <th class="th-num">Input</th>
              <th class="th-num">Output</th>
              <th class="th-bar">Share of total</th>
              <th class="th-cost">Cost</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="a in agentStats" :key="a.agent">
              <td>
                <span class="agent-chip">
                  <span class="agent-dot" :style="{ background: agentColor(a.agent) }"></span>
                  {{ agentName(a.agent) }}
                </span>
              </td>
              <td class="td-num">{{ a.messages }}</td>
              <td class="td-model">{{ a.model_name || '-' }}</td>
              <td class="td-num">{{ a.prompt_tokens.toLocaleString() }}</td>
              <td class="td-num">{{ a.completion_tokens.toLocaleString() }}</td>
              <td>
                <div class="bar-cell">
                  <div class="bar-bg">
                    <div class="bar-fill" :style="{ width: getShare(a.total_tokens) + '%', background: agentColor(a.agent) }"></div>
                  <span class="bar-pct">{{ getShare(a.total_tokens) }}%</span>
                </div>
                </div>
              </td>
              <td class="td-cost">
                <span class="cost-badge">${{ getCost(a.prompt_tokens, a.completion_tokens) }}</span>
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      <div v-else-if="!isLoading" class="empty">{{ t('stats.no_data') }}</div>

      </div>
          </div>
        </div>
        </div>
      </div>
      </div>
    </div>
</template>

<style scoped>
.stats-page { background: var(--canvas); min-height: calc(100vh - 72px); padding-bottom: var(--spacing-section); }
.container { max-width: 960px; margin: 0 auto; padding: var(--spacing-xl) var(--spacing-lg); }

.top-bar { display: flex; align-items: center; justify-content: space-between; margin-bottom: var(--spacing-xl); }
.page-title { font-family: var(--font-mono); font-size: 20px; font-weight: 700; color: var(--ink); }

.session-select {
  font-family: var(--font-mono); font-size: 13px; padding: 6px 10px;
  background: var(--canvas); color: var(--ink); border: 1px solid var(--hairline);
  border-radius: var(--rounded-sm); cursor: pointer;
}

.metric-grid { display: grid; grid-template-columns: repeat(4, 1fr); gap: 12px; margin-bottom: var(--spacing-xl); }
.metric-card { background: var(--surface-soft); border-radius: var(--rounded-sm); padding: var(--spacing-lg); }
.metric-label { font-family: var(--font-mono); font-size: 12px; color: var(--mute); margin: 0 0 4px; }
.metric-value { font-family: var(--font-mono); font-size: 24px; font-weight: 700; color: var(--ink); margin: 0; }
.metric-sub { font-family: var(--font-mono); font-size: 11px; color: var(--ash); margin: 2px 0 0; }

.charts-row { display: grid; grid-template-columns: 1fr 1fr; gap: 16px; margin-bottom: var(--spacing-xl); }
.chart-card { background: var(--canvas); border: 1px solid var(--hairline); border-radius: var(--rounded-sm); padding: var(--spacing-lg); }
.chart-card h3 { font-family: var(--font-mono); font-size: 13px; font-weight: 500; color: var(--mute); margin: 0 0 var(--spacing-md); text-transform: uppercase; }

.legend { display: flex; flex-wrap: wrap; gap: 10px; margin-bottom: var(--spacing-sm); }
.legend-item { display: flex; align-items: center; gap: 5px; font-family: var(--font-mono); font-size: 12px; color: var(--mute); }
.legend-dot { width: 8px; height: 8px; border-radius: var(--rounded-sm); flex-shrink: 0; }

.donut-wrap { position: relative; display: flex; align-items: center; justify-content: center; }
.donut-center { position: absolute; text-align: center; pointer-events: none; }
.donut-val { display: block; font-family: var(--font-mono); font-size: 20px; font-weight: 700; color: var(--ink); }
.donut-sub { font-family: var(--font-mono); font-size: 11px; color: var(--mute); }

.table-card { background: var(--canvas); border: 1px solid var(--hairline); border-radius: var(--rounded-sm); padding: var(--spacing-lg); }
.table-card h3 { font-family: var(--font-mono); font-size: 13px; font-weight: 500; color: var(--mute); margin: 0 0 var(--spacing-md); text-transform: uppercase; }

table { width: 100%; border-collapse: collapse; font-family: var(--font-mono); font-size: 13px; }
th { text-align: left; color: var(--ash); font-weight: 400; padding: 0 8px 8px 0; border-bottom: 1px solid var(--hairline); }
td { padding: 10px 8px 10px 0; border-bottom: 1px solid var(--hairline); color: var(--ink); vertical-align: middle; }
tr:last-child td { border-bottom: none; }
.th-agent { width: 18%; } .th-num { width: 9%; } .th-model { width: 16%; } .th-bar { width: 24%; } .th-cost { width: 9%; text-align: right; }
.td-num { color: var(--body); }
.td-model { color: var(--mute); font-size: 12px; }
.td-cost { text-align: right; }

.agent-chip { display: inline-flex; align-items: center; gap: 6px; }
.agent-dot { width: 8px; height: 8px; border-radius: 50%; flex-shrink: 0; }

.bar-cell { display: flex; align-items: center; gap: 8px; }
.bar-bg { flex: 1; height: 6px; background: var(--surface-soft); border-radius: 3px; overflow: hidden; }
.bar-fill { height: 100%; border-radius: 3px; transition: width 0.4s ease; }
.bar-pct { font-size: 11px; color: var(--mute); min-width: 28px; }

.cost-badge { font-size: 11px; color: var(--success); background: rgba(48, 209, 88, 0.12); border-radius: var(--rounded-sm); padding: 2px 8px; }
.empty { text-align: center; font-family: var(--font-mono); font-size: 14px; color: var(--mute); padding: var(--spacing-section) 0; }
</style>



