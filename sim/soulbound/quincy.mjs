/**
 * The Quincy Lineage and its five Spirits (`content/soulbound-class-features/lineages/quincy.json`, `…/spirits/`), as
 * kits for `sim/soulbound.mjs` (the kit contract is in `soul-reaper.mjs`'s header).
 *
 * Numbers come out of `content/`: weapons from `soulbound-equipment`, die steps, damage types and traits from the
 * Schrift effects' `ItemAlteration`s, resistances and Hit Points from their `Resistance` / `FlatModifier` values
 * (evaluated at the level), technique damage from the items' own damage and heightening, the rest of a technique from
 * its riders. A number that lives only in a description goes through `stated`.
 *
 * Abstractions this file makes, all of them on purpose:
 *
 * - **Blut** is chosen each turn: Arterie when the foe the Quincy can strike resists the spirit weapon by more than Vene
 *   would stop (or takes cover from it), Vene otherwise. With Blut Discipline the second switch turns Arterie back into Vene
 *   as the turn ends. Both are effects or plugins, not static, so they start with the first free action.
 * - **The bow Spirits** (Antithesis, The Heat) stand at the back with Dexterity as key, add half Strength to the bow's
 *   damage as its own instance (propulsive), and Flash Step away from a melee foe rather than toward one
 *   (`cfg.holdsBack`). Their melee options (Seele Schneider) are left out, because any melee Strike in a
 *   spec makes the engine's approach walk the archer into melee.
 * - **Reactions** (Antithesis, The Balance) are plugins on `beforeDamage`, paid as a Release Technique is: free in
 *   Severance, by the Unbound allowance in a Full Release, else a point (kept back for Licht Regen once it exists, unless
 *   the target is in trouble), else Perfected Technique. They supersede Reiatsu Barrier, which takes the same reaction
 *   and point for a smaller part of the same effect, so these Spirits switch it off (`cfg.reiatsuBarrier`).
 * - **A type-keyed immunity that only a rung grants** (Deus Ex Machina's fire) is applied on `beforeDamage` by reading
 *   the attacking action's damage type, since a spec's IWR is static.
 */
import { damageDice, dieSteps, flatModifier, item, stated } from "../content.mjs";
import * as E from "../engine.mjs";
import { RUNGS, atLeast, bypassOf, stateOf, stepFormula, techniqueActions } from "./core.mjs";

const MOD = "isaacs-hb-pf2e";
const rulesOf = (ref) => item(ref).system.rules ?? [];
const flagsOf = (ref) => item(ref).flags?.[MOD] ?? {};
const feetOf = (ref) => Number(String(item(ref).system.range?.value ?? "").match(/(\d+)/)?.[1] ?? 30);
const q = (actor) => (actor.memory.quincy ??= {});
const isFull = (actor) => RUNGS.indexOf(stateOf(actor).rung) >= RUNGS.indexOf("full");

/** A rule's value, evaluated at the level: `max(1,floor(@actor.level/2))`, `@actor.level*2`, `2 * @actor.level`. */
function valueAt(value, level) {
    const src = String(value).replace(/@actor\.level/g, String(level));
    if (!/^[\d\s+\-*/().,a-z]*$/.test(src)) throw new Error(`Cannot evaluate rule value "${value}"`);
    return Function("max", "min", "floor", "ceil", `return (${src});`)(Math.max, Math.min, Math.floor, Math.ceil);
}

/** A technique's damage at the caster's rank (its own interval heightening), with extra dice and Beyond the Blade. */
function techniqueDamage(ctx, ref, { base = null, extraDice = [], release = true } = {}) {
    const s = item(ref).system;
    const h = s.heightening;
    const lvl = s.level?.value ?? 1;
    const steps = h?.type === "interval" ? Math.floor((Math.max(lvl, ctx.rank) - lvl) / (h.interval ?? 1)) : 0;
    let f = base ?? s.damage["0"].formula;
    if (steps && h.damage?.["0"]) f = E.heightened(f, h.damage["0"], steps);
    for (const d of extraDice) f = E.addDice(f, d);
    return stepFormula(f, release ? ctx.beyondSteps : 0);
}

/** An effect's `FlatModifier`s as engine modifiers (`ac`, a save's name, `attack`). */
function modifiersOf(ref) {
    return rulesOf(ref).filter((r) => r.key === "FlatModifier").flatMap((r) => (Array.isArray(r.selector) ? r.selector : [r.selector])
        .map((sel) => ({ domains: [sel], value: Number(r.value), type: r.type ?? "untyped" })));
}

/**
 * How a Release Technique used outside the Quincy's turn is paid, or null: free in Severance, the Unbound allowance in a
 * Full Release (once a round), a point, or Perfected Technique. `wantPaid` is the policy's say on the last two.
 */
function payment(ctx, fight, owner, wantPaid) {
    const m = stateOf(owner);
    if (m.rung === "severance" && ctx.feats.has("final-release")) return "severance";
    if (isFull(owner) && m.unboundRound !== fight.round) return "unbound";
    if (wantPaid && owner.focus >= 1) return "point";
    if (wantPaid && ctx.feats.has("perfected-technique") && !m.perfectedUsed) return "perfected";
    return null;
}

function pay(fight, owner, how) {
    const m = stateOf(owner);
    if (how === "unbound") m.unboundRound = fight.round;
    else if (how === "point") owner.focus -= 1;
    else if (how === "perfected") m.perfectedUsed = true;
}

const desperate = (c, amount) => c.hp + c.temp - amount <= 0.4 * c.maxHp;
const rolled = (fight, type, formula) => new Map([[type, E.rollFormula(formula, fight.rng)]]);

/* ------------------------------------------------------------------------------------------------ */
/*  The Lineage                                                                                      */
/* ------------------------------------------------------------------------------------------------ */

const Q = {
    lineage: "soulbound-class-features/quincy",
    spirit: "soulbound-class-features/spirit-quincy",
    bogen: "soulbound-class-features/heilig-bogen-and-blut",
    blut: "soulbound-class-features/blut",
    vene: "soulbound-effects/effect-blut-vene",
    arterie: "soulbound-effects/effect-blut-arterie",
    ginto: "soulbound-class-features/heizen-and-gritz",
    heizen: "soulbound-kido/heizen",
    gritz: "soulbound-kido/gritz",
    sealing: "soulbound-class-features/sealing",
    sealTheArt: "soulbound-class-features/seal-the-art",
    sklaverei: "soulbound-class-features/sklaverei",
    bow: "soulbound-equipment/spirit-bow",
    blade: "soulbound-equipment/blade",
};

/**
 * Blut. Vene: resistance to physical damage. Arterie: the spirit weapon ignores resistance to physical and spirit damage
 * and cover counts a step less. One of them a turn; with Blut Discipline, Arterie for the turn and Vene from its end.
 */
