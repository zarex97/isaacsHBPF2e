/**
 * The Soul Reaper Lineage and its five Spirits (`content/soulbound-class-features/lineages/soul-reaper.json`,
 * `…/spirits/`), as kits for `sim/soulbound.mjs`.
 *
 * A Spirit kit is `{ name, key?, neverSealed?, build(ctx, cfg) → { forms, actions, art, plugins?, iwr?, speed?,
 * hpBonus?, acBonus?, formation?, flashPerRound? } }`:
 *
 * - `forms` — the spirit weapon on each rung (`sealed`, `released`, `full`, `severance`), each a form for
 *   `core.spiritStrikes`: `{ ref, steps, twoHanded, addTraits, removeTraits, reach, range, noFullStep, addFullStep, id,
 *   name, feature, onHit, onCrit, effects }`. A rung with no form takes the one below, plus Full Release's die step.
 * - `actions` — techniques (`core.techniqueActions`, read from their items) and anything else, each with `needs`.
 * - `art` — the Severing Art's item (`core.severingArt` makes its Waning variants).
 *
 * A Lineage kit is `{ id, build(ctx, cfg) → { actions, plugins?, iwr?, speed? } }`. `ctx` carries `level`, `c` (the
 * chassis), `classDC`, `attack`, `rank`, `options` (`feature:refined-release` from 9th), `feats`, and `modelled` /
 * `unmodelled`, which every kit fills: an item it plays goes in `modelled`, anything it leaves out in `unmodelled` as
 * `{ item, what }`.
 */
import { dieSteps, item, stated, weapon as weaponOf } from "../content.mjs";
import * as E from "../engine.mjs";
import { atLeast, severanceRound, severingArt, spiritStrikes, stateOf, stepFormula, techniqueActions } from "./core.mjs";

/* ------------------------------------------------------------------------------------------------ */
/*  The Lineage                                                                                      */
/* ------------------------------------------------------------------------------------------------ */

/** The free cantrip every Soul Reaper knows; the chosen kidō arrive as `ctx.kido` (`soulbound/feats.mjs`, the Kidō Slots). */
const SHO = "soulbound-kido/sho";

/**
 * How each Zanjutsu technique is played: its Strikes are the spirit weapon's (so their damage feeds Rising Pressure),
 * its extra dice its own damage heightened at the caster's rank (one step larger with Zanjutsu Mastery). What the
 * text adds beyond dice is here: two Strikes at one penalty (Sōkotsu), a Stride first and off-guard until the turn
 * ends (Hitotsume: Nadegiri), every enemy in reach (Nadegiri), stunned on a critical hit (Ikkotsu), the AC two lower
 * (Kendō). A Step, or a creature kept from Stepping, changes nothing on the one-dimensional line.
 */
const ZANJUTSU = {
    sokotsu: { strikes: 2, sameMap: true },
    "hitotsume-nadegiri": { stride: true },
    shitonegaeshi: { unmodelled: "the free Step and the target kept from Stepping (no Steps on the one-dimensional line)" },
    nadegiri: { sweep: true },
    ikkotsu: { onCrit: "stunned", unmodelled: "incapacitation on the attack roll (the engine applies it to saves only)" },
    "zanjutsu-kendo": { kendo: true, unmodelled: "the resistance-piercing choice: the benchmark's creatures resist nothing, so the AC choice is always taken" },
};

/** The Zanjutsu techniques a Soul Reaper can know, by their technique file. */
export const ZANJUTSU_TECHNIQUES = Object.keys(ZANJUTSU);

/** A technique's extra dice at the caster's rank: its own damage, heightened by its interval; a step up at 15th. */
function zanjutsuDice(ctx, it) {
    const s = it.system;
    const f = s.damage?.["0"]?.formula;
    if (!f) return null;
    const h = s.heightening;
    const steps = h?.type === "interval" ? Math.max(0, Math.floor((ctx.rank - s.level.value) / (h.interval ?? 1))) : 0;
    const grown = steps && h.damage?.["0"] ? E.heightened(f, h.damage["0"], steps) : f;
    return ctx.level >= 15 ? stepFormula(grown, stated("soulbound-class-features/zanjutsu-mastery", 1, "d6 d8")) : grown;
}

/**
 * A Zanjutsu technique as a custom action: 1 Reiatsu Point, the spirit weapon Released. With Zanjutsu: Hakuda, one
 * unarmed Strike follows as part of it (`ctx.hakuda`, the feat's own Strike rule).
 */
export function zanjutsuAction(ctx, slug) {
    const ref = `soulbound-techniques/${slug}`;
    const it = item(ref);
    const how = ZANJUTSU[slug];
    ctx.modelled.add(it.name);
    if (how.unmodelled) ctx.unmodelled.push({ item: it.name, what: how.unmodelled });
    const dice = zanjutsuDice(ctx, it);
    const extra = dice ? [{ formula: dice, type: "untyped" }] : [];
    const cost = Number(it.system.time?.value) || 2;
    const attackBonus = how.kendo ? stated(ref, 2, "AC as 2 lower") : 0;
    const onCrit = how.onCrit ? [{ type: "condition", slug: how.onCrit, value: 1 }] : [];
    const onHit = how.stride ? [{ type: "condition", slug: "off-guard", duration: { turns: 1, phase: "end" } }] : [];
    const strikesNow = (actor) => strikeNow(actor);
    const asTechnique = (s) => ({ ...s, attack: s.attack + attackBonus, extra: [...(s.extra ?? []), ...extra], feature: it.name, ...(onCrit.length ? { onCrit: [...(s.onCrit ?? []), ...onCrit] } : {}), ...(onHit.length ? { onHit: [...(s.onHit ?? []), ...onHit] } : {}) });
    const hakuda = ctx.hakuda ? { ...ctx.hakuda, feature: `${ctx.hakudaName} (${it.name})` } : null;
    const reachOf = (s) => s.reach ?? 5;
    /** The foes each Strike goes to: one creature (twice for Sōkotsu), or every enemy in reach (Nadegiri). */
    const targetsFor = (fight, actor, s, first) => {
        if (!how.sweep) return Array(how.strikes ?? 1).fill(first);
        return E.foesOf(fight, actor).filter((f) => E.distance(actor, f) <= reachOf(s))
            .sort((a, b) => E.distance(actor, a) - E.distance(actor, b)).slice(0, E.AREA_CAP.emanation(reachOf(s)));
    };
    return {
        id: slug, kind: "custom", cost, traits: ["attack", "soulbound"], feature: it.name, needs: "released", resource: { focus: 1 }, spiritWeapon: true,
        candidates: (fight, actor) => {
            const s = strikesNow(actor);
            if (!s) return [];
            const reach = reachOf(s) + (how.stride ? actor.spec.speed ?? 25 : 0);
            const foes = E.foesOf(fight, actor).filter((f) => E.distance(actor, f) <= reach);
            return how.sweep ? (foes.length ? [{ targets: [foes[0]] }] : []) : foes.map((f) => ({ targets: [f] }));
        },
        score: (fight, actor, cand, state) => {
            const s = asTechnique(strikesNow(actor));
            const list = targetsFor(fight, actor, s, cand.targets[0]);
            let v = 0;
            list.forEach((t, i) => {
                const made = state.attacksMade + (how.sameMap || how.sweep ? 0 : i);
                v += E.scoreOf(fight, actor, { action: s, targets: [t] }, { actionsLeft: state.actionsLeft, attacksMade: made });
            });
            if (hakuda) v += E.scoreOf(fight, actor, { action: hakuda, targets: [cand.targets[0]] }, { actionsLeft: state.actionsLeft, attacksMade: state.attacksMade + (how.sweep ? list.length : how.sameMap ? 1 : list.length) });
            // A Stride is worth what reaching the foe is; a second action spent is the actor's own Strike forgone.
            if (how.stride && E.distance(actor, cand.targets[0]) > reachOf(s)) v += 0.8 * Math.max(1, E.threatPerAction(fight, actor));
            return v - (cost - 1) * 0.8 * Math.max(1, E.threatPerAction(fight, actor));
        },
        run: (fight, actor, choice) => {
            const s = asTechnique(strikesNow(actor));
            const first = choice.targets[0];
            if (how.stride && E.distance(actor, first) > reachOf(s) && !E.has(actor, "immobilized") && !E.has(actor, "grabbed")) {
                E.moveToward(fight, actor, first, actor.spec.speed ?? 25, reachOf(s));
            }
            const list = targetsFor(fight, actor, s, first);
            const made = actor.attacksMade;
            list.forEach((t, i) => {
                if (!E.isUp(actor) || !E.isUp(t) || E.distance(actor, t) > reachOf(s)) return;
                E.strike(fight, actor, { action: s, targets: [t] }, { attacksMade: how.sameMap || how.sweep ? made : made + i });
            });
            actor.attacksMade = made + (how.sameMap ? 1 : list.length);
            if (hakuda && E.isUp(actor) && E.isUp(first) && E.distance(actor, first) <= (hakuda.reach ?? 5)) E.strike(fight, actor, { action: hakuda, targets: [first] });
        },
    };
}

