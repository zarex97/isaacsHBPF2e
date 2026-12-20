/**
 * Eleven of the twelve Cloths as kits for `sim/saint.mjs` (Libra, whose Arms are a chassis of their own, is
 * `libra.mjs`). The contract:
 *
 *   { id, sign, name, role, element, ref, techniques: [slot 1–4 refs], build(ctx) → { actions, hooks, fist, iwr,
 *     speed, quick(tier), mendsCloth } }
 *
 * - `ctx.tech(slot, opts)` reads the slot's Technique (`core.techniqueActions`), nothing before the slot's level.
 * - `hooks` are the plugin's per-Cloth callbacks (`plugin.mjs` cfg: turnStart, turnEnd, actionStart, strike, damage,
 *   beforeDamage, effectApplied, enemyActionStart, onTier, balance); `fist` adds traits and riders to the fist's
 *   Strikes (`core.fistStrikes`); `quick(tier)` gives the boon's Strike-or-Stride actions.
 * - Each kit names what it plays (`ctx.modelled`) and what it leaves out (`ctx.unmodelled`).
 *
 * Numbers come from the items: the Technique by the extractor, a boon's dice and modifiers from its `Sky:` effect, a
 * rider's formula from the rider, and the rest stated against the Cloth's own text.
 */
import { item, stated, textOf } from "../content.mjs";
import * as E from "../engine.mjs";
import { REF, chargeStrike, fistNow, kill, levelValue, multiStrike, spendDay, stateOf, techTier, tierRank, withAfter } from "./core.mjs";
import { addZone, banish, inZone, loseSense, oddsOf, severalTargets, zonesOf } from "./field.mjs";

const T = (slot, name) => `saint-techniques/${slot}/${name}`;
const S1 = "slot-1-signature", S2 = "slot-2", S3 = "slot-3-cloth-ability", S4 = "slot-4-ultimate";
const A = (name) => `saint-class-features/${name}`;
const flagsOf = (it, key) => {
    for (const scope of Object.values(it.flags ?? {})) if (scope?.[key] !== undefined) return scope[key];
    return undefined;
};
const ridersOf = (ref) => flagsOf(item(ref), "riders") ?? [];
const threat = (fight, actor) => Math.max(1, E.threatPerAction(fight, actor));
const nearestFoe = (fight, actor) => E.foesOf(fight, actor).sort((a, b) => E.distance(actor, a) - E.distance(actor, b))[0];
const OUT = { type: "condition", slug: "stunned", value: 30 };
/** Entombed for good (petrified in ice, a coffin): out of the fight, as a creature sent a mile away is. */
const ENTOMBED = { type: "effect", effect: { slug: "saint-kill" } };
/** One more creature at 12th and at 16th level. */
const targetsAt = (level) => 1 + [12, 16].filter((l) => level >= l).length;
const PHYSICAL_IMMUNE = { types: "physical", immunity: 0 };
/** A creature sent this far (a mile) is out of the fight: played as removed, its Hit Points credited, or the fight could never clear. */
const FAR = 1000;

/** Damage only on a critical failure (Starlight Extinction, Crystal Net): the item's damage moved to that degree. */
function critOnly(a) {
    if (!a.damage?.length) return a;
    const d = a.damage[0];
    return { ...a, damage: [], basic: false, effects: { ...(a.effects ?? {}), criticalFailure: [...(a.effects?.criticalFailure ?? []), { type: "damage", formula: d.formula, damageType: d.type }] } };
}

/** A save the action only offers against foes that pass `filter` (at half Hit Points, carrying needles). */
function filteredSave(inner, filter) {
    return {
        ...inner, kind: "custom",
        candidates: (fight, actor) => {
            const foes = E.foesOf(fight, actor).filter((f) => filter(fight, actor, f));
            if (["emanation", "cone", "line"].includes(inner.area?.type)) {
                const t = E.areaTargets(fight, actor, inner, null).filter((f) => filter(fight, actor, f));
                return t.length ? [{ targets: t }] : [];
            }
            return foes.filter((f) => E.distance(actor, f) <= (inner.range ?? 30)).map((f) => ({ targets: [f] }));
        },
        score: (fight, actor, cand, state) => E.scoreOf(fight, actor, { ...cand, action: inner }, state) + (inner.killScore ? inner.killScore(fight, actor, cand) : 0),
        run: (fight, actor, choice) => E.saveAction(fight, actor, { action: inner, targets: choice.targets }),
    };
}

/** A Technique's save read off the item, for one the extractor makes no action of: no damage, its effects the spec's own. */
const saveOf = (it, rank) => ({
    kind: "save", dc: "class", save: it.system.defense.save.statistic, basic: false, damage: [], cost: 2, rank, feature: it.name, traits: it.system.traits.value,
    incapacitation: it.system.traits.value.includes("incapacitation"), area: { type: "single" },
});

/** A boon action's save from its `save` rider (`dc: cosmo`): damage and conditions by degree, a death as the kill marker. */
function boonSave(ref, { id, cost, area, range = 30, frequency, needsTier, perRound, incapacitation }) {
    const it = item(ref);
    const r = ridersOf(ref).find((x) => x.apply?.type === "save");
    const effects = {};
    let damage = [];
    for (const sub of r.apply.riders ?? []) {
        const a = sub.apply;
        const eff = a.type === "damage" ? null
            : a.type === "death" ? { type: "effect", effect: { slug: "saint-kill" } }
                : a.type === "condition" ? (a.slug === "petrified" ? ENTOMBED : { type: "condition", slug: a.slug, value: a.value ?? 1 })
                    : a.type === "teleport" ? (a.distance >= FAR ? { type: "effect", effect: { slug: "saint-kill" } } : { type: "push", feet: a.distance }) : null;
        if (a.type === "damage") damage = [{ formula: a.formula, type: a.damageType }];
        for (const o of sub.outcomes ?? []) if (eff) (effects[o] ??= []).push(eff);
    }
    const basic = /basic/i.test(textOf(it));
    return {
        id, feature: it.name, kind: "save", cost, dc: "class", save: r.apply.statistic, basic, damage, range, effects,
        area: area ?? { type: "single" }, traits: it.system.traits?.value ?? [], incapacitation: incapacitation ?? (it.system.traits?.value ?? []).includes("incapacitation"),
        ...(frequency ? { frequency } : {}), ...(needsTier ? { needsTier } : {}), ...(perRound ? { perRound } : {}),
    };
}

/** A teleport-style move that draws no reaction (Dimension Step): to the nearest foe out of reach. */
function stepTo(id, feature, feet, extra = {}) {
    return {
        id, feature, kind: "custom", cost: 1, traits: ["teleportation"], ...extra,
        candidates: (fight, actor) => {
            const f = nearestFoe(fight, actor);
            return f && E.distance(actor, f) > 5 ? [{ targets: [f] }] : [];
        },
        score: (fight, actor) => 1.1 * threat(fight, actor),
        run: (fight, actor, choice) => {
            const t = choice.targets[0];
            E.moveToward(fight, actor, t, feet, 5);
        },
    };
}

/** A negated enemy action (Star Guard, Sever): its targets emptied before it resolves, its expected worth credited. */
function negate(fight, owner, actor, action, choice, feature) {
    const est = choice.targets.length ? Math.max(0, E.scoreOf(fight, actor, { action, targets: [...choice.targets] }, actor)) : 0;
    choice.targets.splice(0);
    // A creature's own ability (Swallow Whole, a Pounce) reads its target as it runs: with none left it is called off.
    if (action.kind === "custom") choice.countered = true;
    fight.telemetry.add(owner.seat, "mitigated", est, feature);
}

/** A ranged Strike, or a spell (a breath weapon is neither). */
const isRangedOrSpell = (a) => a && ((a.kind === "strike" && E.isRanged(a)) || E.isSpellAction(a));
/** An attack on the Saint, or a spell that reaches its space. */
const isAttackOn = (a, choice, owner) => a && (a.kind === "strike" || (a.traits ?? []).includes("attack") || E.isSpellAction(a)) && (choice?.targets ?? []).includes(owner);

/* ------------------------------------------------------------------------------------------------ */
/*  ♈ Aries — the Wall                                                                               */
/* ------------------------------------------------------------------------------------------------ */

