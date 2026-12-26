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

export const onboardingComponents = {
  card: {
    'variant:onboard-view': {position: 'fixed', inset: '0', zIndex: 50, display: 'grid', placeItems: 'center', backgroundColor: 'var(--color-background-body)', border: '0', borderRadius: '0', ...padding(24, 24, 24)},
    'variant:onboard-frame': {width: 'min(100%, 560px)', backgroundColor: 'var(--quorum-raised)', border: '0.5px solid var(--color-border)', borderRadius: '16px', boxShadow: '0 18px 48px rgba(0,0,0,0.28)', ...padding(24, 24, 24)},
    'variant:onboard-head': {display: 'block', backgroundColor: 'transparent', border: '0', borderRadius: '0', ...padding(0, 0, 0)},
    'variant:onboard-tabs': {display: 'flex', gap: '8px', marginTop: '12px', backgroundColor: 'transparent', border: '0', borderRadius: '0', ...padding(0, 0, 0)},
    'variant:onboard-tab': {flex: '1 1 0%', minHeight: '34px', border: '0.5px solid var(--color-border)', borderRadius: '10px', backgroundColor: 'var(--color-background-muted)', color: 'var(--color-text-secondary)', fontSize: '12px', fontWeight: 450, letterSpacing: 'normal', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', whiteSpace: 'nowrap', ...padding(0, 10, 0)},
    'variant:onboard-tab-active': {flex: '1 1 0%', minHeight: '34px', border: '0.5px solid transparent', borderRadius: '10px', backgroundColor: 'var(--color-accent)', color: '#ffffff', fontSize: '12px', fontWeight: 550, letterSpacing: 'normal', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', whiteSpace: 'nowrap', ...padding(0, 10, 0)},
    'variant:onboard-body': {marginTop: '18px', minHeight: '220px', backgroundColor: 'transparent', border: '0', borderRadius: '0', ...padding(0, 0, 0)},
    'variant:onboard-pane': {display: 'block', backgroundColor: 'transparent', border: '0', borderRadius: '0', ...padding(0, 0, 0)},
    'variant:onboard-row': {display: 'flex', alignItems: 'center', gap: '10px', minHeight: '40px', marginBottom: '10px', fontSize: '13px', backgroundColor: 'transparent', border: '0', borderRadius: '0', ...padding(0, 0, 0)},
    'variant:onboard-switch': {display: 'flex', alignItems: 'center', gap: '8px', minHeight: '24px', cursor: 'pointer', backgroundColor: 'transparent', border: '0', borderRadius: '0', ...padding(0, 0, 0)},
    'variant:onboard-probe-list': {display: 'flex', flexDirection: 'column', gap: '6px', backgroundColor: 'transparent', border: '0', borderRadius: '0', ...padding(0, 0, 0)},
    'variant:onboard-probe-item': {display: 'flex', alignItems: 'center', gap: '10px', minHeight: '40px', backgroundColor: 'var(--color-background-card)', borderRadius: '10px', fontSize: '13px', ...padding(8, 12, 8)},
    'variant:onboard-probe-icon': {width: '28px', height: '28px', flex: 'none', borderRadius: '8px', overflow: 'hidden', backgroundColor: 'var(--color-background-muted)', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', border: '0', ...padding(0, 0, 0)},
    'variant:onboard-probe-add': {marginInlineStart: 'auto', border: '0.5px solid var(--color-border)', borderRadius: '9999px', backgroundColor: 'var(--quorum-raised)', color: 'var(--color-text-primary)', fontSize: '11px', lineHeight: '16.5px', letterSpacing: 'normal', cursor: 'pointer', ...padding(3, 10, 3)},
    'variant:onboard-terminal-list': {display: 'flex', flexDirection: 'column', gap: '6px', backgroundColor: 'transparent', border: '0', borderRadius: '0', ...padding(0, 0, 0)},
    'variant:onboard-foot': {display: 'flex', alignItems: 'center', gap: '10px', marginTop: '20px', paddingTop: '14px', borderTop: '0.5px solid var(--color-border)', backgroundColor: 'transparent', borderRadius: '0', ...padding(14, 0, 0)},
    'variant:onboard-ctl-primary': {height: '34px', minHeight: '34px', flex: 'none', whiteSpace: 'nowrap', borderRadius: '9999px', backgroundColor: 'var(--color-accent)', border: '0.5px solid transparent', color: '#ffffff', fontSize: '13px', fontWeight: 500, letterSpacing: 'normal', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: '8px', cursor: 'pointer', ...padding(0, 14, 0)},
  },
  heading: {
    'type:onboard-title': {fontSize: '18px', fontWeight: 600, lineHeight: '23.9994px', margin: '0 0 6px', letterSpacing: '0.156px'},
    'color:row-primary': {color: 'light-dark(#000000, #ffffff)'},
  },
  text: {
    'type:onboard-sub': {fontSize: '12px', lineHeight: '1.6', color: 'var(--color-text-disabled)', margin: '0 0 16px', letterSpacing: '0.156px'},
    'type:onboard-note': {fontSize: '12px', lineHeight: '1.6', color: 'var(--color-text-disabled)', margin: '0 0 12px', letterSpacing: '0.156px'},
    'type:onboard-probe-name': {fontSize: '14px', fontWeight: 500, lineHeight: '20.0004px', color: 'var(--color-text-primary)', letterSpacing: '0.156px'},
    'type:onboard-probe-version': {fontSize: '12px', lineHeight: '17.1432px', color: 'var(--color-text-disabled)', fontVariantNumeric: 'tabular-nums', letterSpacing: '0.156px'},
    'type:onboard-probe-badge': {marginInlineStart: 'auto', fontSize: '11px', lineHeight: '15.7146px', padding: '2px 8px', borderRadius: '9999px', backgroundColor: 'var(--quorum-raised)', color: 'var(--color-text-secondary)', letterSpacing: 'normal'},
    'type:onboard-switch': {display: 'flex', alignItems: 'center', gap: '8px', minHeight: '24px', cursor: 'pointer', fontSize: '13px', color: 'var(--color-text-primary)', letterSpacing: '0.156px'},
    'type:onboard-terminal-opt': {display: 'flex', alignItems: 'center', gap: '10px', minHeight: '40px', backgroundColor: 'var(--color-background-card)', borderRadius: '10px', cursor: 'pointer', fontSize: '13px', color: 'var(--color-text-primary)', letterSpacing: '0.156px', ...padding(8, 12, 8)},
    'type:onboard-switch-label': {fontSize: '14px', fontWeight: 400, lineHeight: '20.0004px', color: 'var(--color-text-primary)', letterSpacing: '0.156px'},
    'type:onboard-terminal-name': {fontSize: '13px', fontWeight: 500, lineHeight: '19.5px', color: 'var(--color-text-primary)', letterSpacing: '0.156px'},
    'type:onboard-status': {flex: '1 1 auto', minWidth: '0', fontSize: '12px', lineHeight: '17px', margin: '0', letterSpacing: 'normal'},
  },
};
