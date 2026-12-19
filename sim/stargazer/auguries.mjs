/**
 * The Auguries (`content/stargazer-auguries/`, guide §5) as the Simulator plays them: an action each, or a hook on the
 * core plugin (`core.mjs`) for the ones that answer an event. Rank is half the level rounded up; targets, heightening,
 * durations and numbers are read from each item's `areaTargeting` and `riders` flags and its effect's rule elements.
 *
 * Played: Death Foretold (its riders, the rank-gated mental damage decided by rank), Guiding Star, Iron Auspice (its
 * temporary Hit Points, its bonuses and its reprieve), Shell of Hours (its healing and its reprieve at 0 Hit Points), Borrowed
 * Second (its AC, and a Stride to a foe or a Step from one), Deep Dream (its Will bonus and its reprieve), Coiling Doubt (the lower of two dice, on the next attack
 * or the first each round, and stupefied 2), Two Roads (on skill checks, and saves from rank 5), Alms of Fate (its rerolled 1s and 2s as
 * their expected worth on the target's next Strike), First Blood (cast before the fight, its spirit dice on each
 * target's first hit, its initiative), Fixed Point (attack rolls named: allies a 10 does better for, foes it does worse
 * for), Crown of Fire (Intimidation, and its blessing on a critical hit), Hunted by the Sky (the first attack each round against it, and the deeper Snarl), The Hour Is Not
 * Come (a reaction at 0 Hit Points).
 *
 * Not played, and listed as such when a Build holds one: Perfect Ledger and Poured Knowing (Recall Knowledge, and
 * counteract checks nobody else in the benchmark's party makes).
 */
import { flatModifier, item, stated } from "../content.mjs";
import * as E from "../engine.mjs";
import { rewrite, stateOf, takeReaction } from "./core.mjs";

export const AUGURIES = [
    "alms-of-fate", "borrowed-second", "coiling-doubt", "crown-of-fire", "death-foretold", "deep-dream", "first-blood", "fixed-point",
    "guiding-star", "hunted-by-the-sky", "iron-auspice", "perfect-ledger", "poured-knowing", "shell-of-hours", "the-hour-is-not-come", "two-roads",
];
export const ref = (slug) => `stargazer-auguries/${slug}`;
export const nameOf = (slug) => item(ref(slug)).name;
export const slugOf = (name) => AUGURIES.find((s) => nameOf(s) === name) ?? null;

/** What the Simulator leaves out of each Augury (empty: played whole). */
export const LEFT_OUT = {
    "fixed-point": "attack rolls are always the type named; from 6th rank the second type is not",
    "crown-of-fire": "Demoralize from 60 feet",
    "perfect-ledger": "not played: Recall Knowledge reveals nothing the policy does not read already",
    "poured-knowing": "not played: nobody else in the benchmark's party makes a counteract check",
    "first-blood": "not being off-guard in the first round: nobody is, for acting late",
    "hunted-by-the-sky": "its Seek and concealment clauses: the Stargazer makes no attack a concealment would turn",
    "alms-of-fate": "the rerolled dice, read as their expected gain on the target's next Strike",
};

const flagsOf = (slug) => item(ref(slug)).flags?.["isaacs-hb-pf2e"] ?? {};

/** Targets at a level: the authored count plus every heightening step reached (keyed by character level). */
export function targetsAt(slug, level) {
    const at = flagsOf(slug).areaTargeting ?? {};
    let n = at.maxTargets ?? 1;
    for (const [l, gain] of Object.entries(at.heightening?.at ?? {})) if (level >= Number(l)) n += gain.maxTargets ?? 0;
    return n;
}

const rangeOf = (slug) => Number(String(item(ref(slug)).system.range?.value ?? "").match(/\d+/)?.[0] ?? 30);
const costOf = (slug) => Number(item(ref(slug)).system.time?.value) || 2;

/** A substitution's value at a level (`{ base, at: { level: value } }`). */
function valueAt(sub, level) {
    let v = sub.base;
    for (const [l, x] of Object.entries(sub.at ?? {})) if (level >= Number(l)) v = x;
    return v;
}