const aries = {
    id: "aries", sign: "aries", name: "Aries — the Wall", role: "defense", element: "force",
    ref: "saint-class-features/cloths/aries-the-wall",
    techniques: [T(S1, "crystal-wall"), T(S2, "starlight-extinction"), T(S3, "crystal-net"), T(S4, "stardust-revolution")],
    build(ctx) {
        const actions = [];
        // Crystal Wall: 15 feet long (5 more a step), put where it holds the most foes off. A creature it stops dead breaks it: AC
        // 10 is always hit, its Hardness is the level and its Hit Points four times that (`breakWall`).
        const cw = T(S1, "crystal-wall");
        const wallHp = stated(cw, 4, "equal to four times your level") * ctx.level;
        const wallHardness = stated(cw, 1, "Hardness equal to your level") * ctx.level;
        actions.push(...ctx.tech(0, {
            custom: ({ item: it, rank }) => {
                const length = stated(cw, 15, "15 feet long") + stated(cw, 5, "length increases by 5 feet") * (rank - it.system.level.value);
                return {
                    id: "crystal-wall", kind: "custom", cost: 2, traits: ["concentrate", "cosmo"],
                    allowed: (fight, actor, m) => !m.fight.wall,
                    candidates: (fight, actor) => {
                        const placement = E.bestWall(fight, actor, { length, range: 30 });
                        return placement ? [{ targets: [], placement }] : [];
                    },
                    // Half of what a wall that never breaks is worth: a few of these creatures' blows bring it down.
                    score: (fight, actor, cand) => 0.5 * cand.placement.worth,
                    run: (fight, actor, choice) => {
                        E.addObstacle(fight, { id: "crystal-wall", owner: actor.id, kind: "wall", squares: choice.placement.squares });
                        stateOf(actor).fight.wall = { hp: wallHp };
                    },
                };
            },
        }));
        /** A melee foe the wall cuts off from everyone strikes it until it breaks, each blow an action lost. */
        const breakWall = (fight, owner, m, foe) => {
            if (!m.fight.wall || foe.side === owner.side || !E.isUp(foe) || foe.inside) return;
            const blow = foe.spec.actions.filter((a) => a.kind === "strike" && !E.isRanged(a)).map((a) => E.averageOf(String(a.damage ?? "0"))).sort((a, b) => b - a)[0];
            if (!blow) return;
            const near = E.alliesOf(fight, owner).filter(E.isUp).sort((a, b) => E.distance(foe, a) - E.distance(foe, b))[0];
            if (!near || E.distance(foe, near) <= 5 || E.lineOfEffect(foe, near) || E.pathFeet(fight, foe, near, { within: 60 }) <= 50) return;
            let spent = 0;
            while (foe.actionsLeft > 0 && m.fight.wall.hp > 0) {
                foe.actionsLeft -= 1;
                spent += 1;
                // It hits AC 10, and more often than not critically.
                m.fight.wall.hp -= Math.max(1, 1.5 * blow - wallHardness);
            }
            fight.creditDenial(owner.id, spent, spent * E.threatPerAction(fight, foe), "Crystal Wall");
            if (m.fight.wall.hp <= 0) {
                E.removeObstacles(fight, owner.id, "crystal-wall");
                m.fight.wall = null;
            }
        };
        // Starlight Extinction sends a creature away; the policy sends one only while another is left to fight, since a
        // lone enemy sent 60 feet off only delays the party's melee.
        actions.push(...ctx.tech(1, { transform: (a) => ({ ...critOnly(a), allowed: (fight, actor) => E.foesOf(fight, actor).length >= 2 }) }), ...ctx.tech(2, { transform: critOnly }), ...ctx.tech(3));
        actions.push(stepTo("dimension-step", "Dimension Step", stated(A("dimension-step"), 60, "up to 60 feet"), { needsTier: "ascendant" }));
        ctx.modelled.add(item(A("star-guard")).name);
        ctx.modelled.add(item(A("dimension-step")).name);
        const exile = boonSave(A("star-guard-exile"), { id: "star-guard-exile", cost: 0, range: 60 });
        ctx.modelled.add(exile.feature);
        return {
            actions, mendsCloth: true,
            hooks: {
                // Star Guard: a ranged or spell attack within 60 feet is sent nowhere (once a round; no limit on a Zenith day,
                // when once a fight the creature itself is sent instead — Exile, a Fortitude save).
                enemyActionStart: (fight, owner, m, actor, action, choice) => {
                    if (tierRank(m.tier) < 1 || !E.isUp(owner) || !isRangedOrSpell(action) || E.distance(owner, actor) > 60) return;
                    if (!(choice?.targets ?? []).some((t) => t.side === owner.side)) return;
                    const zenith = m.tier === "zenith";
                    if (!zenith && owner.reactionUsed) return;
                    if (!zenith) owner.reactionUsed = true;
                    // Exile in place of the negation, where the creature's going is worth more than what it was about to do.
                    if (zenith && !m.fight.exile) {
                        const lost = oddsOf(fight, owner, exile, actor)[0] * (actor.hp + actor.temp);
                        if (lost > E.scoreOf(fight, actor, { action, targets: [...choice.targets] }, actor)) {
                            m.fight.exile = true;
                            const [r] = E.saveAction(fight, owner, { action: exile, targets: [actor] });
                            if (r?.degree === E.CRITICAL_FAILURE) choice.countered = true;
                            return;
                        }
                    }
                    negate(fight, owner, actor, action, choice, "Star Guard");
                },
                turnStart: (fight, owner, m, actor) => breakWall(fight, owner, m, actor),
            },
        };
    },
};

/* ------------------------------------------------------------------------------------------------ */
/*  ♉ Taurus — the Horn                                                                              */
/* ------------------------------------------------------------------------------------------------ */

const taurus = {
    id: "taurus", sign: "taurus", name: "Taurus — the Horn", role: "offense", element: "force",
    ref: "saint-class-features/cloths/taurus-the-horn",
    techniques: [T(S1, "great-horn"), T(S2, "pleiades-nova"), T(S3, "titans-stance"), T(S4, "titans-break-the-golden-horn")],
    build(ctx) {
        const cloth = this.ref;
        const actions = [];
        // Great Horn costs nothing once a round on a Zenith day.
        actions.push(...ctx.tech(0, { free: { needsTier: "zenith", perRound: 1, perRoundKey: "great-horn-free" } }));
        // Pleiades Nova: five ranged unarmed Strikes (seven by 18th), 1d6 force + key per heightening step, a cumulative
        // −1 after the first, the multiple attack penalty frozen, counting as three attacks.
        const pn = T(S2, "pleiades-nova");
        actions.push(...ctx.tech(1, {
            custom: ({ rank, item: it, tier }) => {
                const steps = rank - it.system.level.value;
                const n = stated(pn, 5, "five") + (ctx.level >= 12 ? 1 : 0) + (ctx.level >= 18 ? 1 : 0);
                stated(pn, null, "At 12th and 18th level, add one Strike");
                const formula = `${1 + steps}d6+${ctx.keyMod}`;
                return multiStrike({
                    id: "pleiades-nova", feature: it.name, cost: 2, strikes: n, range: 60, counts: 3, step: stated(pn, 1, "cumulative 1 penalty"),
                    strikeOf: (fight, actor) => {
                        const f = fistNow(actor);
                        return f ? { id: "pleiades-nova-strike", kind: "strike", attack: f.attack, damage: formula, type: "force", range: 60, traits: ["ranged", "unarmed", "attack"], unarmed: true } : null;
                    },
                });
            },
        }));
        // Titan's Stance: an ally within 15 feet would take a blow — you take it instead, less 10 + twice your level.
        const stance = T(S3, "titans-stance");
        const stanceEffect = item("saint-effects/effect-titans-stance");
        const reduce = levelValue(stanceEffect.system.rules.find((r) => r.key === "Resistance").value, ctx.level);
        if (ctx.level >= ctx.slotLevels[2]) {
            ctx.modelled.add(item(stance).name);
        }
        // One more use a round at 15th and at 19th, past the reaction itself.
        const stanceUses = 1 + [15, 19].filter((l) => ctx.level >= l).length;
        const bulwark = stated(cloth, 2, "+2 circumstance bonus to Athletics checks and to your DC against Shove, Trip, Grapple, and Disarm");
        actions.push(...ctx.tech(3));
        const pushRider = stated(cloth, 10, "pushed 10 feet");
        return {
            actions, skills: { athletics: bulwark },
            fist: {
                onHit: (tier) => (tier === "none" ? [] : [{ type: "save", save: "fortitude", dc: "class", feature: "The Great Horn",
                    effects: { failure: [{ type: "push", feet: pushRider }, { type: "condition", slug: "prone" }], criticalFailure: [{ type: "push", feet: pushRider }, { type: "condition", slug: "prone" }] } }]),
            },
            hooks: {
                // Bulwark: nothing of its size or smaller moves it (a size up on a lit day), and its DC against a maneuver is higher.
                forcedMove: (owner, actor, target, move) => {
                    const big = ["lg", "large", "huge", "grg", "gargantuan"];
                    const size = actor?.spec.size ?? "med";
                    if (target === owner && (!big.includes(size) || (tierRank(stateOf(owner).tier) >= 1 && ["lg", "large"].includes(size)))) move.cancelled = true;
                },
                enemyActionStart: (fight, owner, m, actor, action, choice) => {
                    if (action.kind !== "check" || !(action.traits ?? []).includes("attack") || !(choice?.targets ?? []).includes(owner)) return;
                    E.addEffect(owner, { slug: "bulwark", feature: "Bulwark", modifiers: [{ domains: [`${action.against}-dc`], value: bulwark, type: "circumstance" }] }, owner.id);
                },
                enemyActionEnd: (fight, owner) => (owner.effects = owner.effects.filter((e) => e.slug !== "bulwark")),
                turnStart: (fight, owner, m, actor) => {
                    if (actor !== owner) return;
                    m.fight.stanceUsed = 0;
                    // Zenith: temporary Hit Points equal to your level at the start of each turn (the effect's TempHP).
                    if (m.tier === "zenith") owner.temp = Math.max(owner.temp, ctx.level);
                },
                beforeDamage: (fight, owner, m, actor, target, hit) => {
                    if (ctx.level < ctx.slotLevels[2] || !actor || actor.side === owner.side || target === owner || target.side !== owner.side) return;
                    const extra = (m.fight.stanceUsed ?? 0) < stanceUses - 1;
                    if ((owner.reactionUsed && !extra) || !E.isUp(owner) || owner.focus < 1 || E.distance(owner, target) > 15) return;
                    if (hit.amount < Math.min(reduce, target.hp + target.temp)) return;
                    if (extra) m.fight.stanceUsed = (m.fight.stanceUsed ?? 0) + 1;
                    else owner.reactionUsed = true;
                    owner.focus -= 1;
                    const amount = hit.amount;
                    hit.amount = 0;
                    fight.telemetry.add(owner.seat, "mitigated", Math.min(amount, reduce), "Titan's Stance");
                    if (amount > reduce) E.dealDamage(fight, { actor, target: owner, byType: new Map([["untyped", amount - reduce]]) });
                },
            },
        };
    },
};

/* ------------------------------------------------------------------------------------------------ */
/*  ♊ Gemini — the Other Dimension                                                                   */
/* ------------------------------------------------------------------------------------------------ */

