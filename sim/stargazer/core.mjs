/**
 * The Stargazer's own machinery, as the Simulator plays it (ADR 0008): Fortune's Thread armed in advance (ADR 0004),
 * Chart the Course, the Portent, The Last Thing You See, the Night Vigil's Sky, and the after-the-fact rerolls its Paths
 * and feats carry. One plugin, keeping its state on the combatant (`owner.memory.sg`), because specs are shared between
 * trials and a combatant is made fresh for every simulated adventuring day — so an empty memory is a new dawn.
 *
 * **Armed, not prompted (ADR 0004).** A Thread is an effect put on a creature at the Stargazer's turn end (a reaction's
 * worth: one, two with Widen the Sky, three with Threefold Thread, one more with Skein of Fates) or by Chart the Course
 * (free Threads). Its circumstance modifier carries the Stargazer as its source, so the engine's Counterfactual credit
 * files what it moved under "Fortune's Thread". The first matching roll spends the reaction; the effects go once their
 * roll is judged, and every armed Thread goes at the start of the Stargazer's next turn. A reaction spent elsewhere (The
 * Last Thing You See, The Hour Is Not Come) takes back the Threads it had armed.
 *
 * **A die rewritten** (a Portent spoken, Twin Fates, Coiling Doubt, Deja Vu, Fate's Favourite…) goes through
 * `rewrite`, at the engine's `rollRolled`, which tells the plugin whose DC the roll is against and what degree any face
 * would give. The engine cannot credit a die it did not roll, so `rewrite` credits the change itself: the worth of the
 * new degree less the old one, read from the action being resolved (its average damage by degree, and the engine's own
 * worth of its conditions). That is an estimate where the modifier credit is measured; the report's Mispricing section
 * says so. An engine with `creditsRerolls` shares the change out itself, exactly, and is told only whose it was.
 *
 * Every number is read from `content/` (rule elements, the augury flags, or the item's text through `stated`).
 */
import fs from "node:fs";
import path from "node:path";
import url from "node:url";
import { item, stated } from "../content.mjs";
import * as E from "../engine.mjs";
import { ASPECTS, SIGN_IDS } from "../../scripts/sky/signs.mjs";

export const REF = {
    cls: "stargazer-class/stargazer",
    starChart: "stargazer-class-features/star-chart",
    secondStar: "stargazer-class-features/second-star",
    nightVigil: "stargazer-class-features/night-vigil",
    thread: "stargazer-class-features/fortunes-thread",
    chart: "stargazer-class-features/chart-the-course",
    portent: "stargazer-class-features/portent",
    tltys: "stargazer-class-features/the-last-thing-you-see",
    widen: "stargazer-class-features/widen-the-sky",
    surer: "stargazer-class-features/surer-thread",
    twinFates: "stargazer-class-features/twin-fates",
    threefold: "stargazer-class-features/threefold-thread",
    mastery: "stargazer-class-features/constellation-mastery",
    lore3: "stargazer-class-features/astronomy-lore-3rd",
    lore7: "stargazer-class-features/astronomy-lore-7th",
    lore15: "stargazer-class-features/astronomy-lore-15th",
    skyBenefic: "saint-effects/sky-benefic",
    skyRetrograde: "saint-effects/sky-retrograde",
    skyMalefic: "saint-effects/sky-malefic",
};

const ROOT = path.resolve(url.fileURLToPath(new URL(".", import.meta.url)), "..", "..");

/* ------------------------------------------------------------------------------------------------ */
/*  Numbers                                                                                          */
/* ------------------------------------------------------------------------------------------------ */

/** The focus pool at a level: the highest focus cap the features (and Conjunction) set. */
export function poolSize(level, feats) {
    let cap = 0;
    const refs = [REF.starChart, ...(level >= 7 ? [REF.secondStar] : []), ...(feats.has("conjunction") ? ["stargazer-feats/conjunction"] : [])];
    for (const ref of refs) {
        for (const r of item(ref).system.rules ?? []) {
            if (r.key === "ActiveEffectLike" && r.path === "system.resources.focus.cap") cap = Math.max(cap, Number(r.value));
        }
    }
    return cap;
}

/** Fortune's Thread's numbers at a level: its bonus, range and creatures per reaction. */
export function threadNumbers(level, { feats, skein = false }) {
    const value = level >= 9 ? stated(REF.surer, 2, "increase to 2") : stated(REF.thread, 1, "+1 circumstance bonus");
    let range = level >= 5 ? stated(REF.widen, 60, "60 feet") : stated(REF.thread, 30, "within 30 feet");
    if (feats.has("long-thread")) range += stated("stargazer-feats/long-thread", 30, "increases by 30 feet");
    let count = level >= 17 ? stated(REF.threefold, 3, "three creatures") : level >= 5 ? stated(REF.widen, 2, "two creatures") : 1;
    if (skein && level >= 13) count += stated("stargazer-class-features/skein-of-fates", 1, "one additional creature");
    return { value, range, count };
}

