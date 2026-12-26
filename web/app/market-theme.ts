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
    'variant:market-source': {display: 'flex', alignItems: 'center', gap: '8px', maxWidth: '720px', width: '100%', marginBottom: '10px', backgroundColor: 'transparent', border: '0', borderRadius: '0', ...padding(0, 0, 0)},
    'variant:market-search': {display: 'flex', alignItems: 'center', gap: '8px', maxWidth: '720px', width: '100%', marginBottom: '20px', border: '0.5px solid var(--color-border)', borderRadius: '10px', backgroundColor: 'var(--color-background-muted)', ...padding(0, 12, 0)},
    'variant:market-grid': {display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(280px, 1fr))', gap: '14px', backgroundColor: 'transparent', border: '0', borderRadius: '0', ...padding(0, 0, 0)},
    'variant:market-card': {minWidth: '0', backgroundColor: 'light-dark(#ffffff, #1b1b1b)', border: '0.5px solid var(--color-border)', borderRadius: '12px', boxShadow: 'none', ...padding(14, 14, 14)},
    'variant:market-card-body': {display: 'flex', flexDirection: 'column', gap: '10px', height: '100%', backgroundColor: 'transparent', border: '0', borderRadius: '0', ...padding(0, 0, 0)},
    'variant:market-card-row': {display: 'flex', alignItems: 'center', gap: '8px', minWidth: '0', backgroundColor: 'transparent', border: '0', borderRadius: '0', ...padding(0, 0, 0)},
    'variant:market-shot-empty': {width: '100%', height: '72px', display: 'flex', alignItems: 'center', justifyContent: 'center', backgroundColor: 'var(--quorum-panel-hover)', border: '1px solid var(--color-border)', borderRadius: '8px', color: 'var(--color-text-secondary)', ...padding(0, 0, 0)},
    'variant:market-empty': {display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '10px', color: 'var(--color-text-secondary)', backgroundColor: 'transparent', border: '0', borderRadius: '0', ...padding(70, 20, 70)},
  },
  heading: {
    'type:market-title': {fontSize: '26px', fontWeight: 650, lineHeight: '34.6658px', margin: '0', letterSpacing: '-0.02em'},
    'color:row-primary': {color: 'light-dark(#000000, #ffffff)'},
  },
  text: {
    'type:market-subtitle': {fontSize: '12px', lineHeight: '18px', color: 'var(--color-text-secondary)', margin: '4px 0 0', paddingInlineStart: '0', letterSpacing: 'normal'},
    'type:market-card-title': {display: 'block', flex: '1 1 auto', minWidth: '0', fontSize: '14px', fontWeight: 600, lineHeight: '20px', color: 'light-dark(#000000, #ffffff)', letterSpacing: 'normal', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap'},
    'type:market-card-desc': {display: 'block', fontSize: '12px', lineHeight: '18px', color: 'var(--color-text-secondary)', margin: '0'},
    'type:market-card-cmd': {display: 'block', fontSize: '11px', lineHeight: '16px', fontFamily: 'var(--font-family-code)', color: 'var(--color-text-disabled)', margin: '0', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap'},
    'type:market-rating': {flex: 'none', whiteSpace: 'nowrap', fontSize: '11px', lineHeight: '16px', color: 'var(--color-text-secondary)', fontVariantNumeric: 'tabular-nums'},
    'type:market-version': {flex: 'none', whiteSpace: 'nowrap', display: 'block', fontSize: '11px', fontWeight: 600, lineHeight: '15.7146px', padding: '1px 6px', borderRadius: '6px', backgroundColor: 'color-mix(in srgb, var(--color-text-primary) 7%, transparent)', color: 'var(--color-text-disabled)', letterSpacing: '0.156px'},
    'type:market-installed': {flex: 'none', whiteSpace: 'nowrap', display: 'block', fontSize: '11px', fontWeight: 600, lineHeight: '15.7146px', padding: '1px 6px', borderRadius: '6px', backgroundColor: 'color-mix(in srgb, var(--color-success) 8%, transparent)', color: 'var(--color-success)', letterSpacing: '0.156px'},
    'type:market-empty-title': {fontSize: '15px', fontWeight: 700, lineHeight: '22.5px', color: 'light-dark(#1c1c1c, #ffffff)', letterSpacing: '0.156px'},
  },
};
