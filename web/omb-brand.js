/* OMB 品牌素材与活体 Bot：静态原厂 Logo 即时兜底，活跃态动态加载 vendor/bots。 */
(function () {
  'use strict';

  const imageCache = new Map();
  const tintCache = new Map();
  const botMarks = new Map();
  let botModulePromise = null;
  let botObserver = null;

  const ASSETS = {
    claude: 'assets/claude.png',
    deepseek: 'assets/deepseek.png',
    dsh: 'assets/deepseek.png',
    opencode: 'assets/opencode.png',
    'opencode-dark': 'assets/opencode-dark.png',
    pi: 'assets/pi.png',
    chatgpt: 'assets/chatgpt.png',
    openai: 'assets/chatgpt.png',
    codex: 'assets/chatgpt.png',
    qwen: 'assets/deepseek.png',
    qoder: 'assets/qoder-app.png',
    'dsh-desktop': 'assets/dsh-app.png',
    'codex-desktop': 'assets/chatgpt.png',
    // HUD / 头像最大 28px，用 256px 版本即可（42KB vs 原图 916KB）。
    quorum: 'assets/quorum-logo-256.png',
    generic: 'assets/quorum-logo-256.png',
  };

  function sourceKey(source) {
    const raw = String(source || 'generic').toLowerCase();
    if (ASSETS[raw]) return raw;
    const stripped = raw.replace(/-(consult|main|web|cli|agent)$/, '');
    return ASSETS[stripped] ? stripped : raw in ASSETS ? raw : 'generic';
  }

  function lightTheme() {
    return document.documentElement.dataset.skin === 'daylight';
  }

  function loadImage(src) {
    if (!imageCache.has(src)) {
      imageCache.set(src, new Promise((resolve, reject) => {
        const image = new Image();
        image.onload = () => resolve(image);
        image.onerror = () => reject(new Error('品牌素材加载失败: ' + src));
        image.src = src;
      }));
    }
    return imageCache.get(src);
  }

  /** 纯黑模板图标按参考项目的口径用 source-in 铺色；结果按主题缓存。 */
  async function imageURL(key, light) {
    const src = ASSETS[key] || ASSETS.generic;
    const tint = key === 'chatgpt' || key === 'openai' || key === 'codex'
      ? '#10a37f' : key === 'pi' ? (light ? '#1d1d1f' : '#ffffff') : null;
    if (!tint) return src;
    const cacheKey = src + '|' + tint;
    if (!tintCache.has(cacheKey)) {
      tintCache.set(cacheKey, loadImage(src).then((image) => {
        const canvas = document.createElement('canvas');
        canvas.width = canvas.height = 256;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(image, 0, 0, 256, 256);
        ctx.globalCompositeOperation = 'source-in';
        ctx.fillStyle = tint;
        ctx.fillRect(0, 0, 256, 256);
        ctx.globalCompositeOperation = 'source-over';
        return canvas.toDataURL('image/png');
      }));
    }
    return tintCache.get(cacheKey);
  }

  /** 在给定宿主渲染原厂 Logo。异步失败时保留调用方的静态兜底标记。 */
  async function renderBrand(host, source, label) {
    if (!host) return;
    const token = Symbol();
    host.__ombBrandToken = token;
    const key = sourceKey(source);
    try {
      const url = await imageURL(key, lightTheme());
      if (host.__ombBrandToken !== token || !host.isConnected) return;
      const image = new Image();
      image.alt = '';
      image.decoding = 'async';
      image.draggable = false;
      image.src = url;
      image.addEventListener('load', () => {
        if (host.__ombBrandToken === token) host.replaceChildren(image);
      }, { once: true });
      if (image.complete && image.naturalWidth) host.replaceChildren(image);
      host.dataset.brand = key;
      host.setAttribute('aria-label', label || key);
    } catch (err) {
      if (host.__ombBrandToken === token) {
        host.textContent = label || key;
        host.dataset.brandFallback = 'true';
      }
    }
  }

  function loadBots() {
    if (!botModulePromise) {
      botModulePromise = import('./vendor/bots/index.js').catch((err) => {
        console.warn('[omb] Bot 模块加载失败，使用静态 Logo:', err);
        return null;
      });
    }
    return botModulePromise;
  }

  /**
   * 回收一个宿主的 Canvas。unobserve 默认 true：脱离文档的旧节点若不退订，
   * 会一直滞留在 IntersectionObserver 里造成泄漏。
   */
  function releaseBot(host, unobserve) {
    if (!host) return;
    host.__ombBotToken = null;
    const mark = botMarks.get(host);
    if (mark) {
      try { mark.dispose(); } catch { /* 已回收 */ }
      botMarks.delete(host);
    }
    if (unobserve !== false && botObserver) {
      try { botObserver.unobserve(host); } catch { /* 未观察过 */ }
    }
  }

  function phaseOf(status) {
    return status === 'working' || status === 'busy' ? 'working'
      : status === 'waiting' ? 'asking'
        : status === 'done' ? 'done' : 'idle';
  }

  /** 活跃态挂活体 Bot；idle/reduced-motion/无素材时静态 Logo。 */
  async function mountBot(host, source, status, size, label) {
    if (!host) return;
    releaseBot(host);
    const token = Symbol();
    host.__ombBotToken = token;
    const key = sourceKey(source);
    const phase = phaseOf(status);
    host.dataset.botSource = key;
    host.dataset.botState = phase;
    host.dataset.brandSize = String(size || 22);
    if (phase === 'idle' || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      await renderBrand(host, key, label);
      return;
    }
    const bots = await loadBots();
    if (!bots || host.__ombBotToken !== token || !host.isConnected) return;
    const canvas = document.createElement('canvas');
    canvas.className = 'hud-bot';
    canvas.setAttribute('aria-hidden', 'true');
    // 宿主负责定位与裁剪：canvas 自身尺寸/偏移由 paintMark 按 extent 设置，
    // 不预设 width/height 100%（会与 paintMark 的 cssExtent 打架导致溢出）。
    host.replaceChildren(canvas);
    // 群主走专属「六人会诊」分层动画；其余 vendor 维持原版活体 Bot。
    // 两条路径接口同构（set/dispose），共用下面 token / botMarks / observer 生命周期。
    let mark;
    if (key === 'quorum' && typeof bots.createQuorumMark === 'function') {
      mark = bots.createQuorumMark(canvas, { size: size || 22, phase });
      mark?.onNoArtwork?.(() => {
        if (host.__ombBotToken !== token) return;
        // 素材失败会回落成 img：先把 mark 和 token 一起清掉，
        // 否则 botMarks / IntersectionObserver 会继续把已变 img 的宿主当活体 canvas 管。
        botMarks.delete(host);
        host.__ombBotToken = null;
        void renderBrand(host, key, label);
      });
    } else {
      mark = bots.createBotMark(canvas, key, lightTheme(), {
        size: size || 22,
        state: bots.botPhaseState(phase),
      }, () => {
        if (host.__ombBotToken === token) void renderBrand(host, key, label);
      }, true);
    }
    if (!mark || host.__ombBotToken !== token) {
      if (mark) mark.dispose();
      await renderBrand(host, key, label);
      return;
    }
    botMarks.set(host, mark);
    // 必须显式 set()：createBotMark 只在装配完成时画首帧，
    // BotMotion 的排帧要靠 set() 触发 actor 才会持续推进。
    mark.set(bots.botPhaseState(phase), size, false);
    observeBot(host, label);
  }

  /** 不可见的 Canvas 不继续绘制；重新可见时按当前状态重挂。 */
  function observeBot(host, label) {
    if (!('IntersectionObserver' in window)) return;
    if (!botObserver) {
      botObserver = new IntersectionObserver((entries) => {
        for (const entry of entries) {
          const n = entry.target;
          if (entry.isIntersecting) {
            // observe() 会立刻回调一次 isIntersecting=true；已挂载的宿主必须跳过，
            // 否则刚创建的 Canvas 会被销毁重建（死循环重挂）。
            if (botMarks.has(n)) continue;
            void mountBot(n, n.dataset.botSource, n.dataset.botState, Number(n.dataset.brandSize) || 22, n.dataset.brandLabel || '');
          } else {
            // 滚出视口只回收 Canvas，保留 observer 订阅；滚回来才能自动重挂。
            releaseBot(n, false);
          }
        }
      }, { rootMargin: '80px' });
    }
    host.dataset.brandLabel = label || '';
    botObserver.observe(host);
  }

  function disposeAllBots() {
    for (const host of [...botMarks.keys()]) releaseBot(host);
  }

  function shutdownBots() {
    disposeAllBots();
    if (botObserver) { botObserver.disconnect(); botObserver = null; }
  }

  window.OMBBrand = { renderBrand, mountBot, releaseBot, disposeAllBots, shutdownBots, sourceKey };
})();
