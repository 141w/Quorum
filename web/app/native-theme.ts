function padding(top, right, bottom, left = right) {
  return {
    padding: top + 'px ' + right + 'px ' + bottom + 'px ' + left + 'px',
    paddingInline: left + 'px ' + right + 'px',
    paddingBlock: top + 'px ' + bottom + 'px',
    '--astryx-card-padding-inline': left + 'px ' + right + 'px',
    '--astryx-card-padding-inline-start': left + 'px',
    '--astryx-card-padding-inline-end': right + 'px',
    '--astryx-card-padding-block-start': top + 'px',
    '--astryx-card-padding-block-end': bottom + 'px',
  };
}

export const nativeComponents = {
  card: {
    'variant:agent-native': {position: 'absolute', inset: '0', zIndex: 20, display: 'flex', flexDirection: 'column', gap: '0', backgroundColor: 'var(--color-background-body)', border: '0', borderRadius: '0', ...padding(0, 0, 0)},
    'variant:native-bar': {height: '48px', flex: '0 0 48px', display: 'flex', alignItems: 'center', gap: '10px', borderBottom: '0.5px solid var(--quorum-edge)', backgroundColor: 'var(--color-background-surface)', backdropFilter: 'blur(24px) saturate(180%)', borderRadius: '0', ...padding(0, 16, 0)},
    'variant:native-icon-btn': {width: '28px', height: '28px', minHeight: '28px', borderRadius: '8px', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', backgroundColor: 'transparent', border: '0', color: 'var(--color-text-secondary)', fontSize: '16px', lineHeight: '24px', letterSpacing: 'normal', cursor: 'pointer', ...padding(0, 0, 0)},
    'variant:native-icon-btn-hover': {width: '28px', height: '28px', minHeight: '28px', borderRadius: '8px', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', backgroundColor: 'var(--quorum-raised-hover)', border: '0', color: 'var(--color-text-primary)', fontSize: '16px', lineHeight: '24px', letterSpacing: 'normal', cursor: 'pointer', ...padding(0, 0, 0)},
    'variant:native-spacer': {flex: '1 1 auto', backgroundColor: 'transparent', border: '0', borderRadius: '0', ...padding(0, 0, 0)},
    'variant:native-body': {position: 'relative', flex: '1 1 auto', minHeight: '0', display: 'flex', flexDirection: 'column', gap: '0', backgroundColor: 'transparent', border: '0', borderRadius: '0', ...padding(10, 0, 10)},
    'variant:native-detail': {position: 'absolute', inset: '0', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: '16px', backgroundColor: 'transparent', border: '0', borderRadius: '0', ...padding(32, 32, 32)},
    'variant:native-slot': {position: 'relative', inset: 'auto', width: '100%', height: '100%', overflow: 'hidden', borderBlock: '0.5px solid var(--quorum-edge)', backgroundColor: 'var(--color-background-muted)', borderRadius: '0', ...padding(0, 0, 0)},
    'variant:native-slot-hint': {position: 'absolute', inset: '0', display: 'grid', placeItems: 'center', color: 'var(--color-text-disabled)', fontSize: '12px', pointerEvents: 'none', backgroundColor: 'transparent', border: '0', borderRadius: '0', ...padding(0, 0, 0)},
  },
  text: {
    'type:native-badge': {fontSize: '11px', fontWeight: 500, lineHeight: '15.7146px', padding: '2px 8px', borderRadius: '9999px', backgroundColor: 'var(--quorum-raised)', color: 'var(--color-text-secondary)', letterSpacing: '0.156px'},
    'type:native-title': {fontSize: '14px', fontWeight: 600, lineHeight: '20.0004px', color: 'light-dark(#1c1c1c, #ffffff)', letterSpacing: '0.156px'},
    'type:native-meta': {fontSize: '12px', fontWeight: 400, lineHeight: '17.1432px', color: 'var(--color-text-disabled)', letterSpacing: '0.156px'},
  },
};
