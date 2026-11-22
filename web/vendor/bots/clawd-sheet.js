let loading;
const canonical = new WeakMap();
const frameKey = (frame) => `${frame.name}:${frame.index}`;
const paletteIndex = (value) => value === "." ? 255 : parseInt(value, 36);
const rgba = (color) => {
    let value = color.slice(1);
    if (value.length === 3)
        value = [...value].map((digit) => digit + digit).join("");
    if (value.length === 6)
        value += "ff";
    return value.toLowerCase();
};
/** Literal JSON decoding only; frame bytes and coordinates match ClawdSpriteTable.swift. */
export function decodeClawdTable(table) {
    const sheet = {};
    for (const [name, raw] of Object.entries(table.sprites)) {
        let frame = Uint8Array.from(raw.base, paletteIndex);
        const frames = [frame];
        for (const delta of raw.deltas) {
            frame = frame.slice();
            for (const change of delta.split(","))
                if (change.length >= 2)
                    frame[parseInt(change.slice(0, -1), 36)] = paletteIndex(change.slice(-1));
            frames.push(frame);
        }
        const [left, top, width, height] = raw.a0;
        sheet[name] = {
            width: raw.w,
            height: raw.h,
            palette: raw.palette,
            frames,
            anchorX: left + Math.floor(width / 2),
            anchorY: top + height,
        };
    }
    return sheet;
}
export function loadClawd() {
    return (loading ?? (loading = fetch(new URL("./assets/clawd-sprites.json", import.meta.url).href)
        .then((response) => response.json())
        .then(decodeClawdTable)));
}
/** First identical anchored picture wins, with the canonical standing frame first. */
export function canonicalClawdFrame(sheet, frame) {
    let repeats = canonical.get(sheet);
    if (!repeats) {
        repeats = new Map();
        const first = new Map();
        const names = [
            "Walking",
            ...Object.keys(sheet)
                .filter((name) => name !== "Walking")
                .sort(),
        ];
        for (const name of names) {
            const sprite = sheet[name];
            if (!sprite)
                continue;
            const palette = sprite.palette.map(rgba);
            sprite.frames.forEach((pixels, index) => {
                const signature = [];
                pixels.forEach((ink, offset) => {
                    if (ink !== 255)
                        signature.push(`${(offset % sprite.width) - sprite.anchorX},${Math.floor(offset / sprite.width) - sprite.anchorY}:${palette[ink]}`);
                });
                const key = signature.join(";"), previous = first.get(key), here = { name, index };
                if (previous)
                    repeats.set(frameKey(here), previous);
                else
                    first.set(key, here);
            });
        }
        canonical.set(sheet, repeats);
    }
    return repeats.get(frameKey(frame)) ?? frame;
}
