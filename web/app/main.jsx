import React, {useEffect, useState} from 'react';
import {createRoot} from 'react-dom/client';
import {Theme} from '@astryxdesign/core/theme';
import {LayerProvider} from '@astryxdesign/core/Layer';
import {themes, defaultThemeSlug} from './astryx-themes';
import globalStyles from './global-styles.txt';
import App from './App';
import ErrorBoundary from './ErrorBoundary';

const SKIN_KEY = 'quorum.omb.skin';

function readSkin() {
  try {
    const value = window.localStorage.getItem(SKIN_KEY);
    return value === 'daylight' || value === 'midnight' || value === 'auto' ? value : 'auto';
  } catch { return 'auto'; }
}

function systemDark() {
  return !!(window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches);
}

/** 把旧 OMB 的 data-skin 与 Astryx Theme 的 mode 强制对齐，避免一个深一个浅。 */
// F12 的焦点策略在 React 版没有迁移过来：鼠标点进输入框不应画焦点环，
// 只有键盘 Tab 进入时才画。这里维护与 legacy 页一致的 html[data-focus-modality]。
function bindFocusModality() {
  const root = document.documentElement;
  const paint = (modality) => { root.dataset.focusModality = modality; };
  paint('pointer');
  document.addEventListener('mousedown', () => paint('pointer'), true);
  document.addEventListener('keydown', (event) => { if (event.key === 'Tab') paint('key'); }, true);
}

function resolveSkin(skin, dark) {
  if (skin === 'auto') return dark ? 'midnight' : 'daylight';
  return skin;
}

function Root() {
  const [skin, setSkin] = useState(readSkin);
  const [dark, setDark] = useState(systemDark);

  useEffect(() => {
    const mq = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)');
    if (!mq || !mq.addEventListener) return undefined;
    const handler = (event) => setDark(event.matches);
    mq.addEventListener('change', handler);
    return () => mq.removeEventListener('change', handler);
  }, []);

  useEffect(() => {
    const resolved = resolveSkin(skin, dark);
    try {
      window.localStorage.setItem(SKIN_KEY, skin);
      document.documentElement.dataset.skinPref = skin;
      document.documentElement.dataset.skin = resolved;
      document.documentElement.style.colorScheme = resolved === 'midnight' ? 'dark' : 'light';
    } catch { /* ignore */ }
  }, [skin, dark]);

  const mode = resolveSkin(skin, dark) === 'midnight' ? 'dark' : 'light';
  return (
    <ErrorBoundary>
      <Theme theme={themes[defaultThemeSlug]} mode={mode}>
        {/* LayerProvider 统一承载 Toast 与浮层：不包会让 Toast 脱离 #root 自挂载，
            bottomEnd / maxVisible:3 等配置全部失效，控制台还会报 LayerProvider 警告。 */}
        <LayerProvider
          inset={{inlineStart: 'calc(var(--quorum-sidebar-width, 280px) + 16px)', blockEnd: '144px'}}
          toast={{position: 'bottomStart', maxVisible: 3}}
        >
          <App skin={skin} setSkin={setSkin} />
        </LayerProvider>
      </Theme>
    </ErrorBoundary>
  );
}

// 在 Electron 壳里由原生标题栏绘制红黄绿按钮，隐藏页面内的假交通灯，只保留 spacer。
if (window.shell) document.documentElement.dataset.shell = '1';
bindFocusModality();

const globalStyle = document.createElement('style');
globalStyle.setAttribute('data-quorum-global', '');
globalStyle.textContent = globalStyles;
document.head.appendChild(globalStyle);

const root = createRoot(document.getElementById('root'));
root.render(<Root />);