/** The Sky's sign → Augury of the Day, read from the module's own table (`scripts/stargazer/auguries.mjs`). */
export function signAuguries() {
    const src = fs.readFileSync(path.join(ROOT, "scripts", "stargazer", "auguries.mjs"), "utf8");
    const block = /SIGN_AUGURY = \{([\s\S]*?)\};/.exec(src)?.[1];
    if (!block) throw new Error("scripts/stargazer/auguries.mjs no longer has a SIGN_AUGURY table");
    const out = {};
    for (const [, sign, name] of block.matchAll(/(\w+):\s*"([^"]+)"/g)) out[sign] = item(name).name;
    return out;
}

/** The Sky's domains a fight can feel, by sign and the selector the aspect effects carry. */
const SKY_DOMAINS = {
    fortitude: ["fortitude"], will: ["will"], "ranged-attack-roll": ["ranged-attack"], intimidation: ["skill:intimidation"],
    athletics: ["skill:athletics"], initiative: ["initiative"], // Aries: an effect's `initiative`, which the engine adds to the roll
};
const COMBAT_TERMS = new Set(["action:shove", "action:trip", "action:grapple"]);

/** A sign's modifiers on an aspect effect: `[{ domains, value, aries }]`, only those a fight reads. */
export function skyModifiers(ref, sign) {
    const out = [];
    for (const r of item(ref).system.rules ?? []) {
        const pred = r.predicate ?? [];
        if (r.key !== "FlatModifier" || !pred.includes(`sky:sign:${sign}`) || !SKY_DOMAINS[r.selector]) continue;
        const rest = pred.filter((p) => p !== `sky:sign:${sign}`);
        // A rule narrowed to something else (disease, Recall Knowledge, a Climb) is left out; a maneuver is kept.
        if (rest.some((p) => !(Array.isArray(p?.or) && p.or.every((t) => COMBAT_TERMS.has(t))))) continue;
        out.push({ domains: SKY_DOMAINS[r.selector], value: Number(r.value), aries: r.selector === "initiative" });
    }
    return out;
}

/* ------------------------------------------------------------------------------------------------ */
/*  State                                                                                            */
/* ------------------------------------------------------------------------------------------------ */

export function stateOf(actor) {
    return (actor.memory.sg ??= { day: null, groups: [], nextGroup: 1, reactions: 1, fresh: true });
}

const DEGREES = ["criticalFailure", "failure", "success", "criticalSuccess"];

/** The action an actor is resolving now (recorded at every `actionStart`), for a roll's worth. */
function currentAction(fight, actor) {
    const cur = fight.sgCurrent?.get(actor.id);
    return cur ?? null;
}

const avg = (f) => (f ? E.averageOf(String(f)) : 0);
function averageDamage(action) {
    if (!action) return 0;
    const d = action.damage;
    let total = Array.isArray(d) ? d.reduce((s, x) => s + avg(x.formula), 0) : avg(d);
    for (const x of action.extra ?? []) total += avg(x.formula);
    return total;
}

/**
 * What a roll's degree is worth to the acting side, in Hit Points: a Strike's average damage by degree, a save's by
 * the save's table, and the engine's own worth of the conditions each degree carries.
 */
export function rollWorth(fight, p, degree) {
    const { actor, roller, kind } = p;
    const target = kind === "save" ? roller : p.target;
    let action = currentAction(fight, actor);
    if (kind === "strike") {
        if (!action || action.kind !== "strike") action = actor.spec.actions.find((a) => a.kind === "strike") ?? action;
        const cap = target ? target.hp + target.temp : Infinity;
        let v = Math.min(cap, averageDamage(action) * E.STRIKE[degree]);
        if (degree >= 2 && action?.onHit && target) v += action.onHit.reduce((s, e) => s + E.effectValue(fight, actor, target, e), 0);
        return v;
    }
    if (!action || !target) return 0;
    let v = 0;
    if (kind === "save") {
        const mult = action.basic === false ? (degree === 0 ? 2 : degree === 1 ? 1 : 0) : E.BASIC_SAVE[degree];
        v += Math.min(target.hp + target.temp, averageDamage(action) * mult * (action.damageMultiplier ?? 1));
    }
    for (const e of action.effects?.[DEGREES[degree]] ?? []) v += E.effectValue(fight, actor, target, e);
    return v;
}

