/* 从工作台的群聊入口进入 OpenMausBot 风格会诊页（不触碰 app.js 主体）。 */
(function () {
  'use strict';
  const params = new URLSearchParams(location.search);
  // ?omb=1 时自动跳转；或在主界面点击 Quorum 行时由调用方触发 window.__ombOpen()
  window.__ombOpen = function () {
    if (location.pathname.endsWith('/omb.html')) return;
    location.href = 'omb.html' + (location.search.includes('shell=') ? '?shell=1' : '');
  };
  if (params.get('omb') === '1') {
    document.addEventListener('DOMContentLoaded', () => setTimeout(window.__ombOpen, 0));
  }
})();
