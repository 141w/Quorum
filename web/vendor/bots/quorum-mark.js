/**
 * Quorum 群主专属标记 · 六人会诊分层动画
 *
 * 新 logo 天生分层：6 个不同形状的成员手拉手围成一圈 + 中心灰色菱形（群主）。
 * 通用 bot 系统靠透明轮廓推身体形状并上色，对这张多色手绘图会变形/染色，
 * 所以这里提供同构的轻量绘制器（set/dispose），由 omb-brand.js 的 mountBot 分流。
 *
 * 四相位（与 botPhaseState 对齐）：
 *   idle    整圈缓慢呼吸 6s，中心菱形微摆 ±3°
 *   working 六成员依次点亮（0.3s 间隔），中心菱形稳定；外环的绿弧由 drawHud 负责
 *   asking  六成员安静，中心菱形一次性 question 脉冲
 *   done    成员依次回到全彩，中心菱形轻落定
 *
 * 只动 opacity / transform / 整画布缩放，不改布局；prefers-reduced-motion 下退化为静态。
 */

const LAYERS = [
    'assets/quorum/01_peach_circle.png',
    'assets/quorum/02_yellow_square.png',
    'assets/quorum/03_green_triangle.png',
    'assets/quorum/04_blue_cloud.png',
    'assets/quorum/05_flower_petal.png',
];
const CENTER = 'assets/quorum/06_gray_diamond.png';
const BASE = 'assets/quorum/mark-256.png';
const CLOCK = () => performance.now() / 1000;
const images = new Map();

function loadImage(url) {
    let p = images.get(url);
    if (!p) {
        p = new Promise((resolve, reject) => {
            const im = new Image();
            im.onload = () => resolve(im);
            im.onerror = () => reject(new Error('quorum-mark: 素材加载失败 ' + url));
            im.src = url;
        });
        images.set(url, p);
    }
    return p;
}

/**
 * @param canvas  宿主 canvas（由 mountBot 创建并挂进 .hud-logo）
 * @param initial {size, phase}  phase ∈ idle | working | asking | done
 * @returns {{set, dispose}|null}
 */
export function createQuorumMark(canvas, initial = { size: 22, phase: 'idle' }) {
    const ctx = canvas.getContext('2d');
    if (!ctx)
        return null;

    const media = matchMedia('(prefers-reduced-motion: reduce)');
    let disposed = false;
    let ready = false;
    let raf = 0;
    let size = initial.size || 22;
    let phase = initial.phase || 'idle';
    let phaseStart = CLOCK();
    let layers = [], center = null, base = null;

    Promise.all([
        ...LAYERS.map(loadImage),
        loadImage(CENTER),
        loadImage(BASE).catch(() => null),
    ]).then((vals) => {
        if (disposed)
            return;
        layers = vals.slice(0, LAYERS.length);
        center = vals[LAYERS.length];
        base = vals[LAYERS.length + 1];
        ready = true;
        arrange();
        paint();
    }).catch(() => {
        // 素材失败：不占着 canvas，交给调用方回落静态图
        if (!disposed)
            onFail?.();
    });

    let onFail = null;
    const fail = (cb) => { onFail = cb; };
    const arrange = () => {
        const dpr = window.devicePixelRatio || 1;
        const side = Math.max(1, Math.round(size * dpr));
        if (canvas.width !== side || canvas.height !== side) {
            canvas.width = canvas.height = side;
            canvas.style.width = canvas.style.height = size + 'px';
        }
    };
    const draw = (im, scale, alpha, cx, cy, s) => {
        if (!im || alpha <= 0)
            return;
        const w = s * scale, h = s * scale;
        ctx.globalAlpha = Math.max(0, Math.min(1, alpha));
        ctx.drawImage(im, cx - w / 2, cy - h / 2, w, h);
    };

    const paint = () => {
        if (disposed || !ready)
            return;
        const now = CLOCK(), elapsed = now - phaseStart;
        const dpr = window.devicePixelRatio || 1, s = size * dpr;
        const cx = s / 2, cy = s / 2;
        ctx.clearRect(0, 0, s, s);
        arrange();

        if (media.matches) {
            // 降级：只画合成好的静态主图，不分层、不动。
            draw(base || layers[0], 1, 1, cx, cy, s);
            return;
        }

        let whole = 1;
        if (phase === 'idle')
            whole = 1 + 0.03 * Math.sin(elapsed * Math.PI * 2 / 6); // 6s 呼吸

        ctx.save();
        ctx.translate(cx, cy);
        ctx.scale(whole, whole);
        ctx.translate(-cx, -cy);

        const lit = phase === 'working'
            ? layers.map((_, i) => {
                const t = (elapsed - i * 0.3) % 1.8;
                return t < 0 ? 0 : 0.55 + 0.45 * Math.exp(-Math.pow((t - 0.45) * 4, 2));
            })
            : layers.map(() => 1);

        for (let i = 0; i < layers.length; i++)
            draw(layers[i], 1, lit[i], cx, cy, s);

        if (center) {
            let cs = 1;
            if (phase === 'idle')
                cs = 1 + 0.03 * Math.sin(elapsed * Math.PI * 2 / 7);
            else if (phase === 'asking') {
                const t = Math.min(1, elapsed / 0.6);
                cs = 1 + 0.15 * Math.sin(t * Math.PI);
            } else if (phase === 'done') {
                const t = Math.min(1, elapsed / 0.9);
                cs = 1 + 0.08 * (1 - t) * Math.sin(t * Math.PI * 2);
            }
            draw(center, cs, 1, cx, cy, s);
        }
        ctx.restore();

        if (phase !== 'idle')
            raf = requestAnimationFrame(paint);
    };

    const schedule = () => {
        cancelAnimationFrame(raf);
        if (!media.matches && phase !== 'idle')
            raf = requestAnimationFrame(paint);
        else
            paint();
    };

    return {
        /** 与 createBotMark 同构；state 是 botPhaseState() 产出的对象，phase 从 look 推。 */
        set(state, nextSize, hovered = false) {
            size = nextSize || size;
            const look = state && state.look;
            const next = look === 'plain' || look === 'thinking' || (typeof look === 'string' && look.startsWith('tool-'))
                ? 'working'
                : look === 'permission' || look === 'question' || look === 'plan'
                    ? 'asking'
                    : look === 'done' ? 'done' : 'idle';
            if (next !== phase) {
                phase = next;
                phaseStart = CLOCK();
            }
            arrange();
            schedule();
        },
        /** 供调用方注册素材失败回落（异步）。 */
        onNoArtwork: fail,
        dispose() {
            disposed = true;
            cancelAnimationFrame(raf);
            layers = [];
            center = base = null;
            if (canvas) {
                canvas.width = canvas.height = 0;
            }
        },
    };
}
