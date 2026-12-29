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
  const failed = '已添加 ' + name + '，但 MCP 接入失败：' + mcp.error;
  if (mcp.error) return failed + joinSentence(failed, mcp.warning);
  const refreshed = '已添加 ' + name + '（已刷新 MCP 接入';
  const installed = '已添加 ' + name + '（已自动接入 MCP';
  const reused = '已添加 ' + name + '（已复用 MCP 接入';
  if (mcp.refreshed) return refreshed + joinSentence(refreshed, mcp.warning) + '）';
  if (mcp.installed) return installed + joinSentence(installed, mcp.warning) + '）';
  if (mcp.reused) return reused + joinSentence(reused, mcp.warning) + '）';
  const base = '已添加 ' + name + joinSentence('已添加 ' + name, mcp.warning);
  return base + joinSentence(base, mcp.reason);
}

/**
 * 追加一句提示：检查前文（prefix）末尾是否已带句读，避免「…再重试。；该配置…」；
 * 前文未带句读时用「；」分隔，保证括号内分支始终有分隔符。
 */
function joinSentence(prefix, text) {
  const value = String(text || '').trim();
  if (!value) return '';
  return /[。！？；，、]$/.test(String(prefix || '').trim()) ? value : '；' + value;
}
