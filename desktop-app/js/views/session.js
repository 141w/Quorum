/* ============================================================
   Quorum Desktop — Session View
   Matches test/desktop-session.html style exactly
   Three-panel: sidebar | chat feed | right panel
   ============================================================ */

window.ViewSession = function(params) {
  const uuid = params.uuid;
  let ws = null;
  let session = null;
  let messages = [];
  let toolExecutions = [];
  let streamingBuf = '';
  let streamingAgent = '';
  let rightTab = 'tools';
  let destroyed = false;

  const view = { init() { load(); }, destroy() { cleanup(); } };

  async function load() {
    try {
      session = await API.sessions.get(uuid);
      await render();
      connectWs();
    } catch (e) {
      document.getElementById('view-content').innerHTML =
        `<div style="padding:48px;color:var(--danger);">Failed to load session: ${App.escapeHtml(e.message)}</div>`;
    }
  }

  function cleanup() { destroyed = true; if (ws) { ws.close(); ws = null; } }

  async function render() {
    const el = document.getElementById('view-content');
    if (!el || destroyed) return;
    const isRunning = session.status === 'running';
    const statusColor = session.status === 'completed' ? 'var(--success)' : session.status === 'running' ? 'var(--accent)' : session.status === 'paused' ? 'var(--warning)' : 'var(--ash)';

    el.innerHTML = `
      <!-- Titlebar -->
      <div class="titlebar">
        <div class="titlebar-left">
          <span class="titlebar-title">${App.escapeHtml(session.title)}</span>
          <span style="font-size:10px;padding:2px 6px;border-radius:4px;font-weight:500;background:${statusColor}22;color:${statusColor}">● ${session.status.toUpperCase()}</span>
        </div>
        <div class="titlebar-right">
          ${isRunning ? '<button class="titlebar-btn" id="btn-pause">? Pause</button>' : ''}
          ${session.status === 'paused' ? '<button class="titlebar-btn" id="btn-resume">? Resume</button>' : ''}
          ${isRunning ? '<button class="titlebar-btn" id="btn-advance">? Advance</button>' : ''}
        </div>
      </div>

      <!-- Body: Chat + Right Panel -->
      <div style="flex:1;display:flex;overflow:hidden;">
        <!-- Chat Panel -->
        <div style="flex:1;display:flex;flex-direction:column;overflow:hidden;">
          <div id="chat-feed" style="flex:1;overflow-y:auto;padding:16px 20px;"></div>
          <div style="padding:10px 16px;border-top:1px solid var(--hairline);display:flex;gap:8px;align-items:flex-end;">
            <textarea id="chat-input" placeholder="Type a message or @mention an agent... (Esc to cancel)" style="flex:1;font-family:var(--font);font-size:12px;padding:8px 12px;border:1px solid var(--hairline);border-radius:4px;background:var(--canvas);color:var(--ink);outline:none;resize:none;min-height:36px;max-height:100px;"></textarea>
            <button class="btn-primary" id="btn-send" style="height:36px;font-size:12px;padding:4px 14px;">Send</button>
          </div>
        </div>

        <!-- Right Panel -->
        <div style="width:340px;min-width:340px;border-left:1px solid var(--hairline);display:flex;flex-direction:column;overflow:hidden;">
          <div style="display:flex;border-bottom:1px solid var(--hairline);flex-shrink:0;">
            <button class="btn-tab active" data-rtab="tools">Tools</button>
            <button class="btn-tab" data-rtab="files">Files</button>
            <button class="btn-tab" data-rtab="tasks">Tasks</button>
          </div>
          <div id="right-content" style="flex:1;overflow-y:auto;padding:12px;"></div>
        </div>
      </div>
    `;

    renderChat();
    renderRightPanel();
    bindEvents();
  }

  function bindEvents() {
    document.getElementById('btn-pause')?.addEventListener('click', () => API.sessions.pause(uuid).catch(() => {}));
    document.getElementById('btn-resume')?.addEventListener('click', () => { API.sessions.resume(uuid).catch(() => {}); connectWs(); });
    document.getElementById('btn-advance')?.addEventListener('click', () => API.sessions.advance(uuid).catch(() => {}));

    const input = document.getElementById('chat-input');
    document.getElementById('btn-send')?.addEventListener('click', sendChat);
    input?.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); sendChat(); } });

    document.querySelectorAll('[data-rtab]').forEach(tab => {
      tab.addEventListener('click', () => {
        rightTab = tab.dataset.rtab;
        document.querySelectorAll('[data-rtab]').forEach(t => t.classList.toggle('active', t === tab));
        renderRightPanel();
      });
    });
  }

  async function sendChat() {
    const input = document.getElementById('chat-input');
    const text = input?.value?.trim();
    if (!text) return;
    input.value = '';
    const mention = text.match(/^@(\w+)\s+(.*)/s);
    try {
      if (mention) await API.sessions.chat(uuid, mention[2], mention[1]);
      else await API.sessions.chat(uuid, text);
    } catch (e) { console.error('Send failed:', e); }
  }

  function connectWs() {
    if (ws) ws.close();
    ws = new WsClient();
    ws.connect(uuid, handleWsEvent);
  }

  function handleWsEvent(event) {
    if (destroyed) return;
    switch (event.event) {
      case 'agent.message.start':
        streamingAgent = event.payload?.from_agent || '';
        streamingBuf = '';
        renderChat();
        break;
      case 'agent.message.chunk':
        streamingBuf += event.payload?.content || '';
        renderChat();
        break;
      case 'agent.message.done':
        if (streamingAgent) {
          messages.push({
            from_agent: streamingAgent,
            content: event.payload?.content || streamingBuf,
            message_type: event.payload?.message_type || 'PROPOSE',
            confidence: event.payload?.confidence,
          });
        }
        streamingBuf = '';
        streamingAgent = '';
        renderChat();
        break;
      case 'agent.thinking':
        streamingAgent = event.payload?.from_agent || '';
        streamingBuf = '';
        renderChat();
        break;
      case 'tool.execution.start':
        toolExecutions.push({
          tool_call_id: event.payload?.tool_call_id,
          tool_label: event.payload?.tool_label || event.payload?.tool_name || 'tool',
          args: event.payload?.args || '',
          status: 'running',
          elapsed_ms: 0,
        });
        renderChat();
        renderRightPanel();
        break;
      case 'tool.execution.end':
        const te = toolExecutions.find(t => t.tool_call_id === event.payload?.tool_call_id);
        if (te) {
          te.result = event.payload?.result || '';
          te.success = event.payload?.success;
          te.elapsed_ms = event.payload?.elapsed_ms || 0;
          te.status = event.payload?.success ? 'completed' : 'failed';
        }
        renderChat();
        renderRightPanel();
        break;
      case 'confidence.updated':
        if (event.payload?.confidence != null) {
          session.confidence_score = event.payload.confidence;
          renderChat();
        }
        break;
      case 'session.compacted':
        messages.push({ from_agent: 'system', content: 'Context compacted — history shortened to fit context window' });
        renderChat();
        break;
      case 'session.completed':
        session.status = 'completed';
        render();
        break;
      case 'session.paused':
        session.status = 'paused';
        render();
        break;
    }
  }

  function renderChat() {
    const feed = document.getElementById('chat-feed');
    if (!feed) return;
    let html = '';

    // Confidence bar
    const lastConf = messages.filter(m => m.confidence != null).pop();
    const conf = lastConf?.confidence ?? session.confidence_score ?? 50;
    const confColor = App.getConfidenceColor(conf);
    html += `<div style="display:flex;align-items:center;gap:8px;padding:4px 0 12px;">
      <span style="font-size:11px;color:var(--ash)">Confidence</span>
      <div style="flex:1;height:4px;background:var(--hairline);border-radius:2px;overflow:hidden;">
        <div style="height:100%;width:${conf}%;background:${confColor};border-radius:2px;transition:width 0.5s;"></div>
      </div>
      <span style="font-size:12px;font-weight:600;min-width:36px;text-align:right;color:${confColor}">${Math.round(conf)}%</span>
    </div>`;

    // Messages
    for (const msg of messages) {
      // System message
      if (msg.from_agent === 'system') {
        html += `<div class="sys-msg">
          <span class="dot" style="background:var(--success)"></span>
          ${App.escapeHtml(msg.content)}
        </div>`;
        continue;
      }

      const color = App.getAgentColor(msg.from_agent);
      const name = App.getAgentName(msg.from_agent);
      const typeClass = App.getMsgTypeClass(msg.message_type);

      html += `<div class="msg">
        <div class="msg-header">
          <span class="msg-agent" style="color:${color}">${name}</span>
          <span class="msg-type ${typeClass}">${msg.message_type}</span>
          ${msg.confidence != null ? `<span class="msg-confidence">conf: ${Math.round(msg.confidence)}</span>` : ''}
        </div>
        <div class="msg-body">${App.renderMarkdown(msg.content)}</div>
      </div>`;
    }

    // Streaming message
    if (streamingBuf && streamingAgent) {
      html += `<div class="msg">
        <div class="msg-header">
          <span class="msg-agent" style="color:${App.getAgentColor(streamingAgent)}">${App.getAgentName(streamingAgent)}</span>
        </div>
        <div class="msg-body">${App.renderMarkdown(streamingBuf)}</div>
      </div>`;
    } else if (streamingAgent) {
      html += `<div class="sys-msg">
        <span class="dot" style="background:var(--accent)"></span>
        ${App.getAgentName(streamingAgent)} is thinking...
      </div>`;
    }

    feed.innerHTML = html;
    feed.scrollTop = feed.scrollHeight;
  }

  function renderRightPanel() {
    const el = document.getElementById('right-content');
    if (!el) return;
    if (rightTab === 'tools') renderToolsTab(el);
    else if (rightTab === 'files') el.innerHTML = '<div style="color:var(--ash);font-size:12px;padding:12px 0;">File changes will appear here during execution.</div>';
    else if (rightTab === 'tasks') el.innerHTML = '<div style="color:var(--ash);font-size:12px;padding:12px 0;">Tasks will appear here after decomposition.</div>';
  }

  function renderToolsTab(el) {
    if (toolExecutions.length === 0) {
      el.innerHTML = '<div style="color:var(--ash);font-size:12px;padding:12px 0;">No tool calls yet.</div>';
      return;
    }

    let html = `<div style="font-size:10px;color:var(--ash);text-transform:uppercase;letter-spacing:0.5px;margin-bottom:8px;font-weight:600;">Tool Calls (${toolExecutions.length})</div>`;

    for (const te of toolExecutions) {
      const icon = te.status === 'completed' ? (te.success ? '?' : '?') : '?';
      const iconClass = te.status === 'completed' ? (te.success ? 'ok' : '') : 'running';
      const time = te.elapsed_ms ? (te.elapsed_ms < 1000 ? te.elapsed_ms + 'ms' : (te.elapsed_ms / 1000).toFixed(1) + 's') : '...';
      html += `<div class="tool-item">
        <span class="tool-icon ${iconClass}">${icon}</span>
        <div class="tool-info">
          <div class="tool-name">${App.escapeHtml(te.tool_label)}</div>
          ${te.args ? `<div class="tool-args">${App.escapeHtml(typeof te.args === 'string' ? te.args : JSON.stringify(te.args)).slice(0, 80)}</div>` : ''}
        </div>
        <span class="tool-time">${time}</span>
      </div>`;
    }

    // File changes section
    const completedTools = toolExecutions.filter(t => t.status === 'completed');
    if (completedTools.length > 0) {
      html += `<div style="margin-top:16px;font-size:10px;color:var(--ash);text-transform:uppercase;letter-spacing:0.5px;margin-bottom:8px;font-weight:600;">File Changes</div>`;
      for (const te of completedTools) {
        if (te.tool_label === 'write_file' || te.tool_label === 'edit_file') {
          const icon = te.tool_label === 'write_file' ? '+' : '~';
          const iconColor = te.tool_label === 'write_file' ? 'var(--success)' : 'var(--warning)';
          const filePath = te.args?.path || te.args || '';
          html += `<div class="tool-item">
            <span class="tool-icon" style="color:${iconColor}">${icon}</span>
            <div class="tool-info">
              <div class="tool-name" style="color:${iconColor}">${App.escapeHtml(typeof filePath === 'string' ? filePath : '')}</div>
              <div class="tool-args">${te.tool_label === 'write_file' ? 'created' : 'modified'}</div>
            </div>
          </div>`;
        }
      }
    }

    el.innerHTML = html;
  }

  return view;
};


