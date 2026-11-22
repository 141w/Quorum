import { BotMotion } from "./bot-motion.js";
import { ClawdActor } from "./clawd-actor.js";
import { sameBotState } from "./bot-state.js";
/** One event timeline; canvas resources and both renderers are consumers of it. */
export class BotActor {
    get due() {
        return this.next;
    }
    invalidate() {
        this.next = 0;
    }
    selectRenderer(renderer) {
        if (renderer !== this.renderer) {
            this.renderer = renderer;
            this.invalidate();
        }
    }
    constructor(state, now, options = {}) {
        this.cue = null;
        this.fitted = null;
        this.renderer = null;
        this.next = 0;
        this.frame = null;
        this.state = state;
        this.motion = new BotMotion();
        this.motion.staysBot = options.staysBot ?? false;
        this.motion.arrivesAfter = options.arrivesAfter ?? 0;
        this.clawd = new ClawdActor({
            ...options,
            resumes: options.awake,
            restsHidden: false,
        });
        this.motion.set(state, now);
        if (options.awake) {
            this.motion.resume(now);
            this.clawd.resume(state, now);
        }
        else
            this.clawd.set(state, now);
    }
    fit(form) {
        if (this.fitted !== form) {
            this.fitted = form;
            this.motion.fit(form.spec);
            this.invalidate();
        }
    }
    set(state, now) {
        if (sameBotState(this.state, state))
            return false;
        this.state = state;
        this.motion.set(state, now);
        this.clawd.set(state, now);
        this.invalidate();
        return true;
    }
    playCue(cue, now) {
        if (!cue || (this.cue?.event === cue.event && this.cue.at === cue.at))
            return false;
        this.cue = cue;
        if (now - cue.at <= 3) {
            this.motion.play(cue.event, cue.at);
            this.clawd.playCue(cue, now);
            this.invalidate();
            return true;
        }
        return false;
    }
    step(now, aim, renderer = "procedural") {
        this.selectRenderer(renderer);
        if (now < this.next - 0.004) {
            return { stepped: false, renderer, due: this.next, frame: this.frame };
        }
        if (renderer === "clawd") {
            this.frame = this.clawd.step(now, aim);
            this.next = this.frame.due;
        }
        else {
            this.motion.step(now, aim);
            this.next = this.motion.wait === null ? Infinity : now + this.motion.wait;
        }
        return { stepped: true, renderer, due: this.next, frame: this.frame };
    }
}