export const lineage = {
    id: "soul-reaper",
    build(ctx, cfg) {
        ctx.modelled.add(item("soulbound-class-features/soul-reaper").name);
        ctx.modelled.add(item("soulbound-class-features/kido-adept").name);
        const actions = [];
        // Shō, the free cantrip: 1d4 + the key attribute (the item's own damage is the die; the text adds the attribute).
        actions.push(...shoActions(ctx));
        // The chosen kidō (Kidō Adept's six, and Additional Kidō's): the Kidō Slots' picks, `soulbound/feats.mjs`.
        for (const slug of ctx.kido ?? []) actions.push(...techniqueActions(ctx, `soulbound-kido/${slug}`, { tier: "kido", needs: null }));
        if ((ctx.kido ?? []).length) {
            ctx.modelled.add(item("soulbound-class-features/kido-learned-1st").name);
            ctx.modelled.add(item("soulbound-class-features/kido-learned-2nd").name);
            for (const [lvl, f] of [[5, "5th"], [9, "9th"], [13, "13th"], [17, "17th"]]) if (ctx.level >= lvl) ctx.modelled.add(item(`soulbound-class-features/kido-learned-${f}`).name);
        }
        const plugins = [];
        if (ctx.level >= 5) {
            ctx.modelled.add(item("soulbound-class-features/zanjutsu").name);
            // The free technique (the Zanjutsu Slot's pick) and any the Zanjutsu feats add.
            for (const slug of ctx.zanjutsu ?? []) actions.push(zanjutsuAction(ctx, slug));
        }
        if (ctx.level >= 15) {
            ctx.modelled.add(item("soulbound-class-features/zanjutsu-mastery").name);
            // Zanjutsu Mastery: once a round, a critical hit with the spirit weapon regains a point, past the cap.
            plugins.push({
                id: "zanjutsu-mastery",
                on: {
                    strike: ({ fight, owner, actor, action, degree }) => {
                        if (actor !== owner || !action.spiritWeapon || degree !== E.CRITICAL_SUCCESS) return;
                        const m = stateOf(owner);
                        if (m.masteryRound === fight.round || m.severed) return;
                        m.masteryRound = fight.round;
                        if (owner.focus < owner.focusMax) owner.focus += 1;
                    },
                },
            });
        }
        return { actions, plugins };
    },
};

/** Shō, the free cantrip: 1d4 + the key attribute (the item's own damage is the die; the text adds the attribute). */
export function shoActions(ctx, { id } = {}) {
    const keyMod = ctx.c.attr[ctx.key];
    return techniqueActions(ctx, SHO, {
        tier: "cantrip", needs: null, ...(id ? { id } : {}),
        transform: (a) => ({ ...a, damage: a.damage.map((d, i) => (i === 0 ? { ...d, formula: `${d.formula}+${stated(SHO, keyMod, /key attribute/i)}` } : d)) }),
    });
}

/* ------------------------------------------------------------------------------------------------ */
/*  Helpers the Spirit kits share                                                                    */
/* ------------------------------------------------------------------------------------------------ */

const flagsOf = (it, key) => Object.values(it.flags ?? {}).find((scope) => scope?.[key] !== undefined)?.[key];

/** A rule's value expression (`max(1,floor(@actor.level/2))`, `@actor.level*2`) at a level. */
function ruleValue(expr, level) {
    const src = String(expr).replace(/@actor\.level/g, String(level));
    if (!/^[\d\s+\-*/().,]*$/.test(src.replace(/\b(max|min|floor|ceil)\b/g, ""))) throw new Error(`Unreadable rule value: ${expr}`);
    return Function("max", "min", "floor", "ceil", `return (${src});`)(Math.max, Math.min, Math.floor, Math.ceil);
}

/** A predicate as a spirit weapon's alteration reads it: `item:` terms hold, the rest are options (as content.dieSteps). */
const holds = (predicate, options) => (predicate ?? []).every((p) => (typeof p === "string" ? p.startsWith("item:") || options.has(p) : true));

/** A release effect's alterations to the spirit weapon: traits added and removed, and an overridden damage type. */
function alterations(ref, options = new Set()) {
    const out = { add: [], remove: [], type: null };
    for (const r of item(ref).system.rules ?? []) {
        if (r.key !== "ItemAlteration" || r.itemType !== "weapon" || !holds(r.predicate, options)) continue;
        if (r.property === "traits" && r.mode === "add") out.add.push(r.value);
        if (r.property === "traits" && r.mode === "remove") out.remove.push(r.value);
        if (r.property === "damage-type" && r.mode === "override") out.type = r.value;
    }
    return out;
}

/** The kit models what the extractor reported as unmodelled on this item: take the entry back. */
function claim(ctx, name, pattern) {
    ctx.unmodelled = ctx.unmodelled.filter((u) => !(u.item === name && pattern.test(u.what)));
}

/** The spirit weapon's melee Strike on the rung the combatant is on now. */
const strikeNow = (actor) => actor.spec.actions.find((a) => a.kind === "strike" && a.spiritWeapon && !a.range && a.rung === stateOf(actor).rung);

/**
 * A Release Technique the extractor cannot read (a Strike technique, a save with no damage) as a custom action, with
 * the same twins `core.techniqueActions` gives a read one: paid, Unbound (13th), Perfected Technique, Severance's.
 */
function releaseTwins(ctx, base) {
    const out = [{ ...base, resource: { focus: 1 }, paidTwin: true, perfectedTwin: ctx.feats.has("perfected-technique") }];
    if (ctx.level >= 13) out.push({ ...base, id: `${base.id}-unbound`, needs: "full", unbound: true });
    if (ctx.feats.has("perfected-technique")) out.push({ ...base, id: `${base.id}-perfected`, perfected: true });
    if (ctx.feats.has("final-release")) out.push({ ...base, id: `${base.id}-severance`, needs: "severance", severanceFree: true });
    return out;
}

/** The damage type an incoming blow carries: the attacking enemy's action's, when one is under way. */
function incomingType(owner) {
    const a = stateOf(owner).enemyAction;
    return a?.type ?? (Array.isArray(a?.damage) ? a.damage[0]?.type : null) ?? null;
}

/**
 * Resistances and immunities that come and go with the ladder (a spec's `iwr` is fixed for the fight): `wardOf(owner, m)`
 * → `{ resist: { [type | "all"]: n }, immune: [types], feature }` or null, taken off the blow in `beforeDamage`. The type
 * is the attacking action's; persistent damage and Reactive Strikes, which arrive with none, meet only `all`.
 */
function wardPlugin(id, wardOf) {
    return {
        id,
        on: {
            beforeDamage: ({ fight, owner, target, hit }) => {
                if (target !== owner || hit.amount <= 0) return;
                const w = wardOf(owner, stateOf(owner));
                if (!w) return;
                const type = incomingType(owner);
                const prevented = type && (w.immune ?? []).includes(type)
                    ? hit.amount
                    : Math.min(hit.amount, Math.max(w.resist?.all ?? 0, (type && w.resist?.[type]) || 0));
                if (!prevented) return;
                hit.amount -= prevented;
                fight.telemetry.add(owner.seat, "mitigated", prevented, w.feature);
            },
        },
    };
}

const isAttack = (action) => !!action && (action.kind === "strike" || (action.traits ?? []).includes("attack"));
const isMelee = (action) => !action || (isAttack(action) && !(action.range > 0) && !(action.traits ?? []).includes("ranged"));

/* ------------------------------------------------------------------------------------------------ */
/*  The Spirits                                                                                      */
/* ------------------------------------------------------------------------------------------------ */

const ZANGETSU = {
    feature: "soulbound-class-features/zangetsu",
    shikai: "soulbound-class-features/zangetsu-shikai",
    shikaiEffect: "soulbound-effects/effect-zangetsu-shikai",
    tensa: "soulbound-class-features/tensa-zangetsu",
    tensaEffect: "soulbound-effects/effect-tensa-zangetsu",
    technique: "soulbound-techniques/getsuga-tensho",
    art: "soulbound-techniques/mugetsu",
    weapon: "soulbound-equipment/great-blade",
};

const SENBONZAKURA = {
    feature: "soulbound-class-features/senbonzakura",
    shikai: "soulbound-class-features/senbonzakura-shikai",
    shikaiEffect: "soulbound-effects/effect-senbonzakura-shikai",
    bankai: "soulbound-class-features/senbonzakura-kageyoshi",
    bankaiEffect: "soulbound-effects/effect-senbonzakura-kageyoshi",
    sustain: "soulbound-class-features/senbonzakura-kageyoshi-sustain",
    gokei: "soulbound-effects/effect-gokei",
    senkei: "soulbound-effects/effect-senkei",
    technique: "soulbound-techniques/senbonzakura",
    art: "soulbound-techniques/shukei-hakuteiken",
    // The Blade, the profile whose two-hand trait the Shikai takes away (the Great Blade has none to lose: see the report).
    weapon: "soulbound-equipment/blade",
};

