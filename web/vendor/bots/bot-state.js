export const BOT_EVENT_FRESHNESS = 3;
export const BOT_CARD_LONG_TURN = 600;
export const BOT_SIGNS = [
    "exclamation",
    "question",
    "lines",
    "cross",
    "hourglass",
    "ellipsis",
    "z",
];
export function botState(value = {}) {
    return {
        look: "idle",
        subagents: false,
        badge: null,
        hovered: false,
        holds: false,
        card: "done",
        facing: null,
        ...value,
    };
}
export const isAttention = (look) => look === "permission" || look === "question" || look === "plan";
export const isWorking = (look) => look === "compacting" ||
    look === "thinking" ||
    look.startsWith("tool-") ||
    look === "plain";
export const isCalm = (look) => look === "no-news" || look === "idle" || look === "asleep";
export const staysInPlace = (look) => isWorking(look) || isCalm(look);
export const eventRank = (event) => ({ start: 0, "limit-hit": 1, failed: 2 })[event];
export const badgeSign = (badge) => badge === "failed" ? "cross" : "hourglass";
export function shownSign(one, other) {
    if (!one || !other)
        return one ?? other;
    return BOT_SIGNS.indexOf(one) <= BOT_SIGNS.indexOf(other) ? one : other;
}
export function stillSign(state) {
    const sign = state.look === "permission"
        ? "exclamation"
        : state.look === "question"
            ? "question"
            : state.look === "plan"
                ? "lines"
                : null;
    return shownSign(sign, state.badge ? badgeSign(state.badge) : null);
}
export function botPhaseState(phase) {
    return botState(phase === "working"
        ? { look: "plain" }
        : phase === "asking"
            ? { look: "permission" }
            : phase === "done"
                ? { look: "done" }
                : phase === "opened"
                    ? { hovered: true }
                    : {});
}
export function facingFromEdge(edge) {
    return { top: "down", bottom: "up", left: "right", right: "left" }[edge];
}
export function facingAim(facing) {
    return { left: [-0.6, 0], right: [0.6, 0], up: [0, -0.6], down: [0, 0.6] }[facing];
}
export function cardForReply(start, end) {
    return start !== null && end - start >= BOT_CARD_LONG_TURN
        ? "long-done"
        : "done";
}
export function sameBotState(one, other) {
    return (one.look === other.look &&
        one.subagents === other.subagents &&
        one.badge === other.badge &&
        one.hovered === other.hovered &&
        one.holds === other.holds &&
        one.card === other.card &&
        one.facing === other.facing);
}
