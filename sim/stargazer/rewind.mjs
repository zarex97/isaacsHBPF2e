/**
 * Time rewound (guide §4.10 and §4.12), on the engine's own rewind (the automation's `sim/engine/rewind.mjs`):
 *
 * - Unmake the Moment (11th): as your turn begins, back to the start of your last turn, stunned 1 and drained 1. Unmade
 *   Again: twice a day and no longer drained. The Long Way Round: to the start of any creature's last turn. Unbroken
 *   Chain: its use comes back with the rest between fights.
 * - The Sky Answers (20th): when somebody dies, once a day, Unmake the Moment there and then, for no use of either.
 * - Rewrite the Ending (19th): when an ally dies or the party falls, the encounter over again from initiative, and the Star
 *   Chart dark for the rest of the day. Once a week: one simulated day in seven has it, as Fixed Sky's Portent.
 *
 * The policy reads the last round as a table would: what the party lost, less what the foes lost, less what a round like it
 * usually costs. Well past that, it is worth taking again. The swing undone is credited as damage kept off; the round that
 * replaces it is credited as it is fought.
 */
import { stated } from "../content.mjs";
import * as E from "../engine.mjs";
import { stateOf } from "./core.mjs";

const UNMAKE = "stargazer-class-features/unmake-the-moment";
const REWRITE = "stargazer-class-features/rewrite-the-ending";
const NEXT_ROLL = ["attack", "saving-throw", "skill"];

/** What a Build can turn back, or null below 11th. */
export function rewindConfig(level, { feats, pathHas }) {
    if (level < 11) return null;
    const again = pathHas("unmade-again");
    return {
        perDay: again ? stated("stargazer-class-features/unmade-again", 2, "twice per day") : stated(UNMAKE, 1, "once per day"),
        drained: again ? 0 : stated(UNMAKE, 1, "stunned 1 and drained 1"),
        shout: stated(UNMAKE, 2, "+2 circumstance bonus to their next roll"),
        any: pathHas("the-long-way-round"),
        perFight: feats.has("unbroken-chain"),
        skyAnswers: feats.has("the-sky-answers"),
        rewrite: level >= 19 ? { drained: stated(REWRITE, 2, "drained 2"), doomed: stated(REWRITE, 1, "doomed 1"), initiative: stated(REWRITE, 2, "+2 circumstance bonus to their initiative roll") } : null,
    };
}

/** What a spec tells the engine to keep (`spec.rewinds`). */
export const rewindsOf = (cfg) => ({ any: cfg.any, fight: !!cfg.rewrite });

/** How much worse for the party the board is than when `snap` was kept: Hit Points, with a fall and a death weighed. */
function swing(owner, snap) {
    let lost = 0;
    for (const [c, was] of snap.combatants) {
        if (c.spec.companionOf) continue;
        const ours = c.side === owner.side;
        let d = was.hp + was.temp - Math.max(0, c.hp) - c.temp;
        if (was.hp > 0 && c.hp <= 0) d += (ours ? (c.dead ? 2 : 0.6) : 0.25) * c.maxHp;
        lost += ours ? d : -d;
    }
    return lost;
}

/** What a round usually costs the party, net: the two sides' actions at what each is expected to do. */
function usual(fight, owner) {
    const side = (list) => list.filter(E.isUp).reduce((s, c) => s + 2 * Math.max(0, E.threatPerAction(fight, c)), 0);
    return side(E.foesOf(fight, owner)) - side(E.alliesOf(fight, owner));
}

const meanHp = (fight, owner) => {
    const party = fight.combatants.filter((c) => c.side === owner.side && !c.spec.companionOf);
    return party.reduce((s, c) => s + c.maxHp, 0) / Math.max(1, party.length);
};

