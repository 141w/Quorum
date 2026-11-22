// Quorum 没有配额窗口，markWindows 整条链路用不到；只保留 markTrack。
// 原文件还从 ../quota-rows.ts 引 blockRows / quotaAccountKey，此处不再需要。
import { MAX_USAGE_ITEMS } from "./arcs.js";
// 本地桩：原文件从 ../quota-rows.ts 引这两个。Quorum 没有配额窗口，
// markWindows() 整条链路不会被 Simple 侧边栏调用；保留签名只为维持原样。
const blockRows = (rows) => rows;
const quotaAccountKey = (row) => String(row.vendor ?? '');
/** An item's share as drawn: 0 to 100, and 0 without one. */
export const itemShare = (percent) => percent == null || !Number.isFinite(percent)
    ? 0
    : Math.max(0, Math.min(100, percent));
/** The windows a Simple mark draws, in the panel's order: those the panel
 * shows of the account that holds the agent's tightest window (its last
 * reading's, while every window waits on a failed read), at most four. An
 * agent with no window, such as one billed by balance alone, draws none. */
export function markWindows(vendor, layout, now = Date.now()) {
    const shown = vendor.quotas.filter((row) => blockRows([row], layout?.blocks?.[row.vendor]).length);
    if (!shown.length)
        return [];
    const live = shown.filter((q) => q.usedPercent != null && q.status !== "stale");
    const pool = live.length
        ? live
        : shown.filter((q) => q.usedPercent != null && !resetPassed(q, now));
    const tightest = pool.reduce((a, b) => (!a || b.usedPercent > a.usedPercent ? b : a), undefined);
    const account = quotaAccountKey(tightest ?? shown[0]);
    const rows = shown.filter((q) => quotaAccountKey(q) === account);
    return blockRows(rows, layout?.blocks?.[rows[0].vendor]).slice(0, MAX_USAGE_ITEMS);
}
export function resetPassed(q, now) {
    const reset = q.resetAt ? Date.parse(q.resetAt) : NaN;
    return reset <= now;
}
/** The track under a Simple mark's arcs and bars. */
export const markTrack = (light) => light ? "#0000000f" : "#ffffff1a";
