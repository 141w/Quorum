/**
 * 安全 Markdown 渲染器：全程用 DOM API 构建节点，内容一律走 textContent，不做原始标记注入。
 * 为什么不用现成解析器：omb.html 有严格 CSP，且 Agent 输出不可信；自己只实现需要的子集，
 * 攻击面比引一个大而全的库小得多。
 *
 * 支持：围栏代码块（带复制）、行内代码、加粗、无序/有序列表、简单表格、http(s) 链接。
 * 链接只放行 http/https；javascript:/data:/file: 一律降级成纯文本。
 */
(function () {
  'use strict';

  const ALLOWED_LINK = /^https?:\/\//i;

  // Markdown DOM 由第三方渲染器直接创建，无法挂 Astryx 组件。
  // 这里用主题 token 驱动内联样式，保持与原 .bubble .md-* 规则一致。
  const MARKDOWN_STYLES = {
    'md-p': {margin: '0 0 8px', fontSize: '14px', fontWeight: 400, lineHeight: '20.0004px', color: 'light-dark(#000000, #ffffff)'},
    'md-code': {margin: '8px 0', border: '1px solid var(--color-border)', borderRadius: '10px', overflow: 'hidden', background: 'color-mix(in srgb, var(--color-text-primary) 4%, transparent)'},
    'md-code-head': {display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', padding: '4px 10px', borderBottom: '1px solid var(--color-border)'},
    'md-code-lang': {fontSize: '11px', color: 'var(--color-text-disabled)', fontFamily: 'var(--font-family-code)'},
    'md-copy': {font: 'inherit', fontSize: '11px', color: 'var(--color-text-secondary)', background: 'transparent', border: '0', borderRadius: '6px', padding: '2px 8px', cursor: 'pointer'},
    'md-code-body': {margin: '0', padding: '10px', overflowX: 'auto', fontFamily: 'var(--font-family-code)', fontSize: '12px', lineHeight: '1.55', color: 'var(--color-text-primary)'},
    'md-code-inline': {fontFamily: 'var(--font-family-code)', fontSize: 'var(--quorum-md-code-size)', lineHeight: 'var(--quorum-md-code-line)', padding: 'var(--quorum-md-code-padding)', borderRadius: '5px', color: 'light-dark(#000000, #ffffff)', background: 'var(--quorum-md-code-bg)'},
    'md-list': {margin: '6px 0', paddingInlineStart: '20px'},
    'md-table': {borderCollapse: 'collapse', margin: '8px 0', fontSize: '12px'},
    'md-link': {color: 'var(--color-accent)', textDecoration: 'none'},
  };

  function el(tag, cls, text) {
    const n = document.createElement(tag);
    if (cls) {
      n.className = cls;
      Object.assign(n.style, MARKDOWN_STYLES[cls] || {});
      if (cls === 'md-copy') {
        n.addEventListener('mouseenter', () => { n.style.background = 'var(--quorum-raised-hover)'; n.style.color = 'var(--color-text-primary)'; });
        n.addEventListener('mouseleave', () => { n.style.background = 'transparent'; n.style.color = 'var(--color-text-secondary)'; });
      }
      if (cls === 'md-link') {
        n.addEventListener('mouseenter', () => { n.style.textDecoration = 'underline'; });
        n.addEventListener('mouseleave', () => { n.style.textDecoration = 'none'; });
      }
    }
    if (text !== undefined && text !== null) n.textContent = String(text);
    return n;
  }

  /** 行内：`code`、**bold**、[text](url) 与裸 http(s) 链接。全部作为文本节点落盘。 */
  function renderInline(text) {
    const frag = document.createDocumentFragment();
    let buf = '';
    let i = 0;
    function flush() { if (buf) { frag.appendChild(document.createTextNode(buf)); buf = ''; } }

    while (i < text.length) {
      let ch = text.charAt(i);

      if (ch === '`') {
        let end = text.indexOf('`', i + 1);
        if (end > i + 1) {
          flush();
          frag.appendChild(el('code', 'md-code-inline', text.slice(i + 1, end)));
          i = end + 1;
          continue;
        }
      }

      if (ch === '*' && text.charAt(i + 1) === '*') {
        let bend = text.indexOf('**', i + 2);
        if (bend > i + 2) {
          flush();
          frag.appendChild(el('strong', '', text.slice(i + 2, bend)));
          i = bend + 2;
          continue;
        }
      }

      if (ch === '[') {
        let close = text.indexOf(']', i + 1);
        if (close > i) {
          let paren = text.indexOf('(', close + 1);
          let parenEnd = paren > 0 ? text.indexOf(')', paren + 1) : -1;
          if (paren === close + 1 && parenEnd > paren) {
            let label = text.slice(i + 1, close);
            let href = text.slice(paren + 1, parenEnd).trim();
            flush();
            if (ALLOWED_LINK.test(href)) frag.appendChild(buildLink(label, href));
            else frag.appendChild(document.createTextNode(label));
            i = parenEnd + 1;
            continue;
          }
        }
      }

      if ((ch === 'h' || ch === 'H') && (i === 0 || /\s/.test(text.charAt(i - 1)))) {
        let m = /^https?:\/\/[^\s<>()\[\]]+/i.exec(text.slice(i));
        if (m) {
          flush();
          frag.appendChild(buildLink(m[0], m[0]));
          i += m[0].length;
          continue;
        }
      }

      buf += ch;
      i++;
    }
    flush();
    return frag;
  }

  function buildLink(label, href) {
    const a = el('a', 'md-link', label);
    a.href = href;
    a.rel = 'noopener noreferrer';
    a.target = '_blank';
    a.addEventListener('click', function (e) {
      e.preventDefault();
      let s = window.shell;
      if (s && typeof s.openExternal === 'function') {
        void Promise.resolve(s.openExternal(href)).catch(function () { /* 打不开就算了 */ });
        return;
      }
      try { window.open(href, '_blank', 'noopener'); } catch (err) { /* 预览态无窗口 */ }
    });
    return a;
  }

  function buildCodeBlock(lang, code) {
    const wrap = el('div', 'md-code');
    const headEl = el('div', 'md-code-head');
    headEl.appendChild(el('span', 'md-code-lang', lang || 'text'));
    let btn = el('button', 'md-copy', '复制');
    btn.type = 'button';
    btn.addEventListener('click', function () {
      copyText(code).then(function (ok) {
        btn.textContent = ok ? '已复制' : '复制失败';
        setTimeout(function () { btn.textContent = '复制'; }, 1400);
      });
    });
    headEl.appendChild(btn);
    wrap.appendChild(headEl);
    wrap.appendChild(el('pre', 'md-code-body', code));
    return wrap;
  }

  /** 复制：优先走壳桥；浏览器预览回落 clipboard API。 */
  function copyText(text) {
    let s = window.shell;
    if (s && typeof s.copyText === 'function') {
      return Promise.resolve(s.copyText(text)).then(function () { return true; }).catch(function () { return false; });
    }
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      return navigator.clipboard.writeText(text).then(function () { return true; }).catch(function () { return false; });
    }
    return Promise.resolve(false);
  }

  function isTableRow(line) { return /^\s*\|.*\|\s*$/.test(line); }
  function isTableSep(line) { return /^\s*\|[\s:|-]+\|\s*$/.test(line); }
  function splitRow(line) {
    return line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map(function (c) { return c.trim(); });
  }

  /**
   * 把 markdown 文本渲染进宿主节点。返回宿主本身便于链式。
   * @param {HTMLElement} host 容器
   * @param {string} text markdown 源
   */
  function render(host, text) {
    host.textContent = '';
    let lines = String(text === undefined || text === null ? '' : text).split('\n');
    let i = 0;

    while (i < lines.length) {
      let line = lines[i];

      let fence = /^\s*```(\S*)\s*$/.exec(line);
      if (fence) {
        let lang = fence[1] || '';
        let body = [];
        i++;
        while (i < lines.length && !/^\s*```\s*$/.test(lines[i])) { body.push(lines[i]); i++; }
        if (i < lines.length) i++;
        host.appendChild(buildCodeBlock(lang, body.join('\n')));
        continue;
      }

      if (isTableRow(line) && i + 1 < lines.length && isTableSep(lines[i + 1])) {
        const head = splitRow(line);
        i += 2;
        const rows = [];
        while (i < lines.length && isTableRow(lines[i])) { rows.push(splitRow(lines[i])); i++; }
        host.appendChild(buildTable(head, rows));
        continue;
      }

      if (/^\s*[-*+]\s+/.test(line)) {
        let ul = el('ul', 'md-list');
        while (i < lines.length && /^\s*[-*+]\s+/.test(lines[i])) {
          let li = el('li');
          li.appendChild(renderInline(lines[i].replace(/^\s*[-*+]\s+/, '')));
          ul.appendChild(li);
          i++;
        }
        host.appendChild(ul);
        continue;
      }

      if (/^\s*\d+[.)]\s+/.test(line)) {
        let ol = el('ol', 'md-list');
        while (i < lines.length && /^\s*\d+[.)]\s+/.test(lines[i])) {
          let oli = el('li');
          oli.appendChild(renderInline(lines[i].replace(/^\s*\d+[.)]\s+/, '')));
          ol.appendChild(oli);
          i++;
        }
        host.appendChild(ol);
        continue;
      }

      if (line.trim() === '') { i++; continue; }

      let p = el('p', 'md-p');
      p.appendChild(renderInline(line));
      host.appendChild(p);
      i++;
    }
    return host;
  }

  function buildTable(head, rows) {
    const table = el('table', 'md-table');
    const thead = el('thead');
    const tr = el('tr');
    head.forEach(function (h) { const th = el('th'); th.appendChild(renderInline(h)); tr.appendChild(th); });
    thead.appendChild(tr);
    table.appendChild(thead);
    const tbody = el('tbody');
    rows.forEach(function (r) {
      const row = el('tr');
      for (let c = 0; c < head.length; c++) { const td = el('td'); td.appendChild(renderInline(r[c] === undefined ? '' : r[c])); row.appendChild(td); }
      tbody.appendChild(row);
    });
    table.appendChild(tbody);
    return table;
  }

  window.OmbMarkdown = { render: render, copyText: copyText };
})();