const gemini = {
    id: "gemini", sign: "gemini", name: "Gemini — the Other Dimension", role: "control", element: "force",
    ref: "saint-class-features/cloths/gemini-the-other-dimension",
    techniques: [T(S1, "another-dimension"), T(S2, "astral-projection"), T(S3, "galaxian-explosion"), T(S4, "mavros-eruption-clast")],
    build(ctx) {
        const actions = [];
        // Another Dimension (the Light aspect, the Default): banished for its minute, played as out of the fight.
        // Light banishes a creature while another is left to fight; Shadow confuses one. The aspect changes once an hour, a free
        // action: each fight is met in the one that suits it — Shadow against a lone foe, who would only come back.
        const ad = T(S1, "another-dimension");
        actions.push(...ctx.tech(0, {
            free: { needsTier: "ascendant", perRound: 1, perRoundKey: "galaxian-cosmo" },
            custom: ({ item: it, rank }) => {
                const save = { ...saveOf(it, rank), range: parseInt(it.system.range.value, 10) + stated(ad, 10, "The range increases by 10 feet") * (rank - it.system.level.value) };
                const gone = (fight, actor, t) => 1.5 * 3 * threat(fight, t) * oddsOf(fight, actor, save, t).slice(0, 2).reduce((a, b) => a + b, 0);
                const daze = { type: "condition", slug: stated(ad, "confused", "confused for 1 round"), duration: { turns: 1, phase: "end", of: "target" } };
                const n = targetsAt(ctx.level);
                return [
                    { ...severalTargets(save, n, { worth: gone, after: (fight, actor, results, targets) => results.forEach((r, i) => { if (r.degree <= E.FAILURE) banish(fight, actor, targets[i], it.name); }) }), id: "another-dimension",
                        allowed: (fight, actor, m) => m.fight.aspect === "light" && E.foesOf(fight, actor).length > 1 },
                    { ...save, id: "another-dimension-shadow", effects: { failure: [daze], criticalFailure: [daze] }, allowed: (fight, actor, m) => m.fight.aspect === "shadow" },
                ];
            },
        }));
        actions.push(...ctx.tech(1, { custom: () => [] }));
        if (ctx.level >= ctx.slotLevels[1]) ctx.unmodelled.push({ item: "Astral Projection", what: "scouting and casting from an astral body: no fight value in the benchmark" });
        const grow = (tier) => (tier === "none" ? 0 : Number(item(REF.boon(tier, "gemini")).system.rules.find((r) => r.property === "area-size")?.value ?? 0));
        // Galaxian Explosion: the space folded in on itself is difficult terrain for the minute.
        actions.push(...ctx.tech(2, { played: true, transform: (a, { tier }) => {
            const size = a.area.size + grow(tier);
            return { ...a, area: { ...a.area, size }, onDone: (fight, owner, m, point) => addZone(fight, owner, { id: "galaxian-explosion", feature: a.name, point, size, difficult: true }) };
        } }));
        const mavros = item(T(S4, "mavros-eruption-clast"));
        const burn = flagsOf(mavros, "lingering").damage;
        actions.push(...ctx.tech(3, {
            played: true, transform: (a, { rank }) => {
                const steps = rank - mavros.system.level.value;
                // The area burns for the minute: whoever walks in or ends its turn there takes the persistent fire.
                const fire = { type: "persistent", formula: E.heightened(burn.formula, burn.perStep, steps), damageType: burn.type, feature: a.name };
                const light = (fight, owner, c) => E.applyEffects(fight, owner, c, [fire], a.name);
                return { ...a, onDone: (fight, owner, m, point) => addZone(fight, owner, { id: "mavros", feature: a.name, point, size: a.area.size, end: light, enter: light }) };
            },
        }));
        ctx.modelled.add("Swap Aspect");
        const dupActions = stated(this.ref, 2, "2 actions");
        return {
            actions,
            hooks: {
                begin: (fight, owner, m) => (m.fight.aspect = E.foesOf(fight, owner).length > 1 ? "light" : "shadow"),
                // Zenith: a duplicate each turn, two actions, Strike and Stride only, its own multiple attack penalty.
                turnEnd: (fight, owner, m, actor) => {
                    if (actor !== owner || m.tier !== "zenith" || !E.isUp(owner)) return;
                    let there = false;
                    for (let i = 0, n = 0; i < dupActions; i++) {
                        const f = nearestFoe(fight, owner);
                        const fist = fistNow(owner);
                        if (!f || !fist) return;
                        // It starts beside the Saint: a foe further off takes it a Stride first.
                        if (!there && E.distance(owner, f) > 10) {
                            if (E.distance(owner, f) > (owner.spec.speed ?? 25) + 10) return;
                            there = true;
                            continue;
                        }
                        E.strike(fight, owner, { action: { ...fist, feature: "Zenith: the duplicate" }, targets: [f] }, { attacksMade: n++, reaction: true });
                    }
                },
            },
        };
    },
};

/* ------------------------------------------------------------------------------------------------ */
/*  ♋ Cancer — the Yellow Spring                                                                     */
/* ------------------------------------------------------------------------------------------------ */

const halfHp = (fight, actor, f) => f.hp <= f.maxHp / 2;

const cancer = {
    id: "cancer", sign: "cancer", name: "Cancer — the Yellow Spring", role: "offense", element: "void",
    ref: "saint-class-features/cloths/cancer-the-yellow-spring",
    techniques: [T(S1, "sekishiki-meikai-ha"), T(S2, "sekishiki-kisoen"), T(S3, "sekishiki-konso-ha"), T(S4, "sekishiki-tenryu-ha")],
    build(ctx) {
        const actions = [];
        actions.push(...ctx.tech(0));
        // Kisōen: the flames feed — Hit Points for each creature that fails, up to the level a casting.
        const kis = T(S2, "sekishiki-kisoen");
        const heal = ridersOf(kis).find((r) => r.apply?.type === "heal").apply;
        actions.push(...ctx.tech(1, {
            played: true, transform: (a, { rank, item: it }) => withAfter(a, (fight, actor, choice, results) => {
                const per = heal.value + heal.perStep * (rank - it.system.level.value);
                const failed = results.filter((r) => r.degree <= E.FAILURE).length;
                if (failed) E.heal(fight, actor, actor, Math.min(ctx.level, failed * per), it.name);
            }),
        }));
        // Konsō Ha: +1d8 for every creature that has died in the area (this fight, at most +5d8).
        const souls = flagsOf(item(T(S3, "sekishiki-konso-ha")), "souls");
        actions.push(...ctx.tech(2, {
            played: true, transform: (a) => {
                // Whoever has died inside the burst, on either side; undead and spirits take 2d8 more and are slowed 1 on a failure.
                const konso = T(S3, "sekishiki-konso-ha");
                const more = stated(konso, "2d8", "additional 2d8 damage");
                const slow = { type: "condition", slug: "slowed", value: stated(konso, 1, "slowed 1 on a failure"), duration: { turns: 1, phase: "end", of: "target" } };
                const at = (c) => ({ type: "burst", point: c.spec ? E.cornerAt(c) : c, size: a.area.size });
                const grown = (x, dice) => ({ ...x, damage: x.damage.map((d, i) => (i === 0 ? { ...d, formula: E.addDice(d.formula, dice) } : d)) });
                const withSouls = (fight, cand) => {
                    const c = cand.centre ?? cand.targets[0];
                    const dead = c ? Math.min(souls.max, fight.combatants.filter((x) => x.dead && E.inArea(at(c), x)).length) : 0;
                    return dead ? grown(a, `${dead}d8`) : a;
                };
                const haunted = (x) => ({ ...grown(x, more), effects: { ...(x.effects ?? {}), failure: [...(x.effects?.failure ?? []), slow], criticalFailure: [...(x.effects?.criticalFailure ?? []), slow] } });
                const groups = (fight, cand) => {
                    const x = withSouls(fight, cand);
                    const unquiet = (t) => E.hasTrait(t, "undead", "spirit");
                    return [[x, cand.targets.filter((t) => !unquiet(t))], [haunted(x), cand.targets.filter(unquiet)]].filter(([, targets]) => targets.length);
                };
                return {
                    ...withAfter(a, () => {}),
                    score: (fight, actor, cand, state) => groups(fight, cand).reduce((s, [action, targets]) => s + E.scoreOf(fight, actor, { action, targets }, state), 0),
                    run: (fight, actor, choice) => { for (const [action, targets] of groups(fight, choice)) E.saveAction(fight, actor, { action, targets }); },
                };
            },
        }));
        // Tenryū Ha: a creature that fails is dragged 30 feet toward the mouth.
        const drag = { type: "effect", effect: { slug: "saint-drag", feet: stated(T(S4, "sekishiki-tenryu-ha"), 30, "dragged 30 feet toward the mouth") } };
        actions.push(...ctx.tech(3, { played: true, transform: (a) => ({ ...a, effects: { ...a.effects, failure: [...(a.effects?.failure ?? []), drag], criticalFailure: [...(a.effects?.criticalFailure ?? []), drag] } }) }));
        // The Yellow Spring Opens (Ascendant): free, once a round, a creature within 30 feet at half Hit Points or fewer.
        const opens = boonSave(A("the-yellow-spring-opens"), { id: "yellow-spring-opens", cost: 0, range: 30, perRound: 1, needsTier: "ascendant" });
        opens.effects = Object.fromEntries(Object.entries(opens.effects).map(([o, l]) => [o, l.map((e) => (e.slug === "slowed" ? { ...e, duration: { turns: 1, phase: "end", of: "target" } } : e))]));
        actions.push(filteredSave(opens, halfHp));
        // The Yellow Spring Is Here (Zenith): once a day, every enemy within 30 feet at half or fewer saves or dies.
        const here = boonSave(A("the-yellow-spring-is-here"), { id: "yellow-spring-is-here", cost: 3, area: { type: "emanation", size: stated(A("the-yellow-spring-is-here"), 30, "30-foot emanation") }, frequency: { per: "day", max: 1 }, needsTier: "zenith" });
        actions.push(filteredSave({ ...here, killScore: (fight, actor, cand) => cand.targets.reduce((s, t) => s + 0.3 * (t.hp + t.temp), 0) }, halfHp));
        ctx.modelled.add(opens.feature);
        ctx.modelled.add(here.feature);
        return {
            actions,
            hooks: {
                effectApplied: (fight, owner, m, target, effect) => {
                    if (effect.effect?.slug !== "saint-drag" || !E.isUp(target)) return;
                    target.effects = target.effects.filter((e) => e.slug !== "saint-drag");
                    E.moveToward(fight, target, owner, effect.effect.feet, 5);
                },
                // Ascendant: what the Saint reduces to 0 Hit Points dies, whatever would have kept it up (Ferocity).
                beforeDamage: (fight, owner, m, actor, target, hit) => {
                    if (actor === owner && tierRank(m.tier) >= 1 && target.spec.ferocity && hit.amount >= target.hp + target.temp) target.reactionUsed = true;
                },
            },
        };
    },
};

/* ------------------------------------------------------------------------------------------------ */
/*  ♌ Leo — the Lightning                                                                            */
/* ------------------------------------------------------------------------------------------------ */

