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

export const appComponents = {
  card: {
    'variant:app-shell': {position: 'relative', display: 'flex', flexDirection: 'column', width: '100vw', height: '100dvh', backgroundColor: 'transparent', border: '0', borderRadius: '0', ...padding(0, 0, 0)},
    'variant:app-main': {position: 'relative', flex: '1 1 auto', minWidth: '0', height: '100%', overflow: 'hidden', backgroundColor: 'transparent', border: '0', borderRadius: '0', ...padding(0, 0, 0)},
    'variant:app-body': {position: 'relative', display: 'flex', flex: '1 1 auto', minHeight: '0', width: '100%', overflow: 'hidden', backgroundColor: 'transparent', border: '0', borderRadius: '0', padding: '0px 0px 0px 0px', '--astryx-card-padding-inline': '0px 0px', '--astryx-card-padding-inline-start': '0px', '--astryx-card-padding-inline-end': '0px', '--astryx-card-padding-block-start': '0px', '--astryx-card-padding-block-end': '0px'},
    'variant:statusbar': {position: 'relative', zIndex: 2, flex: '0 0 24px', height: '24px', minHeight: '24px', display: 'flex', alignItems: 'center', gap: '16px', backgroundColor: 'var(--quorum-statusbar-bg)', borderTop: '1px solid var(--quorum-sidebar-border)', color: 'var(--quorum-statusbar-fg)', fontSize: '12px', lineHeight: '16px', letterSpacing: 'normal', whiteSpace: 'nowrap', overflow: 'hidden', padding: '0px 14px 0px 14px', '--astryx-card-padding-inline': '14px 14px', '--astryx-card-padding-inline-start': '14px', '--astryx-card-padding-inline-end': '14px', '--astryx-card-padding-block-start': '0px', '--astryx-card-padding-block-end': '0px'},
    'variant:statusbar-status': {display: 'flex', alignItems: 'center', gap: '6px', backgroundColor: 'transparent', border: '0', borderRadius: '0', padding: '0', flex: 'none'},
    'variant:statusbar-dot': {width: '6px', height: '6px', borderRadius: '9999px', backgroundColor: 'var(--color-success)', flex: 'none', border: '0', padding: '0'},
    'variant:statusbar-divider': {width: '1px', height: '12px', backgroundColor: 'var(--quorum-sidebar-border)', flex: 'none', border: '0', borderRadius: '0', padding: '0', margin: '0'},
    'variant:statusbar-meter': {display: 'inline-flex', alignItems: 'center', gap: '6px', backgroundColor: 'transparent', border: '0', borderRadius: '0', padding: '0', flex: 'none'},
    'variant:statusbar-track': {width: '48px', height: '6px', borderRadius: '9999px', backgroundColor: 'color-mix(in srgb, var(--quorum-statusbar-fg) 14%, transparent)', overflow: 'hidden', border: '0', padding: '0', flex: 'none', display: 'block'},
    'variant:statusbar-fill-1': {width: '25%', height: '6px', borderRadius: '9999px', backgroundColor: 'var(--quorum-statusbar-fg)', border: '0', padding: '0'},
    'variant:statusbar-fill-2': {width: '50%', height: '6px', borderRadius: '9999px', backgroundColor: 'var(--quorum-statusbar-fg)', border: '0', padding: '0'},
    'variant:statusbar-fill-3': {width: '75%', height: '6px', borderRadius: '9999px', backgroundColor: 'var(--quorum-statusbar-fg)', border: '0', padding: '0'},
    'variant:statusbar-fill-4': {width: '100%', height: '6px', borderRadius: '9999px', backgroundColor: 'var(--quorum-statusbar-fg)', border: '0', padding: '0'},
    'variant:statusbar-spacer': {flex: '1 1 auto', backgroundColor: 'transparent', border: '0', borderRadius: '0', padding: '0'},
    'variant:statusbar-refresh': {width: '20px', height: '20px', display: 'flex', alignItems: 'center', justifyContent: 'center', borderRadius: '4px', backgroundColor: 'transparent', border: '0', padding: '0', cursor: 'pointer', flex: 'none'},
    'variant:statusbar-meter-line': {display: 'inline-flex', alignItems: 'center', gap: '4px', backgroundColor: 'transparent', border: '0', borderRadius: '0', padding: '0'},
    'type:statusbar-label': {fontSize: '11px', fontWeight: 400, lineHeight: '16px', color: 'var(--quorum-statusbar-muted)', letterSpacing: 'normal'},
    'type:statusbar-value': {fontSize: '11px', fontWeight: 500, lineHeight: '16px', color: 'var(--quorum-statusbar-fg)', letterSpacing: 'normal', fontVariantNumeric: 'tabular-nums'},
    'type:statusbar-strong': {fontSize: '11px', fontWeight: 600, lineHeight: '16px', color: 'var(--quorum-statusbar-fg)', letterSpacing: 'normal'},
    'variant:group-unread-bar': {position: 'absolute', top: '14px', left: '50%', transform: 'translateX(-50%)', zIndex: 30, display: 'flex', alignItems: 'center', gap: '10px', border: '1px solid var(--color-accent)', borderRadius: '9999px', backgroundColor: 'var(--quorum-raised)', color: 'var(--color-text-primary)', fontSize: '13px', fontWeight: 415, letterSpacing: 'normal', cursor: 'pointer', boxShadow: '0 10px 28px rgba(0,0,0,.32)', ...padding(8, 14, 8)},
    'variant:group-unread-bar-hover': {position: 'absolute', top: '14px', left: '50%', transform: 'translateX(-50%)', zIndex: 30, display: 'flex', alignItems: 'center', gap: '10px', border: '1px solid var(--color-accent)', borderRadius: '9999px', backgroundColor: 'var(--quorum-raised-hover)', color: 'var(--color-text-primary)', fontSize: '13px', fontWeight: 415, letterSpacing: 'normal', cursor: 'pointer', boxShadow: '0 10px 28px rgba(0,0,0,.32)', ...padding(8, 14, 8)},
    'variant:group-unread-dot': {width: '8px', height: '8px', borderRadius: '50%', backgroundColor: 'var(--color-accent)', flex: 'none', border: '0', ...padding(0, 0, 0)},
  },
  text: {
    'type:group-unread-text': {fontSize: '14px', fontWeight: 400, lineHeight: '20.0004px', color: 'var(--color-text-primary)', letterSpacing: 'normal'},
    'type:group-unread-action': {fontSize: '13px', fontWeight: 600, lineHeight: '19.5px', color: 'var(--color-accent)', letterSpacing: 'normal'},
  },
};
