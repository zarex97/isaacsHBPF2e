/**
 * The Assimilator's machinery as the Simulator plays it (guide §4–§5, `scripts/assimilator/`): the Carapace (its
 * Strike, Living Plate, Hardness, Hit Points and the broken state), the Mutations a Strike carries, the nine Instinct
 * clauses, the class's reactions, the Substrates' and Bonds' own actions, and the feats the Default lines take.
 *
 * **A Mutation's damage is dealt by the plugin, apart from the Strike.** The Strike action carries the weapon alone;
 * when it hits, the plugin reads each bound Substrate's damage rules (`rules.mjs`) under the facts of the Strike and
 * deals each Substrate's share as its own damage, credited to that Substrate ("Ruby"), and the Red clause's bonus to
 * "Instinct (Red)". That is what lets the report's feature credit say what each Substrate and each Instinct is worth
 * (the mispricing table rests on it). A critical hit doubles a Substrate's damage as it doubles the Strike's; a
 * critical-only part is added once. The policy scores a Strike with those parts as `extra`, so it aims as though
 * they were on the Strike. A creature's resistance meets each Substrate's damage on its own, as it meets each type of one
 * Strike's; what goes through it is `growths.mjs`'s.
 *
 * State lives on the combatant (`actor.memory.assim`), because specs are shared between trials: `day` for the
 * adventuring day (the plate's Hit Points, once-a-day uses), `enc` for the encounter.
 */
import * as E from "../engine.mjs";
import { plateNumbers, redRules, scaled, substrateHardness, substrates, bonds as allBonds } from "./content.mjs";
import { colourCounts } from "./lattice.mjs";
import { damageParts, flatOn, highestOf, holds, numberOf, stepDie, strikeEnv } from "./rules.mjs";
import { fireAs, pierce, silverDie } from "./growths.mjs";

const ENERGY = new Set(["acid", "cold", "electricity", "fire", "sonic", "force", "vitality", "void"]);
const PHYSICAL = new Set(["bludgeoning", "piercing", "slashing"]);

/* ------------------------------------------------------------------------------------------------ */
/*  State                                                                                            */
/* ------------------------------------------------------------------------------------------------ */

export function stateOf(actor, cfg) {
    const m = (actor.memory.assim ??= { day: null, enc: null });
    if (!m.day) {
        m.day = { plate: cfg.plate.hp, used: {}, consumed: false, devoured: null };
    }
    return m;
}

function freshEncounter(actor, cfg) {
    const m = stateOf(actor, cfg);
    m.enc = {
        damaged: new Set(), buffers: new Map(), perRound: {}, moved: 0, movedLast: true, orangeArmed: false, orangeRound: -1,
        grayRes: 0, studied: null, coldRound: new Map(), diamondRound: -1, diamondUsed: false, moonUses: 0, resisted: new Map(),
        charges: m.enc?.charges ?? 0, quartz: false, copperNext: null, copperTicks: [], solarUntil: -1, apotheosisUntil: -1,
        gildedUntil: -1, hungerUntil: -1, amorphousUntil: -1, enemyAction: null, chargeRound: -1, passRound: -1, rampartRound: -1,
        surgeTurn: -1, lastTurnRound: -1, wasBelowHalf: false, channelUsed: -1,
    };
    return m;
}

/** The Depths the Assimilator holds now: the Build's, and whatever is lifting them this round. */
export function depthsNow(fight, actor, cfg) {
    const m = stateOf(actor, cfg);
    const d = { ...cfg.depths };
    const round = fight?.round ?? 0;
    const enc = m.enc ?? {};
    if (enc.apart) return {}; // The Thing That Wears You is away: unmutated
    if (m.day.consumed && cfg.consumeTarget && d[cfg.consumeTarget] < cfg.cap) d[cfg.consumeTarget] += 1;
    if (m.day.devoured && !d[m.day.devoured]) d[m.day.devoured] = cfg.devourDepth;
    if (enc.hungerUntil >= round && cfg.hungerTarget) d[cfg.hungerTarget] = Math.min(cfg.cap, (d[cfg.hungerTarget] ?? 0) + 2);
    if (enc.gildedUntil >= round && cfg.gildedTarget) d[cfg.gildedTarget] = Math.max(d[cfg.gildedTarget] ?? 0, 4);
    if (enc.apotheosisUntil >= round) for (const s of Object.keys(d)) d[s] = Math.max(d[s], cfg.cap);
    return d;
}

export const intact = (actor, cfg) => cfg.unbreakable || stateOf(actor, cfg).day.plate >= cfg.plate.threshold;

/**
 * The Carapace's Hardness now (guide §4.3), as the parts that make it, each with the label its share of a Carapace
 * Block is credited to: the plate's own 2, the Substrate bonus (the highest, or all with Adamant Shell), Gray's clause,
 * Molten Carapace, Chitin Bloom, a Plate Aberration, and Living Fortress's doubling.
 */
export function hardnessParts(fight, actor, cfg) {
    const d = depthsNow(fight, actor, cfg);
    const m = stateOf(actor, cfg);
    const parts = [{ label: "Carapace Block", value: cfg.plate.base }];
    const stack = cfg.bondsOn.has("adamant-shell");
    if (stack) {
        for (const [s, v] of Object.entries(d)) {
            const h = substrateHardness({ [s]: v });
            if (h) parts.push({ label: substrates()[s].label, value: h });
        }
    } else {
        const best = Object.entries(d).map(([s, v]) => [s, substrateHardness({ [s]: v })]).sort((a, b) => b[1] - a[1])[0];
        if (best?.[1]) parts.push({ label: substrates()[best[0]].label, value: best[1] });
    }
    const g = cfg.clause("gray");
    if (g) parts.push({ label: "Instinct (Gray)", value: scaled(Object.entries(d).filter(([s]) => substrates()[s].kind === "metal").reduce((a, [, v]) => a + v, 0), g) });
    if (cfg.bondsOn.has("molten-carapace")) parts.push({ label: "Molten Carapace", value: cfg.greater("molten-carapace", 5) });
    if (cfg.bondsOn.has("chitin-bloom")) parts.push({ label: "Chitin Bloom", value: cfg.greater("chitin-bloom", fastHealing(fight, actor, cfg, d)) });
    if (m.enc?.apart) return [];
    if (m.enc?.wall) parts[0].value = Math.max(0, parts[0].value - 2); // Wall of Me: lent to the wall
    if (cfg.plateAberration) parts.push({ label: "Nickel (Plate)", value: cfg.plateAberration });
    if (cfg.feats.has("living-fortress") && m.enc && !m.enc.movedLast) parts.push({ label: "Living Fortress", value: parts.reduce((a, p) => a + p.value, 0) });
    return parts.filter((p) => p.value > 0);
}