/** Worth to the owner's side: the acting side's worth, signed. */
const forOwner = (owner, p, w) => (p.actor.side === owner.side ? w : -w);

/** The expected worth of a roll over a fair d20, to the owner's side. */
function expectedWorth(fight, owner, p) {
    let s = 0;
    for (let f = 1; f <= 20; f++) s += forOwner(owner, p, rollWorth(fight, p, p.degreeAt(f)));
    return s / 20;
}

/** Rewrite the die of a roll being resolved, and credit the change to `feature` (see the header). */
export function rewrite(fight, owner, p, newDie, feature, { fortune = null } = {}) {
    const old = p.rolled.die;
    E.changeDie(p.rolled, newDie, owner, feature);
    p.rolled.altered = true;
    if (fortune) p.rolled[fortune] = true;
    // Credited exactly by an engine that can; the estimate below is for one that cannot.
    if (E.creditsRerolls) return;
    const d0 = p.degreeAt(old);
    const d1 = p.degreeAt(newDie);
    if (d0 === d1) return;
    const delta = forOwner(owner, p, rollWorth(fight, p, d1) - rollWorth(fight, p, d0));
    const pillar = p.actor.side === owner.side ? "contributed" : "mitigated";
    fight.telemetry.add(owner.seat, pillar, delta, feature);
    fight.telemetry.add(owner.seat, "degreeShifts", 1);
}

/** A use of a once-a-day or once-an-encounter allowance is worth spending when it gains this much (the last fight: anything). */
function threshold(fight, owner) {
    if (fight.fightsLeft <= 1) return 0.5;
    const best = Math.max(1, ...E.alliesOf(fight, owner).filter(E.isUp).map((a) => E.threatPerAction(fight, a)));
    return 0.6 * best;
}

/* ------------------------------------------------------------------------------------------------ */
/*  Threads                                                                                          */
/* ------------------------------------------------------------------------------------------------ */

function bestStrike(fight, c, target) {
    let best = null;
    for (const a of c.spec.actions) {
        if (a.kind !== "strike") continue;
        const ev = E.strikeEV(fight, c, a, target, { attacksMade: 0 });
        if (!best || ev > best.ev) best = { a, ev };
    }
    return best;
}

const nearest = (from, list) => list.reduce((b, x) => (!b || E.distance(from, x) < E.distance(from, b) ? x : b), null);

/**
 * Every Thread the Stargazer could arm now: a Guide on an ally, a Snarl on an enemy, priced on the next attack of each. What
 * spends it is the creature's first roll it fits: an attack, a check, or a save under a Guide (a Snarl never bends one).
 */
export function threadOptions(fight, owner, cfg, { range = cfg.thread.range, exclude = new Set() } = {}) {
    const out = [];
    const X = cfg.thread.value;
    for (const ally of E.alliesOf(fight, owner, false)) {
        if (!E.isUp(ally) || exclude.has(ally.id) || E.distance(owner, ally) > range || ally.spec.companionOf) continue;
        const foe = nearest(ally, E.foesOf(fight, ally));
        if (!foe) continue;
        const b = bestStrike(fight, ally, foe);
        if (!b) continue;
        const up = (x) => 2 * (E.strikeEV(fight, ally, b.a, foe, { attacksMade: 0, extraRoll: x }) - b.ev);
        out.push({ creature: ally, mode: "guide", value: up(X), twinValue: up(3.5) });
    }
    for (const foe of E.foesOf(fight, owner)) {
        if (exclude.has(foe.id) || E.distance(owner, foe) > range) continue;
        const victim = nearest(foe, E.alliesOf(fight, owner).filter(E.isUp));
        if (!victim) continue;
        const b = bestStrike(fight, foe, victim);
        if (!b) continue;
        const hunted = foe.effects.some((e) => e.hunted && e.source === owner.id);
        const x = hunted ? cfg.huntedSnarl : X;
        const down = (y) => b.ev - E.strikeEV(fight, foe, b.a, victim, { attacksMade: 0, extraRoll: -y });
        out.push({ creature: foe, mode: "snarl", value: down(x), twinValue: down(3.5), x });
    }
    return out.sort((a, b) => b.value - a.value);
}