function blutPlugin(ctx, vene) {
    const pierces = bypassOf(item(Q.arterie));
    const twice = ctx.feats.has("blut-discipline") && stated("soulbound-feats/blut-discipline", true, "twice per round");
    const drop = (owner) => { owner.effects = owner.effects.filter((e) => e.slug !== "blut-arterie"); };
    const strikeNow = (actor) => actor.spec.actions.find((a) => a.kind === "strike" && a.spiritWeapon && a.rung === stateOf(actor).rung);
    /** What Arterie adds to a Strike at the foe the Quincy is likeliest to strike this turn. */
    const pierced = (fight, owner) => {
        const s = strikeNow(owner);
        if (!s) return 0;
        const foes = E.foesOf(fight, owner).filter((f) => E.distance(owner, f) <= (s.range > 0 ? s.range : (s.reach ?? 5) + (owner.spec.speed ?? 25)));
        if (!foes.length) return 0;
        const ev = (a, t) => E.strikeEV(fight, owner, a, t, { attacksMade: 0 });
        const t = foes.reduce((a, b) => (ev(s, a) >= ev(s, b) ? a : b));
        return ev({ ...s, coverEase: 1, ignoresResistance: [...(s.ignoresResistance ?? []), ...pierces] }, t) - ev(s, t);
    };
    return {
        id: "blut",
        on: {
            encounterStart: ({ owner }) => { q(owner).vene = false; drop(owner); },
            turnStart: ({ fight, owner, actor }) => {
                if (actor !== owner) return;
                drop(owner);
                const gain = E.isUp(owner) ? 1.6 * pierced(fight, owner) : 0;
                // Vene is worth its reduction on the blows of a round: about two from a foe in melee, one from the back.
                const arterie = gain > 0 && (twice || gain > vene * (owner.spec.formation === "back" ? 0.6 : 1.5));
                q(owner).vene = E.isUp(owner) && !arterie;
                if (arterie) E.addEffect(owner, { slug: "blut-arterie", feature: "Blut (Arterie)", ignoresResistance: pierces, coverEase: 1 }, owner.id);
            },
            turnEnd: ({ owner, actor }) => {
                if (actor !== owner || !twice || !E.isUp(owner)) return;
                drop(owner);
                q(owner).vene = true;
            },
            downed: ({ owner, target }) => { if (target === owner) { q(owner).vene = false; drop(owner); } },
            beforeDamage: ({ fight, owner, target, hit, physical }) => {
                if (target !== owner || !physical || !q(owner).vene) return;
                const prevented = Math.min(hit.amount, vene);
                hit.amount -= prevented;
                fight.telemetry.add(owner.seat, "mitigated", prevented, "Blut (Vene)");
            },
        },
    };
}

/**
 * Seal the Art (5th): two actions and a point to counteract what a foe's magic keeps on the board, with the Reiatsu DC's
 * modifier at half the level. Sklaverei (15th): a success gives the point back and leaves the creature off-guard. Reishi
 * Mastery: one counteract rank more, and no cost on a critical success. What a benchmark creature has to seal is a spell it keeps
 * up or has put on somebody (the engine's `counteractBest`); its stances and auras are abilities, not effects on a board.
 */
function sealTheArt(ctx) {
    const it = item(Q.sealTheArt);
    const mastery = ctx.feats.has("reishi-mastery");
    const rank = Math.ceil(ctx.level / 2) + (mastery ? stated("soulbound-feats/reishi-mastery", 1, "counteract rank increases by 1") : 0);
    const modifier = ctx.classDC - 10;
    const range = stated(Q.sealTheArt, 30, "Range 30 feet");
    for (const ref of [Q.sealing, Q.sealTheArt, ...(ctx.level >= 15 ? [Q.sklaverei] : [])]) ctx.modelled.add(item(ref).name);
    const worth = (fight, actor, on) => E.counteractValue?.(fight, actor, { modifier, rank, on }) ?? 0;
    return {
        action: {
            id: "seal-the-art", kind: "custom", cost: Number(it.system.actions.value), traits: it.system.traits.value, feature: it.name, resource: { focus: stated(Q.sealTheArt, 1, "Cost 1 Reiatsu Point") },
            candidates: (fight, actor) => E.foesOf(fight, actor).filter((f) => E.distance(actor, f) <= range && worth(fight, actor, f) > 0).map((f) => ({ targets: [f] })),
            score: (fight, actor, cand) => worth(fight, actor, cand.targets[0]),
            run: (fight, actor, choice) => {
                q(actor).sealing = choice.targets[0];
                E.counteractBest(fight, actor, { modifier, rank, on: choice.targets[0] });
                q(actor).sealing = null;
            },
        },
        plugin: {
            id: "seal-the-art",
            on: {
                counteract: ({ owner, actor, degree, success }) => {
                    const target = actor === owner ? q(owner).sealing : null;
                    if (!target) return;
                    const back = (mastery && degree === E.CRITICAL_SUCCESS ? 1 : 0) + (success && ctx.level >= 15 ? stated(Q.sklaverei, 1, "regain 1 Reiatsu Point") : 0);
                    owner.focus = Math.min(owner.focusMax, owner.focus + back);
                    if (success && ctx.level >= 15) E.addCondition(target, { slug: "off-guard", value: 1, source: owner.id, feature: item(Q.sklaverei).name, expiry: { of: target.id, phase: "end", turns: 1 } });
                },
            },
        },
    };
}

/** Heizen (the free cantrip) and Gritz (1 point), the only two kidō; Blut; Seal the Art from 5th. */
export const lineage = {
    id: "quincy",
    build(ctx) {
        for (const ref of [Q.lineage, Q.spirit, Q.bogen, Q.blut, Q.ginto]) ctx.modelled.add(item(ref).name);
        const actions = [
            ...techniqueActions(ctx, Q.heizen, { tier: "cantrip", needs: null }),
            ...techniqueActions(ctx, Q.gritz, { tier: "kido", needs: null }),
        ];
        // The Quincy's own Vene: the rule not predicated on a borrowed Quincy aspect.
        const rule = rulesOf(Q.vene).find((r) => r.key === "Resistance" && (r.predicate ?? []).every((p) => typeof p === "object" && p.not));
        const plugins = [blutPlugin(ctx, valueAt(rule.value, ctx.level))];
        ctx.unmodelled.push({ item: "Heilig Bogen and Blut", what: "the bow's smaller die in a dead-magic area: no fight is in one" });
        if (ctx.level >= 5) {
            const seal = sealTheArt(ctx);
            actions.push(seal.action);
            plugins.push(seal.plugin);
        }
        return { actions, plugins };
    },
};

/* ------------------------------------------------------------------------------------------------ */
/*  Shared pieces                                                                                    */
/* ------------------------------------------------------------------------------------------------ */

/** The Spirit Bow as a form: Dexterity to hit, half Strength to damage as its own instance (propulsive). */
function bowForm(ctx, { steps = 0, range, type, addTraits, name, id = "spirit-bow" } = {}) {
    const w = item(Q.bow).system;
    const half = Math.floor(Math.max(0, ctx.c.attr.str) / 2);
    ctx.modelled.add(item(Q.bow).name);
    return {
        ref: Q.bow, id, ...(name ? { name } : {}), steps, attribute: "dex", damageAttribute: null, range: range ?? Number(w.range),
        ...(type ? { type } : {}), ...(addTraits?.length ? { addTraits } : {}),
        ...(half ? { extra: [{ formula: String(half), type: type ?? w.damage.damageType }] } : {}),
    };
}