const leo = {
    id: "leo", sign: "leo", name: "Leo — the Lightning", role: "offense", element: "electricity",
    ref: "saint-class-features/cloths/leo-the-lightning",
    techniques: [T(S1, "lightning-bolt"), T(S2, "lightning-crown"), T(S3, "lightning-plasma"), T(S4, "photon-burst")],
    demoralizeBonus: () => Number(item("saint-class-features/cloths/leo-the-lightning").system.rules.find((r) => r.key === "FlatModifier" && r.selector === "intimidation").value),
    build(ctx) {
        const actions = [];
        actions.push(...ctx.tech(0));
        // Lightning Crown: three pillars (one more at 10th, 14th and 18th), each catching what stands in or beside it.
        const crown = T(S2, "lightning-crown");
        const pillars = stated(crown, 3, "up to three") + [10, 14, 18].filter((l) => ctx.level >= l).length;
        stated(crown, null, /At 10th, 14th, and 18th level, add one pillar/i);
        // Each pillar fills the 15-foot square round it. They go where they catch the most foes and no friend; a pillar left
        // over doubles up on the fullest square, whose creatures then save at −2, once.
        const twice = stated(crown, 2, "2 circumstance penalty to that save");
        const place = (fight, actor, range) => {
            const all = fight.combatants.filter((c) => E.isUp(c) && !c.inside && c !== actor);
            const spots = [];
            for (const f of E.foesOf(fight, actor)) {
                for (const dx of [0, -5, 5, -10, 10]) for (const dy of [0, -5, 5, -10, 10]) {
                    const at = { x: f.position.x + dx, y: f.position.y + dy };
                    if (E.distanceTo(actor, at) > range || E.distanceTo(actor, at) <= 5) continue;
                    const caught = all.filter((c) => E.distanceTo(c, at) <= 5);
                    if (caught.some((c) => c.side !== actor.side) && !caught.some((c) => c.side === actor.side)) spots.push(caught);
                }
            }
            const times = new Map();
            for (let i = 0; i < pillars && spots.length; i++) {
                const gain = (caught) => caught.reduce((s, c) => s + (times.has(c) ? (times.get(c) === 1 ? 0.15 : 0) : 1), 0);
                const best = spots.reduce((a, b) => (gain(b) > gain(a) ? b : a));
                if (gain(best) <= 0) break;
                for (const c of best) times.set(c, (times.get(c) ?? 0) + 1);
            }
            return times;
        };
        actions.push(...ctx.tech(1, {
            played: true, transform: (a) => {
                const inner = { ...a, area: { type: "single" } };
                return {
                    ...inner, kind: "custom", inner,
                    candidates: (fight, actor) => {
                        const times = place(fight, actor, a.range ?? 60);
                        return times.size ? [{ targets: [...times.keys()], times }] : [];
                    },
                    score: (fight, actor, cand, state) => E.scoreOf(fight, actor, { action: inner, targets: cand.targets }, state),
                    run: (fight, actor, choice) => {
                        const doubled = choice.targets.filter((t) => choice.times.get(t) >= 2);
                        for (const t of doubled) E.addEffect(t, { slug: "two-pillars", feature: a.name, modifiers: [{ domains: ["reflex"], value: -twice, type: "circumstance" }] }, actor.id);
                        E.saveAction(fight, actor, { action: inner, targets: choice.targets });
                        for (const t of doubled) t.effects = t.effects.filter((e) => e.slug !== "two-pillars");
                    },
                };
            },
        }));
        // Lightning Plasma: three unarmed Strikes (four at 17th) at creatures within 30 feet, the penalty frozen.
        const plasma = T(S3, "lightning-plasma");
        const n = stated(plasma, 3, "Make three unarmed Strikes") + (ctx.level >= 17 ? 1 : 0);
        actions.push(...ctx.tech(2, {
            custom: ({ item: it }) => multiStrike({ id: "lightning-plasma", feature: it.name, cost: 3, strikes: n, range: 30, counts: 3, strikeOf: (fight, actor) => fistNow(actor) }),
        }));
        // Photon Burst: the line, or the 30-foot burst within 120 feet, chosen as it is cast.
        // It ignores resistance to force.
        stated(T(S4, "photon-burst"), null, "ignores concealment, resistance to force");
        actions.push(...ctx.tech(3, { played: true, transform: (a0) => {
            const a = { ...a0, ignoresResistance: [{ types: ["force"] }] };
            return [a, { ...a, id: `${a.id}-burst`, area: { type: "burst", size: stated(T(S4, "photon-burst"), 30, "30-foot burst") }, range: 120 }];
        } }));
        const zenithExtra = stated("saint-effects/sky-zenith-leo", 1, "two extra actions") ;
        // Pride of the Lion: immune to frightened and to fear.
        stated(this.ref, null, "immune to the frightened condition and to fear effects");
        return { actions, hooks: { immuneTo: (owner, target) => (target === owner ? ["frightened", "fleeing"] : null) }, quick: (tier) => (tier === "none" ? { quickened: 0, extra: 0 } : { quickened: 1, extra: tier === "zenith" ? zenithExtra : 0 }) };
    },
};

/* ------------------------------------------------------------------------------------------------ */
/*  ♍ Virgo — Nearest to God                                                                         */
/* ------------------------------------------------------------------------------------------------ */

const MENTAL = ["confused", "fleeing", "frightened", "fascinated", "stupefied"];
/** Another sense gone: sight, hearing, smell and taste, touch (`loseSense`). */
const SENSE = { type: "effect", effect: { slug: "saint-sense" } };