/** Arm a group of Threads: one reaction's worth (`reaction`), or free ones (Chart the Course, Prophesied Ally). */
export function arm(fight, owner, cfg, picks, { reaction, feature, twin = 0 }) {
    if (!picks.length) return null;
    const m = stateOf(owner);
    const group = { id: m.nextGroup++, reaction, fired: false, value: picks.reduce((s, p) => s + p.value, 0) };
    m.groups.push(group);
    picks.forEach((p, i) => {
        const twinned = i < twin && p.twinValue > p.value;
        const x = p.x ?? cfg.thread.value;
        const modifiers = twinned ? [] : [{ domains: p.mode === "guide" ? ["attack", "saving-throw", "skill"] : ["attack", "skill"], value: p.mode === "guide" ? x : -x, type: "circumstance" }];
        E.addEffect(p.creature, {
            slug: `sg-thread-${group.id}`, feature: twinned ? "Twin Fates" : feature, modifiers,
            thread: { group: group.id, mode: p.mode, twin: twinned },
        }, owner.id);
    });
    return group;
}

function threadEffects(fight, owner, pred = () => true) {
    const out = [];
    for (const c of fight.combatants) for (const e of c.effects) if (e.thread && e.source === owner.id && pred(e)) out.push([c, e]);
    return out;
}

function dropGroup(fight, owner, group) {
    for (const [c, e] of threadEffects(fight, owner, (e) => e.thread.group === group.id)) c.effects = c.effects.filter((x) => x !== e);
    const m = stateOf(owner);
    m.groups = m.groups.filter((g) => g !== group);
}

/** Reactions not already promised to an armed, unfired group. */
function freeReactions(owner) {
    const m = stateOf(owner);
    return m.reactions - m.groups.filter((g) => g.reaction && !g.fired).length;
}

/**
 * Take a reaction for something else (The Last Thing You See, The Hour Is Not Come). A free one if there is one;
 * otherwise the least valuable armed group worth less than `worth` is called back. Returns whether one was taken.
 */
export function takeReaction(fight, owner, worth = Infinity) {
    const m = stateOf(owner);
    if (m.reactions <= 0) return false;
    if (freeReactions(owner) <= 0) {
        const g = m.groups.filter((x) => x.reaction && !x.fired).sort((a, b) => a.value - b.value)[0];
        if (!g || g.value >= worth) return false;
        dropGroup(fight, owner, g);
    }
    spendReaction(owner);
    return true;
}

function spendReaction(owner) {
    const m = stateOf(owner);
    m.reactions -= 1;
    if (m.reactions <= 0) owner.reactionUsed = true;
}

/** Chart the Course (1 action, or free with Unspent Thread): free Threads on the named creatures' first d20. */
export function chartActions(cfg) {
    const it = item(REF.chart);
    const make = (free) => ({
        id: free ? "chart-the-course-free" : "chart-the-course", name: it.name, feature: it.name, kind: "custom", cost: free ? 0 : 1,
        traits: ["concentrate", "prediction"],
        candidates: (fight, actor) => {
            const m = stateOf(actor);
            if (m.dark || m.chartRound === fight.round || (free && !m.unspent)) return [];
            return threadOptions(fight, actor, cfg, { range: cfg.chartRange, exclude: armedOn(fight, actor) }).length ? [{ targets: [] }] : [];
        },
        score: (fight, actor) => threadOptions(fight, actor, cfg, { range: cfg.chartRange, exclude: armedOn(fight, actor) }).slice(0, cfg.chartNames).reduce((s, p) => s + Math.max(0, p.value), 0),
        run: (fight, actor) => {
            const m = stateOf(actor);
            m.chartRound = fight.round;
            if (free) m.unspent = false;
            const picks = threadOptions(fight, actor, cfg, { range: cfg.chartRange, exclude: armedOn(fight, actor) }).filter((p) => p.value > 0).slice(0, cfg.chartNames);
            arm(fight, actor, cfg, picks, { reaction: false, feature: it.name });
        },
    });
    return cfg.unspentThread ? [make(false), make(true)] : [make(false)];
}

function armedOn(fight, owner) {
    return new Set(threadEffects(fight, owner).map(([c]) => c.id));
}

/* ------------------------------------------------------------------------------------------------ */
/*  The Sky                                                                                          */
/* ------------------------------------------------------------------------------------------------ */

/** A day's sky as `scripts/sky/` rolls it: thirteen signs equally likely, the aspect by `signs.mjs`'s weights. */
export function rollSky(rng) {
    const sign = SIGN_IDS[Math.floor(rng.next() * SIGN_IDS.length)];
    const total = ASPECTS.reduce((s, a) => s + a.weight, 0);
    let r = rng.next() * total;
    let aspect = ASPECTS[0].id;
    for (const a of ASPECTS) {
        r -= a.weight;
        if (r < 0) {
            aspect = a.id;
            break;
        }
    }
    return { sign, aspect };
}

const ASPECT_REF = { benefic: REF.skyBenefic, retrograde: REF.skyRetrograde, malefic: REF.skyMalefic };