export function hardnessNow(fight, actor, cfg) {
    return hardnessParts(fight, actor, cfg).reduce((a, p) => a + p.value, 0);
}

/* ------------------------------------------------------------------------------------------------ */
/*  The Mutations a Strike carries                                                                   */
/* ------------------------------------------------------------------------------------------------ */

function envFor(fight, actor, cfg, target, strike, depths) {
    const m = stateOf(actor, cfg);
    return strikeEnv({
        depth: (s) => depths[s] ?? 0, intact: intact(actor, cfg),
        targetDamaged: !!target && (m.enc?.damaged.has(target.id) || target.hp < target.maxHp),
        moved: (m.enc?.moved ?? 0) >= 10,
        targetBleeding: !!target?.persistent.some((p) => p.type === "bleed"),
        bleedingFromMe: !!target?.persistent.some((p) => p.type === "bleed" && p.source === actor.id),
        slug: strike?.slug ?? "carapace-strike", bonds: cfg.bondsOn, charges: m.enc?.charges ?? 0,
    });
}

/**
 * Every Substrate's damage on this Strike, and Red's: `{ byLabel: Map(label → parts), mutations: { slug: depth } }`.
 * `crit` decides critical-only parts and the Depth-4 riders a critical hit grants (Gold's clause, Apex Predator,
 * Topaz at Depth 4).
 */
export function strikeParts(fight, actor, cfg, strike, target, { crit = false } = {}) {
    let depths = depthsNow(fight, actor, cfg);
    if (crit) depths = critDepths(fight, actor, cfg, strike, target, depths);
    const env = envFor(fight, actor, cfg, target, strike, depths);
    const dice = strike.dice ?? 1;
    const byLabel = new Map();
    const mutations = {};
    const m = stateOf(actor, cfg);
    const solar = m.enc && m.enc.solarUntil >= (fight?.round ?? 0);
    for (const [slug, d] of Object.entries(depths)) {
        if (!(d > 0)) continue;
        const sub = substrates()[slug];
        let parts = damageParts(sub.rules, env, { strikeType: strike.type, dice, fifth: d >= 5 }).filter((p) => crit || !p.critOnly);
        if (solar) parts = parts.map((p) => (p.type === "fire" ? { ...p, formula: p.formula.replace(/d(\d+)/, (x, f) => stepDie(`d${f}`, 1)) } : p));
        // Steel and Iron at Depth 4: "+1 damage die on your unarmed Strikes" — a weapon die of the Strike's own.
        const more = cfg.extraDiceOf(slug, env);
        if (more) parts.push({ formula: `${more}${strike.die}`, type: strike.type, critOnly: false, persistent: false });
        if (!parts.length) continue;
        byLabel.set(sub.label, parts);
        if (parts.some((p) => !p.critOnly || crit)) mutations[slug] = d;
    }
    // Red: "+1 damage per Depth of its Substrate" for each Mutation dealing damage, doubled against the bloodied.
    const red = cfg.clause("red");
    if (red) {
        let total = 0;
        const surge = m.enc?.surgeTurn === fight?.round ? 1 : 0;
        for (const [slug, rules] of Object.entries(redRules())) {
            const d = depths[slug] ?? 0;
            if (!d) continue;
            for (const r of rules) if (holds(r.predicate, env)) total += scaled(Math.min(d, 5) + surge, red);
        }
        if (total) byLabel.set("Instinct (Red)", [{ formula: String(total), type: strike.type, critOnly: false, persistent: false }]);
    }
    const silver = target ? silverDie(fight, actor, cfg, target) : null;
    if (silver) byLabel.set("Silver", [{ formula: silver, type: strike.type, critOnly: false, persistent: false }]);
    // Orange: the first Stride, Step or reaction each round makes the next Mutation deal +1d4 of its own type.
    if (cfg.clause("orange") && m.enc?.orangeArmed && Object.keys(mutations).length) {
        const type = Object.entries(mutations).map(([s, d]) => [cfg.mutationType(s), d]).filter(([t]) => t).sort((a, b) => b[1] - a[1])[0]?.[0] ?? cfg.instinctType;
        byLabel.set("Instinct (Orange)", [{ formula: "1d4", type, critOnly: false, persistent: false }]);
    }
    if (m.enc?.quartz) byLabel.set("Quartz", [{ formula: "2d6", type: "force", critOnly: false, persistent: false }]);
    if (m.enc?.copperNext) byLabel.set("Copper", [{ formula: "1d4", type: m.enc.copperNext, critOnly: false, persistent: false }]);
    if (cfg.apexGrowth && strike.apexDie) byLabel.set("Apex Growth", [{ formula: `1${strike.apexDie}`, type: strike.type, critOnly: false, persistent: false }]);
    // Amber's Reservoir, spent as a free action on a Strike: 1 charge for 1d4, at Depth 2 two for 1d6 + 2.
    const amber = depths.amber ?? 0;
    const spare = (m.enc?.charges ?? 0) - (amber >= 4 ? 3 : 0);
    if (amber && (amber < 3 || intact(actor, cfg)) && spare >= 1) {
        const two = amber >= 2 && spare >= 2;
        byLabel.set("Amber", [{ formula: two ? "1d6+2" : "1d4", type: cfg.reservoirType, critOnly: false, persistent: false, charges: two ? 2 : 1 }]);
    }
    return { byLabel, mutations, depths };
}

