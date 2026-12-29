/**
 * 按文案推断提示语气。设置页 / 引导页 / 插件市场共用同一份判断，
 * 避免同一个词在不同页面显示成不同颜色。
 *
 * error：失败、校验不通过、值非法
 * busy ：进行中
 * ok   ：其余（真正的成功）
 */
export function statusTone(text) {
  const value = String(text || '').trim();
  if (!value) return 'idle';
  if (/失败|错误|无法|不能|必须|未检测|无效|非负|不合法|超时|拒绝|未登记|未设置|请先|请输入|请填写|请选择/.test(value)) {
    return 'error';
  }
  if (/中…|中\.\.\.|正在|检测中/.test(value)) return 'busy';
  return 'ok';
}

/** 语气对应的 ARIA 属性。 */
export function toneAria(tone) {
  return tone === 'error'
    ? { role: 'alert', 'aria-live': 'assertive' }
    : { role: 'status', 'aria-live': 'polite' };
}

/** 统一格式化添加 Agent 后的状态回显（包含 MCP 接入/刷新/复用/冲突/共享配置提示）。 */
export function formatAddAgentStatus(name, result) {
  const mcp = result && result.mcp;
  if (!mcp) return '已添加 ' + name;
  if (mcp.error) return joinSentence('已添加 ' + name + '，但 MCP 接入失败：' + mcp.error, mcp.warning);
  if (mcp.refreshed) return joinSentence('已添加 ' + name + '（已刷新 MCP 接入', mcp.warning) + '）';
  if (mcp.installed) return joinSentence('已添加 ' + name + '（已自动接入 MCP', mcp.warning) + '）';
  if (mcp.reused) return joinSentence('已添加 ' + name + '（已复用 MCP 接入', mcp.warning) + '）';
  return joinSentence(joinSentence('已添加 ' + name, mcp.warning), mcp.reason);
}

/**
 * 返回「prefix + 提示」：检查前文（prefix）末尾是否已带句读，避免「…再重试。；该配置…」；
 * 前文未带句读时用「；」分隔，保证括号内分支始终有分隔符；没有提示时原样返回 prefix。
 */
function joinSentence(prefix, text = '') {
  const head = String(prefix || '').trimEnd();
  const value = String(text || '').trim();
  if (!value) return head;
  return /[。！？；，、]$/.test(head) ? head + value : head + '；' + value;
}