/** The sealed Blade, in two hands, for the melee Spirits (the profile a Strength Quincy would choose). */
const bladeForm = (ctx) => {
    ctx.modelled.add(item(Q.blade).name);
    return { ref: Q.blade, id: "spirit-blade", twoHanded: true };
};

function bowNotes(ctx, spirit) {
    if (ctx.feats.has("reactive-strike")) ctx.unmodelled.push({ item: "Reactive Strike", what: `inert for ${spirit}: no melee Strike` });
}

/* ------------------------------------------------------------------------------------------------ */
/*  Antithesis                                                                                       */
/* ------------------------------------------------------------------------------------------------ */

const ANTITHESIS = {
    feature: "soulbound-class-features/antithesis",
    schrift: "soulbound-class-features/antithesis-schrift",
    schriftEffect: "soulbound-effects/effect-antithesis-schrift",
    technique: "soulbound-techniques/antithesis",
    reversed: "soulbound-effects/effect-antithesis-reversed",
    lichtRegen: "soulbound-techniques/licht-regen",
    letzt: "soulbound-class-features/quincy-letzt-stil",
    letztEffect: "soulbound-effects/effect-quincy-letzt-stil",
    art: "soulbound-techniques/sprenger",
};

/**
 * Antithesis, the reaction: when the Quincy or an ally within 30 feet takes damage from an enemy, the damage is lowered
 * by the level (the resistance, against the triggering damage) and the attacker takes the technique's spirit damage.
 */
function antithesisPlugin(ctx) {
    const A = ANTITHESIS;
    const it = item(A.technique);
    ctx.modelled.add(it.name);
    const range = feetOf(A.technique);
    const resist = valueAt(rulesOf(A.reversed).find((r) => r.key === "Resistance").value, ctx.level);
    const formula = techniqueDamage(ctx, A.technique);
    const type = it.system.damage["0"].type;
    const reserve = ctx.level >= 9 ? 1 : 0; // a point kept for Licht Regen
    return {
        id: "antithesis",
        on: {
            beforeDamage: ({ fight, owner, actor, target, hit }) => {
                if (!actor || actor.side === owner.side || target.side !== owner.side || owner.reactionUsed || !E.isUp(owner)) return;
                if (!atLeast(owner, "released") || E.distance(owner, target) > range) return;
                const wantPaid = hit.amount >= Math.ceil(ctx.level / 2) && (owner.focus - 1 >= reserve || desperate(target, hit.amount));
                const how = payment(ctx, fight, owner, wantPaid);
                if (!how) return;
                pay(fight, owner, how);
                owner.reactionUsed = true;
                const prevented = Math.min(hit.amount, resist);
                hit.amount -= prevented;
                fight.telemetry.add(owner.seat, "mitigated", prevented, it.name);
                if (E.isUp(actor)) E.dealDamage(fight, { actor: owner, target: actor, byType: rolled(fight, type, formula), feature: it.name });
            },
        },
    };
}

/**
 * Letzt Stil's price: when it ends, the Schrift Form, the technique, Licht Regen, the Vollständig and the pool are gone
 * for 24 hours — played as Severed (sealed, no release, no pool) for the rest of the day. It ends when the minute runs
 * out or, since an encounter ends the engine's rung, with the encounter it was used in.
 */
function letztStilPlugin() {
    const spend = (fight, owner) => {
        const m = stateOf(owner);
        Object.assign(q(owner), { letzt: false, spent: true });
        Object.assign(m, { severed: true, rung: "sealed", fullStart: null });
        owner.focus = 0;
        fight.emit("soulboundRung", { actor: owner, rung: "letzt-spent" });
    };
    return {
        id: "letzt-stil",
        on: {
            soulboundRung: ({ owner, actor, rung }) => {
                if (actor !== owner) return;
                if (rung === "full") q(owner).letzt = true;
                if (rung === "severance") q(owner).letzt = false; // Severance takes over, and Severs in its turn
            },
            turnStart: ({ fight, owner, actor }) => {
                if (actor === owner && q(owner).letzt && stateOf(owner).rung === "released") spend(fight, owner);
            },
            encounterEnd: ({ fight, owner }) => {
                if (q(owner).letzt && stateOf(owner).rung === "full") spend(fight, owner);
            },
            rest: ({ owner }) => {
                if (q(owner).spent) owner.focus = 0;
            },
        },
    };
}

/* ------------------------------------------------------------------------------------------------ */
/*  The Heat                                                                                         */
/* ------------------------------------------------------------------------------------------------ */

const HEAT = {
    feature: "soulbound-class-features/the-heat",
    schrift: "soulbound-class-features/the-heat-schrift",
    schriftEffect: "soulbound-effects/effect-the-heat-schrift",
    technique: "soulbound-techniques/burner-finger",
    deus: "soulbound-class-features/deus-ex-machina",
    deusEffect: "soulbound-effects/effect-deus-ex-machina",
    art: "soulbound-techniques/burning-full-fingers",
};

/**
 * Burner Finger's five options, each its own Release Technique action (the item carries One; the rest are its text):
 * One a spell attack, Two a spell attack on each of two creatures (one MAP), Three a line, Four an emanation with
 * persistent fire on a failure, Five a cone (60 feet in Deus Ex Machina). Refined's Deeper Burn is the Schrift
 * effect's `DamageDice`.
 */