/** On a critical hit: Gold's chosen Substrate, Apex Predator's and Topaz's at Depth 4 count as Depth 4 for the Strike. */
function critDepths(fight, actor, cfg, strike, target, depths) {
    const d = { ...depths };
    const lift = (slug) => {
        if (slug && d[slug] > 0 && d[slug] < 4) d[slug] = 4;
    };
    if (cfg.clause("gold")) lift(cfg.goldTarget);
    // Apex Predator does not stack with Gold's clause: take the better. Topaz Depth 4 lifts "one other" Substrate.
    if (cfg.feats.has("apex-predator") && !cfg.clause("gold")) lift(cfg.bestBelowFour(d));
    if ((d.topaz ?? 0) >= 4 && intact(actor, cfg)) lift(cfg.bestBelowFour(d, "topaz"));
    return d;
}

/** Expected-value parts for the policy: the regular parts as `extra` on the Strike. */
export function scoringStrike(fight, actor, cfg, strike, target) {
    const { byLabel } = strikeParts(fight, actor, cfg, strike, target);
    const extra = [...(strike.extra ?? [])];
    for (const parts of byLabel.values()) for (const p of parts) if (!p.critOnly && !p.persistent) extra.push({ formula: p.formula, type: p.type });
    return { ...strike, extra };
}

/** Deal a hit's Mutation damage, label by label; returns the Mutations that dealt damage. */
function dealParts(fight, actor, cfg, strike, target, degree) {
    const crit = degree === E.CRITICAL_SUCCESS;
    const { byLabel, mutations } = strikeParts(fight, actor, cfg, strike, target, { crit });
    const m = stateOf(actor, cfg);
    pierce(fight, actor, cfg, target);
    let energy = null;
    let energyTotal = 0;
    for (const [label, parts] of byLabel) {
        const byType = new Map();
        for (const p of parts) {
            if (p.charges) m.enc.charges -= p.charges;
            const type = p.type === "fire" ? fireAs(cfg, target) : p.type;
            if (p.persistent) {
                target.persistent.push({ formula: p.formula, type, source: actor.id, feature: label });
                continue;
            }
            const n = Math.floor(E.rollFormula(p.formula, fight.rng) * (crit && !p.critOnly ? 2 : 1));
            byType.set(type, (byType.get(type) ?? 0) + n);
            if (ENERGY.has(p.type) && !["Instinct (Red)", "Quartz", "Copper", "Amber"].includes(label)) {
                energy ??= p.type;
                energyTotal += n;
            }
        }
        if (byType.size && E.isUp(target)) E.dealDamage(fight, { actor, target, byType, crit, feature: label });
    }
    m.enc.quartz = false;
    m.enc.copperNext = null;
    if (m.enc.orangeArmed && Object.keys(mutations).length) m.enc.orangeArmed = false;
    if (energy) energyAfterHit(fight, actor, cfg, target, energy, energyTotal, mutations);
    return mutations;
}

/** Copper's conduction and Amber's charge from energy a Mutation dealt. */
function energyAfterHit(fight, actor, cfg, target, type, total, mutations) {
    const m = stateOf(actor, cfg);
    const d = depthsNow(fight, actor, cfg);
    const ok = intact(actor, cfg);
    if ((d.copper ?? 0) >= 1) m.enc.copperTicks.push({ target: target.id, type });
    if ((d.copper ?? 0) >= 3 && ok) {
        const near = E.foesOf(fight, actor).find((f) => f !== target && E.distance(f, target) <= 5);
        const amount = (d.copper >= 4) ? Math.floor(total / 2) : 2;
        if (near && amount) E.dealDamage(fight, { actor, target: near, byType: new Map([[type, amount]]), feature: "Copper" });
    }
    if ((d.amber ?? 0) >= 3 && ok && m.enc.chargeRound !== fight.round) {
        m.enc.chargeRound = fight.round;
        m.enc.charges = Math.min(cfg.reservoirMax(d), m.enc.charges + 1);
    }
}

/* ------------------------------------------------------------------------------------------------ */
/*  What a Mutation dealing damage sets off: the clauses                                             */
/* ------------------------------------------------------------------------------------------------ */

export function buffer(m, who, amount, label) {
    const now = m.enc.buffers.get(who.id);
    if (!now || now.amount < amount) m.enc.buffers.set(who.id, { amount, label });
}

function afterMutation(fight, actor, cfg, target, mutations) {
    const depths = Object.values(mutations);
    if (!depths.length) return;
    const m = stateOf(actor, cfg);
    const surge = m.enc.surgeTurn === fight.round ? 1 : 0;
    const deepest = Math.max(...depths) + surge;
    const g = cfg.clause("green");
    if (g) buffer(m, actor, scaled(deepest, g), "Instinct (Green)");
    const w = cfg.clause("white");
    if (w) {
        const ally = E.alliesOf(fight, actor, false).filter((a) => E.isUp(a) && E.distance(a, actor) <= 30).sort((a, b) => a.hp / a.maxHp - b.hp / b.maxHp)[0];
        if (ally) buffer(m, ally, scaled(deepest, w), "Instinct (White)");
    }
    const b = cfg.clause("black");
    if (b && target && E.isUp(target)) {
        // "−1 status to one check or DC of your choice … and you gain +1 status to the same thing": AC, both ways.
        const x = scaled(deepest >= 3 ? 2 : 1, b);
        E.applyEffects(fight, actor, target, [
            { type: "effect", effect: { slug: "siphoned", modifiers: [{ domains: ["ac"], value: -x, type: "status" }], duration: { turns: 1, phase: "end", of: "target" } } },
            { type: "effect", self: true, effect: { slug: "siphoning", modifiers: [{ domains: ["ac"], value: x, type: "status" }], duration: { turns: 1, phase: "start" } } },
        ], "Instinct (Black)");
    }
}

