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
import { REF, chargeStrike, fistNow, kill, levelValue, multiStrike, spendDay, stateOf, tierRank, withAfter } from "./core.mjs";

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
                : a.type === "condition" ? { type: "condition", slug: a.slug === "petrified" ? "stunned" : a.slug, value: a.slug === "petrified" ? 30 : a.value ?? 1 }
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

const isRangedOrSpell = (a) => a && ((a.kind === "strike" && ((a.range ?? 0) > 0 || (a.traits ?? []).includes("ranged"))) || a.kind === "save");
const isAttackOn = (a, choice, owner) => a && (a.kind === "strike" || (a.traits ?? []).includes("attack")) && (choice?.targets ?? []).includes(owner);

/* ------------------------------------------------------------------------------------------------ */
/*  ♈ Aries — the Wall                                                                               */
/* ------------------------------------------------------------------------------------------------ */

const aries = {
    id: "aries", sign: "aries", name: "Aries — the Wall", role: "defense", element: "force",
    ref: "saint-class-features/cloths/aries-the-wall",
    techniques: [T(S1, "crystal-wall"), T(S2, "starlight-extinction"), T(S3, "crystal-net"), T(S4, "stardust-revolution")],
    build(ctx) {
        const actions = [];
        actions.push(...ctx.tech(0, { custom: () => [] }));
        if (ctx.level >= 1) ctx.unmodelled.push({ item: "Crystal Wall", what: "a barrier that blocks line of effect: the one-dimensional model has no walls" });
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
                    if (zenith && !m.fight.exile && actor.level < owner.level) {
                        m.fight.exile = true;
                        E.saveAction(fight, owner, { action: exile, targets: [actor] });
                    }
                    negate(fight, owner, actor, action, choice, "Star Guard");
                },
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
            ctx.unmodelled.push({ item: item(stance).name, what: "the extra use a round at 15th and 19th (the engine gives one reaction)" });
        }
        actions.push(...ctx.tech(3));
        const pushRider = stated(cloth, 10, "pushed 10 feet");
        return {
            actions,
            fist: {
                onHit: (tier) => (tier === "none" ? [] : [{ type: "save", save: "fortitude", dc: "class", feature: "The Great Horn",
                    effects: { failure: [{ type: "push", feet: pushRider }, { type: "condition", slug: "prone" }], criticalFailure: [{ type: "push", feet: pushRider }, { type: "condition", slug: "prone" }] } }]),
            },
            hooks: {
                turnStart: (fight, owner, m, actor) => {
                    if (actor !== owner) return;
                    // Zenith: temporary Hit Points equal to your level at the start of each turn (the effect's TempHP).
                    if (m.tier === "zenith") owner.temp = Math.max(owner.temp, ctx.level);
                },
                beforeDamage: (fight, owner, m, actor, target, hit) => {
                    if (ctx.level < ctx.slotLevels[2] || !actor || actor.side === owner.side || target === owner || target.side !== owner.side) return;
                    if (owner.reactionUsed || !E.isUp(owner) || owner.focus < 1 || E.distance(owner, target) > 15) return;
                    if (hit.amount < Math.min(reduce, target.hp + target.temp)) return;
                    owner.reactionUsed = true;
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
        actions.push(...ctx.tech(0, { free: { needsTier: "ascendant", perRound: 1, perRoundKey: "galaxian-cosmo" } }));
        if (ctx.level >= 12) ctx.unmodelled.push({ item: "Another Dimension", what: "the extra targets at 12th and 16th" });
        actions.push(...ctx.tech(1, { custom: () => [] }));
        if (ctx.level >= ctx.slotLevels[1]) ctx.unmodelled.push({ item: "Astral Projection", what: "scouting and casting from an astral body: no fight value in the benchmark" });
        const grow = (tier) => (tier === "none" ? 0 : Number(item(REF.boon(tier, "gemini")).system.rules.find((r) => r.property === "area-size")?.value ?? 0));
        actions.push(...ctx.tech(2, { transform: (a, { tier }) => ({ ...a, area: { ...a.area, size: a.area.size + grow(tier) } }) }));
        const mavros = item(T(S4, "mavros-eruption-clast"));
        const burn = flagsOf(mavros, "lingering").damage;
        actions.push(...ctx.tech(3, {
            transform: (a, { rank }) => {
                const steps = rank - mavros.system.level.value;
                const p = { type: "persistent", formula: E.heightened(burn.formula, burn.perStep, steps), damageType: burn.type };
                const effects = { ...(a.effects ?? {}) };
                for (const o of ["success", "failure", "criticalFailure"]) effects[o] = [...(effects[o] ?? []), p];
                return { ...a, effects };
            },
        }));
        if (ctx.level >= ctx.slotLevels[3]) ctx.unmodelled.push({ item: mavros.name, what: "the burning area as persistent fire on those caught, not a place to enter" });
        ctx.modelled.add("Swap Aspect");
        const dupActions = stated(this.ref, 2, "2 actions");
        return {
            actions,
            hooks: {
                // Zenith: a duplicate each turn, two actions, Strike and Stride only, its own multiple attack penalty.
                turnEnd: (fight, owner, m, actor) => {
                    if (actor !== owner || m.tier !== "zenith" || !E.isUp(owner)) return;
                    for (let i = 0; i < dupActions; i++) {
                        const f = nearestFoe(fight, owner);
                        const fist = fistNow(owner);
                        if (!f || !fist) return;
                        if (E.distance(owner, f) > 5) continue; // the Stride: it starts adjacent to the Saint
                        E.strike(fight, owner, { action: { ...fist, feature: "Zenith: the duplicate" }, targets: [f] }, { attacksMade: i });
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
            transform: (a, { rank, item: it }) => withAfter(a, (fight, actor, choice, results) => {
                const per = heal.value + heal.perStep * (rank - it.system.level.value);
                const failed = results.filter((r) => r.degree <= E.FAILURE).length;
                if (failed) E.heal(fight, actor, actor, Math.min(ctx.level, failed * per), it.name);
            }),
        }));
        if (ctx.level >= ctx.slotLevels[1]) ctx.unmodelled.push({ item: item(kis).name, what: "a soul consumed (no raising) has no fight value" });
        // Konsō Ha: +1d8 for every creature that has died in the area (this fight, at most +5d8).
        const souls = flagsOf(item(T(S3, "sekishiki-konso-ha")), "souls");
        actions.push(...ctx.tech(2, {
            transform: (a) => {
                const withSouls = (fight, actor) => {
                    const dead = Math.min(souls.max, fight.combatants.filter((c) => c.side !== actor.side && c.dead).length);
                    return dead ? { ...a, damage: a.damage.map((d, i) => (i === 0 ? { ...d, formula: E.addDice(d.formula, `${dead}d8`) } : d)) } : a;
                };
                const base = withAfter(a, () => {});
                return { ...base, score: (fight, actor, cand, state) => E.scoreOf(fight, actor, { ...cand, action: withSouls(fight, actor) }, state), run: (fight, actor, choice) => E.saveAction(fight, actor, { action: withSouls(fight, actor), targets: choice.targets }) };
            },
        }));
        actions.push(...ctx.tech(3));
        // The Yellow Spring Opens (Ascendant): free, once a round, a creature within 30 feet at half Hit Points or fewer.
        const opens = boonSave(A("the-yellow-spring-opens"), { id: "yellow-spring-opens", cost: 0, range: 30, perRound: 1, needsTier: "ascendant" });
        opens.effects = Object.fromEntries(Object.entries(opens.effects).map(([o, l]) => [o, l.map((e) => (e.slug === "slowed" ? { ...e, duration: { turns: 1, phase: "end", of: "target" } } : e))]));
        actions.push(filteredSave(opens, halfHp));
        // The Yellow Spring Is Here (Zenith): once a day, every enemy within 30 feet at half or fewer saves or dies.
        const here = boonSave(A("the-yellow-spring-is-here"), { id: "yellow-spring-is-here", cost: 3, area: { type: "emanation", size: stated(A("the-yellow-spring-is-here"), 30, "30-foot emanation") }, frequency: { per: "day", max: 1 }, needsTier: "zenith" });
        actions.push(filteredSave({ ...here, killScore: (fight, actor, cand) => cand.targets.reduce((s, t) => s + 0.3 * (t.hp + t.temp), 0) }, halfHp));
        ctx.modelled.add(opens.feature);
        ctx.modelled.add(here.feature);
        return { actions };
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
        actions.push(...ctx.tech(1, { transform: (a) => ({ ...a, area: { type: "burst", size: 5, maxTargets: pillars } }) }));
        // Lightning Plasma: three unarmed Strikes (four at 17th) at creatures within 30 feet, the penalty frozen.
        const plasma = T(S3, "lightning-plasma");
        const n = stated(plasma, 3, "Make three unarmed Strikes") + (ctx.level >= 17 ? 1 : 0);
        actions.push(...ctx.tech(2, {
            custom: ({ item: it }) => multiStrike({ id: "lightning-plasma", feature: it.name, cost: 3, strikes: n, range: 30, counts: 3, strikeOf: (fight, actor) => fistNow(actor) }),
        }));
        // Photon Burst: the line, or the 30-foot burst within 120 feet, chosen as it is cast.
        actions.push(...ctx.tech(3, { transform: (a) => [a, { ...a, id: `${a.id}-burst`, area: { type: "burst", size: stated(T(S4, "photon-burst"), 30, "30-foot burst") }, range: 120 }] }));
        ctx.unmodelled.push({ item: "Leo — the Lightning", what: "immunity to fear: the benchmark's creatures carry none (inert)" });
        const zenithExtra = stated("saint-effects/sky-zenith-leo", 1, "two extra actions") ;
        return { actions, quick: (tier) => (tier === "none" ? { quickened: 0, extra: 0 } : { quickened: 1, extra: tier === "zenith" ? zenithExtra : 0 }) };
    },
};

/* ------------------------------------------------------------------------------------------------ */
/*  ♍ Virgo — Nearest to God                                                                         */
/* ------------------------------------------------------------------------------------------------ */

const virgo = {
    id: "virgo", sign: "virgo", name: "Virgo — Nearest to God", role: "control", element: "force",
    ref: "saint-class-features/cloths/virgo-nearest-to-god",
    techniques: [T(S1, "tenbu-horin"), T(S2, "tenporinin"), T(S3, "tenma-kofuku"), T(S4, "rikudo-rinne")],
    build(ctx) {
        const cloth = this.ref;
        const actions = [];
        actions.push(...ctx.tech(0));
        // Tenpōrin'in: allies within the emanation, +1 status to Will (+2 at 12th, +3 at 18th).
        const tp = T(S2, "tenporinin");
        const sub = ridersOf(tp).find((r) => r.apply?.type === "effect").apply.substitutions[0].value;
        const will = [...Object.entries(sub.at)].reduce((v, [l, x]) => (ctx.level >= Number(l) ? x : v), sub.base);
        actions.push(...ctx.tech(1, {
            custom: ({ item: it, rank }) => ({ id: "tenporinin", feature: it.name, kind: "buff", cost: 2, radius: it.system.area.value + (it.system.heightening.area ?? 0) * (rank - it.system.level.value),
                effect: { slug: "tenporinin", modifiers: [{ domains: ["will"], value: will, type: "status" }] } }),
        }));
        actions.push(...ctx.tech(2), ...ctx.tech(3));
        // Om (7th on, when the Sixth Sense lets a blind Virgo fight): close the eyes, a stack each turn's end, +1 status
        // per stack to Technique DCs and Strike damage; open them to pour the stacks into one Technique or Strike.
        const maxOm = (tier) => (tier === "none" ? stated(cloth, 5, "maximum of 5") : stated(cloth, 7, "increase to 7"));
        const omEffect = (owner, n) => {
            owner.effects = owner.effects.filter((e) => e.slug !== "om");
            if (n) E.addEffect(owner, { slug: "om", feature: "Om", modifiers: [{ domains: ["class-dc", "strike-damage"], value: n, type: "status" }] }, owner.id);
        };
        const perStack = stated(cloth, 2, "+2 damage dice per stack");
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
                    return E.foesOf(fight, actor).filter((f) => E.distance(actor, f) <= (inner.reach ?? inner.range ?? 5)).map((f) => ({ targets: [f], inner }));
                },
                score: (fight, actor, cand, state) => {
                    if ((cand.inner.cost ?? 1) > (state.actionsLeft ?? 3)) return 0;
                    return E.scoreOf(fight, actor, { action: cand.inner, targets: cand.targets }, state) - stateOf(actor).fight.om.stacks * 0.4 * threat(fight, actor);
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
                // Tenma Kōfuku released as the eyes open: a 60-foot emanation, its cost and Focus Point paid with it.
                const tenma = (actor) => actor.focus >= 1 && actor.spec.actions.find((a) => a.id.startsWith("tenma-kofuku") && a.resource?.focus && a.tier === stateOf(actor).tier);
                actions.push(release("om-release-tenma", tenma, (a, s) => ({ ...empower(a, s), area: { type: "emanation", size: stated(T(S3, "tenma-kofuku"), 60, "60-ft emanation") } })));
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
            fist: { onHit: (tier) => (tier === "none" ? [] : [{ type: "save", save: "will", dc: "class", feature: "Six Paths of Transmigration", effects: { failure: [{ type: "condition", slug: "blinded" }], criticalFailure: [{ type: "condition", slug: "blinded" }] } }]) },
            hooks: {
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
            transform: (a) => ({
                ...a, targetOk: (t) => needlesOf(t) >= 1,
                effects: { failure: [{ type: "condition", slug: "dazzled" }, { type: "effect", effect: { slug: "crimson-mirage" } }], criticalFailure: [{ type: "condition", slug: "dazzled" }, { type: "effect", effect: { slug: "crimson-mirage" } }] },
            }),
        }));
        // Crimson Flurry: four unarmed Strikes (five at 15th, six at 19th), each that hits a needle.
        const flurry = T(S3, "crimson-flurry");
        const fn = stated(flurry, 4, "four") + (ctx.level >= 15 ? 1 : 0) + (ctx.level >= 19 ? 1 : 0);
        actions.push(...ctx.tech(2, { custom: ({ item: it }) => multiStrike({ id: "crimson-flurry", feature: it.name, cost: 3, strikes: fn, range: 30, counts: 3, strikeOf: (fight, actor) => fistNow(actor) }) }));
        // Antares: a creature with 5 needles; paralyzed for its round played as stunned 3.
        actions.push(...ctx.tech(3, {
            transform: (a) => ({
                ...a, targetOk: (t) => needlesOf(t) >= at.enfeebled,
                effects: Object.fromEntries(Object.entries(a.effects ?? {}).map(([o, l]) => [o, l.map((e) => (e.slug === "paralyzed" ? { type: "condition", slug: "stunned", value: 3 } : e))])),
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
                const arrow = { ...a, attack: a.attack + bond };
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
                const effect = { slug: "chirons-light", feature: it.name, modifiers: [{ domains: ["attack"], value: 1, type: "status" }, { domains: ["damage"], value: Math.round(3.5 * dice), type: "untyped" }] };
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
        if (ctx.level >= ctx.slotLevels[1]) ctx.unmodelled.push({ item: item(chiron).name, what: "the extra d6 as its average, the fly Speed and the once-a-minute 10" });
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
        return { actions, speed: stated(cloth, 10, "Speed increases by 10 feet") };
    },
};

/* ------------------------------------------------------------------------------------------------ */
/*  ♑ Capricorn — Excalibur                                                                          */
/* ------------------------------------------------------------------------------------------------ */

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
                        return f ? { ...f, type: "slashing", traits: [...f.traits.filter((t) => !/^deadly-/.test(t)), stated(dx, "deadly-d12", "deadly d12")], extra: [...(f.extra ?? []), ...(steps ? [{ formula: `${steps}d8`, type: "slashing" }] : [])] } : null;
                    } });
            },
        }));
        if (ctx.level >= ctx.slotLevels[2]) ctx.unmodelled.push({ item: item(dx).name, what: "the severing on two hits (a permanent limb or sense: no engine condition)" });
        actions.push(...ctx.tech(3));
        ctx.unmodelled.push({ item: cloth.name, what: "The Sharpest Sword's severing (a permanent limb or sense: no engine condition); ignoring Hardness and resistances is inert on the benchmark" });
        ctx.modelled.add("Sever");
        return {
            actions,
            fist: { traits, onCrit: [{ type: "condition", slug: "off-guard", duration: { turns: 1, phase: "start" }, feature: "The Sharpest Sword" }] },
            hooks: {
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
                    run: (fight, actor) => (stateOf(actor).fight.dome = { radius, dome }),
                };
            },
        }));
        if (ctx.level >= ctx.slotLevels[2]) ctx.unmodelled.push({ item: "Freezing Shield", what: "allies' cold resistance and the bonus against ranged attacks; the −4 to attacks from outside" });
        actions.push(...ctx.tech(3));
        const aurora = boonSave(A("aurora-execution"), { id: "aurora-execution", cost: 3, area: { type: "line", size: stated(A("aurora-execution"), 60, "60-foot line") }, frequency: { per: "encounter", max: 1 }, needsTier: "zenith" });
        actions.push(aurora);
        ctx.modelled.add(aurora.feature);
        const coldFeatures = new Set(["Diamond Dust", "Koliço", "Freezing Shield", "Freezing Coffin", aurora.feature]);
        const chill = { id: "freezing-coffin-boon", feature: "Freezing Coffin (boon)", kind: "save", dc: "class", save: "fortitude", basic: false, damage: [], area: { type: "single" }, effects: {} };
        const petrifyAt = stated(this.ref, 4, "slowed 4");
        return {
            actions, iwr: { resistances: { cold: res } },
            hooks: {
                turnEnd: (fight, owner, m, actor) => {
                    if (!m.fight.dome || actor.side === owner.side || !E.isUp(actor) || E.distance(owner, actor) > m.fight.dome.radius) return;
                    E.saveAction(fight, owner, { action: m.fight.dome.dome, targets: [actor] });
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
                    if (v >= petrifyAt) E.addCondition(target, { slug: "stunned", value: 30, source: owner.id, feature: chill.feature });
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
                    score: (fight, actor, cand, state) => cand.targets.filter((t) => !t.memory.roses).reduce((s, t) => s + E.scoreOf(fight, actor, { action: tick, targets: [t] }, state), 0) * 2.5,
                    run: (fight, actor, choice) => { for (const t of choice.targets) t.memory.roses = { by: actor.id, tick }; },
                };
            },
        }));
        actions.push(...ctx.tech(2), ...ctx.tech(3));
        if (ctx.level >= ctx.slotLevels[2]) ctx.unmodelled.push({ item: "Crimson Fog", what: "the petals' difficult terrain and concealment" });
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
                turnStart: (fight, owner, m, actor) => {
                    // The petals: a creature starting its turn in them saves again.
                    const r = actor.memory.roses;
                    if (r && r.by === owner.id && actor.side !== owner.side && E.isUp(actor) && E.isUp(owner)) E.saveAction(fight, owner, { action: r.tick, targets: [actor] });
                },
                turnEnd: (fight, owner, m, actor) => {
                    if (actor === owner && tierRank(m.tier) >= 1 && m.fight.hostile === fight.round && E.isUp(owner)) {
                        const r = aura(m.tier);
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