function burnerFinger(ctx) {
    const ref = HEAT.technique;
    const deeper = damageDice(HEAT.schriftEffect, ctx.options).map((d) => d.formula);
    const dmg = (base) => techniqueDamage(ctx, ref, { base, extraDice: deeper });
    const fire = item(ref).system.damage["0"].type;
    const two = stated(ref, "2d6", /Two Range 60 ft\., two creatures\. As One, but 2d6 each/);
    const three = { base: stated(ref, "2d6", /Three 30-foot line\s*,\s*basic Reflex, 2d6 fire/), area: { type: "line", size: stated(ref, 30, /Three 30-foot line/) } };
    const four = { base: stated(ref, "2d6", /15-foot emanation\s*,\s*basic Reflex, 2d6 fire/), area: { type: "emanation", size: stated(ref, 15, /Four .*15-foot emanation/) } };
    const fourPersistent = stated(ref, "1d4", /creatures that fail take 1d4 persistent fire/);
    const five = { base: stated(ref, "2d6", /Five 30-foot cone\s*,\s*basic Reflex, 2d6 fire/), area: { type: "cone", size: stated(ref, 30, /Five 30-foot cone/) } };
    const asSave = (label, { base, area }, effects) => (a) => ({
        ...a, kind: "save", dc: "class", save: "reflex", basic: true, damage: [{ formula: dmg(base), type: fire }], area,
        traits: a.traits.filter((t) => t !== "attack" && t !== "ranged"), attack: undefined, feature: `Burner Finger (${label})`, ...(effects ? { effects } : {}),
    });

    const one = (a) => ({ ...a, damage: [{ formula: dmg(item(ref).system.damage["0"].formula), type: fire }], feature: "Burner Finger (One)" });
    const twoCustom = (a) => {
        const s = { ...a, damage: [{ formula: dmg(two), type: fire }], feature: "Burner Finger (Two)" };
        return {
            id: a.id, kind: "custom", cost: a.cost, traits: a.traits, feature: s.feature, needs: a.needs, tier: a.tier, damage: s.damage, type: fire,
            candidates: (fight, actor, state) => {
                const foes = E.foesOf(fight, actor).filter((f) => E.distance(actor, f) <= a.range);
                if (foes.length < 2) return [];
                const best = foes.map((f) => ({ f, v: E.scoreOf(fight, actor, { action: s, targets: [f] }, state) })).sort((x, y) => y.v - x.v);
                return [{ targets: [best[0].f, best[1].f] }];
            },
            score: (fight, actor, cand, state) => cand.targets.reduce((sum, t) => sum + E.scoreOf(fight, actor, { action: s, targets: [t] }, state), 0),
            run: (fight, actor, choice) => {
                const made = actor.attacksMade;
                for (const t of choice.targets) if (E.isUp(actor) && E.isUp(t)) E.strike(fight, actor, { action: s, targets: [t] }, { attacksMade: made });
                actor.attacksMade = made + 1;
            },
        };
    };
    const persistent = [{ type: "persistent", formula: fourPersistent, damageType: fire }];
    // Five's ground is difficult for everyone until your next turn starts; Refined, it burns until that turn ends.
    const refined = ctx.options.has("feature:refined-release");
    const ground = {
        id: "burner-finger-five", feature: "Burner Finger (Five, the burning ground)", difficult: stated(ref, true, "the ground becomes difficult terrain until the start of your next turn"), spares: false,
        until: { phase: refined ? "end" : "start", turns: 1 },
        ...(refined ? { damage: { formula: stated(ref, "2d6", "dealing 2d6 fire to a creature that enters or ends its turn there"), type: fire } } : {}),
    };
    const five5 = (make) => (a) => ({ ...make(a), lingers: ground });
    const until = ctx.level >= 13 ? "full" : undefined;
    const actions = [
        ...techniqueActions(ctx, ref, { id: "burner-finger-one", transform: one }),
        ...techniqueActions(ctx, ref, { id: "burner-finger-two", transform: twoCustom }),
        ...techniqueActions(ctx, ref, { id: "burner-finger-three", transform: asSave("Three", three) }),
        ...techniqueActions(ctx, ref, { id: "burner-finger-four", transform: asSave("Four", four, { failure: persistent, criticalFailure: persistent }) }),
        ...techniqueActions(ctx, ref, { id: "burner-finger-five", until, transform: five5(asSave("Five", five)) }),
    ];
    if (ctx.level >= 13) {
        const deusFive = { ...five, area: { type: "cone", size: stated(HEAT.deus, 60, /Five option becomes a 60-foot cone/) } };
        actions.push(...techniqueActions(ctx, ref, { id: "burner-finger-five-deus", needs: "full", transform: five5(asSave("Five, Deus Ex Machina", deusFive)) }));
    }
    return actions;
}

/**
 * Deus Ex Machina: fire immunity while the Full Release stands (read off the attacking action's damage type), and once
 * a round, damaging a creature with fire gives it the effect's persistent fire.
 */
function deusPlugin(ctx) {
    const immune = new Set(rulesOf(HEAT.deusEffect).filter((r) => r.key === "Immunity").map((r) => r.type));
    const rider = flagsOf(HEAT.deusEffect).riders[0].apply;
    const dc = stated(HEAT.deus, 20, "DC 20 rather than DC 15");
    const typesOf = (a) => (Array.isArray(a?.damage) ? a.damage.map((d) => (typeof d === "string" ? a.type : d.type ?? a.type)) : [a?.type]);
    return {
        id: "deus-ex-machina",
        on: {
            beforeDamage: ({ fight, owner, target, hit }) => {
                if (target !== owner || !isFull(owner)) return;
                const action = stateOf(owner).enemyAction;
                if (!action || !typesOf(action).every((t) => immune.has(t))) return;
                fight.telemetry.add(owner.seat, "mitigated", hit.amount, "Deus Ex Machina");
                hit.amount = 0;
            },
            damage: ({ fight, owner, actor, target }) => {
                if (actor !== owner || target.side === owner.side || !isFull(owner) || !E.isUp(target)) return;
                const current = stateOf(owner).current;
                if (!current || !typesOf(current).includes(rider.damageType) || q(owner).deusRound === fight.round) return;
                q(owner).deusRound = fight.round;
                // Persistent fire does not stack: the larger stands.
                const mine = target.persistent.filter((p) => p.type === rider.damageType);
                if (mine.some((p) => E.averageOf(p.formula) >= E.averageOf(rider.formula))) return;
                target.persistent = target.persistent.filter((p) => p.type !== rider.damageType);
                target.persistent.push({ formula: rider.formula, type: rider.damageType, source: owner.id, feature: "Deus Ex Machina", dc });
            },
        },
    };
}

/* ------------------------------------------------------------------------------------------------ */
/*  The Balance                                                                                      */
/* ------------------------------------------------------------------------------------------------ */

const BALANCE = {
    feature: "soulbound-class-features/the-balance",
    schrift: "soulbound-class-features/the-balance-schrift",
    schriftEffect: "soulbound-effects/effect-the-balance-schrift",
    weapon: "soulbound-equipment/freund-schild",
    technique: "soulbound-techniques/the-balance-reaction",
    redistributed: "soulbound-effects/effect-the-balance-redistributed",
    held: "soulbound-effects/effect-the-balance-held",
    heldRefined: "soulbound-effects/effect-the-balance-held-refined",
    night: "soulbound-class-features/the-balance-at-night",
    sight: "soulbound-effects/effect-sight-of-the-balance",
    allotted: "soulbound-effects/effect-allotted-fortune",
    art: "soulbound-techniques/the-reckoning",
};

/**
 * The Balance: +1 circumstance AC while the pool holds a point; the reaction (the damage lowered by twice the level,
 * three times at night; an enemy within 60 feet takes the spirit damage and the save — and with Refined, AC — penalty
 * until the end of its next turn; with Refined, once a day, the blow leaves 1 Hit Point). At night (13th): once a round
 * an ally's damage is taken instead and lowered the same way, and Sight of the Balance marks one enemy each turn.
 */