/**
 * Forewarned (Night Vigil) and Foreordained (Constellation Mastery), as the swing they make. The Sky is terrain both sides
 * wear and the replacement's party does not see it at all, so only what the Stargazer changes about it is played: on a
 * hostile day, the party it briefed is spared the penalty a world without a Stargazer would have put on it — read as an
 * untyped bonus of the steps removed, in the sign's own domains.
 */
export function forewarnedModifiers(sky, foreordained) {
    if (sky.aspect !== "retrograde" && sky.aspect !== "malefic") return [];
    const here = skyModifiers(ASPECT_REF[sky.aspect], sky.sign);
    const to = foreordained ? skyModifiers(REF.skyBenefic, sky.sign) : sky.aspect === "malefic" ? skyModifiers(REF.skyRetrograde, sky.sign) : [];
    return here.map((m, i) => ({ ...m, value: (to[i]?.value ?? 0) - m.value }));
}

/* ------------------------------------------------------------------------------------------------ */
/*  The plugin                                                                                       */
/* ------------------------------------------------------------------------------------------------ */

/** The Last Thing You See as the engine's save action, from its text. */
function tltysAction() {
    const fr = (v) => ({ type: "condition", slug: "frightened", value: v });
    return {
        id: "the-last-thing-you-see", name: item(REF.tltys).name, feature: item(REF.tltys).name, kind: "save", dc: "spell", save: "will", basic: false, damage: [],
        area: { type: "single" }, traits: ["concentrate", "emotion", "fear", "mental", "prediction"],
        effects: {
            success: [fr(stated(REF.tltys, 1, "Success Frightened 1"))],
            failure: [fr(stated(REF.tltys, 2, "Failure Frightened 2"))],
            criticalFailure: [fr(stated(REF.tltys, 3, "Frightened 3")), { type: "condition", slug: "stunned", value: stated(REF.tltys, 1, "stunned 1") }],
        },
    };
}

/**
 * The core plugin. `cfg` is the Build's (sim/stargazer.mjs): its thread numbers, its reactions, its Portents, its Path's
 * switches. `hooks` are the Auguries' (auguries.mjs): each `{ on: { event: fn } }` called after the core's own handler.
 */
