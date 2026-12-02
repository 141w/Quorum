/**
 * agent-hud bot 动画系统 · 移植入口
 *
 * 转译自 refs/agent-hud-open/src/packages/hud/src/bots/（Apache-2.0，NOTICE 见
 * web/vendor/bots/PORTED.md）。tsc 只擦类型，业务逻辑一行未改。
 *
 * 仅 ?sbc=simple 变体会动态 import 本模块；默认路径零成本。
 *
 * 对外只暴露 BotMark 需要的表面：BotActor（状态机）+ paintMark（canvas 绘制）。
 * 原 BotMark.tsx 是 React 组件，这里按同样的装配顺序改写成普通 DOM 版本。
 */
import { BotActor } from './bot-actor.js';
import { clock, paintMark } from './mark-painter.js';
import { makeForm } from './bot-form.js';
import { loadArtwork, botKey } from './artwork.js';
import { resolveVendorKey } from './agent-artwork.js';
import { botPhaseState } from './bot-state.js';
import { loadClawd } from './clawd-sheet.js';
import { releaseCanvas } from './release-canvas.js';
import { createQuorumMark } from './quorum-mark.js';
export { BotActor, paintMark, makeForm, loadArtwork, botKey, botPhaseState, loadClawd, releaseCanvas, clock, resolveVendorKey, createQuorumMark };
/**
 * 一个活的 bot 标记：装配顺序与 BotMark.tsx 的 useEffect 一致。
 *   loadArtwork → makeForm → actor.fit → (claude 才) loadClawd → paintMark
 * 返回的 wake() 在状态变化或需要重绘时调用。
 */
export function createBotMark(canvas, source, light, initial = { size: 22, state: botPhaseState('idle') }, 
/** 该 vendor 没有本地素材时回调（异步，loadArtwork 是 Promise）。
 *  调用方据此卸掉空 canvas 并补静态 logo——否则 canvas 会以
 *  300x150 的默认尺寸盖住整个图标位。 */
onNoArtwork, 
/** 锁定 bot 的位移/旋转，让它始终居于容器中心；仍保留缩放呼吸与 canvas 上的
 *  表情/眨眼动画。默认 false，不影响其他调用方。 */
pinCenter = false) {
    const ctx = canvas.getContext('2d');
    if (!ctx)
        return null;
    // BotMark.tsx 的 key = botKey(source)（归一化后的 vendor key）；loadArtwork 与
    // makeForm 必须用同一个 key，否则 spec 表查不到、form 为 null，bot 就只剩静态 logo。
    const key = resolveVendorKey(source);
    const actor = new BotActor(initial.state, clock(), { staysBot: false, arrivesAfter: 0, awake: false });
    // BotMark.tsx 用 useRef 持有 props；这里等价地包一层 { current }。
    // size 必须在 paintMark 首次 step() 之前就非 0，否则 canvas 会按 0 尺寸布局。
    const props = {
        current: {
            size: initial.size,
            state: initial.state,
            cue: null,
            enabled: true,
            hovered: false,
            parentAim: null,
            outline: 0,
        },
    };
    let wake = null;
    let painter;
    void Promise.all([
        loadArtwork(key, light),
        key === 'claude' ? loadClawd().catch(() => null) : null,
    ]).then(([artwork, sheet]) => {
        if (!artwork) {
            onNoArtwork?.();
            return;
        }
        const form = makeForm(key, artwork, light);
        if (form)
            actor.fit(form);
        if (sheet)
            actor.clawd.useSheet(sheet);
        painter = paintMark(canvas, ctx, {
            actor, key, light, artwork, form, sheet, props,
            localAim: { current: [0, 0] },
            onReady: () => { },
            pinCenter,
        });
        wake = painter.wake;
        wake();
    });
    return {
        set(state, size, hovered = false) {
            props.current.size = size;
            props.current.state = state;
            props.current.hovered = hovered;
            const changed = actor.set({ ...state, hovered }, clock());
            const played = actor.playCue(props.current.cue, clock());
            if (changed || played)
                wake?.();
            // 即使没变也强制重绘一次：painter 可能刚就绪、还没画过
            wake?.();
        },
        dispose() {
            painter?.dispose();
            wake = null;
            releaseCanvas(canvas);
        },
    };
}