/** Gray: "when you use a Mutation, gain resistance equal to its Depth to all physical damage until your next turn". */
function grayOnUse(fight, actor, cfg, depth) {
    const g = cfg.clause("gray");
    if (!g || !depth) return;
    const m = stateOf(actor, cfg);
    m.enc.grayRes = Math.max(m.enc.grayRes, scaled(depth + (m.enc.surgeTurn === fight.round ? 1 : 0), g));
}

/* ------------------------------------------------------------------------------------------------ */
/*  Fast healing, resistances                                                                         */
/* ------------------------------------------------------------------------------------------------ */

export function fastHealing(fight, actor, cfg, d = depthsNow(fight, actor, cfg), { labelled = false } = {}) {
    const env = strikeEnv({ depth: (s) => d[s] ?? 0, intact: intact(actor, cfg) });
    const emerald = d.emerald ? highestOf(substrates().emerald.rules, "FastHealing", env, { fifth: d.emerald >= 5 }) : 0;
    const g = cfg.clause("green");
    const green = g ? scaled(colourCounts(d, cfg.electrum).green, g) : 0;
    // Only the higher applies (duplicate effects): Emerald's own, or the Green Instinct's.
    if (labelled) return green > emerald ? { value: green, label: "Instinct (Green)" } : { value: emerald, label: "Emerald" };
    return Math.max(emerald, green);
}

/** Resistance to one damage type from the Lattice (Mercury, Zinc, Platinum, Chromium, Jade), the highest, with its label. */
export function standingResistance(fight, actor, cfg, type) {
    const d = depthsNow(fight, actor, cfg);
    const env = strikeEnv({ depth: (s) => d[s] ?? 0, intact: intact(actor, cfg) });
    let best = { value: 0, label: null };
    for (const [slug, depth] of Object.entries(d)) {
        if (!depth) continue;
        const sub = substrates()[slug];
        for (const r of sub.rules) {
            if (r.key !== "Resistance" || !holds(r.predicate, env)) continue;
            const t = String(r.type);
            const types = t === "physical" ? [...PHYSICAL] : t.includes("choices.zinc") ? (stateOf(actor, cfg).enc?.zincTypes ?? [cfg.zincType]) : t.includes("instinctType") ? [cfg.instinctType] : [t];
            if (!types.includes(type)) continue;
            const v = numberOf(r.value);
            const n = depth >= 5 ? Math.ceil(v * 1.5) : v;
            if (n > best.value) best = { value: n, label: sub.label };
        }
    }
    const m = stateOf(actor, cfg);
    if (PHYSICAL.has(type) && m.enc.grayRes > best.value) best = { value: m.enc.grayRes, label: "Instinct (Gray)" };
    const moon = m.enc.resisted.get(type);
    if (moon && moon > best.value) best = { value: moon, label: "Moonstone" };
    return best;
}

/* ------------------------------------------------------------------------------------------------ */
/*  The plugin                                                                                        */
/* ------------------------------------------------------------------------------------------------ */

const isMine = (action) => !!action?.assim;

