"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.canonicalRuntime = canonicalRuntime;
exports.isSafeProviderSessionId = isSafeProviderSessionId;
exports.encodeDshCwdDir = encodeDshCwdDir;
exports.resolveBundledDesktopCli = resolveBundledDesktopCli;
exports.buildDesktopDeepLink = buildDesktopDeepLink;
exports.hasLocalLedgerSupport = hasLocalLedgerSupport;
exports.isDesktopSessionLocked = isDesktopSessionLocked;
/**
 * 混合桌面端运行时归一、安全深链与写锁探测。
 * 只做本地只读判断，不启动进程、不修改桌面端账本。
 */
const node_fs_1 = require("node:fs");
const node_os_1 = require("node:os");
const node_path_1 = require("node:path");
/** 将桌面派生 id/runtime 归一为核心引擎族。 */
function canonicalRuntime(runtimeOrId) {
    const raw = String(runtimeOrId || '').trim().toLowerCase();
    if (raw === 'dsh-desktop' || raw === 'dsh-main' || raw === 'deepseek-harness')
        return 'dsh';
    if (raw === 'codex-desktop' || raw === 'openai-codex')
        return 'codex';
    if (raw === 'qoder-cn' || raw === 'qoder-desktop')
        return 'qoder';
    return raw.replace(/-desktop$/, '');
}
/** 只允许安全 provider session id：字母数字起头，不含路径分隔符。 */
function isSafeProviderSessionId(value) {
    return typeof value === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,127}$/.test(value);
}
/** DSH 会话目录名规则：/Users/foo/bar -> --Users-foo-bar--。 */
function encodeDshCwdDir(cwd) {
    const trimmed = String(cwd || '').replace(/\/+$/, '');
    return '--' + trimmed.replace(/^\/+/, '').replace(/\//g, '-') + '--';
}
/** 探测随包 CLI；本机 DeepSeek Harness 有内置 dsh，不依赖全局 PATH。 */
function resolveBundledDesktopCli(runtimeOrId) {
    const family = canonicalRuntime(runtimeOrId);
    const roots = ['/Applications', (0, node_path_1.join)((0, node_os_1.homedir)(), 'Applications')];
    if (family === 'dsh') {
        for (const root of roots) {
            const p = (0, node_path_1.join)(root, 'DeepSeek Harness.app', 'Contents', 'Resources', 'runtime', 'cli', 'bin', 'dsh');
            if ((0, node_fs_1.existsSync)(p))
                return p;
        }
    }
    if (family === 'qoder') {
        for (const bin of ['qoderclicn', 'qodercli']) {
            for (const dir of [(0, node_path_1.join)((0, node_os_1.homedir)(), '.qoder-cn', 'bin'), (0, node_path_1.join)((0, node_os_1.homedir)(), '.qoder', 'bin'), '/usr/local/bin', '/opt/homebrew/bin']) {
                const p = (0, node_path_1.join)(dir, bin);
                if ((0, node_fs_1.existsSync)(p))
                    return p;
            }
        }
    }
    return null;
}
/** 只允许白名单深链；sessionId 必过安全正则。 */
function buildDesktopDeepLink(runtimeOrId, sessionId) {
    const family = canonicalRuntime(runtimeOrId);
    if (family === 'codex')
        return isSafeProviderSessionId(sessionId) ? 'codex://threads/' + sessionId : null;
    if (family === 'dsh')
        return 'dsh://open';
    return null;
}
function hasLocalLedgerSupport(runtimeOrId) {
    const family = canonicalRuntime(runtimeOrId);
    return family === 'claude' || family === 'dsh' || family === 'codex' || family === 'qoder' || family === 'opencode';
}
/** 桌面端是否正持有该会话写锁：防止 Hub 无头续接与前台窗口并发写坏账本。 */
function isDesktopSessionLocked(runtimeOrId, cwd, sessionId, overrides) {
    if (!isSafeProviderSessionId(sessionId))
        return { locked: false };
    const family = canonicalRuntime(runtimeOrId);
    if (family === 'dsh') {
        const dshHome = overrides?.dshHome || process.env.DSH_HOME || (0, node_path_1.join)((0, node_os_1.homedir)(), '.dsh');
        const dir = sessionId.startsWith('session-') ? sessionId : 'session-' + sessionId;
        const lock = (0, node_path_1.join)(dshHome, 'sessions', encodeDshCwdDir(cwd), dir, 'session.lock');
        if ((0, node_fs_1.existsSync)(lock))
            return { locked: true, reason: '该会话已在 DeepSeek Harness 桌面端打开并占用，请直接在吸附窗口继续输入' };
    }
    if (family === 'codex') {
        const codexHome = overrides?.codexHome || process.env.CODEX_HOME || (0, node_path_1.join)((0, node_os_1.homedir)(), '.codex');
        const lock = (0, node_path_1.join)(codexHome, 'thread-writer-locks', sessionId + '.lock');
        if ((0, node_fs_1.existsSync)(lock))
            return { locked: true, reason: '该会话已在 Codex 桌面端打开并锁定，请直接在吸附窗口继续输入' };
    }
    return { locked: false };
}
//# sourceMappingURL=desktop-runtime.js.map