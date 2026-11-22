/**
 * HUD 渲染层 · 移植入口
 *
 * 用参考项目的**真实纯函数**，不重写公式：
 *   geometry.ts     stripMetrics()   → 尺寸/gap/padding/radius/centers
 *   usage-meter/arcs.ts  usageArcs() / arcPath() / simpleRingSpec() → 环几何
 *   usage-meter/mark-windows.ts markTrack()  → track 色
 *   tokens.ts       hudPalette() / levelFill() / levelText() / alertFill()
 *   model.ts        statusColor() / meterLabel()
 *
 * 只有 JSX 组件（UsageRing/MarkRing/MarkBars/UsageBars）没移植——那是 React 组件，
 * 这里按 UsageRing.tsx 的两层画法用 DOM+SVG 等价重写（注释标了对应行）。
 */
import { stripMetrics, type StripMetrics } from './geometry';
import { usageArcs, arcPath, isWholeRing, simpleRingSpec } from './usage-meter/arcs';
import { markTrack } from './usage-meter/mark-windows';
import { hudPalette, levelFill, levelText, alertFill, idleText, type Ground } from './tokens';
import { statusColor, defaultHUDConfig, type HUDConfig, type HUDVendor } from './model';

export { stripMetrics, usageArcs, arcPath, isWholeRing, simpleRingSpec, markTrack, hudPalette, levelFill, levelText, alertFill, idleText, statusColor, defaultHUDConfig };
export type { StripMetrics, Ground, HUDConfig, HUDVendor };

/** UsageRing.tsx:45-96 的两层画法，改用 DOM/SVG。 */
export function drawRing(
  svg: SVGSVGElement,
  style: 'rings' | 'segments',
  items: { percent: number; color: string }[],
  size: number,
  ringWidth: number,
  light: boolean,
) {
  const spec = simpleRingSpec(size, ringWidth);
  const track = markTrack(light);
  const arcs = usageArcs(style, items.length, spec);
  const center = spec.size / 2;
  svg.setAttribute('viewBox', `0 0 ${spec.size} ${spec.size}`);
  svg.setAttribute('width', String(spec.size));
  svg.setAttribute('height', String(spec.size));
  while (svg.firstChild) svg.removeChild(svg.firstChild);
  arcs.forEach((arc, i) => {
    const whole = isWholeRing(arc);
    const item = items[i];
    const fill = arc.start + ((arc.end - arc.start) * item.percent) / 100;
    const t = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    t.setAttribute('d', arcPath(center, arc, arc.start, arc.end));
    t.setAttribute('fill', 'none');
    t.setAttribute('stroke', track);
    t.setAttribute('stroke-width', String(arc.width));
    t.setAttribute('stroke-linecap', whole ? 'butt' : 'round');
    svg.appendChild(t);
    if (item.percent > 0.3) {
      const f = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      f.setAttribute('d', arcPath(center, arc, arc.start, fill));
      f.setAttribute('fill', 'none');
      f.setAttribute('stroke', item.color);
      f.setAttribute('stroke-width', String(arc.width));
      f.setAttribute('stroke-linecap', 'round');
      svg.appendChild(f);
    }
  });
}