export function assimilatorPlugin(cfg) {
    return {
        id: "assimilator",
        on: {
            encounterStart: ({ fight, owner }) => {
                const m = freshEncounter(owner, cfg);
                const d = depthsNow(fight, owner, cfg);
                if ((d.hematite ?? 0) >= 2) buffer(m, owner, cfg.level, "Hematite");
                if (m.day.consumedTemp) {
                    buffer(m, owner, m.day.consumedTemp, "Consume the Fallen");
                    m.day.consumedTemp = 0;
                }
                // Once a day, saved for the day's last fight: Apotheosis (every Substrate at the cap) and Gilded Apotheosis.
                const last = (fight.fightsLeft ?? 1) <= 1;
                if (last && cfg.level >= 19 && !cfg.noApotheosis && !m.day.used.manifest) {
                    m.day.used.manifest = true;
                    m.enc.apotheosisUntil = 10;
                }
                if (last && cfg.gildedTarget && !m.day.used.gilded) {
                    m.day.used.gilded = true;
                    m.enc.gildedUntil = 10;
                }
                if (cfg.feats.has("second-hunger") && cfg.hungerTarget) m.enc.hungerUntil = 10;
            },
            rest: ({ owner, party }) => {
                if (!party?.includes(owner)) return;
                const m = stateOf(owner, cfg);
                // A 10-minute Repair: 5 Hit Points plus 5 per rank in Crafting (trained) — pf2e's Repair, not this class's.
                m.day.plate = Math.min(cfg.plate.hp, m.day.plate + 10);
                if (cfg.feats.has("consume-the-fallen") && !m.day.consumed) {
                    m.day.consumed = true;
                    m.day.consumedTemp = 2 * cfg.level;
                }
            },
            turnStart: ({ fight, owner, actor }) => {
                const m = stateOf(owner, cfg);
                if (!m.enc) return;
                // Copper: "the target takes 1 more of that type at the start of its next turn".
                const ticks = m.enc.copperTicks.filter((t) => t.target === actor.id);
                if (ticks.length) {
                    m.enc.copperTicks = m.enc.copperTicks.filter((t) => t.target !== actor.id);
                    for (const t of ticks) if (E.isUp(actor)) E.dealDamage(fight, { actor: owner, target: actor, byType: new Map([[t.type, 1]]), feature: "Copper" });
                }
                if (actor !== owner) return;
                m.enc.movedLast = m.enc.moved > 0 || m.enc.lastTurnRound < 0;
                m.enc.lastTurnRound = fight.round;
                m.enc.moved = 0;
                m.enc.grayRes = 0;
                if (!E.isUp(owner)) return;
                const d = depthsNow(fight, owner, cfg);
                let { value: fh, label } = fastHealing(fight, owner, cfg, d, { labelled: true });
                if (cfg.bondsOn.has("living-flame") && E.foesOf(fight, owner).some((f) => f.persistent.some((p) => p.type === "fire" && p.source === owner.id))) {
                    fh += cfg.greater("living-flame", 5);
                    label = "Living Flame";
                }
                if (fh && owner.hp < owner.maxHp) E.heal(fight, owner, owner, fh, label);
                if ((d.garnet ?? 0) >= 3 && intact(owner, cfg) && E.foesOf(fight, owner).some((f) => E.distance(f, owner) <= 30 && f.persistent.some((p) => p.type === "bleed"))) {
                    buffer(m, owner, Math.floor(cfg.level / 2), "Garnet");
                }
                if (m.enc.solarUntil >= fight.round) E.dealDamage(fight, { actor: null, target: owner, byType: new Map([["fire", E.rollFormula("1d6", fight.rng)]]), feature: null });
                // Instinctive Surge: free, once an encounter, on the first turn the Assimilator can hit something.
                if (cfg.feats.has("instinctive-surge") && !m.enc.surgeUsed && E.foesOf(fight, owner).some((f) => E.distance(f, owner) <= owner.spec.speed + 5)) {
                    m.enc.surgeUsed = true;
                    m.enc.surgeTurn = fight.round;
                }
            },
            turnEnd: ({ fight, owner, actor }) => {
                const m = stateOf(owner, cfg);
                if (!m.enc || actor === owner || actor.side === owner.side || !E.isUp(actor)) return;
                // Manganese Depth 4: a creature ending its turn adjacent takes 1d6 persistent acid.
                const d = depthsNow(fight, owner, cfg);
                if ((d.manganese ?? 0) >= 4 && intact(owner, cfg) && E.distance(actor, owner) <= 5 && !actor.persistent.some((p) => p.feature === "Manganese")) {
                    actor.persistent.push({ formula: "1d6", type: "acid", source: owner.id, feature: "Manganese" });
                }
            },
            actionStart: ({ fight, owner, actor, action }) => {
                const m = stateOf(owner, cfg);
                if (!m.enc) return;
                if (actor !== owner) {
                    if (actor.side !== owner.side) {
                        m.enc.enemyAction = action;
                        // Blue: +1 circumstance to AC against the Studied creature, for the length of its action.
                        if (cfg.clause("blue") && m.enc.studied === actor.id) E.addEffect(owner, { slug: "studied-guard", feature: "Instinct (Blue)", modifiers: [{ domains: ["ac"], value: 1, type: "circumstance" }] }, owner.id);
                    }
                    return;
                }
                m.enc.from = E.pointOf(owner);
                if (action.perRound) {
                    const r = m.enc.perRound[action.id];
                    m.enc.perRound[action.id] = r?.round === fight.round ? { round: fight.round, n: r.n + 1 } : { round: fight.round, n: 1 };
                }
            },
            actionEnd: ({ fight, owner, actor, action }) => {
                const m = stateOf(owner, cfg);
                if (!m.enc) return;
                if (actor !== owner) {
                    if (m.enc.enemyAction === action) m.enc.enemyAction = null;
                    owner.effects = owner.effects.filter((e) => e.slug !== "studied-guard");
                    return;
                }
                const moved = m.enc.from == null ? 0 : E.distanceTo(owner, m.enc.from);
                m.enc.moved += moved;
                if (moved && ["stride", "step"].includes(action.kind)) armOrange(fight, owner, cfg);
            },
            strike: ({ fight, owner, actor, target, action, degree }) => {
                const m = stateOf(owner, cfg);
                if (!m.enc) return;
                if (actor === owner && isMine(action) && target.side !== owner.side) {
                    onOwnStrike(fight, owner, cfg, action, target, degree);
                    return;
                }
                if (actor.side === owner.side || target !== owner) return;
                const melee = !(action.range > 0 || (action.traits ?? []).includes("ranged"));
                // Barbed Growth: a creature that critically fails a melee Strike against you takes twice your highest Depth.
                if (cfg.feats.has("barbed-growth") && degree === E.CRITICAL_FAILURE && melee && E.isUp(actor)) {
                    const hi = Math.max(0, ...Object.values(depthsNow(fight, owner, cfg)));
                    if (hi) E.dealDamage(fight, { actor: owner, target: actor, byType: new Map([[cfg.instinctType, 2 * hi]]), feature: "Barbed Growth" });
                }
                // Molten Carapace: a creature that hits you with a melee attack takes fire equal to half your level.
                if (cfg.bondsOn.has("molten-carapace") && degree >= E.SUCCESS && melee && E.isUp(actor)) {
                    E.dealDamage(fight, { actor: owner, target: actor, byType: new Map([["fire", Math.floor(cfg.level / 2)]]), feature: "Molten Carapace" });
                }
                // Quartz Depth 3: a spell that fails against you charges the next Strike with +2d6 force.
                if ((action.spell || action.id === "spell-ray") && action.kind === "strike" && degree <= E.FAILURE && (depthsNow(fight, owner, cfg).quartz ?? 0) >= 3 && intact(owner, cfg)) m.enc.quartz = true;
            },
            damage: ({ fight, owner, actor, target, amount, feature }) => {
                const m = stateOf(owner, cfg);
                if (!m.enc) return;
                if (actor === owner && target.side !== owner.side && amount > 0) {
                    m.enc.damaged.add(target.id);
                    // Cold Reading: the Studied creature is slowed 1 the first time you damage it each round, no save.
                    if (cfg.bondsOn.has("cold-reading") && m.enc.studied === target.id && m.enc.coldRound.get(target.id) !== fight.round && E.isUp(target)) {
                        m.enc.coldRound.set(target.id, fight.round);
                        E.applyEffects(fight, owner, target, [{ type: "condition", slug: "slowed", value: 1, duration: { turns: 1, phase: "end", of: "target" } }], "Cold Reading");
                    }
                    // Blackfire: when its fire kills a creature, you regain Hit Points equal to your level.
                    if (cfg.bondsOn.has("blackfire") && target.hp <= 0 && owner.hp > 0) E.heal(fight, owner, owner, cfg.level, "Blackfire");
                    // Exsanguinary: persistent bleed you inflict heals you for the same amount as it ticks.
                    if (cfg.bondsOn.has("exsanguinary") && /^Garnet/.test(feature ?? "") && fight.round && owner.hp > 0) E.heal(fight, owner, owner, amount, "Exsanguinary");
                }
                if (target === owner && actor && actor.side !== owner.side) {
                    const type = m.enc.enemyAction?.type;
                    const d = depthsNow(fight, owner, cfg);
                    // Amber: "when you take energy damage, store 1 charge"; Copper Depth 2: the next Strike +1d4 of it.
                    if (type && ENERGY.has(type)) {
                        if (d.amber) m.enc.charges = Math.min(cfg.reservoirMax(d), m.enc.charges + 1);
                        if ((d.copper ?? 0) >= 2 && ["fire", "electricity"].includes(type)) m.enc.copperNext = type;
                    }
                    // Runaway Growth: dropping below half Hit Points re-rolls the Aberrations and restores twice your level.
                    if (cfg.bondsOn.has("runaway-growth") && owner.hp > 0 && owner.hp < owner.maxHp / 2 && !m.enc.wasBelowHalf) {
                        m.enc.wasBelowHalf = true;
                        E.heal(fight, owner, owner, 2 * cfg.level, "Runaway Growth");
                    }
                    if (owner.hp >= owner.maxHp / 2) m.enc.wasBelowHalf = false;
                }
            },
            save: ({ fight, owner, actor, action, results }) => {
                // A Mutation's own save action (the Gland, the Flare, the Discharge): Gray on use, Green and White on damage.
                if (actor !== owner || !action.mutation || !stateOf(owner, cfg).enc) return;
                const depth = depthsNow(fight, owner, cfg)[action.mutation] ?? 0;
                grayOnUse(fight, owner, cfg, depth);
                if (action.damage && results.some((r) => r.degree <= E.SUCCESS)) afterMutation(fight, owner, cfg, null, { [action.mutation]: depth });
            },
            beforeDamage: (payload) => beforeDamage(payload, cfg),
        },
    };
}