const virgo = {
    id: "virgo", sign: "virgo", name: "Virgo — Nearest to God", role: "control", element: "force",
    ref: "saint-class-features/cloths/virgo-nearest-to-god",
    techniques: [T(S1, "tenbu-horin"), T(S2, "tenporinin"), T(S3, "tenma-kofuku"), T(S4, "rikudo-rinne")],
    build(ctx) {
        const cloth = this.ref;
        const actions = [];
        // Tenbu Hōrin: a sense gone for the minute on a failure, two on a critical failure — sight first. One more creature at
        // 12th and at 16th, and 10 feet of range a step.
        const th = T(S1, "tenbu-horin");
        const without = (...slugs) => slugs.map((slug) => ({ type: "condition", slug }));
        actions.push(...ctx.tech(0, {
            custom: ({ item: it, rank }) => {
                const save = { ...saveOf(it, rank), id: "tenbu-horin", range: parseInt(it.system.range.value, 10) + stated(th, 10, "The range increases by 10 feet") * (rank - it.system.level.value),
                    effects: { failure: without("blinded"), criticalFailure: without("blinded", "deafened") } };
                return severalTargets(save, targetsAt(ctx.level), { only: (fight, actor, f) => !E.has(f, "blinded") });
            },
        }));
        // Tenpōrin'in: allies within the emanation, +1 status to Will (+2 at 12th, +3 at 18th).
        const tp = T(S2, "tenporinin");
        const sub = ridersOf(tp).find((r) => r.apply?.type === "effect").apply.substitutions[0].value;
        const will = [...Object.entries(sub.at)].reduce((v, [l, x]) => (ctx.level >= Number(l) ? x : v), sub.base);
        actions.push(...ctx.tech(1, {
            custom: ({ item: it, rank }) => {
                // The bonus reaches every save against a mental effect; nobody in it is frightened or fascinated (nor, from 12th,
                // confused), and one mental effect on an ally is counteracted as it is cast.
                const radius = it.system.area.value + (it.system.heightening.area ?? 0) * (rank - it.system.level.value);
                const effect = { slug: "tenporinin", feature: it.name, modifiers: [{ domains: ["will"], value: will, type: "status" }], saveBonuses: [{ value: will, type: "status", vs: "mental" }] };
                const check = { modifier: ctx.classDC - 10, rank };
                const troubled = (fight, actor) => (E.patientsOf?.(fight, actor, MENTAL, radius) ?? []).sort((a, b) => b.ailment.worth - a.ailment.worth)[0];
                return {
                    id: "tenporinin", kind: "custom", cost: 2, traits: ["concentrate", "cosmo", "mental"],
                    candidates: (fight, actor) => {
                        const allies = E.alliesOf(fight, actor).filter((a) => E.isUp(a) && E.distance(actor, a) <= radius && !a.effects.some((e) => e.slug === "tenporinin"));
                        const patient = troubled(fight, actor);
                        return allies.length || patient ? [{ targets: allies, patient }] : [];
                    },
                    score: (fight, actor, cand) => {
                        const casters = cand.targets.length ? E.foesOf(fight, actor).filter((f) => f.spec.actions.some((a) => a.kind === "save" && a.save === "will")) : [];
                        return casters.reduce((s, f) => s + 0.05 * will * 3 * threat(fight, f), 0) + (cand.patient ? E.liftChance(cand.patient.ailment, check) * cand.patient.ailment.worth : 0);
                    },
                    run: (fight, actor, choice) => {
                        if (choice.patient) E.counteractAilment(fight, actor, choice.patient.ally, choice.patient.ailment, { ...check, feature: it.name });
                        for (const a of choice.targets) E.addEffect(a, { ...effect }, actor.id);
                    },
                };
            },
        }));
        // Tenma Kōfuku: a critical failure also takes the creature's reactions for the minute.
        const numb = { type: "effect", effect: { slug: "saint-no-reactions" } };
        stated(T(S3, "tenma-kofuku"), null, "cannot use reactions for 1 minute");
        actions.push(...ctx.tech(2, { played: true, transform: (a) => ({ ...a, effects: { ...a.effects, criticalFailure: [...(a.effects?.criticalFailure ?? []), numb] } }) }));
        // Rikudō Rinne: stunned for the whole minute, its body left standing; two creatures at 20th.
        stated(T(S4, "rikudo-rinne"), null, "stunned for the duration");
        actions.push(...ctx.tech(3, {
            transform: (a) => {
                const minute = (l) => (l ?? []).map((e) => (e.slug === "stunned" ? { ...e, value: OUT.value } : e));
                const inner = { ...a, effects: { ...a.effects, failure: minute(a.effects.failure), criticalFailure: minute(a.effects.criticalFailure) } };
                return severalTargets(inner, ctx.level >= 20 ? 2 : 1, {
                    only: (fight, actor, f) => !(E.valueOf(f, "stunned") > 3),
                    // The engine prices a stun by its value: here the turns it takes are the fight's, three at most.
                    worth: (fight, actor, t) => { const p = oddsOf(fight, actor, inner, t); return (p[0] + p[1]) * (9 - OUT.value) * threat(fight, t); },
                });
            },
        }));
        // Om (7th on, when the Sixth Sense lets a blind Virgo fight): close the eyes, a stack each turn's end, +1 status
        // per stack to Technique DCs and Strike damage; open them to pour the stacks into one Technique or Strike.
        const maxOm = (tier) => (tier === "none" ? stated(cloth, 5, "maximum of 5") : stated(cloth, 7, "increase to 7"));
        const omEffect = (owner, n) => {
            owner.effects = owner.effects.filter((e) => e.slug !== "om");
            if (n) E.addEffect(owner, { slug: "om", feature: "Om", modifiers: [{ domains: ["class-dc", "strike-damage"], value: n, type: "status" }] }, owner.id);
        };
        const perStack = stated(cloth, 2, "+2 damage dice per stack");
        // What spending the stacks gives up: their bonus to about two blows a turn for a turn and a half, and the action to close again.
        const omKept = (stacks) => 2 * stacks + 0.1 * ctx.level * 3;
        if (ctx.level >= 7) {
            ctx.modelled.add("Om");
            ctx.modelled.add("Open Your Eyes");
            actions.push({
                id: "om-close", feature: "Om", kind: "custom", cost: 1, traits: ["concentrate"],
                allowed: (fight, actor, m) => !m.fight.om?.closed,
                candidates: () => [{ targets: [] }],
                score: (fight, actor) => (fight.round <= 3 ? 1.2 : 0.6) * threat(fight, actor),
                run: (fight, actor) => (stateOf(actor).fight.om = { closed: true, stacks: 0 }),
            });
            const empower = (a, stacks) => {
                const die = String(a.damage?.[0]?.formula ?? "d6").match(/d(\d+)/)?.[1] ?? "6";
                return { ...a, damage: a.damage?.map((d, i) => (i === 0 ? { ...d, formula: E.addDice(d.formula, `${perStack * stacks}d${die}`) } : d)) };
            };
            const release = (id, pick, extraOf) => ({
                id, feature: "Open Your Eyes", kind: "custom", cost: 1, traits: [],
                allowed: (fight, actor, m) => m.fight.om?.closed && m.fight.om.stacks >= 3 && !!pick(actor),
                candidates: (fight, actor) => {
                    if (!(stateOf(actor).fight.om?.stacks >= 3)) return [];
                    const a = pick(actor);
                    if (!a) return [];
                    const inner = extraOf(a, stateOf(actor).fight.om.stacks);
                    if (["emanation", "cone", "line"].includes(inner.area?.type)) {
                        const t = E.areaTargets(fight, actor, inner, null);
                        return t.length ? [{ targets: t, inner }] : [];
                    }
                    return E.foesOf(fight, actor).filter((f) => (inner.reach || !inner.range ? E.withinReach(actor, f, inner.reach ?? 5) : E.distance(actor, f) <= inner.range)).map((f) => ({ targets: [f], inner }));
                },
                score: (fight, actor, cand, state) => {
                    if ((cand.inner.cost ?? 1) > (state.actionsLeft ?? 3)) return 0;
                    return E.scoreOf(fight, actor, { action: cand.inner, targets: cand.targets }, state) - omKept(stateOf(actor).fight.om.stacks);
                },
                run: (fight, actor, choice) => {
                    const m = stateOf(actor);
                    const stacks = m.fight.om.stacks;
                    const inner = choice.inner;
                    actor.actionsLeft -= Math.max(0, (inner.cost ?? 1) - 1);
                    if (inner.resource?.focus) actor.focus -= inner.resource.focus;
                    m.fight.om = { closed: false, stacks: 0 };
                    omEffect(actor, 0);
                    E.addEffect(actor, { slug: "om-release", feature: "Open Your Eyes", modifiers: [{ domains: ["class-dc"], value: Math.floor(stacks / 2), type: "circumstance" }] }, actor.id);
                    if (inner.kind === "save") E.saveAction(fight, actor, { action: { ...inner, feature: "Open Your Eyes" }, targets: choice.targets });
                    else E.strike(fight, actor, { action: { ...inner, feature: "Open Your Eyes" }, targets: choice.targets });
                    actor.effects = actor.effects.filter((e) => e.slug !== "om-release");
                },
            });
            actions.push(release("om-release-fist", (actor) => fistNow(actor), (a, s) => ({ ...a, extra: [...(a.extra ?? []), { formula: `${perStack * s}d6`, type: a.type }] })));
            if (ctx.level >= ctx.slotLevels[2]) {
                const TENMA = item(T(S3, "tenma-kofuku")).name;
                // Tenma Kōfuku released as the eyes open: a 60-foot emanation, its cost and Focus Point paid with it.
                const tenma = (actor) => actor.focus >= 1 && actor.spec.actions.find((a) => a.feature === TENMA && a.kind === "save" && a.resource?.focus && a.tier === techTier(stateOf(actor)));
                actions.push(release("om-release-tenma", tenma, (a, s) => ({ ...empower(a, s), area: { type: "emanation", size: stated(T(S3, "tenma-kofuku"), 60, "60-foot emanation") } })));
            }
        } else {
            ctx.unmodelled.push({ item: "Om", what: "before 7th the Default keeps the eyes open: blind without the Sixth Sense is the cost the guide intends" });
        }
        // Zenith: Six Realms Unmade, once a minute — a 60-foot emanation, Will or every sense lost.
        const six = boonSave(A("six-realms-unmade"), { id: "six-realms-unmade", cost: 3, area: { type: "emanation", size: stated(A("six-realms-unmade"), 60, "60-foot emanation") }, frequency: { per: "encounter", max: 1 }, needsTier: "zenith" });
        actions.push(six);
        ctx.modelled.add(six.feature);
        return {
            actions,
            fist: { onHit: (tier) => (tier === "none" ? [] : [{ type: "save", save: "will", dc: "class", feature: "Six Paths of Transmigration", effects: { failure: [SENSE], criticalFailure: [SENSE] } }]) },
            hooks: {
                immuneTo: (owner, target) => (target.effects.some((e) => e.slug === "tenporinin" && e.source === owner.id) ? ["frightened", "fascinated", ...(ctx.level >= 12 ? ["confused"] : [])] : null),
                effectApplied: (fight, owner, m, target, effect) => {
                    const slug = effect.effect?.slug;
                    if (slug === "saint-sense") loseSense(fight, owner, target, "Six Paths of Transmigration");
                    else if (slug === "saint-no-reactions") target.memory.noReactions = owner.id;
                    else return;
                    target.effects = target.effects.filter((e) => e.slug !== slug);
                },
                turnEnd: (fight, owner, m, actor) => {
                    if (actor !== owner || !m.fight.om?.closed) return;
                    m.fight.om.stacks = Math.min(maxOm(m.tier), m.fight.om.stacks + 1);
                    omEffect(owner, m.fight.om.stacks);
                },
            },
        };
    },
};

/* ------------------------------------------------------------------------------------------------ */
/*  ♏ Scorpio — the Needle                                                                           */
/* ------------------------------------------------------------------------------------------------ */

const needlesOf = (c) => c.memory.needles ?? 0;

const scorpio = {
    id: "scorpio", sign: "scorpio", name: "Scorpio — the Needle", role: "offense", element: "force",
    ref: "saint-class-features/cloths/scorpio-the-needle",
    techniques: [T(S1, "scarlet-needle"), T(S2, "crimson-mirage"), T(S3, "crimson-flurry"), T(S4, "antares")],
    build(ctx) {
        const cloth = this.ref;
        const at = { enfeebled: stated(cloth, 5, "At 5 needles the creature is enfeebled 1"), blinded: stated(cloth, 10, "At 10 it is blinded"), stunned: stated(cloth, 14, "At 14 it is stunned 2") };
        const cap = stated(cloth, 15, "to a maximum of 15");
        const antaresSave = { id: "antares-boon", feature: "Antares (boon)", kind: "save", dc: "class", save: "fortitude", basic: false, damage: [], incapacitation: true, area: { type: "single" },
            effects: { failure: [{ type: "effect", effect: { slug: "saint-kill" } }], criticalFailure: [{ type: "effect", effect: { slug: "saint-kill" } }] } };
        const boonAtN = { ascendant: stated(cloth, 8, "At 8 needles the target must attempt a Fortitude save"), zenith: stated("saint-effects/sky-zenith-scorpio", 5, "At 5 needles the creature must attempt a Fortitude save") };
        const boonAt = (tier) => boonAtN[tier];
        const addNeedle = (fight, owner, target, m) => {
            if (!E.isUp(target)) return;
            const n = Math.min(cap, needlesOf(target) + 1);
            target.memory.needles = n;
            const feature = "Fifteen Needles";
            if (n >= at.enfeebled) E.addCondition(target, { slug: "enfeebled", value: 1, source: owner.id, feature });
            if (n >= at.blinded) E.addCondition(target, { slug: "blinded", source: owner.id, feature });
            if (n === at.stunned) E.addCondition(target, { slug: "stunned", value: 2, source: owner.id, feature });
            if (tierRank(m.tier) >= 1) {
                // Antares (boon): each needle 1d6 persistent bleed, at most 10; at 8 needles (5 at Zenith), Fortitude or die.
                target.persistent = target.persistent.filter((p) => p.feature !== "Antares (boon)");
                target.persistent.push({ formula: `${Math.min(10, n)}d6`, type: "bleed", source: owner.id, feature: "Antares (boon)" });
                if (n >= boonAt(m.tier) && !target.memory.antaresRolled) {
                    target.memory.antaresRolled = true;
                    E.saveAction(fight, owner, { action: antaresSave, targets: [target] });
                }
            }
        };
        const actions = [];
        actions.push(...ctx.tech(0));
        // Crimson Mirage: dazzled for the minute, and 1d6 mental per needle at the end of each of its turns.
        const mirage = T(S2, "crimson-mirage");
        const perNeedle = 1 + [10, 14, 18].filter((l) => ctx.level >= l).length;
        stated(mirage, null, "At 10th, 14th, and 18th level, the per-needle damage increases by 1d6");
        actions.push(...ctx.tech(1, {
            played: true, transform: (a) => ({
                ...a, targetOk: (t) => needlesOf(t) >= 1,
                effects: { failure: [{ type: "condition", slug: "dazzled" }, { type: "effect", effect: { slug: "crimson-mirage" } }], 
                    // Dazzled, every other creature is concealed to it; a critical failure also confuses it for a round.
                    criticalFailure: [{ type: "condition", slug: "dazzled" }, { type: "effect", effect: { slug: "crimson-mirage" } }, { type: "condition", slug: stated(mirage, "confused", "it is confused for 1 round"), duration: { turns: 1, phase: "end", of: "target" } }] },
            }),
        }));
        // Crimson Flurry: four unarmed Strikes (five at 15th, six at 19th), each that hits a needle.
        const flurry = T(S3, "crimson-flurry");
        const fn = stated(flurry, 4, "four") + (ctx.level >= 15 ? 1 : 0) + (ctx.level >= 19 ? 1 : 0);
        actions.push(...ctx.tech(2, { custom: ({ item: it }) => multiStrike({ id: "crimson-flurry", feature: it.name, cost: 3, strikes: fn, range: 30, counts: 3, strikeOf: (fight, actor) => fistNow(actor) }) }));
        // Antares: a creature with 5 needles; paralyzed for its next turn.
        actions.push(...ctx.tech(3, {
            transform: (a) => ({
                ...a, targetOk: (t) => needlesOf(t) >= at.enfeebled,
                effects: Object.fromEntries(Object.entries(a.effects ?? {}).map(([o, l]) => [o, l.map((e) => (e.slug === "paralyzed" ? { ...e, duration: { turns: 1, phase: "end", of: "target" } } : e))])),
            }),
        }));
        ctx.modelled.add("Place a Scarlet Needle");
        return {
            actions,
            hooks: {
                strike: ({ fight, owner, actor, target, action, degree }, m) => {
                    if (target.side === owner.side) return;
                    // A needle with every unarmed hit (a free action); on a lit day any attack, hit or miss; at Zenith, allies' hits too.
                    const lit = tierRank(m.tier) >= 1;
                    if (actor === owner && (action.unarmed || lit) && (degree >= E.SUCCESS || (lit && degree >= 0))) addNeedle(fight, owner, target, m);
                    else if (actor !== owner && actor.side === owner.side && m.tier === "zenith" && degree >= E.SUCCESS) addNeedle(fight, owner, target, m);
                },
                effectApplied: (fight, owner, m, target, effect) => {
                    if (effect.effect?.slug === "saint-needle") addNeedle(fight, owner, target, m);
                },
                turnEnd: (fight, owner, m, actor) => {
                    if (actor.side === owner.side || !actor.effects.some((e) => e.slug === "crimson-mirage" && e.source === owner.id) || !E.isUp(actor)) return;
                    const n = needlesOf(actor);
                    if (n) E.dealDamage(fight, { actor: owner, target: actor, byType: new Map([["mental", E.rollFormula(`${n * perNeedle}d6`, fight.rng)]]), feature: "Crimson Mirage" });
                },
            },
        };
    },
};

