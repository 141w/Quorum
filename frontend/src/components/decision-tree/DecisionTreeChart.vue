<script setup lang="ts">
import { ref, watch, onMounted, onUnmounted, computed } from 'vue'
import VChart from 'vue-echarts'
import { use } from 'echarts/core'
import { CanvasRenderer } from 'echarts/renderers'
import { TreeChart } from 'echarts/charts'
import { TitleComponent, TooltipComponent } from 'echarts/components'
import { sessionsApi } from '@/api/sessions'

use([CanvasRenderer, TreeChart, TitleComponent, TooltipComponent])

const props = defineProps<{
  sessionUuid: string
}>()

const treeData = ref<any[]>([])
const isLoading = ref(false)
const isMounted = ref(false)
const selectedNode = ref<any>(null)

const emit = defineEmits<{
  'node-click': [nodeData: any]
}>()

const option = computed(() => {
  const cs = getComputedStyle(document.documentElement)
  const ink = cs.getPropertyValue('--ink').trim() || '#201d1d'
  const body = cs.getPropertyValue('--body').trim() || '#424245'
  const hairline = cs.getPropertyValue('--hairline').trim() || 'rgba(15,0,0,0.12)'

  return {
    tooltip: {
      trigger: 'item' as const,
      formatter: (params: any) => {
        const d = params.data
        return `<b>${d.title}</b><br/>confidence: ${d.confidence}%<br/>status: ${d.status}`
      },
    },
    series: [
      {
        type: 'tree' as const,
        data: treeData.value,
        top: '10%',
        left: '10%',
        bottom: '10%',
        right: '10%',
        symbolSize: 8,
        orient: 'TB' as const,
        expandAndCollapse: true,
        initialTreeDepth: -1,
        label: {
          position: 'top' as const,
          verticalAlign: 'middle' as const,
          align: 'center' as const,
          fontSize: 10,
          fontFamily: 'JetBrains Mono, monospace',
          color: body,
          formatter: (params: any) => {
            const d = params.data
            return `${d.title}\n${d.confidence}%`
          },
        },
        leaves: {
          label: {
            position: 'bottom' as const,
            verticalAlign: 'middle' as const,
            align: 'center' as const,
          },
        },
        itemStyle: {
          color: ink,
          borderColor: ink,
        },
        lineStyle: {
          color: hairline,
          width: 1,
        },
      },
    ],
  }
})

async function loadDecisions() {
  if (!props.sessionUuid) return
  isLoading.value = true
  try {
    const nodes = await sessionsApi.getDecisions(props.sessionUuid)
    if (isMounted.value) {
      treeData.value = buildTree(nodes as unknown as any[])
    }
  } catch {
    if (isMounted.value) {
      treeData.value = []
    }
  } finally {
    if (isMounted.value) {
      isLoading.value = false
    }
  }
}

const statusColors: Record<string, string> = {
  active: '#4F6BFF',
  approved: '#10B981',
  rejected: '#EF4444',
  modified: '#F59E0B',
  pending: '#6B7280',
}

function buildTree(nodes: any[]): any[] {
  if (!nodes || nodes.length === 0) return []

  const nodeMap = new Map<string, any>()
  const roots: any[] = []

  nodes.forEach((n) => {
    nodeMap.set(n.node_id, {
      name: n.node_id,
      title: n.title || n.node_id,
      confidence: Math.round(n.confidence),
      status: n.status,
      children: [],
      itemStyle: { color: statusColors[n.status] || '#6B7280' },
    })
  })

  nodes.forEach((n) => {
    const node = nodeMap.get(n.node_id)
    if (n.parent_node_id && nodeMap.has(n.parent_node_id)) {
      nodeMap.get(n.parent_node_id)!.children.push(node)
    } else {
      roots.push(node)
    }
  })

  return roots.length > 0 ? roots : [{ name: 'root', title: 'no decisions yet', confidence: 50, status: 'pending', children: [] }]
}

function onChartClick(params: any) {
  if (params.data && params.data.name) {
    selectedNode.value = params.data
    emit('node-click', params.data)
  }
}

watch(() => props.sessionUuid, () => {
  loadDecisions()
})

// Reload when theme changes to pick up new CSS variable colors
let _themeObserver: MutationObserver | null = null
onMounted(() => {
  isMounted.value = true
  loadDecisions()
  _themeObserver = new MutationObserver(() => loadDecisions())
  _themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] })
})

onUnmounted(() => {
  isMounted.value = false
  _themeObserver?.disconnect()
})
</script>

<template>
  <div class="decision-tree">
    <div v-if="isLoading" class="tree-loading">loading...</div>
    <v-chart v-else :option="option" class="tree-chart" @click="onChartClick" />
  </div>
</template>

<style scoped>
.decision-tree {
  width: 100%;
  height: 100%;
  min-height: 300px;
}

.tree-loading {
  display: flex;
  align-items: center;
  justify-content: center;
  height: 200px;
  color: var(--mute);
  font-family: var(--font-mono);
  font-size: 14px;
}

.tree-chart {
  width: 100%;
  height: 100%;
  min-height: 300px;
}
</style>