/** An Augury's effect item's modifiers, with its rider's substitutions applied at the level. */
function effectModifiers(slug, effectName, level) {
    const SELECT = {
        "attack-roll": ["attack"], damage: ["damage"], "skill-check": ["skill"], perception: ["perception"], ac: ["ac"], intimidation: ["skill:intimidation"],
        fortitude: ["fortitude"], will: ["will"], "saving-throw": ["saving-throw"],
    };
    const rider = (flagsOf(slug).riders ?? []).find((r) => r.apply?.uuid?.endsWith(effectName));
    const rules = structuredClone(item(effectName).system.rules ?? []);
    for (const s of rider?.apply?.substitutions ?? []) {
        const m = /^system\.rules\.(\d+)\.(\w+)$/.exec(s.path);
        if (m && rules[+m[1]]) rules[+m[1]][m[2]] = valueAt(s.value, level);
    }
    const out = [];
    for (const r of rules) {
        if (r.key !== "FlatModifier" || r.predicate?.length) continue;
        const domains = [].concat(r.selector).flatMap((s) => SELECT[s] ?? []);
        if (domains.length) out.push({ domains, value: Number(r.value), type: r.type ?? "untyped" });
    }
    return { modifiers: out, rules };
}

/** The rider substitution's value at a level, by the effect it applies and the rule path. */
function substitution(slug, effectName, path, level) {
    const rider = (flagsOf(slug).riders ?? []).find((r) => r.apply?.uuid?.endsWith(effectName));
    const s = rider?.apply?.substitutions?.find((x) => x.path === path);
    return s ? valueAt(s.value, level) : null;
}

/** An item with its rank-predicated riders decided at `rank` (Death Foretold's mental damage). */
function decidedAtRank(slug, rank) {
    const it = structuredClone(item(ref(slug)));
    const holds = (p) => (p.gte ? rank >= p.gte[1] : p.lte ? rank <= p.lte[1] : true);
    const flags = it.flags["isaacs-hb-pf2e"];
    flags.riders = (flags.riders ?? []).flatMap((r) => {
        if (!r.predicate) return [r];
        const list = Array.isArray(r.predicate) ? r.predicate : [r.predicate];
        if (!list.every((p) => typeof p === "object" && (p.gte || p.lte) && (p.gte ?? p.lte)[0] === "item:rank")) return [r];
        if (!list.every(holds)) return [];
        const { predicate, ...rest } = r;
        return [rest];
    });
    return it;
}

const bestAllies = (fight, actor, range, n, { self = false, without } = {}) => E.alliesOf(fight, actor, self)
    .filter((a) => E.isUp(a) && !a.spec.companionOf && E.distance(actor, a) <= range && !(without && a.effects.some((e) => e.slug === without && e.source === actor.id)))
    .sort((a, b) => E.threatPerAction(fight, b) - E.threatPerAction(fight, a))
    .slice(0, n);

const untilNextTurnEnd = (actor) => ({ of: actor.id, phase: "end", turns: 1 });

/** A buff Augury on its best `n` allies. */
function allyAugury(slug, level, { self = false, effect, worth, apply, until = "encounter" }) {
    const n = targetsAt(slug, level);
    const range = rangeOf(slug);
    return {
        id: slug, name: nameOf(slug), feature: nameOf(slug), kind: "custom", cost: costOf(slug), augury: slug, resource: { focus: 1 },
        traits: ["concentrate", "prediction"],
        candidates: (fight, actor) => {
            const t = bestAllies(fight, actor, range, n, { self, without: effect.slug });
            return t.length ? [{ targets: t }] : [];
        },
        score: (fight, actor, cand) => worth(fight, actor, cand.targets),
        run: (fight, actor, choice) => {
            for (const t of choice.targets) {
                const expiry = until === "next-start" ? { of: actor.id, phase: "start", turns: 1 } : until === "next-end" ? untilNextTurnEnd(actor) : null;
                E.addEffect(t, { feature: nameOf(slug), ...effect, ...(expiry ? { expiry } : {}) }, actor.id);
                apply?.(fight, actor, t);
            }
        },
    };
}