/* ------------------------------------------------------------------------------------------------ */
/*  ♐ Sagittarius — the Arrow                                                                        */
/* ------------------------------------------------------------------------------------------------ */

const sagittarius = {
    id: "sagittarius", sign: "sagittarius", name: "Sagittarius — the Arrow", role: "offense", element: "force",
    ref: "saint-class-features/cloths/sagittarius-the-arrow",
    techniques: [T(S1, "golden-arrow"), T(S2, "chirons-light-impulse"), T(S3, "infinity-break"), T(S4, "aioloss-wings")],
    build(ctx) {
        const cloth = this.ref;
        const bond = ctx.feats.has("cloth-bond") ? E.runes.potency(ctx.level) : 0;
        const actions = [];
        actions.push(...ctx.tech(0, {
            transform: (a, { tier }) => {
                // The arrow ignores cover and concealment; on a lit day range, and whoever is hidden, as well.
                stated(T(S1, "golden-arrow"), null, "The arrow ignores cover and concealment");
                const arrow = { ...a, attack: a.attack + bond, ignoresCover: true, ignoresConcealed: true, ...(tier === "none" ? {} : { flatEase: 11, range: 5280 }) };
                const out = [arrow];
                // Aiolos's Wings: a one-action Golden Arrow, no Focus Point, for its ten minutes.
                if (ctx.level >= ctx.slotLevels[3]) out.push({ ...arrow, id: `${a.id}-wings`, cost: 1, noFocus: true, free: true, allowed: (fight, actor, m) => !!m.fight.wings });
                // Zenith: the Named Shot, once a minute, +8 dice.
                if (tier === "zenith") out.push({ ...arrow, id: `${a.id}-named`, noFocus: true, feature: "Golden Arrow: Named Shot", frequency: { per: "encounter", max: 1 },
                    damage: arrow.damage.map((d, i) => (i === 0 ? { ...d, formula: E.addDice(d.formula, `${stated(A("golden-arrow-named-shot"), 8, "an additional 8 dice") }d6`) } : d)) });
                return out;
            },
        }));
        if (bond) ctx.modelled.add("Cloth Bond");
        // Chiron's Light Impulse: one ally, +1 status to attacks and +1d6 force (per step), for the minute.
        const chiron = T(S2, "chirons-light-impulse");
        actions.push(...ctx.tech(1, {
            custom: ({ item: it, rank }) => {
                const dice = 1 + (rank - it.system.level.value);
                const effect = { slug: "chirons-light", feature: it.name, modifiers: [{ domains: ["attack"], value: 1, type: "status" }], extraDamage: [{ damage: `${dice}d6`, type: "force" }], asTen: true };
                return {
                    id: "chirons-light-impulse", kind: "custom", cost: 2, traits: ["concentrate", "cosmo", "light"],
                    candidates: (fight, actor) => {
                        const allies = E.alliesOf(fight, actor).filter((a) => E.isUp(a) && E.distance(actor, a) <= 30 && !a.effects.some((e) => e.slug === "chirons-light"));
                        const best = allies.sort((x, y) => E.threatPerAction(fight, y) - E.threatPerAction(fight, x))[0];
                        return best ? [{ targets: [best] }] : [];
                    },
                    // Three rounds of the ally's Strikes a little likelier to land and 3.5 damage a die harder.
                    score: (fight, actor, cand) => 3 * (0.05 * Math.max(1, E.threatPerAction(fight, cand.targets[0])) + 0.6 * 3.5 * dice),
                    run: (fight, actor, choice) => E.addEffect(choice.targets[0], { ...effect }, actor.id),
                };
            },
        }));
        stated(chiron, null, "treat one attack roll or saving throw as though it had rolled a 10");
        if (ctx.level >= ctx.slotLevels[1]) ctx.unmodelled.push({ item: item(chiron).name, what: "the fly Speed: the grid has no height" });
        actions.push(...ctx.tech(2));
        actions.push(...ctx.tech(3, {
            custom: ({ item: it }) => ({
                id: "aioloss-wings", kind: "custom", cost: 3, traits: ["concentrate", "cosmo"],
                allowed: (fight, actor, m) => !m.fight.wings,
                candidates: () => [{ targets: [] }],
                score: (fight, actor) => (fight.round <= 2 ? 2 : 0.5) * threat(fight, actor),
                run: (fight, actor) => (stateOf(actor).fight.wings = true),
            }),
        }));
        return {
            actions, speed: stated(cloth, 10, "Speed increases by 10 feet"),
            hooks: {
                // Chiron's once a minute: an attack or a save that fails on the die and would not on a 10 is taken as a 10.
                rolled: (fight, owner, roller, rolled, { kind, degreeAt }) => {
                    const light = roller.effects.find((e) => e.slug === "chirons-light" && e.source === owner.id && e.asTen);
                    if (!light || !["strike", "save"].includes(kind) || rolled.die >= 10 || !degreeAt) return;
                    if (degreeAt(rolled.die) < E.SUCCESS && degreeAt(10) >= E.SUCCESS) {
                        E.changeDie(rolled, 10, owner, light.feature ?? "Chiron's Light Impulse");
                        light.asTen = false;
                    }
                },
            },
        };
    },
};

/* ------------------------------------------------------------------------------------------------ */
/*  ♑ Capricorn — Excalibur                                                                          */
/* ------------------------------------------------------------------------------------------------ */

/** Severed: a limb, a natural attack or a sense gone for good. */
const SEVER = { type: "effect", effect: { slug: "saint-sever" } };

