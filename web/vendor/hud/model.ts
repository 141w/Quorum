/**
 * model.ts 最小版（移植自 refs/agent-hud-open/src/packages/hud/src/model.ts）。
 *
 * 原文件还带着 resting-agents / recent-usage / balance-rows / held-reading /
 * @agent-hud/protocol 一整套快照投影——Simple 侧边栏用不到，这里只保留
 * geometry.ts 与 usage-meter/* 实际引用的部分：HUDConfig、HUDVendor、
 * HUD_METRICS、meterLabel、statusColor。取值逐值对齐原文件。
 */
// 原文件 import hudDefaults from '@agent-hud/protocol/hud-defaults.json'。
// 浏览器 ESM 的 JSON import 需要 import attribute，兼容性差；这里内联
// （值逐条抄自该 JSON，Simple 侧边栏只用得到的字段）。
const hudDefaults = {
  mode: 'notch', glowStyle: 'blur', glowEffect: 'breathe', edge: 'top',
  offset: 0.5, monitorIndex: 0, hidden: false, hidesMessages: false,
  hidesRequests: false, hidesFlights: false, breathSeconds: 3,
  idleBreathSeconds: 7, breathAmplitude: 0.6, glowRange: 14, glowBlur: 8,
  glowBrightness: 0.9, glowOutwardOnly: true, glowGridPitch: 10,
  glowGridCore: 0, glowGridFade: 5, glowGridDensity: 1, simpleSize: 22,
  simpleGapScale: 0.45, ringWidth: 1.5, simpleStyle: 'segments',
  showsNumbers: true, separatesAgents: false, appearance: 'dark',
  solidTransparency: 0, hoverDelayMs: 400, collapseDelayMs: 200,
  messageFadeSeconds: 5, requiresOptionToOpen: false,
  openImmediatelyAtTop: false, sessionList: true, quotaDetails: true,
  resetCountdown: true, tokenUsage: true, botLogos: true, panelWidth: 540,
  layoutDensity: 'normal', panelSections: ['blocks','tokens','sessions','quotaHistory','planValue'],
  panelOrder: [], hasNotch: false, notchWidth: 200, notchHeight: 24, animations: true,
};

import { HUD_METRICS } from './hud-metrics';
import type { UsageStyle } from './usage-meter/arcs';
import type { GlowEffect, GlowStyle } from './HUDGlow';

export type HUDMode = 'notch' | 'simple';
export type HUDEdge = 'top' | 'right' | 'bottom' | 'left';

export interface HUDConfig {
  panelLayout: Record<string, unknown>;
  mode: HUDMode;
  glowStyle: GlowStyle;
  glowEffect: GlowEffect;
  breathSeconds: number;
  idleBreathSeconds: number;
  breathAmplitude: number;
  glowRange: number;
  glowBlur: number;
  glowBrightness: number;
  glowOutwardOnly: boolean;
  glowGridPitch: number;
  glowGridCore: number;
  glowGridFade: number;
  glowGridDensity: number;
  edge: HUDEdge;
  offset: number;
  monitorIndex: number;
  hidden: boolean;
  hidesMessages: boolean;
  hidesRequests: boolean;
  hidesFlights: boolean;
  simpleSize: number;
  simpleGapScale: number;
  ringWidth: number;
  simpleStyle: UsageStyle;
  showsNumbers: boolean;
  separatesAgents: boolean;
  appearance: 'dark' | 'light' | 'system';
  solidTransparency: number;
  hoverDelayMs: number;
  collapseDelayMs: number;
  messageFadeSeconds: number;
  requiresOptionToOpen: boolean;
  openImmediatelyAtTop: boolean;
  sessionList: boolean;
  quotaDetails: boolean;
  resetCountdown: boolean;
  tokenUsage: boolean;
  botLogos: boolean;
  panelWidth: number;
  layoutDensity: 'comfortable' | 'normal' | 'compact';
  panelSections: string[];
  panelOrder: string[];
  hasNotch: boolean;
  notchWidth: number;
  notchHeight: number;
  animations: boolean;
}

export const defaultHUDConfig: HUDConfig = hudDefaults as HUDConfig;
export { HUD_METRICS };

export interface HUDVendor {
  key: string;
  name: string;
  used: number | null;
  heldUsed: number | null;
  level: 'normal' | 'warning' | 'critical' | 'stale';
  working: number;
  waiting: number;
  balance: string | null;
  usage: string | null;
  quotas: unknown[];
  sessions: unknown[];
}

/** model.ts:210-215 —— 无窗口时显示余额，再退化为最近 24 小时。 */
export function meterLabel(vendor: HUDVendor): string {
  const used = vendor.used ?? vendor.heldUsed;
  return used == null ? (vendor.balance ?? vendor.usage ?? '--') : Math.round(used) + '%';
}

/** model.ts:217-225 —— statusColor，逐值保留。 */
export function statusColor(level: HUDVendor['level']): string {
  return level === 'critical'
    ? '#ff453a'
    : level === 'warning'
      ? '#ffd23f'
      : level === 'normal'
        ? '#3ddc84'
        : '#8e8e93';
}