function balancePlugin(ctx) {
    const B = BALANCE;
    const it = item(B.technique);
    ctx.modelled.add(it.name);
    const range = feetOf(B.technique);
    const formula = techniqueDamage(ctx, B.technique);
    const type = it.system.damage["0"].type;
    const refined = ctx.options.has("feature:refined-release");
    const res = rulesOf(B.redistributed).filter((r) => r.key === "Resistance");
    const nightRule = res.find((r) => (r.predicate ?? []).includes("soulbound:the-balance:at-night"));
    const reduction = (atNight) => valueAt((atNight ? nightRule : res.find((r) => r !== nightRule)).value, ctx.level);
    const heldMods = modifiersOf(refined ? B.heldRefined : B.held);
    const refuse = flagsOf(B.schrift).refuseDeath;
    const refuses = refuse && (refuse.predicate ?? []).every((p) => ctx.options.has(p));
    const acValue = flatModifier(B.schriftEffect, "ac", { type: "circumstance", options: new Set(["soulbound:reiatsu-remaining"]) });
    const night = ctx.level >= 13;
    const sightMods = modifiersOf(B.sight);
    const fortuneMods = modifiersOf(B.allotted).map((m) => ({ ...m, domains: ["attack"] }));
    if (night) ctx.modelled.add(item(B.night).name);

    const syncAc = (owner) => {
        const on = owner.focus >= 1 && atLeast(owner, "released") && E.isUp(owner);
        const has = owner.effects.some((e) => e.slug === "the-balance-ac");
        if (on && !has) E.addEffect(owner, { slug: "the-balance-ac", feature: "The Balance — Schrift", modifiers: [{ domains: ["ac"], value: acValue, type: "circumstance" }] }, null);
        else if (!on && has) owner.effects = owner.effects.filter((e) => e.slug !== "the-balance-ac");
    };
    return {
        id: "the-balance",
        on: {
            encounterStart: ({ owner }) => Object.assign(q(owner), { fortune: 0, sight: null, redirectRound: -1, redirecting: false, turnOf: null }),
            actionStart: ({ owner, actor, action, choice }) => {
                q(owner).turnOf = actor;
                syncAc(owner);
                // Allotted Fortune: the next ally to attack the marked creature gains the bonus for that attack.
                const s = q(owner).sight;
                if (s && !s.used && actor !== owner && actor.side === owner.side && action.kind === "strike" && choice?.targets?.[0] === s.target) {
                    s.used = actor;
                    E.addEffect(actor, { slug: "allotted-fortune", feature: "Sight of the Balance", modifiers: fortuneMods }, owner.id);
                }
            },
            actionEnd: ({ owner, actor }) => {
                const s = q(owner).sight;
                if (s?.used === actor) actor.effects = actor.effects.filter((e) => !(e.slug === "allotted-fortune" && e.source === owner.id));
                syncAc(owner);
            },
            turnStart: ({ fight, owner, actor }) => {
                if (actor !== owner) return;
                syncAc(owner);
                if (!night || !isFull(owner)) return;
                const foes = E.foesOf(fight, owner).filter((f) => E.distance(owner, f) <= range);
                if (!foes.length) return;
                const target = foes.reduce((a, b) => (b.hp > a.hp ? b : a));
                q(owner).sight = { target, used: null };
                E.addEffect(target, { slug: "sight-of-the-balance", feature: "Sight of the Balance", modifiers: sightMods, expiry: { of: owner.id, phase: "start", turns: 1 } }, owner.id);
            },
            // Sight's penalty is to the creature's next save only.
            rollRolled: ({ owner, roller, kind }) => {
                if (kind === "save" && roller) roller.effects = roller.effects.filter((e) => !(e.slug === "sight-of-the-balance" && e.source === owner.id));
            },
            beforeDamage: ({ fight, owner, actor, target, hit }) => {
                const s = q(owner);
                if (!actor || actor.side === owner.side || target.side !== owner.side || !E.isUp(owner) || s.redirecting) return;
                // At night: an ally's damage is taken instead, and lowered as a free action.
                if (target !== owner) {
                    if (!night || !isFull(owner) || s.redirectRound === fight.round || E.distance(owner, target) > range) return;
                    const red = reduction(true);
                    const rest = Math.max(0, hit.amount - red);
                    if (owner.hp + owner.temp - rest <= 0.5 * owner.maxHp) return;
                    s.redirectRound = fight.round;
                    const amount = hit.amount;
                    hit.amount = 0;
                    fight.telemetry.add(owner.seat, "mitigated", Math.min(amount, red), item(B.night).name);
                    if (rest > 0) {
                        s.redirecting = true;
                        E.dealDamage(fight, { actor, target: owner, byType: new Map([["untyped", rest]]), feature: item(B.night).name });
                        s.redirecting = false;
                    }
                    return;
                }
                if (owner.reactionUsed || !atLeast(owner, "released")) return;
                const how = payment(ctx, fight, owner, hit.amount >= ctx.level || desperate(owner, hit.amount));
                if (!how) return;
                pay(fight, owner, how);
                owner.reactionUsed = true;
                const prevented = Math.min(hit.amount, reduction(night && isFull(owner)));
                hit.amount -= prevented;
                fight.telemetry.add(owner.seat, "mitigated", prevented, it.name);
                if (refuses && !s.refusedToday && hit.amount > 0 && hit.amount >= owner.hp + owner.temp) {
                    const kept = hit.amount - (owner.hp + owner.temp - 1);
                    hit.amount -= kept;
                    s.refusedToday = true; // memory lives for the day
                    fight.telemetry.add(owner.seat, "mitigated", kept, "The Balance (refuse death)");
                }
                const foes = E.foesOf(fight, owner).filter((f) => E.distance(owner, f) <= range);
                const enemy = E.isUp(actor) && foes.includes(actor) ? actor : foes.sort((a, b) => E.distance(owner, a) - E.distance(owner, b))[0];
                if (!enemy) return;
                s.fortune += 1;
                // "Until the end of its next turn": two of its turn ends when it is the one acting now.
                E.addEffect(enemy, { slug: "the-balance-held", feature: it.name, modifiers: heldMods, expiry: { of: enemy.id, phase: "end", turns: s.turnOf === enemy ? 2 : 1 } }, owner.id);
                E.dealDamage(fight, { actor: owner, target: enemy, byType: rolled(fight, type, formula), feature: it.name });
            },
        },
    };
}

/* ------------------------------------------------------------------------------------------------ */
/*  The Thunderbolt                                                                                  */
/* ------------------------------------------------------------------------------------------------ */

const THUNDERBOLT = {
    feature: "soulbound-class-features/the-thunderbolt",
    schrift: "soulbound-class-features/the-thunderbolt-schrift",
    schriftEffect: "soulbound-effects/effect-the-thunderbolt-schrift",
    weapon: "soulbound-equipment/thunderbolt-sword",
    technique: "soulbound-techniques/galvano-blast",
    javelin: "soulbound-techniques/galvano-javelin",
    form: "soulbound-class-features/thunderbolt-form",
    formEffect: "soulbound-effects/effect-thunderbolt-form",
    art: "soulbound-techniques/electrocution",
};

/** Galvano Javelin's stun on a hit: incapacitation, so a creature of higher level than the Soulbound keeps its actions. */
const stunnable = (ctx, t) => t.level <= ctx.level;
const stun = (ctx) => [{ type: "condition", slug: "stunned", value: stated(THUNDERBOLT.javelin, 1, "and is stunned 1") }];
function javelinStun(ctx, a) {
    const odds = { ...a, damage: "0", type: "untyped", effects: undefined, onHit: stun(ctx) };
    return (fight, actor, cand) => {
        const [t] = cand.targets;
        return stunnable(ctx, t) ? E.scoreOf(fight, actor, { action: odds, targets: [t] }, { attacksMade: actor.attacksMade, actionsLeft: 1 }) : 0;
    };
}
function javelinPlugin(ctx) {
    return {
        id: "galvano-javelin",
        on: {
            strike: ({ fight, owner, actor, target, action, degree }) => {
                if (actor === owner && action.javelin && degree >= E.SUCCESS && E.isUp(target) && stunnable(ctx, target)) E.applyEffects(fight, owner, target, stun(ctx), item(THUNDERBOLT.javelin).name);
            },
        },
    };
}