/** The plugin's hooks, called by the core's (core.mjs), and the warning shouted after an Unmake. */
export function rewinding(cfg) {
    if (!cfg) return { hooks: {}, actions: [] };
    const ready = (m) => !m.dark && (m.unmakes ?? 0) < cfg.perDay;

    /** The price of an Unmake, paid on the board it went back to; `mark` records the use there. */
    const paid = (fight, owner, gain, feature, mark) => () => {
        const m = stateOf(owner);
        mark(m);
        m.warnRound = fight.round;
        E.addCondition(owner, { slug: "stunned", value: 1, source: null });
        if (cfg.drained) E.applyEffects(fight, owner, owner, [{ type: "condition", slug: "drained", value: cfg.drained }], feature);
        fight.telemetry.add(owner.seat, "mitigated", Math.max(0, gain), feature);
    };

    /** A death, or the whole party down: the last word, if there is one left. */
    const lastWord = (fight, owner, target) => {
        const m = stateOf(owner);
        if (!m.day || m.dark || target.side !== owner.side || target.spec.companionOf) return;
        const fallen = !fight.combatants.some((c) => c.side === owner.side && E.isUp(c));
        if (!target.dead && !fallen) return;
        if (!fallen && target !== owner && (!E.isUp(owner) || E.distance(owner, target) > 60)) return;
        // The Sky Answers; or, dead itself, the Long Way Round's use from beyond (once a week).
        const answers = cfg.skyAnswers && !m.daily.has("sky-answers");
        const beyond = !answers && cfg.any && target === owner && target.dead && m.weekly && ready(m);
        const own = fight.history?.get(owner.id)?.at(-1);
        if (own && (answers || beyond)) {
            const used = (m.unmakes ?? 0) + 1;
            const mark = answers ? (x) => x.daily.add("sky-answers") : (x) => Object.assign(x, { unmakes: used, weekly: false });
            if (fight.rewind({ of: owner.id, after: paid(fight, owner, swing(owner, own), answers ? "The Sky Answers" : "The Long Way Round", mark) })) return;
        }
        const start = fight.history?.get("start")?.at(-1);
        if (!cfg.rewrite || !m.weekly || !start) return;
        const gain = swing(owner, start);
        fight.rewind({
            start: true,
            after: () => {
                Object.assign(stateOf(owner), { weekly: false, dark: true, portents: [], speaks: 0, reactions: 0 });
                E.applyEffects(fight, owner, owner, [{ type: "condition", slug: "drained", value: cfg.rewrite.drained }, { type: "condition", slug: "doomed", value: cfg.rewrite.doomed }], "Rewrite the Ending");
                owner.focus = 0;
                owner.focusMax = 0;
                const b = cfg.rewrite.initiative;
                for (const c of E.alliesOf(fight, owner, false)) {
                    E.addEffect(c, { slug: "sg-rewritten", feature: "Rewrite the Ending", once: true, initiative: b, modifiers: [{ domains: NEXT_ROLL, value: b, type: "circumstance" }] }, owner.id);
                }
                fight.telemetry.add(owner.seat, "mitigated", Math.max(0, gain), "Rewrite the Ending");
            },
        });
    };

    const hooks = {
        encounterStart: ({ fight, owner }) => {
            const m = stateOf(owner);
            m.weekly ??= fight.rng.next() < 1 / 7;
            if (cfg.perFight) m.unmakes = 0;
        },
        turnStart: ({ fight, owner }) => {
            if (!ready(stateOf(owner)) || !fight.history || !E.isUp(owner)) return;
            // Its own last turn; with the Long Way Round, whichever creature's turn began the worst of it.
            const moments = [[owner.id, 1]];
            if (cfg.any) for (const c of fight.combatants) if (c !== owner) moments.push([c.id, 0]);
            let best = null;
            for (const [of, ago] of moments) {
                const snap = fight.history.get(of)?.at(-1 - ago);
                if (!snap) continue;
                const lost = swing(owner, snap);
                if (!best || lost > best.lost) best = { of, ago, lost };
            }
            if (!best) return;
            // Saved for a round that goes badly wrong; in the day's last fight, for one that goes wrong at all.
            const spare = fight.fightsLeft <= 1 || cfg.perFight;
            if (best.lost - usual(fight, owner) < (spare ? 0.4 : 0.75) * meanHp(fight, owner)) return;
            const used = (stateOf(owner).unmakes ?? 0) + 1;
            fight.rewind({ of: best.of, ago: best.ago, after: paid(fight, owner, best.lost, "Unmake the Moment", (x) => { x.unmakes = used; }) });
        },
        fell: ({ fight, owner, target }) => lastWord(fight, owner, target),
    };

    const uplift = (fight, ally) => {
        const foe = E.foesOf(fight, ally).sort((a, b) => E.distance(ally, a) - E.distance(ally, b))[0];
        const ev = (a, extraRoll) => E.strikeEV(fight, ally, a, foe, { attacksMade: 0, extraRoll });
        const best = foe && ally.spec.actions.filter((a) => a.kind === "strike").sort((a, b) => ev(b, 0) - ev(a, 0))[0];
        return best ? ev(best, cfg.shout) - ev(best, 0) : 0;
    };
    const shout = {
        id: "shouted-warning", name: "Shouted Warning", feature: "Unmake the Moment", kind: "custom", cost: 1, traits: ["auditory"],
        candidates: (fight, actor) => (stateOf(actor).warnRound !== fight.round ? []
            : E.alliesOf(fight, actor, false).filter((a) => E.isUp(a) && !a.spec.companionOf).map((a) => ({ targets: [a] }))),
        score: (fight, actor, cand) => uplift(fight, cand.targets[0]),
        run: (fight, actor, choice) => {
            stateOf(actor).warnRound = null;
            E.addEffect(choice.targets[0], { slug: "sg-shouted-warning", feature: "Unmake the Moment", once: true, modifiers: [{ domains: NEXT_ROLL, value: cfg.shout, type: "circumstance" }], expiry: { of: actor.id, phase: "start", turns: 1 } }, actor.id);
        },
    };
    return { hooks, actions: [shout] };
}