function armOrange(fight, owner, cfg) {
    const m = stateOf(owner, cfg);
    if (!cfg.clause("orange") || m.enc.orangeRound === fight.round) return;
    m.enc.orangeRound = fight.round;
    m.enc.orangeArmed = true;
}

function onOwnStrike(fight, owner, cfg, action, target, degree) {
    const m = stateOf(owner, cfg);
    // Gray's clause on using a Mutation: the Strike's Mutations, hit or miss (and the Mutation's own Strike).
    const preview = strikeParts(fight, owner, cfg, action, target);
    const used = { ...preview.mutations, ...(action.mutation ? { [action.mutation]: depthsNow(fight, owner, cfg)[action.mutation] } : {}) };
    grayOnUse(fight, owner, cfg, Math.max(0, ...Object.values(used)));
    if (degree < E.SUCCESS) return;
    const mutations = { ...dealParts(fight, owner, cfg, action, target, degree), ...(action.mutation ? { [action.mutation]: depthsNow(fight, owner, cfg)[action.mutation] } : {}) };
    // Lightning Lash: the Arcane Channel conducts to a second creature within 15 feet, for half damage.
    if (action.mutation === "cobalt" && cfg.bondsOn.has("lightning-lash")) {
        const next = E.foesOf(fight, owner).find((f) => f !== target && E.distance(f, target) <= 15);
        if (next) E.dealDamage(fight, { actor: owner, target: next, byType: new Map([[action.type, Math.floor(E.rollFormula(action.damage, fight.rng) / 2)]]), feature: "Lightning Lash" });
    }
    afterMutation(fight, owner, cfg, target, mutations);
    const d = depthsNow(fight, owner, cfg);
    const env = envFor(fight, owner, cfg, target, action, d);
    // Riders the Substrates carry on a Strike (Sapphire, Topaz, Amethyst), on its degree.
    const outcome = degree === E.CRITICAL_SUCCESS ? "criticalSuccess" : "success";
    for (const [slug, depth] of Object.entries(d)) {
        if (!depth) continue;
        for (const r of substrates()[slug].riders) {
            if (r.event !== "strike-resolved" || !(r.outcomes ?? []).includes(outcome) || !holds(r.predicate, env) || !E.isUp(target)) continue;
            if (r.oncePerRound) {
                const key = `rider:${slug}:${r.note}`;
                if (m.enc.perRound[key] === fight.round) continue;
                m.enc.perRound[key] = fight.round;
            }
            riderOn(fight, owner, target, r, substrates()[slug].label, cfg.mindstorm);
        }
    }
    // Brawling's critical specialization (Living Weapon, 7th; Topaz Depth 2): Fortitude or slowed 1 until your next turn ends.
    if (degree === E.CRITICAL_SUCCESS && E.isUp(target) && (cfg.level >= cfg.livingWeaponLevel || ((d.topaz ?? 0) >= 2))) {
        const label = cfg.level >= cfg.livingWeaponLevel ? "Living Weapon" : "Topaz";
        E.saveAction(fight, owner, { action: { id: "brawling-critical", feature: label, kind: "save", dc: "class", save: "fortitude",
            effects: { failure: [{ type: "condition", slug: "slowed", value: 1, duration: { turns: 2, phase: "end" } }], criticalFailure: [{ type: "condition", slug: "slowed", value: 1, duration: { turns: 2, phase: "end" } }] } }, targets: [target] });
    }
    // Devouring Plate: a kill with a Carapace Strike feeds a temporary Substrate at Depth 2 for the day.
    if (cfg.feats.has("devouring-plate") && !E.isUp(target) && !m.day.devoured && cfg.devourPick) m.day.devoured = cfg.devourPick;
}