/** Thunderbolt Form: the current (basic Reflex as an enemy ends its turn within the aura) and the once-a-round arc. */
function thunderboltFormPlugin(ctx) {
    const T = THUNDERBOLT;
    const radius = rulesOf(T.formEffect).find((r) => r.key === "Aura")?.radius ?? 10;
    const immune = stated(T.form, "electricity", "electricity immunity");
    const [auraRider, arcRider] = flagsOf(T.formEffect).riders;
    const arc = arcRider.apply;
    const saveOf = (id, label, inner) => ({
        id, feature: label, kind: "save", dc: "class", save: inner.statistic, basic: !!inner.basic,
        damage: [{ formula: inner.riders[0].apply.formula, type: inner.riders[0].apply.damageType }], area: { type: "single" },
    });
    const current = saveOf("thunderbolt-current", "Thunderbolt Form (current)", auraRider.apply);
    const jump = saveOf("thunderbolt-arc", "Thunderbolt Form (arcs)", arc.riders[0].apply);
    return {
        id: "thunderbolt-form",
        on: {
            beforeDamage: ({ fight, owner, target, hit, byType }) => {
                if (target !== owner || !isFull(owner) || !byType?.size || ![...byType.keys()].every((t) => t === immune)) return;
                fight.telemetry.add(owner.seat, "mitigated", hit.amount, "Thunderbolt Form");
                hit.amount = 0;
            },
            turnEnd: ({ fight, owner, actor }) => {
                if (actor.side === owner.side || !E.isUp(actor) || !E.isUp(owner) || !isFull(owner) || E.distance(owner, actor) > radius) return;
                E.saveAction(fight, owner, { action: current, targets: [actor] });
            },
            strike: ({ fight, owner, actor, target, action, degree }) => {
                if (actor !== owner || !action.spiritWeapon || degree < E.SUCCESS || !isFull(owner) || q(owner).arcRound === fight.round) return;
                const others = E.foesOf(fight, owner).filter((f) => f !== target && E.distance(f, target) <= arc.range);
                if (!others.length) return;
                q(owner).arcRound = fight.round;
                const next = others.reduce((a, b) => (E.distance(a, target) <= E.distance(b, target) ? a : b));
                E.saveAction(fight, owner, { action: jump, targets: [next] });
            },
        },
    };
}

/* ------------------------------------------------------------------------------------------------ */
/*  The Miracle                                                                                      */
/* ------------------------------------------------------------------------------------------------ */

const MIRACLE = {
    feature: "soulbound-class-features/the-miracle",
    schrift: "soulbound-class-features/the-miracle-schrift",
    schriftEffect: "soulbound-effects/effect-the-miracle-schrift",
    weapon: "soulbound-equipment/miracle-blade",
    growth: "soulbound-techniques/the-miracle-growth",
    spent: "soulbound-effects/effect-the-miracle-spent",
    bailar: "soulbound-class-features/bailar-de-valquiria",
    bailarEffect: "soulbound-effects/effect-bailar-de-valquiria",
    art: "soulbound-techniques/apotheosis",
    apotheosisEffect: "soulbound-effects/effect-apotheosis",
};

/**
 * The Miracle: Growth (a free action when an enemy damages it, once a round; a point the first time each encounter):
 * Miracle points, resistance to all damage equal to them, spent at the start of the turn for the Spent effect's die on
 * every spirit-weapon Strike that turn. Bailar de Valquiria (13th): no cap, fast healing equal to the points, and five
 * points buy 1 Hit Point instead of 0. Forceful, as the monk plays it. Apotheosis's second detonation.
 */
function miraclePlugin(ctx) {
    const M = MIRACLE;
    const growth = item(M.growth);
    ctx.modelled.add(growth.name);
    const gain = flagsOf(M.growth).riders[0].apply.riders.find((r) => r.apply.type === "effect").apply.value;
    const badge = (opt) => Number(rulesOf(M.schriftEffect).find((r) => r.property === "badge-max" && (r.predicate ?? []).includes(opt)).value);
    const cap = { base: stated(M.growth, 10, /to a maximum of 10/), refined: badge("feature:refined-release"), full: badge("self:effect:bailar-de-valquiria") };
    const refined = ctx.options.has("feature:refined-release");
    const die = E.averageOf(damageDice(M.spent)[0].formula);
    const refuseCost = flagsOf(M.bailarEffect).refuseDeath.cost;
    const bailar = ctx.level >= 13;
    const hold = stated(M.schrift, 1, "+1 circumstance bonus to saves against effects that would reduce your Hit Points to 0");
    const strikingDice = E.runes.strikingDice(ctx.level);
    const capNow = (owner) => (bailar && isFull(owner) ? cap.full : refined ? cap.refined : cap.base);
    return {
        id: "the-miracle",
        on: {
            encounterStart: ({ owner }) => Object.assign(q(owner), { points: 0, growthPaid: false, growthRound: -1, grown: 0, apotheosis: null, blitz: 0 }),
            damage: ({ fight, owner, actor, target }) => {
                const s = q(owner);
                if (target !== owner || !actor || actor.side === owner.side || owner.hp <= 0 || !atLeast(owner, "released") || s.growthRound === fight.round) return;
                if (!s.growthPaid) {
                    const m = stateOf(owner);
                    const how = m.rung === "severance" && ctx.feats.has("final-release") ? "severance"
                        : isFull(owner) && m.unboundRound !== fight.round ? "unbound" : owner.focus >= 1 ? "point" : null;
                    if (!how) return;
                    pay(fight, owner, how);
                    s.growthPaid = true;
                }
                s.growthRound = fight.round;
                s.points = Math.min(capNow(owner), s.points + gain);
            },
            beforeDamage: ({ fight, owner, target, hit }) => {
                const s = q(owner);
                if (target !== owner) return;
                if (s.points > 0) {
                    const prevented = Math.min(hit.amount, s.points);
                    hit.amount -= prevented;
                    fight.telemetry.add(owner.seat, "mitigated", prevented, growth.name);
                }
                if (bailar && isFull(owner) && s.points >= refuseCost && hit.amount > 0 && hit.amount >= owner.hp + owner.temp) {
                    const kept = hit.amount - (owner.hp + owner.temp - 1);
                    hit.amount -= kept;
                    s.points -= refuseCost;
                    s.grown += 1; // a die step for the rest of the encounter: the Sword and Shield is a d12 already
                    fight.telemetry.add(owner.seat, "mitigated", kept, item(M.bailar).name);
                }
            },
            turnStart: ({ fight, owner, actor }) => {
                if (actor !== owner) return;
                const s = q(owner);
                owner.effects = owner.effects.filter((e) => e.slug !== "forceful");
                if (s.apotheosis) {
                    const blast = s.apotheosis;
                    s.apotheosis = null;
                    const targets = E.areaTargets(fight, owner, blast, null);
                    if (targets.length) E.saveAction(fight, owner, { action: blast, targets });
                }
                if (bailar && isFull(owner) && s.points > 0) E.heal(fight, owner, owner, s.points, item(M.bailar).name);
                // Spend half the points (keeping five for the refusal at night) when a foe can be reached this turn.
                const reach = Math.max(5, ...owner.spec.actions.filter((a) => a.kind === "strike" && a.spiritWeapon && !a.range).map((a) => a.reach ?? 5));
                const near = E.foesOf(fight, owner).some((f) => E.distance(owner, f) <= reach + (owner.spec.speed ?? 25));
                const keep = Math.max(Math.ceil(s.points / 2), bailar && isFull(owner) ? refuseCost : 0);
                const spend = near ? Math.max(0, s.points - keep) : 0;
                if (!spend) return;
                s.points -= spend;
                s.blitz = spend;
                E.addEffect(owner, { slug: "miracle-spent", feature: growth.name, modifiers: [{ domains: ["strike-damage"], value: spend * die, type: "untyped" }], expiry: { of: owner.id, phase: "end", turns: 1 } }, null);
            },
            turnEnd: ({ owner, actor }) => { if (actor === owner) q(owner).blitz = 0; },
            // +1 circumstance to a save whose failure would drop it.
            rollRolled: ({ owner, roller, rolled, kind, actor, degreeAt }) => {
                if (kind !== "save" || roller !== owner || !actor?.acting?.damage || !atLeast(owner, "released") || degreeAt(rolled.die) > E.FAILURE || rolled.die >= 20) return;
                const blow = E.averageOf([].concat(actor.acting.damage).map((d) => (typeof d === "string" ? d : d.formula)).join("+")) * (degreeAt(rolled.die) === E.CRITICAL_FAILURE ? 2 : 1);
                if (blow >= owner.hp + owner.temp) rolled.die += hold;
            },
            // Forceful (the engine's weapon-traits has it since the grid): +1 circumstance damage per weapon die on the second attack of the turn, +2 on later ones.
            strike: ({ owner, actor, action }) => {
                if (E.weaponTraits || actor !== owner || !(action.traits ?? []).includes("forceful")) return;
                const per = Math.min(2, owner.attacksMade);
                if (per > 0) E.addEffect(owner, { slug: "forceful", modifiers: [{ domains: ["strike-damage"], value: per * strikingDice, type: "circumstance" }] }, null);
            },
        },
    };
}

