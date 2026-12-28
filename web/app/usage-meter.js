/** 百分比取整（0–100）：SettingsView 与 QuotaView 的用量条共用同一实现。 */
export function percentOf(value, max) {
  const n = Number(value) || 0;
  const m = Number(max) || 0;
  if (m <= 0) return 0;
  return Math.max(0, Math.min(100, Math.round((n / m) * 100)));
}
