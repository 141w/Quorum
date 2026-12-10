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

export const marketComponents = {
  card: {
    'variant:market-page': {display: 'flex', flexDirection: 'column', gap: '0', height: '100%', overflowY: 'auto', boxSizing: 'border-box', backgroundColor: 'transparent', border: '0', borderRadius: '0', ...padding(28, 36, 40)},
    'variant:market-head': {display: 'flex', alignItems: 'center', gap: '12px', marginBottom: '22px', backgroundColor: 'transparent', border: '0', borderRadius: '0', ...padding(0, 0, 0)},
    'variant:market-title-group': {display: 'flex', flexDirection: 'column', gap: '0', backgroundColor: 'transparent', border: '0', borderRadius: '0', ...padding(0, 0, 0)},
    'variant:market-back': {letterSpacing: 'normal', width: '34px', height: '34px', minHeight: '34px', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', backgroundColor: 'transparent', border: '0', borderRadius: '10px', color: 'var(--color-text-secondary)', cursor: 'pointer', ...padding(0, 0, 0)},
    'variant:market-back-hover': {letterSpacing: 'normal', width: '34px', height: '34px', minHeight: '34px', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', backgroundColor: 'var(--quorum-panel-hover)', border: '0', borderRadius: '10px', color: 'var(--color-text-primary)', cursor: 'pointer', ...padding(0, 0, 0)},
    'variant:market-spacer': {flex: '1 1 auto', backgroundColor: 'transparent', border: '0', borderRadius: '0', ...padding(0, 0, 0)},
    'variant:market-ctl': {height: '36px', minHeight: '36px', borderRadius: '9999px', backgroundColor: 'var(--quorum-composer)', border: '0.5px solid var(--color-border)', color: 'var(--color-text-secondary)', fontSize: '13px', fontWeight: 415, letterSpacing: 'normal', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: '8px', cursor: 'pointer', ...padding(0, 12, 0)},
    'variant:market-ctl-hover': {height: '36px', minHeight: '36px', borderRadius: '9999px', backgroundColor: 'var(--quorum-raised)', border: '0.5px solid var(--color-border)', color: 'var(--color-text-primary)', fontSize: '13px', fontWeight: 415, letterSpacing: 'normal', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: '8px', cursor: 'pointer', ...padding(0, 12, 0)},
    'variant:market-source': {display: 'flex', alignItems: 'center', gap: '8px', maxWidth: '720px', marginBottom: '10px', backgroundColor: 'transparent', border: '0', borderRadius: '0', ...padding(0, 0, 0)},
    'variant:market-search': {display: 'flex', alignItems: 'center', gap: '8px', maxWidth: '560px', marginBottom: '18px', border: '1px solid var(--color-border)', borderRadius: '10px', backgroundColor: 'var(--quorum-panel-hover)', ...padding(0, 12, 0)},
    'variant:market-grid': {display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))', gap: '12px', backgroundColor: 'transparent', border: '0', borderRadius: '0', ...padding(0, 0, 0)},
    'variant:market-card': {minWidth: '0', ...padding(8, 8, 8)},
    'variant:market-card-body': {display: 'flex', flexDirection: 'column', gap: '8px', backgroundColor: 'transparent', border: '0', borderRadius: '0', ...padding(0, 0, 0)},
    'variant:market-card-row': {display: 'flex', alignItems: 'center', gap: '8px', backgroundColor: 'transparent', border: '0', borderRadius: '0', ...padding(0, 0, 0)},
    'variant:market-shot-empty': {width: '100%', height: '72px', display: 'flex', alignItems: 'center', justifyContent: 'center', backgroundColor: 'var(--quorum-panel-hover)', border: '1px solid var(--color-border)', borderRadius: '8px', color: 'var(--color-text-secondary)', ...padding(0, 0, 0)},
    'variant:market-empty': {display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '10px', color: 'var(--color-text-secondary)', backgroundColor: 'transparent', border: '0', borderRadius: '0', ...padding(70, 20, 70)},
  },
  heading: {
    'type:market-title': {fontSize: '26px', fontWeight: 650, lineHeight: '34.6658px', margin: '0', letterSpacing: '-0.02em'},
    'color:row-primary': {color: 'light-dark(#1c1c1c, #ffffff)'},
  },
  text: {
    'type:market-subtitle': {fontSize: '11px', lineHeight: '17.05px', color: 'var(--color-text-disabled)', margin: '4px 0 14px', paddingInlineStart: '2px', letterSpacing: '0.156px'},
    'type:market-card-title': {fontSize: '13px', fontWeight: 700, lineHeight: '19.5px', color: 'var(--color-text-primary)', letterSpacing: '0.156px'},
    'type:market-empty-title': {fontSize: '15px', fontWeight: 700, lineHeight: '22.5px', color: 'light-dark(#1c1c1c, #ffffff)', letterSpacing: '0.156px'},
  },
};