const capricorn = {
    id: "capricorn", sign: "capricorn", name: "Capricorn — Excalibur", role: "offense", element: "force",
    ref: "saint-class-features/cloths/capricorn-excalibur",
    techniques: [T(S1, "excalibur"), T(S2, "jumping-stone"), T(S3, "double-excalibur"), T(S4, "excalibur-the-sword-that-cuts-everything")],
    build(ctx) {
        const cloth = item(this.ref);
        const traits = cloth.system.rules.filter((r) => r.key === "AdjustStrike" && r.property === "weapon-traits").map((r) => r.value);
        const actions = [];
        // Excalibur: until the end of the turn the fist is a blade — slashing, deadly d10 (d12 at 10th), +1d6 at 14th, +2d6 at 18th.
        const ex = T(S1, "excalibur");
        const subs = ridersOf(ex)[0].apply.substitutions;
        const atLevel = (v) => Object.entries(v.at ?? {}).reduce((x, [l, y]) => (ctx.level >= Number(l) ? y : x), v.base);
        const deadly = atLevel(subs[0].value);
        const exDice = atLevel(subs[1].value);
        const blade = (f) => ({ ...f, id: `${f.id}-excalibur`, type: "slashing", feature: "Excalibur", traits: [...f.traits.filter((t) => !/^deadly-/.test(t)), deadly],
            extra: [...(f.extra ?? []), ...(exDice ? [{ formula: `${exDice}d6`, type: "slashing" }] : [])], allowed: (fight, actor, m) => m.fight.excalibur === fight?.round });
        ctx.extraStrikes = (fists) => fists.map(blade);
        actions.push(...ctx.tech(0, {
            custom: ({ item: it, tier }) => (tier !== "none" ? [] : [{
                id: "excalibur", kind: "custom", cost: 1, traits: ["concentrate", "cosmo"],
                allowed: (fight, actor, m) => m.fight.excalibur !== fight?.round,
                candidates: (fight, actor) => (nearestFoe(fight, actor) && E.distance(actor, nearestFoe(fight, actor)) <= 5 ? [{ targets: [nearestFoe(fight, actor)] }] : []),
                score: (fight, actor, cand, state) => {
                    const f = fistNow(actor);
                    if (!f) return 0;
                    const gain = E.scoreOf(fight, actor, { action: blade(f), targets: cand.targets }, state) - E.scoreOf(fight, actor, { action: f, targets: cand.targets }, state);
                    return gain * Math.max(0, (state.actionsLeft ?? 3) - 1) - 0.3 * threat(fight, actor);
                },
                run: (fight, actor) => (stateOf(actor).fight.excalibur = fight.round),
            }]),
        }));
        // Jumping Stone: Stride twice your Speed, then a Strike +3d8 slashing (per step), AC 2 lower after 20 feet.
        const js = T(S2, "jumping-stone");
        const jsBonus = Number(item(js).system.rules.find((r) => r.key === "FlatModifier").value);
        actions.push(...ctx.tech(1, {
            custom: ({ item: it, rank }) => chargeStrike({ id: "jumping-stone", feature: it.name, cost: 2, feet: stated(js, 2, "twice your Speed") * ctx.baseSpeed, attackBonus: jsBonus, bonusAfter: stated(js, 20, "at least 20 feet"),
                extra: [{ formula: E.heightened(it.system.damage[0].formula, it.system.heightening.damage[0], rank - it.system.level.value), type: "slashing" }], strikeOf: (fight, actor) => fistNow(actor) }),
        }));
        // Double Excalibur: two Strikes at the full attack modifier, deadly d12, +1d8 slashing per step each.
        const dx = T(S3, "double-excalibur");
        actions.push(...ctx.tech(2, {
            custom: ({ item: it, rank }) => {
                const steps = rank - it.system.level.value;
                return multiStrike({ id: "double-excalibur", feature: it.name, cost: 3, strikes: 2, counts: 2, single: true, atMapZero: true,
                    strikeOf: (fight, actor) => {
                        const f = fistNow(actor);
                        return f ? { ...f, type: "slashing", ignoresResistance: [{ types: "physical" }, PHYSICAL_IMMUNE], traits: [...f.traits.filter((t) => !/^deadly-/.test(t)), stated(dx, "deadly-d12", "deadly d12")], extra: [...(f.extra ?? []), ...(steps ? [{ formula: `${steps}d8`, type: "slashing" }] : [])] } : null;
                    },
                    // Both hit: Fortitude, or severed.
                    after: (fight, actor, hits) => {
                        const t = hits[0]?.target;
                        if (hits.length === 2 && hits.every((h) => h.degree >= E.SUCCESS) && E.isUp(t)) E.saveAction(fight, actor, { action: { id: "double-excalibur-sever", feature: it.name, kind: "save", dc: "class", save: "fortitude", basic: false, damage: [], area: { type: "single" }, effects: { failure: [SEVER], criticalFailure: [SEVER] } }, targets: [t] });
                    } });
            },
        }));
        // The Sword That Cuts Everything: past every resistance and physical immunity, and a critical failure is severed.
        stated(T(S4, "excalibur-the-sword-that-cuts-everything"), null, "A creature that critically fails is severed");
        actions.push(...ctx.tech(3, { played: true, transform: (a) => ({ ...a, ignoresResistance: [{ types: "all" }, PHYSICAL_IMMUNE], effects: { ...(a.effects ?? {}), criticalFailure: [...(a.effects?.criticalFailure ?? []), SEVER] } }) }));
        // The Sharpest Sword severs "one limb, natural attack, or sense of your choice": sight first, then what it strikes with.
        ctx.unmodelled.push({ item: cloth.name, what: "a third severing (sight, then its best natural attack, are played)" });
        ctx.modelled.add("Sever");
        return {
            actions,
            fist: {
                traits, onCrit: [{ type: "condition", slug: "off-guard", duration: { turns: 1, phase: "start" }, feature: "The Sharpest Sword" }, { ...SEVER, feature: "The Sharpest Sword" }],
                // On a lit day the fists go through every resistance and physical immunity.
                ignoresResistance: (tier) => (tier === "none" ? [] : [{ types: "all" }, PHYSICAL_IMMUNE]),
            },
            hooks: {
                effectApplied: (fight, owner, m, target, effect) => {
                    if (effect.effect?.slug !== "saint-sever") return;
                    target.effects = target.effects.filter((e) => e.slug !== "saint-sever");
                    const n = (target.memory.severed = (target.memory.severed ?? 0) + 1);
                    const feature = effect.feature ?? "The Sharpest Sword";
                    if (n === 1) E.addCondition(target, { slug: "blinded", source: owner.id, feature });
                    // A creature left with a lesser attack: about 2 to hit and a few points of damage worse.
                    else if (n === 2) E.addEffect(target, { slug: "severed-limb", feature, modifiers: [{ domains: ["strike"], value: -2, type: "untyped" }, { domains: ["strike-damage"], value: -Math.round(2 + target.level / 2), type: "untyped" }] }, owner.id);
                },
                // Zenith: Sever — once a turn per creature, an attack on the Saint has no effect.
                enemyActionStart: (fight, owner, m, actor, action, choice) => {
                    if (m.tier !== "zenith" || !E.isUp(owner) || !isAttackOn(action, choice, owner)) return;
                    const key = `${actor.id}:${fight.round}`;
                    if ((m.fight.severed ??= new Set()).has(key)) return;
                    m.fight.severed.add(key);
                    negate(fight, owner, actor, action, choice, "Sever");
                },
            },
        };
    },
};

/* ------------------------------------------------------------------------------------------------ */
/*  ♒ Aquarius — Absolute Zero                                                                       */
/* ------------------------------------------------------------------------------------------------ */

const aquarius = {
    id: "aquarius", sign: "aquarius", name: "Aquarius — Absolute Zero", role: "offense", element: "cold",
    ref: "saint-class-features/cloths/aquarius-absolute-zero",
    techniques: [T(S1, "diamond-dust"), T(S2, "kolico"), T(S3, "freezing-shield"), T(S4, "freezing-coffin")],
    build(ctx) {
        const cloth = item(this.ref);
        const res = levelValue(cloth.system.rules.find((r) => r.key === "Resistance").value, ctx.level);
        const actions = [];
        actions.push(...ctx.tech(0));
        // Koliço: half damage on a success, as its text says.
        actions.push(...ctx.tech(1, { transform: (a) => ({ ...a, basic: true }) }));
        // Freezing Shield: a 20-foot dome (per step +5) for the minute; a hostile creature ending its turn inside takes
        // 6d8 cold (per step +1d8), basic Fortitude, slowed 1 on a failure.
        const fsRef = T(S3, "freezing-shield");
        const fsSubs = ridersOf(fsRef)[0].apply.substitutions;
        actions.push(...ctx.tech(2, {
            custom: ({ item: it, rank }) => {
                const steps = rank - it.system.level.value;
                const radius = fsSubs[0].value.base + fsSubs[0].value.perStep * steps;
                const dome = { id: "freezing-shield-tick", feature: it.name, kind: "save", dc: "class", save: "fortitude", basic: true, area: { type: "single" },
                    damage: [{ formula: E.heightened(fsSubs[1].value.base, fsSubs[1].value.perStep, steps), type: "cold" }],
                    effects: { failure: [{ type: "condition", slug: "slowed", value: 1, duration: { turns: 1, phase: "end", of: "target" } }], criticalFailure: [{ type: "condition", slug: "slowed", value: 1, duration: { turns: 1, phase: "end", of: "target" } }] } };
                return {
                    id: "freezing-shield", kind: "custom", cost: 2, traits: ["cold", "concentrate", "cosmo"],
                    allowed: (fight, actor, m) => !m.fight.dome,
                    candidates: () => [{ targets: [] }],
                    score: (fight, actor, cand, state) => {
                        const near = E.foesOf(fight, actor).filter((f) => E.distance(actor, f) <= radius + 10);
                        return near.reduce((s, f) => s + E.scoreOf(fight, actor, { action: dome, targets: [f] }, state), 0) * 2.5;
                    },
                    run: (fight, actor) => {
                        stateOf(actor).fight.dome = { radius, dome, cold: coldAt(steps), hit: new Set() };
                        shelter(fight, actor);
                    },
                };
            },
        }));
        // Inside the dome: cold resistance, +2 to AC against ranged attacks; a shot or a spell attack from outside takes −4.
        const coldAt = (steps) => stated(fsRef, 15, "cold resistance 15") + stated(fsRef, 5, "the resistance by 5") * steps;
        const domeAc = stated(fsRef, 2, "+2 circumstance bonus to AC against ranged attacks");
        const domePenalty = stated(fsRef, 4, "4 circumstance penalty");
        const within = (owner, c) => E.distance(owner, c) <= stateOf(owner).fight.dome.radius;
        const shelter = (fight, owner) => {
            const d = stateOf(owner).fight.dome;
            if (!d) return;
            for (const a of E.alliesOf(fight, owner)) {
                a.effects = a.effects.filter((e) => e.slug !== "freezing-shield");
                if (E.isUp(owner) && within(owner, a)) E.addEffect(a, { slug: "freezing-shield", feature: "Freezing Shield", resistances: { cold: d.cold } }, owner.id);
            }
        };
        const freeze = (fight, owner, m, c) => {
            const key = `${c.id}:${fight.round}`;
            if (c.side === owner.side || !E.isUp(c) || c.inside || m.fight.dome.hit.has(key)) return;
            m.fight.dome.hit.add(key);
            E.saveAction(fight, owner, { action: m.fight.dome.dome, targets: [c] });
        };
        // Freezing Coffin: a critical failure is entombed for good.
        actions.push(...ctx.tech(3, { transform: (a) => ({ ...a, effects: { ...a.effects, criticalFailure: (a.effects.criticalFailure ?? []).map((e) => (e.value === OUT.value ? ENTOMBED : e)) } }) }));
        const aurora = boonSave(A("aurora-execution"), { id: "aurora-execution", cost: 3, area: { type: "line", size: stated(A("aurora-execution"), 60, "60-foot line") }, frequency: { per: "encounter", max: 1 }, needsTier: "zenith" });
        actions.push(aurora);
        ctx.modelled.add(aurora.feature);
        const coldFeatures = new Set(["Diamond Dust", "Koliço", "Freezing Shield", "Freezing Coffin", aurora.feature]);
        const chill = { id: "freezing-coffin-boon", feature: "Freezing Coffin (boon)", kind: "save", dc: "class", save: "fortitude", basic: false, damage: [], area: { type: "single" }, effects: {} };
        const petrifyAt = stated(this.ref, 4, "slowed 4");
        const warmest = stated(this.ref, 10, "treats cold immunity as cold resistance 10");
        return {
            actions, iwr: { resistances: { cold: res } }, saveBonuses: [{ value: stated(this.ref, 1, "+1 status bonus to Will saves against emotion effects"), type: "status", vs: "emotion" }],
            hooks: {
                // On a lit day cold from the Saint ignores resistance, and immunity is resistance 10.
                onTier: (fight, owner, m, tier) => {
                    owner.effects = owner.effects.filter((e) => e.slug !== "absolute-zero");
                    if (tierRank(tier) >= 1) E.addEffect(owner, { slug: "absolute-zero", feature: "Absolute Zero", ignoresResistance: [{ types: ["cold"], immunity: warmest }] }, owner.id);
                },
                turnStart: (fight, owner) => shelter(fight, owner),
                turnEnd: (fight, owner, m, actor) => {
                    if (m.fight.dome && within(owner, actor)) freeze(fight, owner, m, actor);
                },
                moved: (fight, owner, m, actor, from) => {
                    if (!m.fight.dome || !E.isUp(owner) || actor === owner) return;
                    if (within(owner, actor) && E.distanceTo(owner, from) > m.fight.dome.radius) freeze(fight, owner, m, actor);
                },
                enemyActionStart: (fight, owner, m, actor, action, choice) => {
                    if (!m.fight.dome || !E.isUp(owner) || action.kind !== "strike" || !E.isRanged(action)) return;
                    const t = choice?.targets?.[0];
                    if (!t || t.side !== owner.side || !within(owner, t)) return;
                    E.addEffect(t, { slug: "freezing-shield-ac", feature: "Freezing Shield", modifiers: [{ domains: ["ac"], value: domeAc, type: "circumstance" }] }, owner.id);
                    if (!within(owner, actor)) E.addEffect(actor, { slug: "freezing-shield-aim", feature: "Freezing Shield", modifiers: [{ domains: ["attack"], value: -domePenalty, type: "circumstance" }] }, owner.id);
                },
                enemyActionEnd: (fight, owner, m, actor, action, choice) => {
                    actor.effects = actor.effects.filter((e) => e.slug !== "freezing-shield-aim");
                    const t = choice?.targets?.[0];
                    if (t) t.effects = t.effects.filter((e) => e.slug !== "freezing-shield-ac");
                },
                // Ascendant: cold damage from the Saint forces Fortitude or slowed 1 more, petrified (out) at slowed 4.
                damage: (fight, owner, m, actor, target, amount, feature) => {
                    if (actor !== owner || tierRank(m.tier) < 1 || target.side === owner.side || !E.isUp(target)) return;
                    const f = m.current?.feature ?? "Freezing Shield";
                    if (!coldFeatures.has(f)) return;
                    const key = `${m.current ? m.actionSeq : `r${fight.round}`}:${target.id}`;
                    if ((m.fight.chilled ??= new Set()).has(key)) return;
                    m.fight.chilled.add(key);
                    const [r] = E.saveAction(fight, owner, { action: chill, targets: [target] });
                    if (!r || r.degree > E.FAILURE) return;
                    const v = E.valueOf(target, "slowed") + 1;
                    if (v >= petrifyAt) kill(fight, owner, target, chill.feature);
                    else E.addCondition(target, { slug: "slowed", value: v, source: owner.id, feature: chill.feature });
                },
            },
        };
    },
};

