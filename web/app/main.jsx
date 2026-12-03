import React, {useEffect, useState} from 'react';
import {createRoot} from 'react-dom/client';
import {Theme} from '@astryxdesign/core/theme';
import {themes, defaultThemeSlug} from './astryx-themes';
import './styles.css';
import App from './App';

const SKIN_KEY = 'quorum.omb.skin';

function readSkin() {
  try {
    const value = window.localStorage.getItem(SKIN_KEY);
    return value === 'daylight' || value === 'midnight' || value === 'auto' ? value : 'auto';
  } catch { return 'auto'; }
}

function Root() {
  const [skin, setSkin] = useState(readSkin);

  useEffect(() => {
    try { window.localStorage.setItem(SKIN_KEY, skin); } catch { /* ignore */ }
    document.documentElement.dataset.skinPref = skin;
  }, [skin]);

  const mode = skin === 'auto' ? 'system' : skin === 'daylight' ? 'light' : 'dark';
  return (
    <Theme theme={themes[defaultThemeSlug]} mode={mode}>
      <App skin={skin} setSkin={setSkin} />
    </Theme>
  );
}

const root = createRoot(document.getElementById('root'));
root.render(<Root />);