/** Apotheosis: the Waning blast, temporary Hit Points, and half the dice again at the start of the next turn. */
function apotheosisArt(ctx) {
    const temp = valueAt(rulesOf(MIRACLE.apotheosisEffect).find((r) => r.key === "TempHP").value, ctx.level);
    // The extractor reports the effect rider (temporary Hit Points, the second blast) as unmodelled; this transform plays it.
    const played = (u) => u.item === item(MIRACLE.art).name && /action-used/.test(u.what);
    return {
        transform: (a) => {
            for (let i = ctx.unmodelled.length - 1; i >= 0; i--) if (played(ctx.unmodelled[i])) ctx.unmodelled.splice(i, 1);
            return apotheosisVariant(a, temp);
        },
    };
}

/** One Waning round's Apotheosis, as a custom action around its save (the second blast is half its dice). */
function apotheosisVariant(a, temp) {
    const n = Number(String(a.damage[0].formula).match(/^(\d+)d6/)?.[1] ?? 0);
    const again = { ...a, id: "apotheosis-again", feature: a.feature, art: false, damage: [{ ...a.damage[0], formula: `${Math.floor(n / 2)}d6` }] };
    return {
        ...a, kind: "custom",
        candidates: (fight, actor) => {
            const caught = E.areaTargets(fight, actor, a, null);
            return caught.length ? [{ targets: caught }] : [];
        },
        score: (fight, actor, cand, state) => 1.5 * E.scoreOf(fight, actor, { action: a, targets: cand.targets }, state) + temp,
        run: (fight, actor, choice) => {
            E.saveAction(fight, actor, { action: a, targets: choice.targets });
            actor.temp = Math.max(actor.temp, temp);
            q(actor).apotheosis = again;
        },
    };
}

/* ------------------------------------------------------------------------------------------------ */
/*  The Spirits                                                                                      */
/* ------------------------------------------------------------------------------------------------ */