function riderOn(fight, owner, target, r, label, mindstorm = null) {
    const a = r.apply ?? {};
    const duration = r.duration?.expiry === "turn-end" ? { turns: r.duration.value ?? 1, phase: "end", of: "target" } : undefined;
    if (a.type === "condition") {
        E.applyEffects(fight, owner, target, [{ type: "condition", slug: a.slug, value: a.value ?? 1, ...(duration ? { duration } : {}) }], label);
    } else if (a.type === "save") {
        const effects = {};
        for (const inner of a.riders ?? []) {
            if (inner.apply?.type !== "condition") continue;
            const dur = inner.duration?.expiry === "turn-end" ? { turns: inner.duration.value ?? 1, phase: "end", of: "target" } : undefined;
            for (const o of inner.outcomes ?? []) (effects[o] ??= []).push({ type: "condition", slug: inner.apply.slug, value: inner.apply.value ?? 1, ...(dur ? { duration: dur } : {}) });
        }
        if (mindstorm) for (const o of ["failure", "criticalFailure"]) (effects[o] ??= []).push(...mindstorm);
        E.saveAction(fight, owner, { action: { id: `${label}-rider`, feature: label, kind: "save", dc: "class", save: a.statistic ?? "fortitude", effects }, targets: [target] });
    }
}

/* ------------------------------------------------------------------------------------------------ */
/*  Damage about to land: resistances, the reactions, temporary Hit Points                           */
/* ------------------------------------------------------------------------------------------------ */

function beforeDamage({ fight, owner, actor, target, hit, crit, physical, byType }, cfg) {
    const m = stateOf(owner, cfg);
    if (!m.enc || hit.amount <= 0) return;
    const hostile = actor && actor.side !== owner.side;

    // Rampart: once a round, an adjacent ally taking physical damage resists half the Carapace's Hardness (max 5).
    if (target !== owner && target.side === owner.side && hostile && physical && cfg.feats.has("rampart") && m.enc.rampartRound !== fight.round && E.distance(target, owner) <= 5 && E.isUp(owner)) {
        const r = Math.min(5, Math.floor(hardnessNow(fight, owner, cfg) / 2), hit.amount);
        if (r > 0) {
            m.enc.rampartRound = fight.round;
            hit.amount -= r;
            fight.telemetry.add(owner.seat, "mitigated", r, "Rampart");
        }
    }

    if (target === owner && hostile) {
        const d = depthsNow(fight, owner, cfg);
        const ok = intact(owner, cfg);
        // The type of most of the blow, as it lands.
        const type = [...(byType?.entries() ?? [])].sort((a, b) => b[1] - a[1])[0]?.[0] ?? m.enc.enemyAction?.type ?? (physical ? "slashing" : null);
        const reduce = (n, label) => {
            const r = Math.min(n, hit.amount);
            if (r <= 0) return 0;
            hit.amount -= r;
            fight.telemetry.add(owner.seat, "mitigated", r, label);
            return r;
        };
        // A critical hit dealing normal damage: Diamond at Depth 3 (once an encounter) or 4 (once a round), Amorphous.
        if (crit) {
            const amorphous = m.enc.amorphousUntil >= fight.round;
            const diamond = (d.diamond ?? 0) >= 4 && ok ? m.enc.diamondRound !== fight.round : (d.diamond ?? 0) >= 3 && ok && !m.enc.diamondUsed;
            if (amorphous || diamond) {
                if (!amorphous) {
                    m.enc.diamondUsed = true;
                    m.enc.diamondRound = fight.round;
                }
                reduce(Math.floor(hit.amount / 2), amorphous ? "Mercury (Amorphous)" : "Diamond");
            } else if ((d.mercury ?? 0) >= 4 && ok && !m.day.used.amorphous) {
                // Mercury Depth 4: once a day, amorphous for a minute — taken at the first critical hit.
                m.day.used.amorphous = true;
                m.enc.amorphousUntil = fight.round + 9;
                reduce(Math.floor(hit.amount / 2), "Mercury (Amorphous)");
            }
        }
        if (type) {
            const res = standingResistance(fight, owner, cfg, type);
            if (res.value) reduce(res.value, res.label);
        }
        if (!owner.reactionUsed && E.isUp(owner)) reaction(fight, owner, cfg, actor, hit, { physical, type, d, ok, reduce });
        // Hematite Depth 4 and Emerald Depth 4: once a day, a blow that would drop you leaves you standing.
        const left = owner.hp + owner.temp + (m.enc.buffers.get(owner.id)?.amount ?? 0);
        if (hit.amount >= left && owner.hp > 0) {
            if ((d.hematite ?? 0) >= 4 && ok && !m.day.used.hematite) {
                m.day.used.hematite = true;
                reduce(hit.amount - Math.max(0, left - cfg.level), "Hematite");
            } else if ((d.emerald ?? 0) >= 4 && ok && !m.day.used.emerald) {
                m.day.used.emerald = true;
                reduce(hit.amount - Math.max(0, left - 1), "Emerald");
            }
        }
    }

    // Temporary Hit Points the class hands out (Green, White, Hematite, Garnet, Devour, Consume the Fallen): they
    // absorb first, credited to what gave them.
    const buf = m.enc.buffers.get(target.id);
    if (buf && hostile && hit.amount > 0) {
        const r = Math.min(buf.amount, hit.amount);
        hit.amount -= r;
        buf.amount -= r;
        if (buf.amount <= 0) m.enc.buffers.delete(target.id);
        fight.telemetry.add(owner.seat, "mitigated", r, buf.label);
    }
}

/**
 * The one reaction a round, on a blow about to land: Carapace Block (physical; reduce by Hardness, the plate takes
 * it), Symbiotic Reflex (7th: resist twice the highest Depth, or a Carapace Strike back), Mercury's Pass Through
 * (reduce by level), or Moonstone's Reactive Evolution (a resistance for what follows). The largest immediate saving
 * wins, against a Strike back's worth; Reactive Evolution is taken on a type not yet resisted while it has uses.
 * The plate is never broken on purpose, unless the blow would drop the Assimilator.
 */
