import {defineTheme} from '@astryxdesign/core/theme';
import {neutralTheme} from '@astryxdesign/theme-neutral/built';
import {chatComponents} from './chat-theme';
import {settingsComponents} from './settings-theme';
import {onboardingComponents} from './onboarding-theme';
import {marketComponents} from './market-theme';
import {nativeComponents} from './native-theme';
import {appComponents} from './app-theme';

function mergeComponents(base, ...extras) {
  const out = {...base};
  for (const extra of extras) for (const [key, value] of Object.entries(extra)) out[key] = {...(out[key] || {}), ...value};
  return out;
}

/**
 * Quorum 像素基线主题。
 * 值来自 817c210 原始界面在 Electron 中的 computed style：
 * styles.css 会覆盖 omb.css 的 --panel/--ink-secondary/--accent 等 token，
 * 因此这里映射的是最终有效值，而不是 omb.css 的初值。
 */
export const quorumTheme = defineTheme({
  extends: neutralTheme,
  name: 'quorum',
  typography: {
    scale: {base: 13, ratio: 1.18},
    body: {family: '-apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif'},
    heading: {family: '-apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif'},
    code: {family: '"Geist Mono Variable", "SF Mono", Menlo, Consolas, monospace'},
  },
  radius: {base: 8, multiplier: 1},
  motion: {fast: 160, medium: 240, ratio: 0.8, character: 'standard'},
  tokens: {
    '--color-background-body': ['#fcfcfc', '#121212'],
    '--color-background-surface': ['rgba(127,127,127,0.06)', 'rgba(127,127,127,0.06)'],
    '--color-background-card': ['#efefef', '#1f1f1f'],
    '--color-background-muted': ['#e9e9e9', '#1b1b1b'],
    '--color-background-popover': ['#e4e4e4', '#202020'],
    '--color-border': ['rgba(127,127,127,0.20)', 'rgba(127,127,127,0.20)'],
    '--color-border-emphasized': ['rgba(28,28,28,0.12)', 'rgba(245,245,245,0.16)'],
    '--color-text-primary': ['#1c1c1c', '#f5f5f5'],
    '--color-text-secondary': ['rgba(0,0,0,0.68)', 'rgba(255,255,255,0.68)'],
    '--color-text-disabled': ['rgba(0,0,0,0.48)', 'rgba(255,255,255,0.48)'],
    '--color-accent': ['#3b82f6', '#3b82f6'],
    '--color-text-accent': ['#3b82f6', '#3b82f6'],
    '--color-icon-accent': ['#3b82f6', '#3b82f6'],
    '--color-on-accent': ['#ffffff', '#ffffff'],
    '--color-success': ['#2ea043', '#2ea043'],
    '--color-warning': ['#d19a27', '#d19a27'],
    '--color-error': ['#cd2834', '#cd2834'],
  },
  localTokens: {
    '--quorum-edge': ['#1c1c1c1f', 'rgba(245,245,245,0.08)'],
    '--quorum-raised': ['#e4e4e4', '#202020'],
    '--quorum-md-code-size': ['.93em', '.92em'],
    '--quorum-md-code-line': ['1.43', 'normal'],
    '--quorum-md-code-padding': ['1px 4px', '1px 5px'],
    '--quorum-md-code-bg': ['rgba(0,0,0,.04)', 'color-mix(in srgb, var(--color-text-primary) 8%, transparent)'],
    '--quorum-composer': ['#ffffff', '#1f1f1f'],
    '--quorum-panel-hover': ['rgba(127,127,127,0.10)', 'rgba(127,127,127,0.10)'],
    '--quorum-raised-hover': ['#d8d8d8', '#2c2c2c'],
    '--quorum-sidebar-bg': [
      'color-mix(in srgb, rgba(127,127,127,0.06) 22%, transparent)',
      'color-mix(in srgb, rgba(127,127,127,0.06) 72%, transparent)',
    ],
    '--quorum-app-base': ['transparent', 'color-mix(in srgb, #121212 85%, transparent)'],
    '--quorum-glow-accent': [
      'color-mix(in srgb, #3b82f6 14%, transparent)',
      'color-mix(in srgb, #3b82f6 20%, transparent)',
    ],
    '--quorum-glow-success': [
      'color-mix(in srgb, #2ea043 9%, transparent)',
      'color-mix(in srgb, #2ea043 12%, transparent)',
    ],
  },
  components: mergeComponents({
    card: {
      'variant:sidebar': {
        backgroundColor: 'var(--quorum-sidebar-bg)',
        backdropFilter: 'blur(48px) saturate(220%)',
        border: '0',
        borderInlineEnd: '0.5px solid var(--quorum-edge)',
        borderRadius: '0',
        boxShadow: 'none',
        padding: '0',
        height: '100%',
        display: 'flex',
        flexDirection: 'column',
        overflow: 'hidden',
        flexShrink: 0,
        position: 'relative',
        zIndex: 1,
        fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif',
        fontSize: '13px',
        fontWeight: 415,
        lineHeight: '19.5px',
      },
      'variant:search-icon': {position: 'absolute', left: '22px', top: '54px', width: '12px', height: '12px', zIndex: 1, padding: '0', border: '0', borderRadius: '0', boxShadow: 'none', backgroundColor: 'transparent', display: 'flex'},
      'variant:app-backdrop': {
        position: 'absolute',
        inset: '0',
        zIndex: 0,
        pointerEvents: 'none',
        borderRadius: '0',
        boxShadow: 'none',
        padding: '0',
        border: '0',
        backgroundColor: 'var(--quorum-app-base)',
        backgroundImage: 'radial-gradient(85% 60% at 0% 0%, var(--quorum-glow-accent), transparent 72%), radial-gradient(65% 50% at 0% 100%, var(--quorum-glow-success), transparent 70%)',
      },
      'variant:row-rail': {backgroundColor: 'transparent', borderRadius: '12px', padding: '8px 0', '--astryx-card-padding-inline': '0px 0px', '--astryx-card-padding-inline-start': '0px', '--astryx-card-padding-inline-end': '0px', '--astryx-card-padding-block-start': '8px', '--astryx-card-padding-block-end': '8px', height: '64px', minHeight: '64px', boxShadow: 'none', width: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer', textAlign: 'left', letterSpacing: 'normal', color: 'light-dark(#1c1c1c, #ffffff)', borderStyle: 'none', appearance: 'button', overflow: 'visible', minWidth: 'auto'},
      // rail 选中态不再铺 64×64 的深色方块；选中感交给头像状态环，避免在深色侧栏上形成黑块。
      'variant:row-rail-selected': {backgroundColor: 'transparent', borderRadius: '12px', padding: '8px 0', '--astryx-card-padding-inline': '0px 0px', '--astryx-card-padding-inline-start': '0px', '--astryx-card-padding-inline-end': '0px', '--astryx-card-padding-block-start': '8px', '--astryx-card-padding-block-end': '8px', height: '64px', minHeight: '64px', boxShadow: 'none', width: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer', textAlign: 'left', letterSpacing: 'normal', color: 'light-dark(#1c1c1c, #ffffff)', borderStyle: 'none', appearance: 'button', overflow: 'visible', minWidth: 'auto'},
      'variant:resize-handle': {position: 'absolute', right: '0', top: '0', width: '5px', height: '100%', cursor: 'col-resize', zIndex: 5, padding: '0', border: '0', borderRadius: '0', boxShadow: 'none', backgroundColor: 'transparent'},
      'variant:row-inner': {display: 'flex', alignItems: 'center', gap: '0', flex: '1 1 auto', minWidth: '0', backgroundColor: 'transparent', border: '0', borderRadius: '0', padding: '0', '--astryx-card-padding-inline': '0px 0px', '--astryx-card-padding-inline-start': '0px', '--astryx-card-padding-inline-end': '0px', '--astryx-card-padding-block-start': '0px', '--astryx-card-padding-block-end': '0px'},
      'variant:row-meta': {display: 'flex', alignItems: 'center', gap: '6px', flex: 'none', fontVariantNumeric: 'tabular-nums', backgroundColor: 'transparent', border: '0', borderRadius: '0', padding: '0', '--astryx-card-padding-inline': '0px 0px', '--astryx-card-padding-inline-start': '0px', '--astryx-card-padding-inline-end': '0px', '--astryx-card-padding-block-start': '0px', '--astryx-card-padding-block-end': '0px'},
      'variant:row-text': {display: 'flex', flexDirection: 'column', minWidth: '0', backgroundColor: 'transparent', border: '0', borderRadius: '0', padding: '0', '--astryx-card-padding-inline': '0px 0px', '--astryx-card-padding-inline-start': '0px', '--astryx-card-padding-inline-end': '0px', '--astryx-card-padding-block-start': '0px', '--astryx-card-padding-block-end': '0px'},
      'variant:row-content': {backgroundColor: 'transparent', border: '0', borderRadius: '0', boxShadow: 'none', padding: '0', marginInlineEnd: '10px', display: 'block', flex: '1 1 auto', minWidth: '0', '--astryx-card-padding-inline': '0px 0px', '--astryx-card-padding-inline-start': '0px', '--astryx-card-padding-inline-end': '0px', '--astryx-card-padding-block-start': '0px', '--astryx-card-padding-block-end': '0px'},
      'variant:row': {
        backgroundColor: 'transparent',
        borderRadius: '12px',
        padding: '8px',
        '--astryx-card-padding-inline': '8px 8px',
        '--astryx-card-padding-inline-start': '8px',
        '--astryx-card-padding-inline-end': '8px',
        '--astryx-card-padding-block-start': '8px',
        '--astryx-card-padding-block-end': '8px',
        minHeight: '54px',
        boxShadow: 'none',
        width: '100%',
        display: 'flex',
        alignItems: 'center',
        gap: '10px',
        cursor: 'pointer',
        textAlign: 'left',
      },
      'variant:row-selected': {
        backgroundColor: 'var(--quorum-raised)',
        borderRadius: '12px',
        padding: '8px',
        '--astryx-card-padding-inline': '8px 8px',
        '--astryx-card-padding-inline-start': '8px',
        '--astryx-card-padding-inline-end': '8px',
        '--astryx-card-padding-block-start': '8px',
        '--astryx-card-padding-block-end': '8px',
        minHeight: '54px',
        boxShadow: 'none',
        width: '100%',
        display: 'flex',
        alignItems: 'center',
        gap: '10px',
        cursor: 'pointer',
        textAlign: 'left',
      },
      'variant:foot-dot': {backgroundColor: 'transparent', border: '0', borderRadius: '0', boxShadow: 'none', padding: '0', marginInlineEnd: '0', '--astryx-card-padding-inline': '0px 0px', '--astryx-card-padding-inline-start': '0px', '--astryx-card-padding-inline-end': '0px', '--astryx-card-padding-block-start': '0px', '--astryx-card-padding-block-end': '0px', display: 'flex', flex: 'none'},
      'variant:sidebar-footer': {backgroundColor: 'transparent', border: '0', borderTop: '0.5px solid var(--quorum-edge)', borderRadius: '0', boxShadow: 'none', padding: '8px', '--astryx-card-padding-inline': '8px 8px', '--astryx-card-padding-inline-start': '8px', '--astryx-card-padding-inline-end': '8px', '--astryx-card-padding-block-start': '8px', '--astryx-card-padding-block-end': '8px', width: '100%', display: 'flex', flexDirection: 'column', gap: '0'},
      'variant:footrow-inner': {display: 'flex', alignItems: 'center', gap: '10px', width: '100%', backgroundColor: 'transparent', border: '0', borderRadius: '0', padding: '0', '--astryx-card-padding-inline': '0px 0px', '--astryx-card-padding-inline-start': '0px', '--astryx-card-padding-inline-end': '0px', '--astryx-card-padding-block-start': '0px', '--astryx-card-padding-block-end': '0px'},
      'variant:footrow-badge': {display: 'inline-flex', alignItems: 'center', justifyContent: 'center', minWidth: '18px', height: '18px', padding: '0 5px', borderRadius: '9999px', backgroundColor: 'var(--color-accent)', color: 'var(--color-on-accent)', fontSize: '11px', lineHeight: '1', border: '0', boxShadow: 'none', flex: 'none'},
      'variant:notification-panel': {width: '100%', backgroundColor: 'transparent', border: '0', boxShadow: 'none', padding: '0', '--astryx-card-padding-inline': '0 0', '--astryx-card-padding-block-start': '0', '--astryx-card-padding-block-end': '0'},
      'variant:notification-head': {display: 'flex', alignItems: 'center', gap: '8px', width: '100%', padding: '10px 12px', borderBottom: '0.5px solid var(--color-border)', backgroundColor: 'transparent', borderRadius: '0', boxShadow: 'none', '--astryx-card-padding-inline': '12px 12px', '--astryx-card-padding-block-start': '10px', '--astryx-card-padding-block-end': '10px'},
      'variant:notification-clear': {display: 'inline-flex', alignItems: 'center', justifyContent: 'center', borderRadius: '999px', padding: '2px 8px', border: '0.5px solid var(--color-border)', backgroundColor: 'transparent', cursor: 'pointer', minHeight: '0', height: 'auto', '--astryx-card-padding-inline': '8px 8px', '--astryx-card-padding-block-start': '2px', '--astryx-card-padding-block-end': '2px'},
      'variant:notification-empty': {display: 'flex', alignItems: 'center', justifyContent: 'center', minHeight: '72px', padding: '16px', backgroundColor: 'transparent', border: '0', boxShadow: 'none'},
      'variant:footrow': {
        backgroundColor: 'transparent',
        borderRadius: '12px',
        padding: '8px',
        '--astryx-card-padding-inline': '8px 8px',
        '--astryx-card-padding-inline-start': '8px',
        '--astryx-card-padding-inline-end': '8px',
        '--astryx-card-padding-block-start': '8px',
        '--astryx-card-padding-block-end': '8px',
        height: '40px',
        boxShadow: 'none',
        width: '100%',
        display: 'flex',
        alignItems: 'center',
        gap: '10px',
        cursor: 'pointer',
      },
    },
    text: {
      'color:row-primary': {color: 'light-dark(#000000, #ffffff)'},
      'color:success': {color: 'var(--color-success)', letterSpacing: 'normal'},
      'color:warning': {color: 'var(--color-warning)'},
      'color:error': {color: 'var(--color-error)', letterSpacing: 'normal'},
      'type:row-title': {display: 'block', fontSize: '14px', fontWeight: 500, lineHeight: '20px', letterSpacing: 'normal', color: 'light-dark(#000000, #ffffff)'},
      'type:row-sub': {display: 'block', fontSize: '13px', fontWeight: 400, lineHeight: '18.5718px', color: 'var(--color-text-secondary)', marginTop: '2px', letterSpacing: 'normal'},
      'type:group-label': {fontSize: '12px', fontWeight: 400, lineHeight: '17.1432px', color: 'var(--color-text-secondary)', padding: '12px 8px 4px'},
      'type:foot-label': {fontSize: '14px', fontWeight: 400, lineHeight: '20px', letterSpacing: 'normal', color: 'light-dark(#000000, #ffffff)'},
      'type:row-age': {flex: 'none', whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums', fontSize: '12px', fontWeight: 500, lineHeight: '17.1432px', color: 'var(--color-text-disabled)', letterSpacing: 'normal'},
      'type:row-state': {flex: 'none', whiteSpace: 'nowrap', display: 'block', alignItems: 'center', fontSize: '11px', fontWeight: 600, lineHeight: '15.7146px', padding: '1px 6px', borderRadius: '6px', backgroundColor: 'color-mix(in srgb, var(--color-text-primary) 7%, transparent)', color: 'var(--color-text-secondary)', letterSpacing: 'normal'},
      'type:row-state-busy': {flex: 'none', whiteSpace: 'nowrap', display: 'block', alignItems: 'center', fontSize: '11px', fontWeight: 600, lineHeight: '15.7146px', padding: '1px 6px', borderRadius: '6px', backgroundColor: 'color-mix(in srgb, var(--color-success) 12%, transparent)', color: 'var(--color-success)', letterSpacing: 'normal'},
      'type:row-state-done': {flex: 'none', whiteSpace: 'nowrap', display: 'block', alignItems: 'center', fontSize: '11px', fontWeight: 600, lineHeight: '15.7146px', padding: '1px 6px', borderRadius: '6px', backgroundColor: 'color-mix(in srgb, var(--color-success) 8%, transparent)', color: 'var(--color-success)', letterSpacing: 'normal'},
      'type:row-state-failed': {flex: 'none', whiteSpace: 'nowrap', display: 'block', alignItems: 'center', fontSize: '11px', fontWeight: 600, lineHeight: '15.7146px', padding: '1px 6px', borderRadius: '6px', backgroundColor: 'color-mix(in srgb, var(--color-error) 12%, transparent)', color: 'var(--color-error)', letterSpacing: 'normal'},
      'type:row-state-idle': {flex: 'none', whiteSpace: 'nowrap', display: 'block', alignItems: 'center', fontSize: '11px', fontWeight: 600, lineHeight: '15.7146px', padding: '1px 6px', borderRadius: '6px', backgroundColor: 'color-mix(in srgb, var(--color-text-primary) 7%, transparent)', color: 'var(--color-text-disabled)', letterSpacing: 'normal'},
      'type:row-badge': {display: 'inline-flex', alignItems: 'center', fontSize: '11px', fontWeight: 600, lineHeight: '19.5px', padding: '1px 6px', borderRadius: '6px', marginTop: '4px', width: 'fit-content', color: 'var(--color-warning)', letterSpacing: 'normal', backgroundColor: 'color-mix(in srgb, var(--color-warning) 14%, transparent)'},
    },
    icon: {
      'color:secondary': {color: 'var(--color-text-secondary)'},
      'color:tertiary': {color: 'var(--color-text-disabled)'},
    },
    'status-dot': {
      base: {width: '8px', height: '8px', padding: '0', border: '0'},
      'variant:success': {backgroundColor: '#2ea043', color: '#2ea043'},
    },
    'stack-item': {
      base: {position: 'relative', zIndex: 1},
    },
    'text-input': {
      'size:sm': {marginInline: '12px', marginBlockEnd: '8px', height: '32px', minHeight: '32px', borderRadius: '9999px', backgroundColor: 'var(--color-background-muted)', border: '0', padding: '0 10px 0 30px'},
    },
  }, chatComponents, settingsComponents, onboardingComponents, marketComponents, nativeComponents, appComponents),
});
