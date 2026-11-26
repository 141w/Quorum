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

  var ALLOWED_LINK = /^https?:\/\//i;

  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined && text !== null) n.textContent = String(text);
    return n;
  }

  /** 行内：`code`、**bold**、[text](url) 与裸 http(s) 链接。全部作为文本节点落盘。 */
  function renderInline(text) {
    var frag = document.createDocumentFragment();
    var buf = '';
    var i = 0;
    function flush() { if (buf) { frag.appendChild(document.createTextNode(buf)); buf = ''; } }

    while (i < text.length) {
      var ch = text.charAt(i);

      if (ch === '`') {
        var end = text.indexOf('`', i + 1);
        if (end > i + 1) {
          flush();
          frag.appendChild(el('code', 'md-code-inline', text.slice(i + 1, end)));
          i = end + 1;
          continue;
        }
      }

      if (ch === '*' && text.charAt(i + 1) === '*') {
        var bend = text.indexOf('**', i + 2);
        if (bend > i + 2) {
          flush();
          frag.appendChild(el('strong', '', text.slice(i + 2, bend)));
          i = bend + 2;
          continue;
        }
      }

      if (ch === '[') {
        var close = text.indexOf(']', i + 1);
        if (close > i) {
          var paren = text.indexOf('(', close + 1);
          var parenEnd = paren > 0 ? text.indexOf(')', paren + 1) : -1;
          if (paren === close + 1 && parenEnd > paren) {
            var label = text.slice(i + 1, close);
            var href = text.slice(paren + 1, parenEnd).trim();
            flush();
            if (ALLOWED_LINK.test(href)) frag.appendChild(buildLink(label, href));
            else frag.appendChild(document.createTextNode(label));
            i = parenEnd + 1;
            continue;
          }
        }
      }

      if ((ch === 'h' || ch === 'H') && (i === 0 || /\s/.test(text.charAt(i - 1)))) {
        var m = /^https?:\/\/[^\s<>()\[\]]+/i.exec(text.slice(i));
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
    var a = el('a', 'md-link', label);
    a.href = href;
    a.rel = 'noopener noreferrer';
    a.target = '_blank';
    a.addEventListener('click', function (e) {
      e.preventDefault();
      var s = window.shell;
      if (s && typeof s.openExternal === 'function') {
        void Promise.resolve(s.openExternal(href)).catch(function () { /* 打不开就算了 */ });
        return;
      }
      try { window.open(href, '_blank', 'noopener'); } catch (err) { /* 预览态无窗口 */ }
    });
    return a;
  }

  function buildCodeBlock(lang, code) {
    var wrap = el('div', 'md-code');
    var head = el('div', 'md-code-head');
    head.appendChild(el('span', 'md-code-lang', lang || 'text'));
    var btn = el('button', 'md-copy', '复制');
    btn.type = 'button';
    btn.addEventListener('click', function () {
      copyText(code).then(function (ok) {
        btn.textContent = ok ? '已复制' : '复制失败';
        setTimeout(function () { btn.textContent = '复制'; }, 1400);
      });
    });
    head.appendChild(btn);
    wrap.appendChild(head);
    wrap.appendChild(el('pre', 'md-code-body', code));
    return wrap;
  }

  /** 复制：优先走壳桥；浏览器预览回落 clipboard API。 */
  function copyText(text) {
    var s = window.shell;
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
    var lines = String(text === undefined || text === null ? '' : text).split('\n');
    var i = 0;

    while (i < lines.length) {
      var line = lines[i];

      var fence = /^\s*```(\S*)\s*$/.exec(line);
      if (fence) {
        var lang = fence[1] || '';
        var body = [];
        i++;
        while (i < lines.length && !/^\s*```\s*$/.test(lines[i])) { body.push(lines[i]); i++; }
        if (i < lines.length) i++;
        host.appendChild(buildCodeBlock(lang, body.join('\n')));
        continue;
      }

      if (isTableRow(line) && i + 1 < lines.length && isTableSep(lines[i + 1])) {
        var head = splitRow(line);
        i += 2;
        var rows = [];
        while (i < lines.length && isTableRow(lines[i])) { rows.push(splitRow(lines[i])); i++; }
        host.appendChild(buildTable(head, rows));
        continue;
      }

      if (/^\s*[-*+]\s+/.test(line)) {
        var ul = el('ul', 'md-list');
        while (i < lines.length && /^\s*[-*+]\s+/.test(lines[i])) {
          var li = el('li');
          li.appendChild(renderInline(lines[i].replace(/^\s*[-*+]\s+/, '')));
          ul.appendChild(li);
          i++;
        }
        host.appendChild(ul);
        continue;
      }

      if (/^\s*\d+[.)]\s+/.test(line)) {
        var ol = el('ol', 'md-list');
        while (i < lines.length && /^\s*\d+[.)]\s+/.test(lines[i])) {
          var oli = el('li');
          oli.appendChild(renderInline(lines[i].replace(/^\s*\d+[.)]\s+/, '')));
          ol.appendChild(oli);
          i++;
        }
        host.appendChild(ol);
        continue;
      }

      if (line.trim() === '') { i++; continue; }

      var p = el('p', 'md-p');
      p.appendChild(renderInline(line));
      host.appendChild(p);
      i++;
    }
    return host;
  }

  function buildTable(head, rows) {
    var table = el('table', 'md-table');
    var thead = el('thead');
    var tr = el('tr');
    head.forEach(function (h) { tr.appendChild(el('th', '', h)); });
    thead.appendChild(tr);
    table.appendChild(thead);
    var tbody = el('tbody');
    rows.forEach(function (r) {
      var row = el('tr');
      for (var c = 0; c < head.length; c++) row.appendChild(el('td', '', r[c] === undefined ? '' : r[c]));
      tbody.appendChild(row);
    });
    table.appendChild(tbody);
    return table;
  }

  window.OmbMarkdown = { render: render, copyText: copyText };
})();