const HYORINMARU = {
    feature: "soulbound-class-features/hyorinmaru",
    shikai: "soulbound-class-features/hyorinmaru-shikai",
    shikaiEffect: "soulbound-effects/effect-hyorinmaru-shikai",
    bankai: "soulbound-class-features/daiguren-hyorinmaru",
    bankaiEffect: "soulbound-effects/effect-daiguren-hyorinmaru",
    technique: "soulbound-techniques/ryusenka",
    sennen: "soulbound-techniques/sennen-hyoro",
    senbi: "soulbound-techniques/hyoryu-senbi",
    doll: "soulbound-techniques/zanhyo-ningyo",
    art: "soulbound-techniques/hyoten-hyakkaso",
    weapon: "soulbound-equipment/great-blade",
};

const RYUJIN = {
    feature: "soulbound-class-features/ryujin-jakka",
    shikai: "soulbound-class-features/ryujin-jakka-shikai",
    shikaiEffect: "soulbound-effects/effect-ryujin-jakka-shikai",
    bankai: "soulbound-class-features/zanka-no-tachi",
    bankaiEffect: "soulbound-effects/effect-zanka-no-tachi",
    sustain: "soulbound-class-features/zanka-no-tachi-sustain",
    higashi: "soulbound-effects/effect-higashi",
    nishi: "soulbound-effects/effect-nishi",
    minami: "soulbound-effects/effect-minami",
    kita: "soulbound-effects/effect-kita",
    technique: "soulbound-techniques/ennetsu-jigoku",
    tenchi: "soulbound-techniques/kita-tenchi-kaijin",
    art: "soulbound-techniques/itto-kaso",
    weapon: "soulbound-equipment/great-blade",
};

const KYOKA = {
    feature: "soulbound-class-features/kyoka-suigetsu",
    shikai: "soulbound-class-features/kanzen-saimin",
    hypnotized: "soulbound-effects/effect-hypnotized",
    bankai: "soulbound-class-features/kanzen-saimin-soten-kisshun",
    sustain: "soulbound-class-features/kanzen-saimin-sustain",
    technique: "soulbound-techniques/shikake",
    art: "soulbound-techniques/kanzen-saimin-owari",
    weapon: "soulbound-equipment/great-blade",
};