export const spirits = {
    /**
     * Antithesis: a bow from the back. Schrift: one die step and a 100-foot range increment (the effect's alterations).
     * Antithesis, the reaction (a plugin). Licht Regen from 9th. Letzt Stil (13th): two die steps instead of one (the
     * effect's `extraDieSteps`), Licht Regen as a 60-foot cone and free once a round, and its price for the rest of the
     * day. Sprenger (20th).
     */
    antithesis: {
        name: "Antithesis",
        key: "dex",
        build(ctx, cfg) {
            const A = ANTITHESIS;
            for (const ref of [A.feature, A.schrift]) ctx.modelled.add(item(ref).name);
            const steps = dieSteps(A.schriftEffect);
            const range = Number(rulesOf(A.schriftEffect).find((r) => r.property === "range-increment")?.value);
            const released = bowForm(ctx, { steps, range, name: "Heilig Bogen (Antithesis)" });
            const forms = { sealed: bowForm(ctx), released };
            const actions = [];
            const plugins = [antithesisPlugin(ctx)];
            cfg.holdsBack = true;
            cfg.reiatsuBarrier = false;
            if (ctx.feats.has("reiatsu-barrier")) ctx.unmodelled.push({ item: "Reiatsu Barrier", what: "stands aside for Antithesis, which spends the same reaction and point for the same reduction and more" });
            ctx.unmodelled.push({ item: item(A.schrift).name, what: "Seele Schneider, the melee mode: a smaller die than the bow's, for an archer who Flash Steps out of melee" });
            if (ctx.level >= 9) {
                const until = ctx.level >= 13 ? "full" : undefined;
                actions.push(...techniqueActions(ctx, A.lichtRegen, { until }));
            }
            if (ctx.level >= 13) {
                ctx.modelled.add(item(A.letzt).name);
                // Letzt Stil costs the rest of the day: it waits for the day's last fight (core's lastFight).
                cfg.fullReleaseLastFight = true;
                const fx = flagsOf(A.letztEffect);
                // Its Strikes ignore resistance and a step of cover whatever Blut does, so Vene stays up.
                forms.full = { ...released, steps: steps + (fx.extraDieSteps ?? 0), addFullStep: true, ignoresResistance: bypassOf(item(A.letztEffect)), coverEase: stated(A.letzt, 1, "treat cover as one step less"), name: "Heilig Bogen (Letzt Stil)" };
                const size = Number(rulesOf(A.letztEffect).find((r) => r.property === "area-size").value);
                const wide = (label) => (a) => ({ ...a, area: { ...a.area, size }, feature: label });
                actions.push(...techniqueActions(ctx, A.lichtRegen, { id: "licht-regen-letzt", needs: "full", transform: wide("Licht Regen (Letzt Stil)") }));
                // Letzt Stil's own allowance: once a round with no point, beside the Unbound one.
                actions.push(...techniqueActions(ctx, A.lichtRegen, {
                    tier: "cantrip", id: "licht-regen-letzt-free", needs: "full", bonusSteps: ctx.beyondSteps,
                    transform: (a) => ({ ...wide("Licht Regen (Letzt Stil, free)")(a), perRound: stated(A.letzt, 1, /once per round you may use it without spending a Reiatsu Point/) }),
                }));
                plugins.push(letztStilPlugin());
                ctx.unmodelled.push({ item: item(A.letzt).name, what: "the second die step is lost at d12" });
            }
            bowNotes(ctx, "Antithesis");
            return { forms, actions, art: A.art, plugins, formation: "back" };
        },
    },

    /**
     * The Heat: a fire bow from the back. Schrift: the bow's damage becomes fire with deadly d8 (the effect's
     * alterations), fire resistance half the level. Burner Finger's five options. Deus Ex Machina (13th): fire immunity,
     * Five a 60-foot cone, once-a-round persistent fire. Burning Full Fingers (20th).
     */
    "the-heat": {
        name: "The Heat",
        key: "dex",
        build(ctx, cfg) {
            const H = HEAT;
            cfg.holdsBack = true;
            for (const ref of [H.feature, H.schrift]) ctx.modelled.add(item(ref).name);
            const fx = rulesOf(H.schriftEffect);
            const type = fx.find((r) => r.property === "damage-type")?.value;
            const addTraits = fx.filter((r) => r.property === "traits" && r.mode === "add").map((r) => r.value);
            const released = bowForm(ctx, { steps: dieSteps(H.schriftEffect), type, addTraits, name: "Heilig Bogen (The Heat)" });
            const forms = { sealed: bowForm(ctx), released };
            const fire = valueAt(fx.find((r) => r.key === "Resistance").value, ctx.level);
            const actions = burnerFinger(ctx);
            const plugins = [];
            if (ctx.level >= 13) {
                ctx.modelled.add(item(H.deus).name);
                plugins.push(deusPlugin(ctx));
                ctx.unmodelled.push({ item: item(H.deus).name, what: "the fly Speed: the grid has no height" });
            }
            bowNotes(ctx, "The Heat");
            // Burning Full Fingers: its fire ends only on a DC 20 flat check.
            const hot = stated(H.art, 20, "flat check to end is DC 20");
            const burn = (list) => list?.map((e) => (e.type === "persistent" ? { ...e, dc: hot } : e));
            const artOptions = { transform: (a) => ({ ...a, effects: { ...a.effects, failure: burn(a.effects?.failure), criticalFailure: burn(a.effects?.criticalFailure) } }) };
            return { forms, actions, art: H.art, artOptions, plugins, iwr: { resistances: { fire } }, formation: "back" };
        },
    },

    /**
     * The Balance: Freund Schild in melee, +1 AC while the pool holds a point, the reaction that moves harm onto an enemy,
     * Refined's penalty to AC and once-a-day refusal, the night's redirection and Sight of the Balance (13th), The
     * Reckoning (20th).
     */
    "the-balance": {
        name: "The Balance",
        build(ctx, cfg) {
            const B = BALANCE;
            for (const ref of [B.feature, B.schrift]) ctx.modelled.add(item(ref).name);
            const forms = { sealed: bladeForm(ctx), released: { ref: B.weapon, id: "freund-schild", name: "Freund Schild" } };
            cfg.reiatsuBarrier = false;
            if (ctx.feats.has("reiatsu-barrier")) ctx.unmodelled.push({ item: "Reiatsu Barrier", what: "stands aside for The Balance's reaction, which spends the same reaction and point for twice the reduction and more" });
            ctx.unmodelled.push({ item: item(B.weapon).name, what: "parry: an action for the same +1 circumstance to AC the Schrift gives while a point is left" });
            if (ctx.level >= 13) ctx.unmodelled.push({ item: item(B.night).name, what: "the wings and second sword (flavour); Sight's Allotted Fortune counts the next ally Strike only" });
            if (ctx.level >= 20) ctx.unmodelled.push({ item: item(B.art).name, what: "doomed 1 or 2: the benchmark's creatures die at 0 Hit Points" });
            return { forms, actions: [], art: B.art, plugins: [balancePlugin(ctx)] };
        },
    },

    /**
     * The Thunderbolt: an electricity sword in melee; electricity resistance (inert against the benchmark). Galvano Blast,
     * Galvano Javelin from 9th (its stun on a hit), Thunderbolt Form (13th): the current and the arcs. Electrocution (20th).
     */
    "the-thunderbolt": {
        name: "The Thunderbolt",
        build(ctx, cfg) {
            const T = THUNDERBOLT;
            for (const ref of [T.feature, T.schrift]) ctx.modelled.add(item(ref).name);
            const forms = { sealed: bladeForm(ctx), released: { ref: T.weapon, id: "thunderbolt-sword", name: "Arcing Sword" } };
            const electricity = valueAt(rulesOf(T.schriftEffect).find((r) => r.key === "Resistance").value, ctx.level);
            const actions = [...techniqueActions(ctx, T.technique)];
            if (ctx.level >= 9) {
                actions.push(...techniqueActions(ctx, T.javelin, { transform: (a) => ({ ...a, javelin: true, effects: undefined, adds: javelinStun(ctx, a) }) }));
            }
            // Flash Step as a teleport: through creatures' spaces and over difficult terrain.
            cfg.unhindered = stated(T.schrift, true, "ignores difficult terrain and you may pass through creatures' spaces");
            const plugins = ctx.level >= 9 ? [javelinPlugin(ctx)] : [];
            if (ctx.level >= 13) {
                ctx.modelled.add(item(T.form).name);
                plugins.push(thunderboltFormPlugin(ctx));
                ctx.unmodelled.push({ item: item(T.form).name, what: "the fly Speed: the grid has no height" });
            }
            return { forms, actions, art: T.art, plugins, iwr: { resistances: { electricity } } };
        },
    },

    /**
     * The Miracle: the Sword and Shield in two hands (1d12, forceful), +level Hit Points. Growth and its Miracle points,
     * Bailar de Valquiria (13th), Apotheosis (20th).
     */
    "the-miracle": {
        name: "The Miracle",
        build(ctx, cfg) {
            const M = MIRACLE;
            for (const ref of [M.feature, M.schrift]) ctx.modelled.add(item(ref).name);
            const forms = { sealed: bladeForm(ctx), released: { ref: M.weapon, id: "miracle-blade", name: "Sword and Shield" } };
            const hpBonus = valueAt(rulesOf(M.schriftEffect).find((r) => r.key === "FlatModifier" && r.selector === "hp").value, ctx.level);
            ctx.unmodelled.push({ item: item(M.schrift).name, what: "the weapon's shove trait: a Shove instead of one of its Strikes" });
            if (ctx.options.has("feature:refined-release")) {
                // Blitz of the Hero: 5 feet of Speed a point spent, to 20, until the turn ends.
                const each = flatModifier(M.spent, "speed", { options: ctx.options });
                const most = stated(M.growth, 20, /maximum of \+20 feet/);
                cfg.speeds.push((actor) => ({ status: Math.min(most, each * (q(actor).blitz ?? 0)) }));
            }
            if (ctx.level >= 13) {
                ctx.modelled.add(item(M.bailar).name);
                ctx.unmodelled.push({ item: item(M.bailar).name, what: "the die step each refusal buys (inert: the Sword and Shield is a d12 already) and Full Release's own step (likewise)" });
            }
            return { forms, actions: [], art: M.art, artOptions: apotheosisArt(ctx), plugins: [miraclePlugin(ctx)], hpBonus };
        },
    },
};
