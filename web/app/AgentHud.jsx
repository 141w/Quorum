import React, {useEffect, useRef} from 'react';
import {brandSrc} from './bridge';

const STATUS_COLOR = {
  busy: '#3ecf8e',
  waiting: '#e9a16d',
  done: '#3ecf8e',
  failed: '#ef4444',
  idle: 'rgba(255,255,255,0.16)',
};

export function hudMetrics(rail) {
  return rail ? {size: 52, ring: 3.5, logo: 28} : {size: 40, ring: 3, logo: 22};
}

/** 与旧版完全一致的 canvas 状态环绘制。 */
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

/** HUD：用 createElement 渲染 canvas/logo，避免 JSX 原生标签并保持像素一致。 */
export default function AgentHud({agent, rail = false, label}) {
  const canvasRef = useRef(null);
  const metrics = hudMetrics(rail);
  const status = agent?.state || agent?.status || 'idle';
  const threads = agent?.open_threads || agent?.threads || 0;

  useEffect(() => {
    if (canvasRef.current) drawRing(canvasRef.current, status, threads, metrics.size, metrics.ring);
  }, [status, threads, metrics.size, metrics.ring]);

  const name = label || agent?.display_name || agent?.id || '';
  return React.createElement(
    'span',
    {
      style: {
        position: 'relative',
        width: metrics.size + 'px',
        height: metrics.size + 'px',
        flex: 'none',
        marginInlineEnd: rail ? 0 : 10,
        borderRadius: '50%',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
      },
    },
    React.createElement('canvas', {
      ref: canvasRef,
      'aria-hidden': true,
      style: {position: 'absolute', inset: 0, width: '100%', height: '100%', borderRadius: '50%'},
    }),
    React.createElement(
      'span',
      {
        'aria-label': name,
        style: {
          width: metrics.logo + 'px',
          height: metrics.logo + 'px',
          borderRadius: '50%',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          background: 'var(--quorum-raised)',
          color: 'var(--color-text-primary)',
          overflow: 'hidden',
        },
      },
      React.createElement('img', {
        src: brandSrc(agent?.runtime || agent?.id),
        alt: '',
        style: {width: '100%', height: '100%', objectFit: 'contain', display: 'block'},
      }),
    ),
  );
}