export const spirits = {
    /**
     * Zangetsu: never sealed — released as every encounter starts, at no cost. Shikai: one die step (the Great Blade's
     * d10 to d12). Getsuga Tenshō, a 30-foot line (60 with Refined Release). Tensa Zangetsu (13th) takes no die step
     * — it overrides Full Release's — and makes Getsuga one action, its line 60 feet (90 Refined). Mugetsu (20th).
     */
    zangetsu: {
        name: "Zangetsu",
        neverSealed: true,
        build(ctx, cfg) {
            for (const ref of [ZANGETSU.feature, ZANGETSU.shikai]) ctx.modelled.add(item(ref).name);
            const released = { ref: ZANGETSU.weapon, steps: dieSteps(ZANGETSU.shikaiEffect), id: "zangetsu", name: "Zangetsu" };
            const forms = { sealed: { ref: ZANGETSU.weapon, id: "zangetsu", name: "Zangetsu" }, released };
            const actions = [];
            if (ctx.level >= 13) {
                ctx.modelled.add(item(ZANGETSU.tensa).name);
                // Tensa Zangetsu: no die step of its own and none of Full Release's.
                forms.full = { ...released, name: "Tensa Zangetsu" };
                const line = (item(ZANGETSU.tensaEffect).system.rules.find((r) => r.property === "area-size" && (ctx.options.has("feature:refined-release") ? r.predicate.includes("feature:refined-release") : !r.predicate.includes("feature:refined-release")))?.value) ?? 60;
                actions.push(...techniqueActions(ctx, ZANGETSU.technique, { until: "full" }));
                actions.push(...techniqueActions(ctx, ZANGETSU.technique, {
                    id: "getsuga-tensho-tensa", needs: "full", cost: 1,
                    transform: (a) => ({ ...a, area: { ...a.area, size: line }, feature: "Getsuga Tenshō (Tensa)" }),
                }));
                ctx.unmodelled.push({ item: "Tensa Zangetsu", what: "+10 feet of Speed, two Flash Steps a round, a free Step after the first hit each round" });
            } else {
                actions.push(...techniqueActions(ctx, ZANGETSU.technique));
            }
            return { forms, actions, art: ZANGETSU.art };
        },
    },

    /**
     * Senbonzakura (the Blade profile). Shikai: reach 15 and the two-hand and twin traits gone (the Shikai effect's
     * `ItemAlteration`s), so a one-handed d8. The Release Technique, a 15-foot emanation (20 and off-guard on a critical
     * failure with Refined Release, from its alternate area and predicated rider). Kageyoshi (13th) takes Full Release's
     * die step and, at the start of each turn, puts every enemy in either emanation to the effect's own basic Reflex
     * rider (5d6 slashing); its Sustain moves the second emanation, or switches to Gokei (the second shrinks to a burst on
     * one enemy, who takes the rider's double) or Senkei (one extra Strike a round, at the current multiple attack
     * penalty, against the caged enemy). Shūkei: Hakuteiken (20th): a Strike whose damage is the Waning dice.
     */
    senbonzakura: {
        name: "Senbonzakura",
        build(ctx, cfg) {
            for (const ref of [SENBONZAKURA.feature, SENBONZAKURA.shikai]) ctx.modelled.add(item(ref).name);
            const alt = alterations(SENBONZAKURA.shikaiEffect, ctx.options);
            const reach = Number(alt.add.find((t) => /^reach-\d+$/.test(t))?.split("-")[1] ?? 5);
            const released = { ref: SENBONZAKURA.weapon, addTraits: alt.add, removeTraits: alt.remove, reach, id: "senbonzakura", name: "Senbonzakura" };
            const forms = { sealed: { ref: SENBONZAKURA.weapon, twoHanded: true, id: "senbonzakura", name: "Senbonzakura" }, released };
            const actions = [...techniqueActions(ctx, SENBONZAKURA.technique)];
            const plugins = [];
            ctx.unmodelled.push({ item: item(SENBONZAKURA.shikai).name, what: "Strikes ignore cover: the engine has no cover" });

            if (ctx.level >= 13) {
                const bankai = item(SENBONZAKURA.bankai).name;
                const sustainName = item(SENBONZAKURA.sustain).name;
                const senkeiName = item(SENBONZAKURA.senkei).name;
                for (const ref of [SENBONZAKURA.bankai, SENBONZAKURA.bankaiEffect, SENBONZAKURA.sustain, SENBONZAKURA.gokei, SENBONZAKURA.senkei]) ctx.modelled.add(item(ref).name);
                // The effect's two turn-start riders: scattered (both 20-foot emanations) and Gokei (the second a burst, doubled).
                const riders = flagsOf(item(SENBONZAKURA.bankaiEffect), "riders");
                const scattered = riders.find((r) => r.predicate?.some((p) => p?.not === "soulbound:senbonzakura:gokei"));
                const gokei = riders.find((r) => r.predicate?.includes("soulbound:senbonzakura:gokei"));
                const hurt = scattered.apply.riders[0].apply;
                const K = {
                    near: scattered.area[0].value, far: scattered.area[1].value, burst: gokei.area[1].value,
                    double: gokei.apply.riders[0].apply.multiplier ?? 2,
                    range: stated(SENBONZAKURA.bankai, 60, "within 60 feet"), move: stated(SENBONZAKURA.sustain, 30, "up to 30 feet"),
                    cage: flagsOf(item(SENBONZAKURA.senkei), "area")?.value ?? 20,
                };
                // `perStep` on the rider is inert: an effect has no cast rank to heighten from, so the module rolls 5d6 too.
                const blades = (formula) => ({
                    id: "senbonzakura-kageyoshi", feature: bankai, kind: "save", dc: "class", save: scattered.apply.statistic,
                    basic: !!scattered.apply.basic, damage: [{ formula, type: hurt.damageType }], area: { type: "single" },
                });
                const single = blades(hurt.formula);
                const doubled = blades(Array.from({ length: K.double }, () => hurt.formula).reduce((a, b) => E.addDice(a, b)));

                const around = (fight, owner, point, size) => E.foesOf(fight, owner).filter((f) => E.distanceTo(f, point) <= size)
                    .sort((a, b) => E.distanceTo(a, point) - E.distanceTo(b, point)).slice(0, E.AREA_CAP.emanation(size));
                /** Who the blades reach at a turn start under a state, and at what multiple. */
                const caught = (fight, owner, sp) => {
                    const out = new Map(E.areaTargets(fight, owner, { area: { type: "emanation", size: K.near } }, null).map((f) => [f, 1]));
                    const centre = sp.mode === "gokei" ? fight.byId.get(sp.gokei) : null;
                    const far = centre ? (E.isUp(centre) ? around(fight, owner, E.pointOf(centre), K.burst) : []) : sp.second != null ? around(fight, owner, sp.second, K.far) : [];
                    for (const f of far) out.set(f, 1);
                    // The text: "that enemy takes double the damage" — the centre alone (the rider doubles both areas; see the report).
                    if (centre && out.has(centre)) out.set(centre, K.double);
                    return out;
                };
                const worth = (fight, owner, sp) => [...caught(fight, owner, sp)].reduce((s, [f, x]) => s + E.scoreOf(fight, owner, { action: x > 1 ? doubled : single, targets: [f] }), 0);
                /** The best point for the second emanation within 60 feet of you and, once placed, 30 feet of where it stands. */
                const bestPoint = (fight, owner, from) => {
                    let best = null;
                    for (const f of E.foesOf(fight, owner)) {
                        // The foe's square, drawn back within 60 feet of you and, once placed, 30 feet of where it stood.
                        let p = E.distanceTo(owner, f) > K.range ? E.pointToward(owner, f, K.range) : E.pointOf(f);
                        if (from != null && E.distanceTo(from, p) > K.move) p = E.pointToward(from, p, K.move);
                        const v = worth(fight, owner, { mode: "scattered", second: p });
                        if (!best || v > best.v) best = { p, v };
                    }
                    return best;
                };
                plugins.push({
                    id: "senbonzakura-kageyoshi",
                    on: {
                        soulboundRung: ({ fight, owner, actor, rung }) => {
                            if (actor !== owner || rung !== "full") return;
                            Object.assign(stateOf(owner).spirit, { mode: "scattered", second: bestPoint(fight, owner, null)?.p ?? E.pointOf(owner), gokei: null, caged: null });
                        },
                        turnStart: ({ fight, owner, actor }) => {
                            if (actor !== owner || !E.isUp(owner) || !atLeast(owner, "full")) return;
                            const hit = [...caught(fight, owner, stateOf(owner).spirit)];
                            const ones = hit.filter(([, x]) => x === 1).map(([f]) => f);
                            const twos = hit.filter(([, x]) => x > 1).map(([f]) => f);
                            if (ones.length) E.saveAction(fight, owner, { action: single, targets: ones });
                            if (twos.length) E.saveAction(fight, owner, { action: doubled, targets: twos });
                        },
                    },
                });
                // Senkei's cage: the Blade's own reach (the Senkei effect takes reach 15 away), one extra Strike a round.
                const cageReach = weaponOf(SENBONZAKURA.weapon).reach ?? 5;
                const senkeiStrike = (actor) => ({ ...strikeNow(actor), reach: cageReach, feature: senkeiName });
                const freeStrike = (fight, actor, foe) => (strikeNow(actor) && foe && E.isUp(foe) ? E.scoreOf(fight, actor, { action: senkeiStrike(actor), targets: [foe] }, { attacksMade: 1, actionsLeft: 3 }) : 0);
                /** A mode's worth a round: the blades' turn-start damage, and Senkei's extra Strike. */
                const modeWorth = (fight, owner, sp) => worth(fight, owner, sp) + (sp.mode === "senkei" ? freeStrike(fight, owner, fight.byId.get(sp.caged)) : 0);
                const SUSTAIN = "kageyoshi-sustain";
                const sustainedNow = (fight, m) => m.perRound?.[SUSTAIN]?.round === fight?.round;
                const toMode = (sp, choice) => {
                    if (choice.mode === "scattered") Object.assign(sp, { mode: "scattered", second: choice.point, gokei: null, caged: null });
                    else if (choice.mode === "gokei") Object.assign(sp, { mode: "gokei", gokei: choice.targets[0].id, caged: null });
                    else Object.assign(sp, { mode: "senkei", gokei: null, caged: choice.targets[0].id });
                };
                const lone = (fight, actor) => {
                    const foes = E.foesOf(fight, actor);
                    return stateOf(actor).spirit.mode !== "senkei" && foes.length === 1 && E.distance(actor, foes[0]) <= K.cage && strikeNow(actor) ? foes[0] : null;
                };
                actions.push({
                    id: SUSTAIN, kind: "custom", cost: 1, traits: ["concentrate", "soulbound"], feature: sustainName, needs: "full", perRound: 1,
                    candidates: (fight, actor) => {
                        const sp = stateOf(actor).spirit;
                        const now = modeWorth(fight, actor, sp);
                        const out = [];
                        const gokei = sp.mode === "gokei" ? fight.byId.get(sp.gokei) : null;
                        const from = gokei ? E.pointOf(gokei) : sp.second;
                        const move = bestPoint(fight, actor, from);
                        if (move && (!E.samePoint(move.p, sp.second) || sp.mode !== "scattered")) out.push({ targets: [], mode: "scattered", point: move.p, gain: move.v - now });
                        for (const f of E.foesOf(fight, actor)) {
                            if (E.distance(actor, f) > K.range || (sp.mode === "gokei" && sp.gokei === f.id)) continue;
                            out.push({ targets: [f], mode: "gokei", gain: worth(fight, actor, { ...sp, mode: "gokei", gokei: f.id }) - now });
                        }
                        const caged = lone(fight, actor);
                        if (caged && E.distance(actor, caged) <= cageReach) out.push({ targets: [caged], mode: "senkei", gain: modeWorth(fight, actor, { ...sp, mode: "senkei", caged: caged.id }) - now });
                        return out.filter((c) => c.gain > 0);
                    },
                    // Worth about two rounds of what it changes.
                    score: (fight, actor, cand) => 2 * cand.gain,
                    run: (fight, actor, choice) => toMode(stateOf(actor).spirit, choice),
                });
                // The same Sustain into Senkei with the caged enemy out of the Blade's reach: a Stride in after it (two
                // actions, and the Stride draws Reactive Strikes), sharing the Sustain's once a round.
                actions.push({
                    id: "kageyoshi-senkei-close", kind: "custom", cost: 2, traits: ["concentrate", "soulbound"], feature: sustainName, needs: "full",
                    allowed: (fight, actor, m) => !sustainedNow(fight, m) && !E.has(actor, "immobilized") && !E.has(actor, "grabbed"),
                    candidates: (fight, actor) => {
                        const caged = lone(fight, actor);
                        if (!caged || E.distance(actor, caged) <= cageReach || E.distance(actor, caged) - cageReach > (actor.spec.speed ?? 25)) return [];
                        const sp = stateOf(actor).spirit;
                        return [{ targets: [caged], mode: "senkei", gain: modeWorth(fight, actor, { ...sp, mode: "senkei", caged: caged.id }) - modeWorth(fight, actor, sp) }];
                    },
                    score: (fight, actor, cand) => 2 * cand.gain - Math.max(1, E.threatPerAction(fight, actor)),
                    run: (fight, actor, choice) => {
                        const m = stateOf(actor);
                        m.perRound[SUSTAIN] = { round: fight.round, n: 1 };
                        toMode(m.spirit, choice);
                        E.offerReactiveStrikes(fight, actor, "move");
                        if (E.isUp(actor)) if (!E.has(actor, "grabbed") && !E.has(actor, "immobilized")) E.moveToward(fight, actor, choice.targets[0], actor.spec.speed ?? 25, cageReach);
                    },
                });
                actions.push({
                    id: "senkei-strike", kind: "custom", cost: 0, traits: ["attack", "soulbound"], feature: senkeiName, needs: "full", perRound: 1, spiritWeapon: true,
                    allowed: (fight, actor, m) => m.spirit.mode === "senkei",
                    candidates: (fight, actor) => {
                        const caged = fight.byId.get(stateOf(actor).spirit.caged);
                        return caged && E.isUp(caged) && strikeNow(actor) && E.distance(actor, caged) <= cageReach ? [{ targets: [caged] }] : [];
                    },
                    // It costs no action and the turn ends when the actions do, so it goes first, at the lowest penalty.
                    score: (fight, actor, cand, state) => 1e5 + E.scoreOf(fight, actor, { action: senkeiStrike(actor), targets: cand.targets }, state),
                    // An extra Strike at the penalty you are at: it neither costs an action nor raises the penalty.
                    run: (fight, actor, choice) => {
                        const made = actor.attacksMade;
                        E.strike(fight, actor, { action: senkeiStrike(actor), targets: choice.targets }, { attacksMade: made });
                        actor.attacksMade = made;
                    },
                });
                ctx.unmodelled.push({ item: senkeiName, what: "resistances ignored and the cage's targeting limit: the engine has no resistance bypass; Senkei is chosen only against a lone enemy, and other Strikes keep reach 15" });
                ctx.unmodelled.push({ item: item(SENBONZAKURA.gokei).name, what: "cover and concealment denied: the engine has neither" });
            }

            if (ctx.level >= 20 && ctx.feats.has("final-release")) {
                // Shūkei: Hakuteiken has no save or attack trait the extractor reads: a Strike with the severance profile's
                // attack, whose damage is the Waning dice (the item's 20d6, two fewer each round), as `core.severingArt` counts them.
                const it = item(SENBONZAKURA.art);
                ctx.modelled.add(it.name);
                const strike = spiritStrikes(ctx.c, forms, cfg).find((s) => s.rung === "severance");
                const own = Object.values(it.system.damage)[0];
                for (let round = 1; round <= 7; round++) {
                    const { rung, ...base } = strike;
                    actions.push({
                        ...base, id: `shukei-hakuteiken-r${round}`, feature: it.name, cost: Number(it.system.time.value) || 2, spiritWeapon: false,
                        damage: String(own.formula).replace(/^\s*20d6/, `${22 - 2 * round}d6`), type: own.type, extra: [], art: true, needs: "severance",
                        // A melee Strike: the Build's reach check asks with no fight.
                        allowed: (fight, actor) => !!fight && severanceRound(fight, actor) === round,
                    });
                }
                ctx.unmodelled.push({ item: it.name, what: "resistances and immunities ignored, no healing for a minute: the engine has no bypass and the benchmark's creatures neither resist nor heal" });
            }
            return { forms, actions, plugins };
        },
    },

    /**
     * Hyōrinmaru (the Great Blade). Shikai: cold damage (the effect's damage-type override). Ryūsenka, a Strike technique
     * the extractor cannot read, played as a custom Strike: +1d6 cold (+1d6 per two ranks), the item's own riders by degree
     * (a hit: Fortitude or immobilized; a critical hit: off-guard), thrown 60 feet with Refined Release. Daiguren (13th):
     * Full Release's die step, cold resistance equal to the level, three petal-flowers (one more at each turn start from
     * 17th), one a round, for Sennen Hyōrō, Hyōryū Senbi (read from their items) or Zanhyō Ningyō (a reaction taking twice
     * the level off a hit). Hyōten Hyakkasō (20th).
     */
    hyorinmaru: {
        name: "Hyōrinmaru",
        build(ctx, cfg) {
            for (const ref of [HYORINMARU.feature, HYORINMARU.shikai]) ctx.modelled.add(item(ref).name);
            const alt = alterations(HYORINMARU.shikaiEffect, ctx.options);
            const released = { ref: HYORINMARU.weapon, ...(alt.type ? { type: alt.type } : {}), id: "hyorinmaru", name: "Hyōrinmaru" };
            const forms = { sealed: { ref: HYORINMARU.weapon, id: "hyorinmaru", name: "Hyōrinmaru" }, released };
            const shikai = item(HYORINMARU.shikai).name;
            ctx.unmodelled.push({ item: shikai, what: "a critical hit's 5-foot Speed penalty: the engine reads Speed off the spec" });
            if (alt.add.length) ctx.unmodelled.push({ item: shikai, what: "Refined Release's thrown 60 on every Strike: only Ryūsenka is thrown, as its text says" });

            // Ryūsenka: the extra die heightens every second rank; the riders come from the item. Its critical-hit rider adds
            // a second 1d6 ladder because pf2e does not double the card's damage; the engine does double a Strike's extra
            // dice, which already makes the "additional 2d6" the text asks for, so that rider is dropped.
            const it = item(HYORINMARU.technique);
            ctx.modelled.add(it.name);
            const lvl = it.system.level.value;
            const h = it.system.heightening;
            const own = Object.values(it.system.damage)[0];
            const steps = Math.floor((ctx.rank - lvl) / (h?.interval ?? 1));
            const formula = stepFormula(steps > 0 ? E.heightened(own.formula, h.damage["0"], steps) : own.formula, ctx.beyondSteps);
            const read = E.ridersToEffects(flagsOf(it, "riders") ?? [], { steps: ctx.rank - lvl, options: ctx.options });
            for (const what of read.unmodelled) ctx.unmodelled.push({ item: it.name, what });
            const effects = { ...read.byDegree, criticalSuccess: (read.byDegree.criticalSuccess ?? []).filter((e) => e.type !== "damage") };
            const thrown = ctx.options.has("feature:refined-release") ? stated(HYORINMARU.technique, 60, "within 60 feet") : 0;
            const ryusenka = (actor, target) => {
                const s = strikeNow(actor);
                if (!s) return null;
                const out = { ...s, extra: [...(s.extra ?? []), { formula, type: own.type }], effects, feature: it.name };
                if (E.distance(actor, target) <= (s.reach ?? 5)) return out;
                const { reach: _, ...rest } = out;
                return { ...rest, range: thrown, traits: [...rest.traits, "thrown"] };
            };
            const actions = releaseTwins(ctx, {
                id: "ryusenka", kind: "custom", cost: Number(it.system.time.value) || 2, traits: [...it.system.traits.value, "attack"], feature: it.name,
                needs: "released", tier: "release", spiritWeapon: true,
                candidates: (fight, actor) => {
                    const s = strikeNow(actor);
                    return s ? E.foesOf(fight, actor).filter((f) => E.distance(actor, f) <= Math.max(s.reach ?? 5, thrown)).map((f) => ({ targets: [f] })) : [];
                },
                // One Strike and its riders for two actions: the second action is worth what a Strike at −5 would be.
                score: (fight, actor, cand, state) => {
                    const t = cand.targets[0];
                    return E.scoreOf(fight, actor, { action: ryusenka(actor, t), targets: [t] }, state) + 0.2 * E.threatPerAction(fight, t) - 0.6 * Math.max(1, E.threatPerAction(fight, actor));
                },
                run: (fight, actor, choice) => E.strike(fight, actor, { action: ryusenka(actor, choice.targets[0]), targets: choice.targets }),
            });
            const plugins = [];

            if (ctx.level >= 13) {
                for (const ref of [HYORINMARU.bankai, HYORINMARU.bankaiEffect]) ctx.modelled.add(item(ref).name);
                const bankai = item(HYORINMARU.bankai).name;
                forms.full = { ...released, addFullStep: true, name: "Daiguren Hyōrinmaru" };
                const petals = stated(HYORINMARU.bankai, 3, /Three four-petaled/);
                const regain = ctx.level >= 17 ? flagsOf(item(HYORINMARU.bankaiEffect), "chargeRefresh")?.regain ?? 0 : 0;
                const cold = ruleValue(item(HYORINMARU.bankaiEffect).system.rules.find((r) => r.key === "Resistance").value, ctx.level);
                const petal = (a) => ({ ...a, petal: true, allowed: (fight, actor, m) => (m.spirit.petals ?? 0) > 0 && m.spirit.petalRound !== fight?.round });
                for (const ref of [HYORINMARU.sennen, HYORINMARU.senbi]) {
                    actions.push(...techniqueActions(ctx, ref, { tier: "cantrip", needs: "full" }).map(petal));
                    claim(ctx, item(ref).name, /^chargeSpend$/);
                }
                const doll = item(HYORINMARU.doll).name;
                ctx.modelled.add(doll);
                const dollTakes = stated(HYORINMARU.doll, 2, "twice your level") * ctx.level;
                plugins.push({
                    id: "daiguren-hyorinmaru",
                    on: {
                        soulboundRung: ({ owner, actor, rung }) => {
                            if (actor === owner && rung === "full") Object.assign(stateOf(owner).spirit, { petals, petalRound: -1 });
                        },
                        turnStart: ({ owner, actor }) => {
                            const sp = stateOf(owner).spirit;
                            if (actor === owner && regain && atLeast(owner, "full")) sp.petals = Math.min(petals, (sp.petals ?? 0) + regain);
                        },
                        actionEnd: ({ fight, owner, actor, action }) => {
                            if (actor !== owner || !action.petal) return;
                            const sp = stateOf(owner).spirit;
                            sp.petals -= 1;
                            sp.petalRound = fight.round;
                        },
                        // Zanhyō Ningyō: hit by an attack, a petal and the reaction for twice the level off the blow — kept for a
                        // blow worth it, and the last petal for a desperate one.
                        beforeDamage: ({ fight, owner, actor, target, hit }) => {
                            if (target !== owner || !actor || actor.side === owner.side || owner.reactionUsed || !atLeast(owner, "full")) return;
                            const m = stateOf(owner);
                            const sp = m.spirit;
                            if (!(sp.petals > 0) || sp.petalRound === fight.round || (m.enemyAction && !isAttack(m.enemyAction))) return;
                            const desperate = owner.hp + owner.temp - hit.amount <= owner.maxHp * 0.4;
                            if (hit.amount < ctx.level || (sp.petals < 2 && !desperate)) return;
                            owner.reactionUsed = true;
                            sp.petals -= 1;
                            sp.petalRound = fight.round;
                            const prevented = Math.min(hit.amount, dollTakes);
                            hit.amount -= prevented;
                            fight.telemetry.add(owner.seat, "mitigated", prevented, doll);
                        },
                    },
                });
                plugins.push(wardPlugin("daiguren-cold", (owner) => (atLeast(owner, "full") ? { resist: { cold: cold }, feature: bankai } : null)));
                ctx.unmodelled.push({ item: bankai, what: "the fly Speed: positions are a line" });
                ctx.unmodelled.push({ item: doll, what: "taken after Reiatsu Barrier when both could answer the same blow (the core plugin runs first)" });
            }
            if (ctx.level >= 20 && ctx.feats.has("final-release")) {
                ctx.unmodelled.push({ item: item(HYORINMARU.art).name, what: "restrained's persistent cold allowing no flat check: the engine's DC 15 flat check still ends it; restrained only stops movement" });
            }
            return { forms, actions, plugins, art: HYORINMARU.art };
        },
    },

    /**
     * Ryūjin Jakka (the Great Blade). Shikai: fire damage and deadly d8 (the effect's alterations), fire resistance of half
     * the level while released (the effect's Resistance rule). Ennetsu Jigoku, read from its item. Zanka no Tachi (13th):
     * two die steps in place of Full Release's one (the effect's upgrade and its `extraDieSteps`), no fire resistance, 1d6
     * fire at each turn start to every creature within 30 feet, allies included; the Sustain picks an aspect — Nishi
     * (resistance to all of half the level, fire immunity, 4d6 fire back at a melee attacker that damages you), Minami
     * (an enemy ending its turn within 20 feet saves or is grabbed) or Kita (Tenchi Kaijin, once a round, from its item).
     * Ittō Kasō (20th), and the half of your current Hit Points it costs.
     */
    "ryujin-jakka": {
        name: "Ryūjin Jakka",
        build(ctx, cfg) {
            for (const ref of [RYUJIN.feature, RYUJIN.shikai]) ctx.modelled.add(item(ref).name);
            const shikai = item(RYUJIN.shikai).name;
            const alt = alterations(RYUJIN.shikaiEffect, ctx.options);
            const released = { ref: RYUJIN.weapon, ...(alt.type ? { type: alt.type } : {}), addTraits: alt.add, id: "ryujin-jakka", name: "Ryūjin Jakka" };
            const forms = { sealed: { ref: RYUJIN.weapon, id: "ryujin-jakka", name: "Ryūjin Jakka" }, released };
            const fireRule = item(RYUJIN.shikaiEffect).system.rules.find((r) => r.key === "Resistance");
            const fire = ruleValue(fireRule.value, ctx.level);
            const actions = [...techniqueActions(ctx, RYUJIN.technique)];
            // The Shikai's fire resistance stands while released, and goes with Zanka no Tachi.
            const plugins = [wardPlugin("ryujin-jakka-shikai", (owner, m) => (m.rung === "released" ? { resist: { [fireRule.type]: fire }, feature: shikai } : null))];

            if (ctx.level >= 13) {
                const bankai = item(RYUJIN.bankai).name;
                for (const ref of [RYUJIN.bankai, RYUJIN.bankaiEffect, RYUJIN.sustain, RYUJIN.nishi, RYUJIN.minami, RYUJIN.kita]) ctx.modelled.add(item(ref).name);
                const zanka = item(RYUJIN.bankaiEffect);
                forms.full = { ...released, steps: dieSteps(RYUJIN.bankaiEffect) + (flagsOf(zanka, "extraDieSteps") ?? 0), name: "Zanka no Tachi" };
                const heat = flagsOf(zanka, "riders").find((r) => r.event === "turn-start");
                const nishi = item(RYUJIN.nishi);
                const nishiAll = ruleValue(nishi.system.rules.find((r) => r.key === "Resistance").value, ctx.level);
                const nishiImmune = nishi.system.rules.filter((r) => r.key === "Immunity").map((r) => r.type);
                const retort = flagsOf(nishi, "riders")[0].apply;
                const minami = item(RYUJIN.minami);
                const ash = minami.system.rules.find((r) => r.key === "Aura").radius;
                const ashRider = flagsOf(minami, "riders")[0].apply;
                const ashRead = E.ridersToEffects(ashRider.riders, { options: ctx.options });
                for (const what of ashRead.unmodelled) ctx.unmodelled.push({ item: minami.name, what });
                const ashSave = { id: "minami-ash", feature: minami.name, kind: "save", dc: "class", save: ashRider.statistic, basic: false, damage: [], area: { type: "single" }, effects: ashRead.byDegree };
                const tenchi = techniqueActions(ctx, RYUJIN.tenchi, { tier: "cantrip", needs: "full" })
                    .map((a) => ({ ...a, perRound: 1, allowed: (fight, actor, m) => m.spirit.aspect === "kita" }));
                actions.push(...tenchi);

                const meleeFoe = (f) => f.spec.actions.some((a) => a.kind === "strike" && !(a.range > 0));
                const ASPECTS = {
                    nishi: (fight, actor) => E.foesOf(fight, actor).reduce((v, f) => v
                        + (meleeFoe(f) && E.distance(actor, f) <= 10 ? 2 * 0.5 * (E.averageOf(retort.formula) + nishiAll) : 0)
                        + (f.spec.actions.some((a) => nishiImmune.includes(a.type)) ? 0.5 * E.threatPerAction(fight, f) : 0), 0),
                    minami: (fight, actor) => E.foesOf(fight, actor).filter((f) => E.distance(actor, f) <= ash).reduce((v, f) => v + 0.25 * E.threatPerAction(fight, f), 0),
                    kita: (fight, actor) => {
                        const caught = tenchi.length ? E.areaTargets(fight, actor, tenchi[0], null) : [];
                        return caught.length ? Math.max(0, E.scoreOf(fight, actor, { action: tenchi[0], targets: caught }) - 1.2 * Math.max(1, E.threatPerAction(fight, actor))) : 0;
                    },
                };
                const aspectWorth = (fight, actor, a) => (ASPECTS[a] ? ASPECTS[a](fight, actor) : 0);
                actions.push({
                    id: "zanka-no-tachi-sustain", kind: "custom", cost: 1, traits: ["concentrate", "soulbound"], feature: item(RYUJIN.sustain).name, needs: "full", perRound: 1,
                    candidates: (fight, actor) => {
                        const now = aspectWorth(fight, actor, stateOf(actor).spirit.aspect);
                        return Object.keys(ASPECTS).filter((a) => a !== stateOf(actor).spirit.aspect)
                            .map((a) => ({ targets: [], aspect: a, gain: aspectWorth(fight, actor, a) - now })).filter((c) => c.gain > 0);
                    },
                    score: (fight, actor, cand) => 2 * cand.gain,
                    run: (fight, actor, choice) => {
                        stateOf(actor).spirit.aspect = choice.aspect;
                    },
                });
                plugins.push(wardPlugin("zanka-nishi", (owner, m) => (atLeast(owner, "full") && m.spirit.aspect === "nishi" ? { resist: { all: nishiAll }, immune: nishiImmune, feature: nishi.name } : null)));
                plugins.push({
                    id: "zanka-no-tachi",
                    on: {
                        // The ambient heat: every creature within 30 feet but you. An ally's burn is credited to nobody.
                        turnStart: ({ fight, owner, actor }) => {
                            if (actor !== owner || !E.isUp(owner) || !atLeast(owner, "full")) return;
                            const size = heat.area.value;
                            const byType = () => new Map([[heat.apply.damageType, E.rollFormula(heat.apply.formula, fight.rng)]]);
                            for (const f of E.areaTargets(fight, owner, { area: { type: "emanation", size } }, null)) E.dealDamage(fight, { actor: owner, target: f, byType: byType(), feature: `${bankai} (heat)` });
                            for (const a of E.alliesOf(fight, owner, false)) if (E.isUp(a) && E.distance(owner, a) <= size) E.dealDamage(fight, { actor: null, target: a, byType: byType(), feature: `${bankai} (heat)` });
                        },
                        // Nishi: a melee attacker (a Reactive Strike arrives with no action) that damages you burns.
                        damage: ({ fight, owner, actor, target, amount }) => {
                            if (target !== owner || !actor || actor.side === owner.side || !E.isUp(actor) || amount <= 0) return;
                            const m = stateOf(owner);
                            if (!atLeast(owner, "full") || m.spirit.aspect !== "nishi" || !isMelee(m.enemyAction)) return;
                            E.dealDamage(fight, { actor: owner, target: actor, byType: new Map([[retort.damageType, E.rollFormula(retort.formula, fight.rng)]]), feature: nishi.name });
                        },
                        // Minami: an enemy ending its own turn in the ash.
                        turnEnd: ({ fight, owner, actor }) => {
                            if (actor.side === owner.side || !E.isUp(actor) || !E.isUp(owner) || !atLeast(owner, "full")) return;
                            if (stateOf(owner).spirit.aspect === "minami" && E.distance(owner, actor) <= ash) E.saveAction(fight, owner, { action: ashSave, targets: [actor] });
                        },
                    },
                });
                ctx.unmodelled.push({ item: item(RYUJIN.higashi).name, what: "never chosen: the engine has no resistance bypass, and the benchmark's creatures neither resist nor heal" });
                ctx.unmodelled.push({ item: bankai, what: "the policy does not move away from allies to spare them the heat" });
            }

            if (ctx.level >= 20 && ctx.feats.has("final-release")) {
                // Built here rather than by the Build, so the self-damage rider this kit plays can be taken off the list.
                const art = item(RYUJIN.art);
                actions.push(...severingArt(ctx, RYUJIN.art));
                claim(ctx, art.name, /^rider on action-used/);
                ctx.unmodelled.push({ item: art.name, what: "the policy does not weigh the Hit Points it costs; cremation and no healing do not matter to the benchmark" });
                plugins.push({
                    id: "itto-kaso",
                    on: {
                        // After the Art resolves: half your current Hit Points, prevented by nothing.
                        actionEnd: ({ fight, owner, actor, action }) => {
                            if (actor !== owner || !action.art || action.feature !== art.name) return;
                            const loss = Math.floor(owner.hp * (flagsOf(art, "riders").find((r) => r.event === "action-used").apply.fractionOfCurrentHp ?? 0.5));
                            owner.hp -= loss;
                            fight.telemetry.add(owner.seat, "damageTaken", loss);
                        },
                    },
                });
            }
            return { forms, actions, plugins };
        },
    },

    /**
     * Kyōka Suigetsu (the Great Blade). Kanzen Saimin: as you Release, every enemy that can see saves (Will, class DC) or
     * is hypnotized for the fight: its attacks on you face a DC 5 flat check (DC 6 with Refined Release) and a DC 11 one
     * when it is not adjacent; a hit breaks it. Shikake, a no-damage save the extractor cannot read: a failure turns the
     * target's attacks on you to a fellow in its reach for a round (two on a critical failure). Sōten Kisshun (13th) takes
     * Full Release's die step, re-asks every enemy within 60 feet, immune or not, lets only a critical hit break the
     * hypnosis, and its Sustain confuses a hypnotized enemy. Owari (20th) confuses for the minute.
     *
     * The engine has no confused condition; it is played as off-guard, no reactions, attacks at a random creature in
     * reach, and a DC 11 flat check to shake it off when damaged. Damage an enemy deals a fellow because of the hypnosis
     * is moved from the enemies' seat to this one, under the feature that caused it.
     */
    "kyoka-suigetsu": {
        name: "Kyōka Suigetsu",
        build(ctx, cfg) {
            for (const ref of [KYOKA.feature, KYOKA.shikai, KYOKA.hypnotized]) ctx.modelled.add(item(ref).name);
            const forms = { sealed: { ref: KYOKA.weapon, id: "kyoka-suigetsu", name: "Kyōka Suigetsu" }, released: { ref: KYOKA.weapon, id: "kyoka-suigetsu", name: "Kyōka Suigetsu" } };
            const shikai = item(KYOKA.shikai).name;
            const refined = ctx.options.has("feature:refined-release");
            const flatDC = refined ? stated(KYOKA.shikai, 6, "DC 6") : stated(KYOKA.shikai, 5, "DC 5 flat check");
            stated(KYOKA.shikai, true, "hidden from it whenever you are not adjacent");
            const total = ctx.level >= 13;
            const HYP = "kanzen-saimin-hypnotized";
            const IMMUNE = "kanzen-saimin-immune";
            const mark = (slug, duration) => ({ type: "effect", effect: { slug, feature: shikai, ...(duration ? { duration } : {}) } });
            const hypnosis = {
                id: "kanzen-saimin", feature: shikai, kind: "save", dc: "class", save: stated(KYOKA.shikai, "will", "Will save"), basic: false, damage: [],
                area: { type: "single" }, traits: ["mental"],
                effects: { criticalFailure: [mark(HYP)], failure: [mark(HYP)], success: [mark(IMMUNE)], criticalSuccess: [mark(IMMUNE)] },
            };
            const marked = (c, owner, slug) => c.effects.some((e) => e.slug === slug && e.source === owner.id);
            const hypnotize = (fight, owner, { anew = false, within = Infinity } = {}) => {
                const targets = E.foesOf(fight, owner).filter((f) => !E.has(f, "blinded") && E.distance(owner, f) <= within && !marked(f, owner, HYP) && (anew || !marked(f, owner, IMMUNE)));
                if (targets.length) E.saveAction(fight, owner, { action: hypnosis, targets });
            };

            // Shikake: the shape from the item (read with Refined's option on, the only way the extractor returns one), the
            // marks by the riders' own durations, Refined's off-guard from its predicated rider.
            const sk = item(KYOKA.technique);
            ctx.modelled.add(sk.name);
            const { action: shape } = E.spellAction(sk, { rank: ctx.rank, dc: ctx.classDC, attack: ctx.attack, options: new Set([...ctx.options, "feature:refined-release"]) });
            const skRiders = flagsOf(sk, "riders") ?? [];
            const fromRefined = E.ridersToEffects(skRiders.filter((r) => r.apply?.type !== "effect"), { options: ctx.options }).byDegree;
            const marks = {};
            for (const r of skRiders.filter((x) => x.apply?.type === "effect")) for (const o of r.outcomes) marks[o] = r.duration?.value ?? 1;
            const SHIKAKE = "shikake";
            const skMark = (turns) => ({ type: "effect", effect: { slug: SHIKAKE, feature: sk.name, duration: { turns, phase: "end", of: "target" } } });
            const shikakeSave = {
                ...shape, id: "shikake", feature: sk.name, dc: "class", damage: [], basic: false,
                effects: Object.fromEntries(Object.entries(marks).map(([o, turns]) => [o, [skMark(turns), ...(fromRefined[o] ?? [])]])),
            };
            const refinedOnly = { ...shikakeSave, effects: fromRefined };
            // Odds weighted by rounds held: a failure 1, a critical failure 2 (a non-basic save of 1 damage reads exactly that).
            const odds = { ...shikakeSave, effects: {}, damage: [{ formula: "1", type: "untyped" }] };
            const reachOf = (c) => Math.max(5, ...c.spec.actions.filter((a) => a.kind === "strike" && !(a.range > 0)).map((a) => a.reach ?? 5));
            const fellowOf = (fight, c, owner) => E.foesOf(fight, owner).find((o) => o !== c && E.distance(c, o) <= reachOf(c)) ?? null;
            /** What a round of Shikake on `t` is worth: its attacks that would find you, turned on a fellow if one is near. */
            const turned = (fight, actor, t) => {
                const near = E.foesOf(fight, t).filter((p) => E.distance(t, p) <= reachOf(t));
                const share = near.includes(actor) ? 1 / near.length : 0.25;
                return 2 * E.threatPerAction(fight, t) * share * (fellowOf(fight, t, actor) ? 2 : 1);
            };
            const actions = releaseTwins(ctx, {
                id: "shikake", kind: "custom", cost: shape.cost, traits: shape.traits, feature: sk.name, needs: "released", tier: "release",
                candidates: (fight, actor) => E.foesOf(fight, actor).filter((f) => E.distance(actor, f) <= shape.range && !marked(f, actor, SHIKAKE)).map((f) => ({ targets: [f] })),
                score: (fight, actor, cand, state) => E.scoreOf(fight, actor, { action: odds, targets: cand.targets }, state) * turned(fight, actor, cand.targets[0])
                    + E.scoreOf(fight, actor, { action: refinedOnly, targets: cand.targets }, state),
                run: (fight, actor, choice) => E.saveAction(fight, actor, { action: shikakeSave, targets: choice.targets }),
            });
            ctx.unmodelled.push({ item: shikai, what: "the hour-long hypnosis of a critical failure and its later automatic return: one Release a fight, and every fight's enemies are new" });
            ctx.unmodelled.push({ item: shikai, what: "a Reactive Strike from a hypnotized creature skips the flat check (it arrives with no action to hang it on)" });
            ctx.unmodelled.push({ item: sk.name, what: "Refined's off-guard is against everyone, as the item's rider writes it; an attack meant for you with nobody else in reach is lost rather than chosen again" });

            const CONFUSED = "confused is no engine condition: played as off-guard, no reactions, attacks at a random creature in reach, a DC 11 flat check to shake it off when damaged";
            let soten = null;
            if (total) {
                const bankai = item(KYOKA.bankai).name;
                const sus = item(KYOKA.sustain);
                for (const ref of [KYOKA.bankai, KYOKA.sustain]) ctx.modelled.add(item(ref).name);
                soten = stated(KYOKA.bankai, 60, "within 60 feet");
                const until = { turns: 1, phase: "end", of: "target" };
                const read = E.ridersToEffects(flagsOf(sus, "riders")[0].apply.riders, { options: ctx.options });
                const confuse = (list) => (list ?? []).flatMap((e) => [{ ...e, duration: until }, { type: "condition", slug: "off-guard", value: 1, duration: until }]);
                const sustainSave = {
                    id: "kanzen-saimin-sustain", feature: sus.name, kind: "save", dc: "class", save: "will", basic: false, damage: [], area: { type: "single" },
                    effects: { failure: confuse(read.byDegree.failure), criticalFailure: confuse(read.byDegree.criticalFailure) },
                };
                const sustainOdds = { ...sustainSave, effects: {}, damage: [{ formula: "1", type: "untyped" }] };
                actions.push({
                    id: "kanzen-saimin-sustain", kind: "custom", cost: sus.system.actions?.value ?? 1, traits: sus.system.traits.value, feature: sus.name, needs: "full", perRound: 1,
                    candidates: (fight, actor) => E.foesOf(fight, actor).filter((f) => marked(f, actor, HYP) && !E.has(f, "confused")).map((f) => ({ targets: [f] })),
                    score: (fight, actor, cand, state) => E.scoreOf(fight, actor, { action: sustainSave, targets: cand.targets }, state)
                        + E.scoreOf(fight, actor, { action: sustainOdds, targets: cand.targets }, state) * E.threatPerAction(fight, cand.targets[0]),
                    run: (fight, actor, choice) => E.saveAction(fight, actor, { action: sustainSave, targets: choice.targets }),
                });
                ctx.unmodelled.push({ item: bankai, what: "\"who can see you\": every enemy sees; a hypnotized creature is not asked again" });
                ctx.unmodelled.push({ item: sus.name, what: CONFUSED });
            }
            if (ctx.level >= 20 && ctx.feats.has("final-release")) ctx.unmodelled.push({ item: item(KYOKA.art).name, what: CONFUSED });

            // Owari: confused for the minute, off-guard with it; a critical failure cannot be shaken loose by damage.
            const artOptions = {
                transform: (a) => ({
                    ...a,
                    effects: {
                        ...a.effects,
                        failure: [...(a.effects?.failure ?? []), { type: "condition", slug: "off-guard", value: 1 }],
                        criticalFailure: [...(a.effects?.criticalFailure ?? []).map((e) => (e.slug === "confused" ? { ...e, unshakeable: true } : e)), { type: "condition", slug: "off-guard", value: 1 }],
                    },
                }),
            };

            const VEIL = "kanzen-saimin-veil";
            /** What an enemy's attack on the Soulbound was expected to deal (a custom attack by its first Strike). */
            const expected = (fight, foe, action, owner) => {
                const strike = action.kind === "strike" ? action : foe.spec.actions.find((a) => a.kind === "strike");
                return strike ? E.scoreOf(fight, foe, { action: strike, targets: [owner] }, foe) : 0;
            };
            const confusedBy = (c, owner) => c.conditions.get("confused")?.source === owner.id;
            const plugins = [{
                id: "kanzen-saimin",
                on: {
                    encounterStart: ({ fight, owner }) => {
                        if (E.isUp(owner) && stateOf(owner).rung === "released") hypnotize(fight, owner);
                    },
                    soulboundRung: ({ fight, owner, actor, rung }) => {
                        if (actor !== owner) return;
                        if (rung === "released") hypnotize(fight, owner);
                        if (rung === "full" && total) hypnotize(fight, owner, { anew: true, within: soten });
                    },
                    effectApplied: ({ owner, actor, target, effect }) => {
                        if (actor !== owner || effect.type !== "condition" || effect.slug !== "confused") return;
                        target.reactionUsed = true;
                        if (effect.unshakeable) (stateOf(owner).spirit.unshakeable ??= new Set()).add(target.id);
                    },
                    turnStart: ({ owner, actor }) => {
                        if (actor.side !== owner.side && confusedBy(actor, owner)) actor.reactionUsed = true;
                    },
                    actionStart: ({ fight, owner, actor, action, choice }) => {
                        if (actor.side === owner.side || !isAttack(action) || !choice?.targets?.length) return;
                        const reach = action.range > 0 ? action.range : reachOf(actor);
                        if (confusedBy(actor, owner)) {
                            // Confused: every attack at a random creature within reach, friend or foe.
                            const pool = fight.combatants.filter((c) => c !== actor && E.isUp(c) && E.distance(actor, c) <= reach);
                            if (pool.length) choice.targets = choice.targets.map(() => fight.rng.pick(pool));
                        } else if (marked(actor, owner, SHIKAKE) && choice.targets.includes(owner)) {
                            // Shikake: the attack meant for you goes to the creature it takes for you.
                            const fellow = fellowOf(fight, actor, owner);
                            const stand = fellow ?? E.alliesOf(fight, owner, false).find((p) => E.isUp(p) && E.distance(actor, p) <= reach) ?? null;
                            // Turned on its own side, or on nobody, the blow your party would have taken is prevented.
                            if (!stand || stand === fellow) fight.telemetry.add(owner.seat, "mitigated", expected(fight, actor, action, owner), sk.name);
                            choice.targets = choice.targets.map((t) => (t === owner ? stand : t)).filter(Boolean);
                            // Aimed at nobody, a creature's own ability (Swallow Whole, a Pounce) is called off.
                            if (!choice.targets.length && action.kind === "custom") choice.countered = true;
                        }
                        if (!marked(actor, owner, HYP) || !choice.targets.includes(owner)) return;
                        const ev = expected(fight, actor, action, owner);
                        // DC 6 by a fair draw: hidden (DC 11) one time in six, concealed (DC 5) otherwise, misses exactly 25%.
                        const apart = E.distance(actor, owner) > 5;
                        const hidden = apart || (flatDC > 5 && fight.rng.die(6) === 1);
                        E.addEffect(owner, { slug: VEIL, feature: shikai, concealed: true, hidden }, owner.id);
                        stateOf(owner).spirit.veil = { actor, ev, struck: false };
                    },
                    strike: ({ owner, actor, target, degree }) => {
                        const veil = stateOf(owner).spirit.veil;
                        if (target !== owner) return;
                        if (veil?.actor === actor) veil.struck = true;
                        const breaks = total && atLeast(owner, "full") ? degree === E.CRITICAL_SUCCESS : degree >= E.SUCCESS;
                        if (breaks && marked(actor, owner, HYP)) actor.effects = actor.effects.filter((e) => !(e.slug === HYP && e.source === owner.id));
                    },
                    actionEnd: ({ fight, owner, actor }) => {
                        const sp = stateOf(owner).spirit;
                        if (sp.veil?.actor !== actor) return;
                        owner.effects = owner.effects.filter((e) => e.slug !== VEIL);
                        // The flat check turned the attack away: credit what it was expected to deal.
                        if (!sp.veil.struck && E.isUp(owner)) fight.telemetry.add(owner.seat, "mitigated", sp.veil.ev, shikai);
                        sp.veil = null;
                    },
                    damage: ({ fight, owner, actor, target, amount, effective }) => {
                        // Damage shakes a confused creature loose on a DC 11 flat check, unless Owari's critical failure holds it.
                        if (actor && target.side !== owner.side && confusedBy(target, owner) && !stateOf(owner).spirit.unshakeable?.has(target.id) && fight.rng.die(20) >= 11) {
                            target.conditions.delete("confused");
                            if (target.conditions.get("off-guard")?.source === owner.id) target.conditions.delete("off-guard");
                        }
                        if (!actor || actor === target || actor.side === owner.side || target.side !== actor.side) return;
                        // An enemy hurting its own: the hypnosis did it.
                        const cause = confusedBy(actor, owner) ? actor.conditions.get("confused").feature ?? shikai : marked(actor, owner, SHIKAKE) ? sk.name : null;
                        if (!cause) return;
                        fight.telemetry.add(actor.seat, "rawDamage", -amount);
                        fight.telemetry.add(actor.seat, "effectiveDamage", -effective);
                        fight.telemetry.add(owner.seat, "rawDamage", amount);
                        fight.telemetry.add(owner.seat, "effectiveDamage", effective, cause);
                    },
                },
            }];
            return { forms, actions, plugins, art: KYOKA.art, artOptions };
        },
    },
};