export function corePlugin(cfg, hooks = []) {
    const TLTYS = cfg.tltys ? tltysAction() : null;
    const call = (name, args) => {
        for (const h of hooks) h[name]?.(args);
    };
    const newDay = (fight, owner) => {
        const m = stateOf(owner);
        const sky = rollSky(fight.rng);
        m.sky = sky;
        // Night Vigil: the Portents, a Starless sky rolled twice (keep the more telling one).
        const roll = () => fight.rng.die(20);
        const extreme = (a, b) => (Math.abs(a - 10.5) >= Math.abs(b - 10.5) ? a : b);
        m.portents = Array.from({ length: cfg.portent.count }, () => (sky.sign === "starless" ? extreme(roll(), roll()) : roll()));
        if (cfg.portent.astrological && m.portents.length) {
            const i = m.portents.reduce((b, v, j) => (Math.abs(v - 10.5) < Math.abs(m.portents[b] - 10.5) ? b : j), 0);
            const v = m.portents[i];
            m.portents[i] = v >= 11 ? Math.min(20, v + cfg.portent.astrological) : Math.max(1, v - cfg.portent.astrological);
        }
        if (cfg.portent.fixedSky) {
            // Fixed Sky: one Portent is a 20, spoken once a week — one simulated day in seven has it; the others lose it.
            if (fight.rng.next() < 1 / 7) m.portents[0] = 20;
            else m.portents.shift();
        }
        m.speaks = Math.min(cfg.portent.speaks, m.portents.length);
        m.daily = new Set();
        m.today = cfg.sky.today(sky, fight.rng);
        m.forewarned = forewarnedModifiers(sky, cfg.sky.foreordained);
        if (cfg.sky.second) m.forewarned.push(...forewarnedModifiers(m.today.second, cfg.sky.foreordained));
    };
    /** Arm what the free reactions allow, keeping one back for The Hour Is Not Come while it can be paid for. */
    function armReactions(fight, owner) {
        const m = stateOf(owner);
        const keep = cfg.hour && owner.focus >= 1 && cfg.reactions > 1 ? 1 : 0;
        while (freeReactions(owner) > keep) {
            const options = threadOptions(fight, owner, cfg, { exclude: armedOn(fight, owner) }).filter((p) => p.value > 0);
            if (!options.length) break;
            let picks = options.slice(0, cfg.thread.count);
            let feature = "Fortune's Thread";
            if (cfg.tapestry && !m.encounter.has("tapestry")) {
                const guides = options.filter((p) => p.mode === "guide");
                if (guides.length >= 2 && guides.reduce((s, p) => s + p.value, 0) > picks.reduce((s, p) => s + p.value, 0)) {
                    picks = guides;
                    feature = "Tapestry";
                    m.encounter.add("tapestry");
                }
            }
            let twin = 0;
            if (cfg.twin && !m.encounter.has("twin")) {
                twin = cfg.twin;
                m.encounter.add("twin");
            }
            arm(fight, owner, cfg, picks, { reaction: true, feature, twin });
        }
    }

    return {
        id: "stargazer",
        on: {
            encounterStart: ({ fight, owner }) => {
                const m = stateOf(owner);
                if (!m.day) {
                    m.day = true;
                    newDay(fight, owner);
                }
                Object.assign(m, { groups: [], reactions: m.dark ? 0 : cfg.reactions, chartRound: null, encounter: new Set(), tltysImmune: new Set(), hourImmune: new Set(), round: {}, unspent: false });
                fight.sgCurrent ??= new Map();
                // Forewarned: the briefed party spared the day's penalty, every fight of the day.
                if (m.forewarned.length) {
                    for (const c of E.alliesOf(fight, owner)) {
                        const plain = m.forewarned.filter((x) => !x.aries && x.value);
                        const aries = m.forewarned.filter((x) => x.aries && x.value);
                        if (plain.length) E.addEffect(c, { slug: "sg-forewarned", feature: "Forewarned", modifiers: plain.map(({ domains, value }) => ({ domains, value, type: "untyped" })) }, owner.id);
                        if (aries.length) E.addEffect(c, { slug: "sg-forewarned-aries", feature: "Forewarned", initiative: aries.reduce((s, x) => s + x.value, 0), modifiers: [] }, owner.id);
                    }
                }
                // Thread of Warning: a reaction's worth of Threads on initiative rolls, at any range: the most dangerous of both sides.
                if (cfg.threadOfWarning && !m.dark) {
                    const picks = fight.combatants.filter((c) => c !== owner && E.isUp(c) && !c.spec.companionOf)
                        .map((c) => [c, E.threatPerAction(fight, c)]).sort((a, b) => b[1] - a[1]).slice(0, cfg.thread.count);
                    for (const [c] of picks) E.addEffect(c, { slug: "sg-thread-of-warning", feature: "Thread of Warning", initiative: c.side === owner.side ? cfg.thread.value : -cfg.thread.value, modifiers: [] }, owner.id);
                }
                call("encounterStart", { fight, owner, cfg });
            },
            actionStart: ({ fight, actor, action, choice }) => {
                (fight.sgCurrent ??= new Map()).set(actor.id, action);
            },
            turnStart: ({ fight, actor, owner }) => {
                const m = stateOf(owner);
                if (actor !== owner) return;
                // The reaction comes back, and every Thread armed with it goes (ADR 0004).
                m.unspent = cfg.unspentThread && m.reactions >= cfg.reactions;
                for (const [c, e] of threadEffects(fight, owner)) c.effects = c.effects.filter((x) => x !== e);
                for (const c of fight.combatants) c.effects = c.effects.filter((e) => !(e.knotted && e.source === owner.id));
                m.groups = [];
                m.reactions = m.dark ? 0 : cfg.reactions;
                m.round = {};
                call("turnStart", { fight, owner, cfg });
            },
            turnEnd: ({ fight, actor, owner }) => {
                if (actor !== owner || !E.isUp(owner)) return;
                const m = stateOf(owner);
                // Prophesied Ally: a free Thread on the chosen ally, once a round.
                if (cfg.prophesiedAlly && !m.dark) {
                    const pick = threadOptions(fight, owner, cfg, { exclude: armedOn(fight, owner) }).find((p) => p.mode === "guide" && p.value > 0);
                    if (pick) arm(fight, owner, cfg, [pick], { reaction: false, feature: "Prophesied Ally" });
                }
                armReactions(fight, owner);
                call("turnEnd", { fight, owner, cfg });
            },
            rollRolled: (p) => {
                const { fight, owner, roller, kind } = p;
                const m = stateOf(owner);
                if (!m.day) return;
                // Speak the Portent: before the die is seen, on a roll it gains enough on (ADR 0004: armed in advance).
                if (m.speaks > 0 && m.portents.length && ["strike", "save", "check"].includes(kind) && E.isUp(owner) && E.distance(owner, roller) <= 60 && !p.rolled.altered) {
                    const hasFortune = roller.effects.some((e) => e.source === owner.id && (e.thread?.twin || e.coil || e.twoRoads));
                    if (!hasFortune) {
                        const base = expectedWorth(fight, owner, p);
                        let best = null;
                        for (const [i, v] of m.portents.entries()) {
                            const gain = forOwner(owner, p, rollWorth(fight, p, p.degreeAt(v))) - base;
                            if (!best || gain > best.gain) best = { i, v, gain };
                        }
                        if (best && best.gain >= threshold(fight, owner)) {
                            m.portents.splice(best.i, 1);
                            m.speaks -= 1;
                            rewrite(fight, owner, p, best.v, "Portent");
                        }
                    }
                }
                // Armed Threads on this roll: the first one they fit takes them (a Guide's or a Snarl's modifier is already in it).
                if (["strike", "save", "check"].includes(kind)) {
                    const mine = roller.effects.filter((e) => e.thread && e.source === owner.id && (kind !== "save" || e.thread.mode === "guide"));
                    for (const e of mine) {
                        const g = m.groups.find((x) => x.id === e.thread.group);
                        if (g && !g.fired) {
                            g.fired = true;
                            if (g.reaction) spendReaction(owner);
                        }
                        if (e.thread.twin) {
                            const other = fight.rng.die(20);
                            const die = e.thread.mode === "guide" ? Math.max(p.rolled.die, other) : Math.min(p.rolled.die, other);
                            rewrite(fight, owner, p, die, "Twin Fates", { fortune: e.thread.mode === "guide" ? "fortune" : "misfortune" });
                        }
                        if (e.thread.mode === "guide" && cfg.knotted) {
                            E.addEffect(roller, { slug: "sg-knotted", feature: "Knotted Thread", knotted: true, modifiers: [{ domains: ["ac"], value: cfg.knotted, type: "circumstance" }] }, owner.id);
                        }
                    }
                    if (mine.length) m.consume = { roller, effects: mine, snarl: mine.some((e) => e.thread.mode === "snarl") };
                    if (kind === "strike" && p.target === owner) m.attackOnMe = { actor: p.actor, degreeAt: p.degreeAt, die: p.rolled.die };
                }
                call("rollRolled", p);
                after(p, m);
            },
            rollJudged: ({ fight, owner, roller, degree }) => {
                const m = stateOf(owner);
                // A bonus to a creature's next roll (a Shouted Warning, the Crown's blessing) goes with it.
                if (roller.effects.some((e) => e.once && e.source === owner.id)) roller.effects = roller.effects.filter((e) => !(e.once && e.source === owner.id));
                const c = m.consume;
                if (!c || c.roller !== roller) return;
                m.consume = null;
                roller.effects = roller.effects.filter((e) => !c.effects.includes(e));
                // A reaction still unpromised (Chart the Course named everyone worth a Thread) waits for the next roll.
                if (E.isUp(owner) && fight.combatants.includes(owner)) armReactions(fight, owner);
                if (!c.snarl) return;
                if (cfg.heraldOmen && degree === 0 && m.round.omen !== fight.round) {
                    m.round.omen = fight.round;
                    roller.persistent.push({ formula: String(cfg.heraldOmen), type: "mental", source: owner.id, feature: "Herald's Omen" });
                }
                if (cfg.foregone && degree <= 1 && m.round.foregone !== fight.round) {
                    m.round.foregone = fight.round;
                    E.addCondition(roller, { slug: "off-guard", source: owner.id, expiry: { of: roller.id, phase: "end", turns: 1 }, feature: "Foregone Conclusion" });
                }
                if (cfg.omenOfBlades && degree >= 2) m.omen = { attacker: roller };
            },
            strike: (args) => {
                // Knotted Thread: the next attack against the Guided ally.
                if (args.target) args.target.effects = args.target.effects.filter((e) => !e.knotted);
                call("strike", args);
            },
            died: ({ fight, target, owner }) => call("fell", { fight, target, owner, cfg }),
            downed: ({ fight, target, owner }) => call("fell", { fight, target, owner, cfg }),
            beforeDamage: ({ fight, actor, target, hit, owner }) => {
                const m = stateOf(owner);
                if (!m.day) return;
                // Omen of Blades: a Snarled attack that still hit, softened for a Focus Point.
                if (m.omen && m.omen.attacker === actor && owner.focus >= 1 && (owner.focus >= 2 || target.hp < 0.4 * target.maxHp)) {
                    const cut = Math.min(hit.amount, cfg.omenOfBlades);
                    hit.amount -= cut;
                    owner.focus -= 1;
                    fight.telemetry.add(owner.seat, "mitigated", cut, "Omen of Blades");
                }
                m.omen = null;
                // Foretold Escape: an attack that would drop the Stargazer, read again with a 1 on the die.
                if (cfg.foretoldEscape && target === owner && !m.daily.has("foretold-escape") && hit.amount >= owner.hp + owner.temp && m.attackOnMe?.actor === actor) {
                    const was = m.attackOnMe.degreeAt(m.attackOnMe.die);
                    const now = m.attackOnMe.degreeAt(1);
                    if (now < was && was >= 2) {
                        m.daily.add("foretold-escape");
                        const kept = Math.floor(hit.amount * E.STRIKE[now] / E.STRIKE[was]);
                        fight.telemetry.add(owner.seat, "mitigated", Math.min(hit.amount, owner.hp + owner.temp) - Math.min(kept, owner.hp + owner.temp), "Foretold Escape");
                        hit.amount = kept;
                    }
                }
                call("beforeDamage", { fight, actor, target, hit, owner, cfg });
            },
            damage: ({ fight, actor, target, owner }) => {
                const m = stateOf(owner);
                // The Last Thing You See: something within 30 feet hurt the Stargazer.
                if (TLTYS && target === owner && actor && actor.side !== owner.side && E.isUp(owner) && E.isUp(actor) && E.distance(owner, actor) <= 30 && !m.tltysImmune?.has(actor.id)) {
                    const worth = E.scoreOf(fight, owner, { action: TLTYS, targets: [actor] });
                    if (worth > 0 && takeReaction(fight, owner, worth)) {
                        const [res] = E.saveAction(fight, owner, { action: TLTYS, targets: [actor] });
                        if (res?.degree === 3) m.tltysImmune.add(actor.id);
                    }
                }
                call("damage", { fight, actor, target, owner, cfg });
            },
        },
    };

    /** The after-the-fact rerolls (Deja Vu, Second Sight, Second Chance at Fate, Inevitable) and Fate's Favourite. */
    function after(p, m) {
        const { fight, owner, roller, kind } = p;
        if (!["strike", "save", "check"].includes(kind) || !E.isUp(owner)) return;
        const deg = p.degreeAt(p.rolled.die);
        const ownRoll = roller === owner;
        const allyRoll = roller.side === owner.side && roller !== owner && E.distance(owner, roller) <= 30;
        // Fate's Favourite: the Stargazer's own d20 a natural 20, said before the roll — read as its gain over a fair die.
        if (cfg.fatesFavourite && ownRoll && !m.daily.has("fates-favourite") && !p.rolled.fortune) {
            const gain = forOwner(owner, p, rollWorth(fight, p, p.degreeAt(20))) - expectedWorth(fight, owner, p);
            if (gain >= threshold(fight, owner)) {
                m.daily.add("fates-favourite");
                rewrite(fight, owner, p, 20, "Fate's Favourite", { fortune: "fortune" });
                return;
            }
        }
        // Deja Vu (and Second Sight): a failure, not a critical one, rerolled once every 10 minutes.
        if (cfg.dejaVu && deg === 1 && !p.rolled.fortune && !m.encounter.has("deja-vu") && (ownRoll || (cfg.secondSight && allyRoll))) {
            const gain = forOwner(owner, p, rollWorth(fight, p, 2) - rollWorth(fight, p, 1));
            if (ownRoll || gain >= 0.5 * threshold(fight, owner)) {
                m.encounter.add("deja-vu");
                rewrite(fight, owner, p, fight.rng.die(20), "Deja Vu", { fortune: "fortune" });
                return;
            }
        }
        // Second Chance at Fate: a critical failure within 30 feet rerolled, once a day.
        if (cfg.secondChance && deg === 0 && !p.rolled.fortune && !m.daily.has("second-chance") && (ownRoll || allyRoll)) {
            m.daily.add("second-chance");
            rewrite(fight, owner, p, fight.rng.die(20), "Second Chance at Fate", { fortune: "fortune" });
            return;
        }
        // Inevitable: a critical success against the Stargazer becomes a success, with a reaction, once a day.
        const against = (kind === "strike" && p.target === owner) || (kind === "save" && p.actor === owner && roller.side !== owner.side);
        if (cfg.inevitable && against && deg === 3 && !m.daily.has("inevitable") && !p.rolled.misfortune) {
            const face = [...Array(20).keys()].map((i) => 20 - i).find((f) => p.degreeAt(f) === 2);
            if (face && takeReaction(fight, owner, 0.5 * threshold(fight, owner))) {
                m.daily.add("inevitable");
                rewrite(fight, owner, p, face, "Inevitable", { fortune: "misfortune" });
            }
        }
    }
}
