export class DockMemory {
    constructor() {
        this.handed = new Map();
        this.replays = new Map();
    }
    cue(key, cue, badge, now) {
        if (!cue)
            return null;
        const before = this.handed.get(key);
        if (before?.at === cue.at && before.event === cue.event)
            return this.replays.get(key) ?? cue;
        this.handed.set(key, cue);
        this.replays.delete(key);
        if (now - cue.at > 3 &&
            ((cue.event === "failed" && badge === "failed") ||
                (cue.event === "limit-hit" && badge === "limited"))) {
            const replay = { event: cue.event, at: now };
            this.replays.set(key, replay);
            return replay;
        }
        return cue;
    }
}
export function monotonicDirection(direction, epochOffset) {
    return {
        ...direction,
        cue: direction.cue
            ? { ...direction.cue, at: direction.cue.at - epochOffset }
            : null,
    };
}