function reaction(fight, owner, cfg, attacker, hit, { physical, type, d, ok, reduce }) {
    const m = stateOf(owner, cfg);
    const options = [];
    const guard = owner.effects.some((e) => e.slug === "plated-guard");
    if (physical && !guard) {
        const h = Math.min(hardnessNow(fight, owner, cfg), hit.amount);
        const plateLeft = m.day.plate - h;
        const desperate = hit.amount >= owner.hp + owner.temp;
        if (h > 0 && (cfg.unbreakable || plateLeft >= cfg.plate.threshold || desperate || (cfg.feats.has("unbreakable-shell") && !m.day.used.unbreakable))) {
            options.push({ label: "Carapace Block", value: h, run: () => {
                // The block's saving is credited to what made the Hardness, share by share.
                const parts = hardnessParts(fight, owner, cfg);
                const total = parts.reduce((a, p) => a + p.value, 0);
                let r = 0;
                for (const p of parts) r += reduce(Math.round((h * p.value) / total), p.label);
                if (!cfg.unbreakable) {
                    if (m.day.plate - r < cfg.plate.threshold && cfg.feats.has("unbreakable-shell") && !m.day.used.unbreakable && m.day.plate >= cfg.plate.threshold) {
                        m.day.used.unbreakable = true;
                        m.day.plate = cfg.plate.threshold;
                    } else m.day.plate = Math.max(0, m.day.plate - r);
                }
            } });
        }
    }
    const highest = Math.max(0, ...Object.entries(d).filter(([s]) => ok || d[s] < 3).map(([, v]) => v));
    if (cfg.level >= cfg.reflexLevel && highest) {
        options.push({ label: "Symbiotic Reflex", value: Math.min(2 * highest, hit.amount), run: () => reduce(2 * highest, "Symbiotic Reflex") });
        const strike = owner.spec.actions.find((a) => a.id === "carapace-strike");
        if (strike && E.isUp(attacker) && E.withinReach(owner, attacker, strike.reach ?? 5)) {
            const ev = E.scoreOf(fight, owner, { action: scoringStrike(fight, owner, cfg, strike, attacker), targets: [attacker] }, { attacksMade: 0, actionsLeft: 1 });
            options.push({ label: "Symbiotic Reflex (Strike)", value: ev, run: () => E.strike(fight, owner, { action: { ...strike, feature: "Symbiotic Reflex" }, targets: [attacker] }, { attacksMade: 0, reaction: true }) });
        }
    }
    if ((d.mercury ?? 0) >= 3 && ok && m.enc.passRound !== fight.round) {
        options.push({ label: "Pass Through", value: Math.min(cfg.level, hit.amount), run: () => {
            m.enc.passRound = fight.round;
            const r = reduce(cfg.level, "Mercury (Pass Through)");
            if (cfg.bondsOn.has("rime-flow") && E.isUp(attacker)) E.dealDamage(fight, { actor: owner, target: attacker, byType: new Map([["cold", r]]), feature: "Rime Flow" });
        } });
    }
    // Shifting Tissue, Depth 3: a reaction on energy damage, the chosen type becomes that one before it applies (Depth 4 keeps both).
    const zinc = ok ? d.zinc ?? 0 : 0;
    const shifts = ENERGY.has(type) || (cfg.bondsOn.has("immune-system") && type === "poison");
    if (zinc >= 3 && shifts && !(m.enc.zincTypes ?? [cfg.zincType]).includes(type)) {
        const was = m.enc.zincTypes;
        m.enc.zincTypes = [type];
        const n = standingResistance(fight, owner, cfg, type).value;
        m.enc.zincTypes = was;
        options.push({ label: "Shifting Tissue", value: Math.min(n, hit.amount) + 0.5 * n, run: () => {
            m.enc.zincTypes = zinc >= 4 ? [type, (was ?? [cfg.zincType])[0]] : [type];
            reduce(n, substrates().zinc.label);
        } });
    }
    const moon = cfg.moonstoneDepth(d, ok);
    if (moon && type && !m.enc.resisted.has(type) && m.enc.moonUses < moon.uses) {
        options.push({ label: "Reactive Evolution", value: moon.value * 2.5, run: () => {
            m.enc.moonUses += 1;
            if (m.enc.resisted.size >= moon.types) m.enc.resisted.delete(m.enc.resisted.keys().next().value);
            m.enc.resisted.set(type, moon.value);
        } });
    }
    const best = options.sort((a, b) => b.value - a.value)[0];
    if (!best || best.value < 2) return;
    owner.reactionUsed = true;
    best.run();
    armOrange(fight, owner, cfg);
}

/* ------------------------------------------------------------------------------------------------ */
/*  The policy                                                                                        */
/* ------------------------------------------------------------------------------------------------ */

/** Whether an action of the class may be taken now: once-a-round uses, Plated Guard's block, moved-only variants. */
export function allowedNow(fight, actor, cfg, action) {
    const m = stateOf(actor, cfg);
    if (!m.enc) return true;
    if (action.perRound && (m.enc.perRound[action.id]?.round === fight?.round) && m.enc.perRound[action.id].n >= action.perRound) return false;
    if (action.needsMoved && m.enc.moved < 10) return false;
    if (action.allowed && !action.allowed(fight, actor, m)) return false;
    return true;
}

export function policyFor(cfg) {
    return {
        score: (cand, { fight, actor, state }) => {
            const a = cand.action;
            if (!isMine(a) && a.kind !== "custom") return undefined;
            if (!allowedNow(fight, actor, cfg, a)) return 0;
            if (a.kind === "strike" && isMine(a)) {
                const target = cand.targets[0];
                const strike = scoringStrike(fight, actor, cfg, a, target);
                const worth = E.scoreOf(fight, actor, { action: strike, targets: cand.targets }, state);
                // The engine scores a Strike by its damage alone: what it leaves behind (Corrosive Bite's acid) is added here.
                if (!a.effects || !(worth > 0)) return worth;
                const { p } = E.strikeOutlook(fight, actor, strike, target, { attacksMade: state?.attacksMade ?? actor.attacksMade });
                const left = (degree) => (a.effects[degree] ?? []).reduce((s, e) => s + E.effectValue(fight, actor, target, e), 0);
                return worth + p[E.SUCCESS] * left("success") + p[E.CRITICAL_SUCCESS] * left("criticalSuccess");
            }
            return undefined;
        },
    };
}

export { ENERGY, PHYSICAL, allBonds };
