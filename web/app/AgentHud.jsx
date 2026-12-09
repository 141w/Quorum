import React, {useEffect, useRef} from 'react';
import {HStack, VStack} from '@astryxdesign/core/Layout';
import {Text} from '@astryxdesign/core/Text';
import {brandSrc} from './bridge';

const STATUS_COLOR = {
  busy: '#3ecf8e',
  waiting: '#e9a16d',
  done: '#3ecf8e',
  failed: '#ef4444',
  idle: 'rgba(255,255,255,0.16)',
};

/** 旧版 hudMetrics：rail 态放大到 52px，环 3.5px，logo 28px。 */
export function hudMetrics(rail) {
  return rail ? {size: 52, ring: 3.5, logo: 28} : {size: 40, ring: 3, logo: 22};
}

/** 旧版 drawHud：五态分段圆环，idle 只画底环。 */
function drawRing(canvas, status, threads, size, ring) {
  const dpr = window.devicePixelRatio || 1;
  const pad = 2;
  canvas.width = size * dpr;
  canvas.height = size * dpr;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.scale(dpr, dpr);
  const cx = size / 2;
  const cy = size / 2;
  const r = (size - ring) / 2 - pad;
  ctx.lineWidth = ring;
  ctx.lineCap = 'round';
  const light = document.documentElement.dataset.skin === 'daylight';
  ctx.strokeStyle = light ? 'rgba(28,28,28,0.12)' : 'rgba(255,255,255,0.12)';
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.stroke();
  if (status === 'idle' || !status) return;
  ctx.strokeStyle = STATUS_COLOR[status] || STATUS_COLOR.busy;
  const spans = status === 'busy' ? 1 : Math.min(4, Math.max(1, threads || 1));
  const gap = 0.16;
  for (let i = 0; i < spans; i += 1) {
    const start = -Math.PI / 2 + (i * Math.PI * 2) / spans + gap / 2;
    const end = -Math.PI / 2 + ((i + 1) * Math.PI * 2) / spans - gap / 2;
    ctx.beginPath();
    ctx.arc(cx, cy, r, start, end);
    ctx.stroke();
  }
}

/**
 * Agent HUD：canvas 状态环 + 品牌 logo。
 * HStack/VStack 负责居中；尺寸通过 props 传入，避免 inline style 与死 class。
 */
export default function AgentHud({agent, rail = false, label}) {
  const canvasRef = useRef(null);
  const metrics = hudMetrics(rail);
  const status = agent?.state || agent?.status || 'idle';
  const threads = agent?.open_threads || agent?.threads || 0;

  useEffect(() => {
    if (canvasRef.current) drawRing(canvasRef.current, status, threads, metrics.size, metrics.ring);
  }, [status, threads, metrics.size, metrics.ring]);

  return (
    <VStack
      width={metrics.size}
      height={metrics.size}
      hAlign="center"
      vAlign="center"
      data-hud={status}>
      <canvas ref={canvasRef} width={metrics.size} height={metrics.size} aria-hidden="true" />
      <HStack width={metrics.logo} height={metrics.logo} hAlign="center" vAlign="center">
        <img src={brandSrc(agent?.runtime || agent?.id)} alt={label || agent?.display_name || agent?.id} />
      </HStack>
      {status === 'waiting' ? <Text type="label" color="accent" aria-hidden="true">●</Text> : null}
    </VStack>
  );
}
