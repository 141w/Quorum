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
    'variant:app-shell': {position: 'relative', display: 'flex', flexDirection: 'column', width: '100vw', height: '100dvh', backgroundColor: 'var(--quorum-sidebar-bg-glass)', border: '0', borderRadius: '0', ...padding(0, 0, 0)},
    'variant:app-main': {position: 'relative', flex: '1 1 auto', alignSelf: 'stretch', minWidth: '0', height: '100%', margin: '0', overflow: 'hidden', backgroundColor: 'var(--color-background-body)', border: '0', borderLeft: '1px solid var(--quorum-sidebar-border)', borderRadius: '0', ...padding(0, 0, 0)},
    'variant:app-body': {position: 'relative', display: 'flex', flex: '1 1 auto', minHeight: '0', width: '100%', overflow: 'hidden', backgroundColor: 'transparent', border: '0', borderRadius: '0', padding: '0px 0px 0px 0px', '--astryx-card-padding-inline': '0px 0px', '--astryx-card-padding-inline-start': '0px', '--astryx-card-padding-inline-end': '0px', '--astryx-card-padding-block-start': '0px', '--astryx-card-padding-block-end': '0px'},
    'variant:group-unread-bar': {position: 'absolute', top: '14px', left: '50%', transform: 'translateX(-50%)', zIndex: 30, display: 'flex', alignItems: 'center', gap: '10px', border: '1px solid var(--color-accent)', borderRadius: '9999px', backgroundColor: 'var(--quorum-raised)', color: 'var(--color-text-primary)', fontSize: '13px', fontWeight: 415, letterSpacing: 'normal', cursor: 'pointer', boxShadow: '0 10px 28px rgba(0,0,0,.32)', ...padding(8, 14, 8)},
    'variant:group-unread-bar-hover': {position: 'absolute', top: '14px', left: '50%', transform: 'translateX(-50%)', zIndex: 30, display: 'flex', alignItems: 'center', gap: '10px', border: '1px solid var(--color-accent)', borderRadius: '9999px', backgroundColor: 'var(--quorum-raised-hover)', color: 'var(--color-text-primary)', fontSize: '13px', fontWeight: 415, letterSpacing: 'normal', cursor: 'pointer', boxShadow: '0 10px 28px rgba(0,0,0,.32)', ...padding(8, 14, 8)},
    'variant:group-unread-dot': {width: '8px', height: '8px', borderRadius: '50%', backgroundColor: 'var(--color-accent)', flex: 'none', border: '0', ...padding(0, 0, 0)},
  },
  text: {
    'type:group-unread-text': {fontSize: '14px', fontWeight: 400, lineHeight: '20.0004px', color: 'var(--color-text-primary)', letterSpacing: 'normal'},
    'type:group-unread-action': {fontSize: '13px', fontWeight: 600, lineHeight: '19.5px', color: 'var(--color-accent)', letterSpacing: 'normal'},
  },
};