const buffWorth = (effect) => (fight, actor, targets) => E.scoreOf(fight, actor, { action: { kind: "buff", effect: { ...effect, duration: { turns: 1 } } }, targets });

/** The expected gain of rerolling 1s and 2s (and, at rank 9, one die maximised) on a Strike's dice. */
function almsGain(action, maximise) {
    const formulas = Array.isArray(action?.damage) ? action.damage.map((d) => d.formula) : [action?.damage];
    let gain = 0;
    let best = 0;
    for (const f of formulas) {
        for (const d of E.parseFormula(String(f ?? "0")).dice) {
            const mean = (d.faces + 1) / 2;
            gain += d.n * (2 / d.faces) * (mean - 1.5);
            best = Math.max(best, d.faces - mean);
        }
    }
    return gain + (maximise ? best : 0);
}

/**
 * Every Augury's action at a level (`c` the chassis), and the hooks the core plugin calls. Each action carries `augury`,
 * its slug, so the policy can hold back one the Build does not know today.
 */
export function augurySet(level, c) {
    const rank = Math.min(10, Math.ceil(level / 2));
    const actions = [];

    // Death Foretold.
    {
        const { action } = E.spellAction(decidedAtRank("death-foretold", rank), { rank, dc: c.spellDC, attack: c.spellAttack });
        actions.push({ ...action, id: "death-foretold", feature: action.name, augury: "death-foretold", resource: { focus: 1 }, area: { type: "emanation", size: rangeOf("death-foretold"), maxTargets: targetsAt("death-foretold", level) } });
    }
    // Guiding Star.
    {
        const effect = { slug: "sg-guiding-star", modifiers: effectModifiers("guiding-star", "Effect: Guiding Star", level).modifiers };
        actions.push(allyAugury("guiding-star", level, { effect, worth: buffWorth(effect), until: "next-start" }));
    }
    // Borrowed Second.
    {
        const effect = { slug: "sg-borrowed-second", modifiers: effectModifiers("borrowed-second", "Effect: Borrowed Second", level).modifiers };
        // Its Stride, to the nearest foe for one with nobody in reach; or its Step, out of a foe's reach for one who fights from the back.
        const move = (fight, t) => {
            const foe = E.foesOf(fight, t).sort((a, b) => E.distance(t, a) - E.distance(t, b))[0];
            if (!foe || ["grabbed", "restrained", "immobilized"].some((s) => E.has(t, s))) return null;
            const gap = E.distance(t, foe);
            if (t.spec.formation === "back") return gap <= 5 ? { away: foe } : null;
            return gap > 10 ? { to: foe } : null;
        };
        const buff = buffWorth(effect);
        actions.push(allyAugury("borrowed-second", level, {
            self: true, effect, until: "next-start",
            worth: (fight, actor, targets) => buff(fight, actor, targets) + targets.reduce((s, t) => s + (move(fight, t)?.to ? 0.8 * Math.max(0, E.threatPerAction(fight, t)) : 0), 0),
            apply: (fight, actor, t) => {
                const m = move(fight, t);
                if (m?.to) E.stride(fight, t, m.to, 5);
                else if (m?.away) E.retreat(fight, t, m.away, 5);
            },
        }));
    }
    // Iron Auspice: its Fortitude bonus and temporary Hit Points (three times the level, its rider's substitution).
    {
        const { modifiers } = effectModifiers("iron-auspice", "Effect: Iron Auspice", level);
        const temp = substitution("iron-auspice", "Effect: Iron Auspice", "system.rules.2.value", level) ?? 0;
        const grips = { domains: ["skill:athletics"], value: flatModifier("stargazer-effects/effect-iron-auspice", "fortitude"), type: "status" };
        const effect = { slug: "sg-iron-auspice", softens: stated(ref("iron-auspice"), "fortitude", "treats a critical failure on a Fortitude save as a failure"), modifiers: [...modifiers, grips] };
        actions.push(allyAugury("iron-auspice", level, {
            effect,
            worth: (fight, actor, targets) => targets.reduce((s, t) => s + 0.5 * Math.min(temp, t.maxHp - t.hp + temp) * (E.foesOf(fight, t).some((f) => E.distance(f, t) <= 10) ? 1 : 0.4), 0),
            apply: (fight, actor, t) => {
                t.temp = Math.max(t.temp, temp);
            },
        }));
    }
    // Deep Dream: its Will bonus.
    {
        const effect = { slug: "sg-deep-dream", softens: stated(ref("deep-dream"), "will", "a critical failure on a Will save becomes a failure"), modifiers: effectModifiers("deep-dream", "Effect: Deep Dream", level).modifiers };
        actions.push(allyAugury("deep-dream", level, { effect, worth: (fight, actor, targets) => 0.3 * targets.length }));
    }
    // Shell of Hours: its healing (2d8, +2d8 every two ranks: its heal rider) and the reprieve at 0 Hit Points.
    {
        const heal = (flagsOf("shell-of-hours").riders ?? []).find((r) => r.apply?.type === "heal")?.apply;
        const steps = Math.floor((rank - 1) / (heal.perStepInterval ?? 1));
        const formula = E.heightened(heal.formula, heal.perStep, steps);
        actions.push(allyAugury("shell-of-hours", level, {
            effect: { slug: "sg-shell", reprieve: true, modifiers: [] },
            worth: (fight, actor, targets) => targets.reduce((s, t) => s + Math.min(E.averageOf(formula), t.maxHp - t.hp) * (t.hp < 0.5 * t.maxHp ? 1 : 0.4) + 0.1 * t.maxHp * (t.hp < 0.5 * t.maxHp ? 1 : 0.2), 0),
            apply: (fight, actor, t) => E.heal(fight, actor, t, E.rollFormula(formula, fight.rng), nameOf("shell-of-hours")),
        }));
    }
    // Alms of Fate: the next Strike's rerolled low dice, as their expected worth.
    {
        const maximise = rank >= 9;
        const a = allyAugury("alms-of-fate", level, {
            effect: { slug: "sg-alms", alms: true, modifiers: [] }, until: "next-end",
            worth: (fight, actor, targets) => targets.reduce((s, t) => s + 0.7 * almsGain(t.spec.actions.find((x) => x.kind === "strike"), maximise), 0),
            apply: (fight, actor, t) => {
                const e = t.effects.find((x) => x.slug === "sg-alms" && x.source === actor.id);
                if (e) e.modifiers = [{ domains: ["strike-damage"], value: Math.round(almsGain(t.spec.actions.find((x) => x.kind === "strike"), maximise)), type: "untyped" }];
            },
        });
        actions.push(a);
    }
    // Two Roads: from rank 5 a save, rolled twice.
    {
        const saves = rank >= 5;
        const checks = (t) => t.spec.actions.some((a) => a.kind === "check");
        actions.push(allyAugury("two-roads", level, {
            effect: { slug: "sg-two-roads", twoRoads: saves ? "any" : "check", modifiers: [] }, until: "next-end",
            worth: (fight, actor, targets) => targets.reduce((s, t) => s + (saves ? 0.4 : 0) + (checks(t) ? 0.05 * Math.max(0, E.threatPerAction(fight, t)) : 0), 0),
        }));
    }
    // Crown of Fire: Intimidation, and a blessing on an ally's next roll when a target lands a critical hit (once a round each).
    {
        const { modifiers } = effectModifiers("crown-of-fire", "Effect: Crown of Fire", level);
        actions.push(allyAugury("crown-of-fire", level, {
            effect: { slug: "sg-crown", crown: true, modifiers },
            worth: (fight, actor, targets) => targets.reduce((s, t) => s + 3 * (0.06 + (t.spec.actions.some((a) => a.skill === "intimidation") ? 0.1 : 0)) * Math.max(0, E.threatPerAction(fight, t)), 0),
        }));
    }
    // Fixed Point: attack rolls named. The first one each chosen creature makes is a 10: allies a 10 does better for than a
    // fair die, and foes it does worse for.
    {
        const n = targetsAt("fixed-point", level);
        const gainOf = (fight, owner, c) => {
            const t = E.foesOf(fight, c).sort((a, b) => E.distance(c, a) - E.distance(c, b))[0];
            if (!t) return 0;
            const ev = (a) => E.strikeEV(fight, c, a, t, { attacksMade: 0 });
            const s = c.spec.actions.filter((a) => a.kind === "strike").sort((a, b) => ev(b) - ev(a))[0];
            if (!s) return 0;
            const dice = [...[].concat(s.damage), ...(s.extra ?? [])].reduce((x, d) => x + E.averageOf(String(d?.formula ?? d)), 0);
            const gain = dice * E.STRIKE[E.judge(10, s.attack, t.spec.ac)] - ev(s);
            return c.side === owner.side ? gain : -gain;
        };
        const picks = (fight, actor) => fight.combatants.filter((c) => c !== actor && E.isUp(c) && !c.spec.companionOf && !c.effects.some((e) => e.fixedPoint && e.source === actor.id))
            .map((c) => [c, gainOf(fight, actor, c)]).filter(([, g]) => g > 0).sort((a, b) => b[1] - a[1]).slice(0, n);
        actions.push({
            id: "fixed-point", name: nameOf("fixed-point"), feature: nameOf("fixed-point"), augury: "fixed-point", kind: "custom", cost: costOf("fixed-point"), resource: { focus: 1 }, traits: ["concentrate", "prediction"],
            candidates: (fight, actor) => {
                const p = picks(fight, actor);
                return p.length ? [{ targets: p.map(([c]) => c), gain: p.reduce((s, [, g]) => s + g, 0) }] : [];
            },
            score: (fight, actor, cand) => cand.gain,
            run: (fight, actor, choice) => {
                for (const t of choice.targets) E.addEffect(t, { slug: "sg-fixed-point", fixedPoint: true, feature: nameOf("fixed-point"), modifiers: [], expiry: untilNextTurnEnd(actor) }, actor.id);
            },
        });
    }
    // Coiling Doubt: a Will save; the lower of two dice on the next attack, or the first each round.
    {
        const coil = (mode, turns) => ({ type: "effect", effect: { slug: "sg-coil", coil: mode, feature: nameOf("coiling-doubt"), modifiers: [], ...(turns ? { duration: E.rounds(turns) } : {}) } });
        const rounds3 = stated(ref("coiling-doubt"), 3, "3 rounds");
        actions.push({
            id: "coiling-doubt", name: nameOf("coiling-doubt"), feature: nameOf("coiling-doubt"), augury: "coiling-doubt", kind: "save", dc: "spell", save: "will", basic: false, damage: [],
            cost: costOf("coiling-doubt"), resource: { focus: 1 }, traits: ["concentrate", "misfortune", "prediction"], range: rangeOf("coiling-doubt"),
            area: { type: "emanation", size: rangeOf("coiling-doubt"), maxTargets: targetsAt("coiling-doubt", level) },
            effects: { success: [coil("next")], failure: [coil("round", rounds3)], criticalFailure: [coil("round"), E.stupefied(stated(ref("coiling-doubt"), 2, "stupefied 2"), E.ONE_MINUTE)] },
            worth: (fight, actor, cand) => cand.targets.reduce((s, t) => {
                const { p } = E.saveEV(fight, actor, { kind: "save", dc: "spell", save: "will", damage: [] }, t);
                return s + 0.2 * E.threatPerAction(fight, t) * (p[2] * 1 + p[1] * 3 + p[0] * 5);
            }, 0),
        });
    }
    // Hunted by the Sky: the first attack each round against it, and the Stargazer's deeper Snarl.
    {
        const n = targetsAt("hunted-by-the-sky", level);
        const range = rangeOf("hunted-by-the-sky");
        actions.push({
            id: "hunted-by-the-sky", name: nameOf("hunted-by-the-sky"), feature: nameOf("hunted-by-the-sky"), augury: "hunted-by-the-sky", kind: "custom", cost: costOf("hunted-by-the-sky"),
            resource: { focus: 1 }, traits: ["concentrate", "prediction"],
            candidates: (fight, actor) => {
                const t = E.foesOf(fight, actor).filter((f) => E.distance(actor, f) <= range && !f.effects.some((e) => e.hunted && e.source === actor.id))
                    .sort((a, b) => E.threatPerAction(fight, b) - E.threatPerAction(fight, a)).slice(0, n);
                return t.length ? [{ targets: t }] : [];
            },
            score: (fight, actor, cand) => cand.targets.reduce((s, t) => s + 0.05 * 3 * E.alliesOf(fight, actor).filter(E.isUp).reduce((x, a) => x + E.threatPerAction(fight, a), 0) / 2 + 0.1 * E.threatPerAction(fight, t), 0),
            run: (fight, actor, choice) => {
                for (const t of choice.targets) E.addEffect(t, { slug: "sg-hunted", hunted: true, feature: nameOf("hunted-by-the-sky"), modifiers: [{ domains: ["ac"], value: -1, type: "circumstance" }] }, actor.id);
            },
        });
    }

    const bloodInitiative = flatModifier("stargazer-effects/effect-first-blood-initiative", "initiative");
    const hourDice = (r) => (r >= 5 ? stated(ref("the-hour-is-not-come"), 2, "2d8") * (1 + Math.floor((r - 5) / 2)) : 0);
    const firstBloodDice = substitution("first-blood", "Effect: First Blood (Strike)", "system.rules.0.diceNumber", level) ?? 1;

    /** Hooks the core plugin calls. `cfg.available(owner, slug)` says whether an Augury is known or the day's. */
    const hooks = {
        encounterStart: ({ fight, owner, cfg }) => {
            // First Blood, cast in exploration before the fight, while a Focus Point can be spared for it.
            if (cfg.available(owner, "first-blood") && owner.focus >= 2) {
                owner.focus -= 1;
                for (const a of E.alliesOf(fight, owner).slice(0, targetsAt("first-blood", level))) E.addEffect(a, { slug: "sg-first-blood", firstBlood: true, feature: nameOf("first-blood"), initiative: bloodInitiative, modifiers: [] }, owner.id);
            }
        },
        turnStart: ({ fight, owner }) => {
            for (const f of fight.combatants) for (const e of f.effects) if (e.hunted && e.source === owner.id) e.modifiers = [{ domains: ["ac"], value: -1, type: "circumstance" }];
        },
        rollRolled: (p) => {
            const { fight, owner, roller, kind } = p;
            const mine = (pred) => roller.effects.find((e) => e.source === owner.id && pred(e));
            // Fixed Point: the first attack roll is a 10, whoever would have bent it.
            const fixed = kind === "strike" ? mine((e) => e.fixedPoint) : null;
            if (fixed) {
                roller.effects = roller.effects.filter((e) => e !== fixed);
                rewrite(fight, owner, p, 10, nameOf("fixed-point"));
                return;
            }
            if (kind === "strike" || kind === "check") {
                const coil = mine((e) => e.coil);
                if (coil && (coil.coil === "next" || coil.lastRound !== fight.round) && !p.rolled.fortune) {
                    coil.lastRound = fight.round;
                    if (coil.coil === "next") roller.effects = roller.effects.filter((e) => e !== coil);
                    rewrite(fight, owner, p, Math.min(p.rolled.die, fight.rng.die(20)), nameOf("coiling-doubt"), { fortune: "misfortune" });
                }
                const sentence = mine((e) => e.sentence);
                if (sentence && p.rolled.die === 20) rewrite(fight, owner, p, 10, "Sentence Passed");
            }
            if (kind === "save" || kind === "check") {
                const roads = mine((e) => e.twoRoads === "any" || (e.twoRoads && kind === "check"));
                if (roads && !p.rolled.misfortune) {
                    roller.effects = roller.effects.filter((e) => e !== roads);
                    rewrite(fight, owner, p, Math.max(p.rolled.die, fight.rng.die(20)), nameOf("two-roads"), { fortune: "fortune" });
                }
            }
            // Iron Auspice and Deep Dream: once, a critical failure on their save is a failure.
            const soft = kind === "save" && p.degreeAt(p.rolled.die) === 0 ? mine((e) => e.softens && (p.domains ?? []).includes(e.softens)) : null;
            const face = soft && [...Array(20).keys()].map((i) => i + 1).find((f) => p.degreeAt(f) === 1);
            if (face) {
                delete soft.softens;
                rewrite(fight, owner, p, face, soft.feature);
            }
        },
        beforeDamage: ({ fight, target, hit, owner, cfg }) => {
            if (!target || target.side !== owner.side || target.hp <= 0 || hit.amount < target.hp + target.temp) return;
            const m = stateOf(owner);
            // Shell of Hours' reprieve, then The Hour Is Not Come.
            const shell = target.effects.find((e) => e.reprieve && e.source === owner.id);
            if (shell) {
                hit.amount = target.hp + target.temp - 1;
                target.effects = target.effects.filter((e) => e !== shell);
                fight.telemetry.add(owner.seat, "mitigated", 1, nameOf("shell-of-hours"));
                return;
            }
            if (!cfg.available(owner, "the-hour-is-not-come") || owner.focus < 1 || !E.isUp(owner) || m.hourImmune?.has(target.id)) return;
            if (target !== owner && E.distance(owner, target) > 30) return;
            if (!takeReaction(fight, owner)) return;
            owner.focus -= 1;
            m.hourImmune.add(target.id);
            hit.amount = target.hp + target.temp - 1;
            fight.telemetry.add(owner.seat, "mitigated", 1, nameOf("the-hour-is-not-come"));
            m.hourPending = target;
        },
        damage: ({ fight, target, owner }) => {
            const m = stateOf(owner);
            if (m.hourPending !== target) return;
            m.hourPending = null;
            target.temp = Math.max(target.temp, level);
            const dice = hourDice(rank);
            if (dice) E.heal(fight, owner, target, E.rollFormula(`${dice}d8`, fight.rng), nameOf("the-hour-is-not-come"));
        },
        strike: ({ fight, actor, target, degree, owner }) => {
            if (degree >= 2 && actor.effects.some((e) => e.firstBlood && e.source === owner.id)) {
                actor.effects = actor.effects.filter((e) => !(e.firstBlood && e.source === owner.id));
                E.dealDamage(fight, { actor: owner, target, byType: new Map([["spirit", E.rollFormula(`${firstBloodDice}d6`, fight.rng)]]), feature: nameOf("first-blood") });
            }
            // Crown of Fire: a critical hit, and the ally who gains the most from it has +1 to its next roll.
            const crown = degree === 3 ? actor.effects.find((e) => e.crown && e.source === owner.id) : null;
            const next = crown && crown.lastRound !== fight.round ? bestAllies(fight, actor, 30, 1)[0] : null;
            if (next) {
                crown.lastRound = fight.round;
                E.addEffect(next, { slug: "sg-crowns-blessing", once: true, feature: nameOf("crown-of-fire"), modifiers: [{ domains: ["attack", "saving-throw", "skill"], value: stated(ref("crown-of-fire"), 1, "+1 status bonus to their next roll"), type: "status" }] }, owner.id);
            }
            actor.effects = actor.effects.filter((e) => !(e.alms && e.source === owner.id));
            if (target) for (const e of target.effects) if (e.hunted && e.source === owner.id) e.modifiers = [];
        },
    };
    return { actions, hooks };
}