/* ------------------------------------------------------------------------------------------------ */
/*  ♓ Pisces — the Roses                                                                             */
/* ------------------------------------------------------------------------------------------------ */

const pisces = {
    id: "pisces", sign: "pisces", name: "Pisces — the Roses", role: "offense", element: "poison",
    ref: "saint-class-features/cloths/pisces-the-roses",
    techniques: [T(S1, "piranha-rose"), T(S2, "royal-demon-rose"), T(S3, "crimson-fog"), T(S4, "royal-funeral")],
    build(ctx) {
        const clothRef = this.ref;
        const cloth = item(clothRef);
        const actions = [];
        // Piranha Rose: up to three creatures within 30 feet (its authored area and target count).
        const pr = flagsOf(item(T(S1, "piranha-rose")), "areaTargeting");
        actions.push(...ctx.tech(0, { transform: (a) => ({ ...a, area: { type: pr.area.type, size: pr.area.value, maxTargets: pr.maxTargets } }) }));
        // Royal Demon Rose: a 20-foot burst of petals; a creature starting its turn there saves each time.
        const rdr = item(T(S2, "royal-demon-rose"));
        const ling = flagsOf(rdr, "lingering");
        actions.push(...ctx.tech(1, {
            custom: ({ rank, item: it }) => {
                const steps = rank - it.system.level.value;
                const effects = {};
                let damage = [];
                for (const r of ling.save.riders) {
                    if (r.apply.type === "damage") damage = [{ formula: E.heightened(r.apply.formula.base, r.apply.formula.perStep, steps), type: r.apply.damageType }];
                    else if (r.apply.type === "condition") for (const o of r.outcomes) (effects[o] ??= []).push({ type: "condition", slug: r.apply.slug, value: r.apply.value ?? 1 });
                }
                const tick = { id: "royal-demon-rose-tick", feature: it.name, kind: "save", dc: "class", save: "fortitude", basic: false, damage, area: { type: "single" }, effects };
                const area = { type: "burst", size: it.system.area.value };
                return {
                    id: "royal-demon-rose", kind: "custom", cost: 2, traits: ["concentrate", "cosmo", "poison"], range: 60,
                    candidates: (fight, actor) => E.foesOf(fight, actor).filter((f) => E.distance(actor, f) <= 60).map((f) => ({ targets: E.areaTargets(fight, actor, { area }, f) })),
                    // The petals stay where they fall: about a turn and a half before a creature is out of them.
                    score: (fight, actor, cand, state) => (zonesOf(actor).some((z) => z.id === "royal-demon-rose") ? 0.5 : 1.5) * cand.targets.reduce((s, t) => s + E.scoreOf(fight, actor, { action: tick, targets: [t] }, state), 0),
                    run: () => {},
                    onDone: (fight, owner, m, point) => addZone(fight, owner, { id: "royal-demon-rose", feature: it.name, point, size: area.size, start: (f, o, c) => E.saveAction(f, o, { action: tick, targets: [c] }) }),
                };
            },
        }));
        // Crimson Fog: the petals slow the foes alone, and hide each side of their edge from the other — from the foes, since the
        // Saint and its allies see through them.
        stated(T(S3, "crimson-fog"), null, "You and your allies ignore both effects");
        actions.push(...ctx.tech(2, {
            played: true, transform: (a) => ({ ...a, onDone: (fight, owner, m, point) => {
                if (!point) return;
                const zone = { id: "crimson-fog", feature: a.name, point, size: a.area.size, difficult: true, spares: true };
                addZone(fight, owner, zone);
                for (const ally of E.alliesOf(fight, owner)) E.addEffect(ally, { slug: "crimson-fog", feature: a.name, concealed: true, except: (observer) => inZone(zone, observer) === inZone(zone, ally) }, owner.id);
            } }),
        }), ...ctx.tech(3, { played: true })); // Royal Funeral's mark tells Hit Points the policy reads anyway
        // The garden (Ascendant): at the end of a turn the Saint acted hostilely, enemies within 10 feet (15 at Zenith),
        // at most four, save or take 4d6 poison (8d6) and enfeebled 1 more, to 4.
        const aura = (tier) => item(REF.boon(tier, "pisces")).system.rules.find((r) => r.key === "Aura")?.radius ?? 10;
        const gardenDice = (tier) => (tier === "zenith" ? stated(clothRef, "8d6", "8d6[poison]") : stated(clothRef, "4d6", "4d6[poison]"));
        const capFour = stated(clothRef, 4, "Cap 4 creatures");
        const bloody = boonSave(A("bloody-rose"), { id: "bloody-rose", cost: 2, range: 60, frequency: { per: "encounter", max: 1 }, needsTier: "zenith" });
        actions.push(bloody);
        ctx.modelled.add(bloody.feature);
        const thorn = (ridersOf(clothRef).find((r) => r.event === "strike-received")?.apply?.formula) ?? "1d6";
        return {
            actions, iwr: { immunities: cloth.system.rules.filter((r) => r.key === "Immunity").map((r) => r.type) },
            hooks: {
                actionStart: (fight, owner, m, action) => {
                    if (action.technique || action.kind === "strike" || (action.traits ?? []).includes("attack")) m.fight.hostile = fight.round;
                },
                turnEnd: (fight, owner, m, actor) => {
                    if (actor === owner && tierRank(m.tier) >= 1 && m.fight.hostile === fight.round && E.isUp(owner)) {
                        const r = m.borrowed === "half" && m.tier === "ascendant" ? Math.floor(aura(m.tier) / 2) : aura(m.tier);
                        const caught = E.foesOf(fight, owner).filter((f) => E.distance(owner, f) <= r).slice(0, capFour);
                        const save = { id: "rose-garden", feature: "The Royal Demon Rose Garden", kind: "save", dc: "class", save: "fortitude", basic: false, damage: [{ formula: gardenDice(m.tier), type: "poison" }], area: { type: "single" } };
                        for (const f of caught) {
                            const [res] = E.saveAction(fight, owner, { action: save, targets: [f] });
                            if (res && res.degree <= E.FAILURE) E.addCondition(f, { slug: "enfeebled", value: Math.min(4, E.valueOf(f, "enfeebled") + 1), source: owner.id, feature: save.feature });
                        }
                    }
                },
                strike: ({ fight, owner, actor, target, action, degree }) => {
                    // Royal Demon Rose (passive): a creature hitting the Saint with a non-reach melee attack takes 1d6 poison.
                    if (target !== owner || actor.side === owner.side || degree < E.SUCCESS || (action.range ?? 0) > 0 || (action.reach ?? 5) > 5) return;
                    E.dealDamage(fight, { actor: owner, target: actor, byType: new Map([["poison", E.rollFormula(thorn, fight.rng)]]), feature: "Royal Demon Rose (thorns)" });
                },
            },
        };
    },
};

export const CLOTHS = { aries, taurus, gemini, cancer, leo, virgo, scorpio, sagittarius, capricorn, aquarius, pisces };
export { flagsOf, ridersOf, boonSave, filteredSave, negate, stepTo, OUT, kill, spendDay };
