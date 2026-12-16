export const AGENT_STATE_META = {
  busy: ['进行中', 'success'],
  waiting: ['等你', 'warning'],
  done: ['完成', 'success'],
  failed: ['失败', 'error'],
  idle: ['空闲', 'muted'],
};

/** 只映射 state 本身；waiting_on_you 是独立提醒，由调用方渲染成 badge。 */
export function stateMeta(agent) {
  return (agent && AGENT_STATE_META[agent.state]) || AGENT_STATE_META.idle;
}

export function needsYouBadge(agent) {
  return Boolean(agent && agent.waiting_on_you);
}

export function ageLabel(seconds) {
  const s = Number(seconds);
  if (!Number.isFinite(s)) return '';
  if (s < 60) return s + ' 秒前';
  if (s < 3600) return Math.floor(s / 60) + ' 分钟前';
  if (s < 86400) return Math.floor(s / 3600) + ' 小时前';
  return Math.floor(s / 86400) + ' 天前';
}
