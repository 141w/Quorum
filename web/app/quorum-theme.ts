import {defineTheme} from '@astryxdesign/core/theme';
import {neutralTheme} from '@astryxdesign/theme-neutral/built';

/**
 * Quorum 主题：把原 styles.css / omb.css 的调色板与排版映射到 Astryx token。
 * 图表/画布等非 CSS 场景可经 useTheme().dataVars 读取同一组变量。
 * light/dark 元组顺序：[light, dark]。
 */
export const quorumTheme = defineTheme({
  extends: neutralTheme,
  name: 'quorum',
  typography: {
    scale: {base: 13, ratio: 1.18},
    body: {family: 'Geist Variable', fallbacks: '-apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif'},
    heading: {family: 'Geist Variable', fallbacks: '-apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif'},
    code: {family: 'Geist Mono Variable', fallbacks: '"SF Mono", Menlo, Consolas, monospace'},
  },
  radius: {base: 8, multiplier: 1},
  motion: {fast: 160, medium: 240, ratio: 0.8, character: 'standard'},
  tokens: {
    '--color-background-body': ['#fcfcfc', '#121212'],
    '--color-background-surface': ['#f5f5f5', '#0e0e0e'],
    '--color-background-card': ['#efefef', '#1f1f1f'],
    '--color-background-muted': ['#e9e9e9', '#1b1b1b'],
    '--color-background-popover': ['#ffffff', '#202020'],
    '--color-border': ['#d9d9d9', '#383838'],
    '--color-border-emphasized': ['#b8b8b8', '#4a4a4a'],
    '--color-text-primary': ['#1c1c1c', '#f5f5f5'],
    '--color-text-secondary': ['#5c5c5c', '#a8a8a8'],
    '--color-text-disabled': ['#8a8a8a', '#6b6b6b'],
    '--color-accent': ['#126fd4', '#1084fe'],
    '--color-text-accent': ['#0b69cc', '#7fc0ff'],
    '--color-icon-accent': ['#0b69cc', '#7fc0ff'],
    '--color-on-accent': ['#ffffff', '#04121f'],
    '--color-success': ['#007a44', '#38d591'],
    '--color-warning': ['#9c5b00', '#ff9800'],
    '--color-error': ['#cd2834', '#ff5667'],
  },
  components: {
    card: {
      'variant:sidebar': {
        backgroundColor: 'color-mix(in srgb, var(--color-background-surface) 22%, transparent)',
        backdropFilter: 'blur(48px) saturate(220%)',
        border: '0',
        borderInlineEnd: '0.5px solid var(--color-border)',
        borderRadius: '0',
        boxShadow: 'none',
        padding: '0',
        height: '100%',
        display: 'flex',
        flexDirection: 'column',
        overflow: 'hidden',
      },
      'variant:row': {backgroundColor: 'transparent', borderRadius: '12px', padding: '8px', minHeight: '54px', boxShadow: 'none', width: '100%'},
      'variant:row-selected': {backgroundColor: 'var(--color-background-card)', borderRadius: '12px', padding: '8px', minHeight: '54px', boxShadow: 'none', width: '100%'},
      'variant:footrow': {backgroundColor: 'transparent', borderRadius: '12px', padding: '8px', height: '40px', boxShadow: 'none', width: '100%'},
    },
    'text-input': {
      'size:sm': {marginInline: '12px', marginBlockEnd: '8px', minHeight: '32px', borderRadius: '9999px', backgroundColor: 'var(--color-background-muted)'},
    },
  },
});
