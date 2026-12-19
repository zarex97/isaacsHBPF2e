/**
 * The Hollow Lineage and its five Spirits (`content/soulbound-class-features/lineages/hollow.json`, `…/spirits/`), as
 * kits for `sim/soulbound.mjs`. The kit contract is in `soul-reaper.mjs`'s header.
 *
 * Numbers are read from `content/`: techniques through `techniqueActions` (the engine's extractor), weapons through a
 * form's `ref`, die steps and Speed from the release effects' rules, and the Lineage's resistances, Speed and fast
 * healing by evaluating their rule elements' own formulas (`ruleValue`). A number only the text holds goes through
 * `stated`. What a kit leaves out is in `ctx.unmodelled`.
 *
 * Abstractions every kit shares:
 * - Sheathed Draw (the Default line's 1st-level feat) releases at initiative, so a released form's Speed, immunities
 *   and the like are written into the static spec rather than switched on at Release.
 * - A pair of identical weapons (Pantera's claws) is one Strike profile: the engine has no hands to spend.
 * - Flight is Speed only: the grid has no height.
 */
import { dieOverride, flatModifier, item, stated, weapon as weaponOf } from "../content.mjs";
import * as E from "../engine.mjs";
import { flankStep, slowingAura } from "../field.mjs";
import { atLeast, stateOf, techniqueActions } from "./core.mjs";

/* ------------------------------------------------------------------------------------------------ */
/*  Reading content                                                                                  */
/* ------------------------------------------------------------------------------------------------ */

const REFINED = "soulbound-class-features/refined-release";
const BLADE = "soulbound-equipment/blade";

const FNS = {
    max: Math.max, min: Math.min, floor: Math.floor, ceil: Math.ceil,
    ternary: (c, a, b) => (c ? a : b), gte: (a, b) => a >= b, gt: (a, b) => a > b, lte: (a, b) => a <= b, lt: (a, b) => a < b,
};

/** A rule element's value at a level: a number, or one of pf2e's formulas over `@actor.level` (`max(1,floor(@actor.level/2))`). */
function ruleValue(value, level) {
    if (typeof value === "number") return value;
    const src = String(value).replace(/@actor\.level/g, String(level));
    for (const id of src.match(/[A-Za-z_]+/g) ?? []) if (!(id in FNS)) throw new Error(`The Simulator cannot read the rule value "${value}"`);
    return Number(new Function(...Object.keys(FNS), `return (${src});`)(...Object.values(FNS)));
}

/** The item's first rule passing `test`; throws when there is none, so a rule that is gone fails the build. */
function ruleOf(ref, test) {
    const r = (item(ref).system.rules ?? []).find(test);
    if (!r) throw new Error(`"${item(ref).name}" no longer has the rule the Simulator reads`);
    return r;
}

/** The item's authored flags (any scope) under `key`. */
function flagOf(ref, key) {
    for (const scope of Object.values(item(ref).flags ?? {})) if (scope?.[key] !== undefined) return scope[key];
    return undefined;
}

const feetOf = (range) => Number(String(range ?? "").match(/(\d+)\s*feet/)?.[1] ?? 30);

/** Refined Release widens an area by the technique's `sb-refined-area-N` tag (its own ItemAlteration rules). */
function refinedArea(ctx, ref) {
    if (!ctx.options.has("feature:refined-release")) return null;
    const tags = item(ref).system.traits?.otherTags ?? [];
    for (const r of item(REFINED).system.rules ?? []) {
        if (r.key !== "ItemAlteration" || r.property !== "area-size") continue;
        if ((r.predicate ?? []).some((p) => typeof p === "string" && p.startsWith("item:tag:") && tags.includes(p.slice(9)))) return Number(r.value);
    }
    return null;
}

/** `techniqueActions` with Refined Release's area applied first. */
function tech(ctx, ref, opts = {}) {
    const size = refinedArea(ctx, ref);
    const own = opts.transform;
    return techniqueActions(ctx, ref, {
        ...opts,
        transform: (a) => {
            const b = size && a.area ? { ...a, area: { ...a.area, size } } : a;
            return own ? own(b) : b;
        },
    });
}

/** Drop the extractor's unmodelled notes on `name` that this kit models itself. */
function claim(ctx, name, ...whats) {
    for (let i = ctx.unmodelled.length - 1; i >= 0; i--) {
        const u = ctx.unmodelled[i];
        if (u.item === name && whats.some((w) => String(u.what).startsWith(w))) ctx.unmodelled.splice(i, 1);
    }
}

function dedupe(ctx) {
    const seen = new Set();
    for (let i = 0; i < ctx.unmodelled.length; i++) {
        const k = `${ctx.unmodelled[i].item}|${ctx.unmodelled[i].what}`;
        if (seen.has(k)) ctx.unmodelled.splice(i--, 1);
        else seen.add(k);
    }
}

/** The spirit weapon's Strike on the current rung (melee profile). */
const strikeNow = (actor) => actor.spec.actions.find((a) => a.kind === "strike" && a.spiritWeapon && !a.range && a.rung === stateOf(actor).rung);

/** The sealed profile a Hollow keeps after Severing: the Blade in two hands (Sheathed Draw releases it at initiative). */
const SEALED = { ref: BLADE, twoHanded: true, attribute: "str", id: "spirit-weapon", name: "Spirit Weapon (Blade)" };

/** A save the kit rolls itself, as an action spec the engine's saveAction takes. */
const saveSpec = (o) => ({ kind: "save", dc: "class", basic: true, ...o });

/* ------------------------------------------------------------------------------------------------ */
/*  The Lineage                                                                                      */
/* ------------------------------------------------------------------------------------------------ */

const L = {
    hollow: "soulbound-class-features/hollow",
    hierro: "soulbound-class-features/hierro-and-sonido",
    ceroBala: "soulbound-class-features/cero-and-bala",
    regen: "soulbound-class-features/regeneracion",
    segundaPiel: "soulbound-class-features/segunda-piel",
    spirit: "soulbound-class-features/spirit-hollow",
    bala: "soulbound-kido/bala",
    cero: "soulbound-kido/cero",
};

/**
 * Hollow: Hierro (resistance to physical damage, expanded to bludgeoning, piercing and slashing for the engine), Sonido
 * (Speed), Bala (the free cantrip: 1d4 + key attribute, agile by its MultipleAttackPenalty rule) and Cero (the one
 * costed kidō), Regeneración from 5th (fast healing at the start of each turn, doubled where the Spirit's form sets
 * Murciélago's roll option), Segunda Piel from 15th (Hierro against spirit damage). All values are the rules' own.
 */
/** Bala, the free cantrip: the item's die, plus the key attribute its text adds; agile by its own MultipleAttackPenalty rule. */
export function balaActions(ctx, { id = "bala" } = {}) {
    const keyMod = stated(L.bala, ctx.c.attr[ctx.key], /key attribute modifier/);
    const agile = (item(L.bala).system.rules ?? []).some((r) => r.key === "MultipleAttackPenalty" && Number(r.value) === -4);
    const out = techniqueActions(ctx, L.bala, {
        tier: "cantrip", needs: null, id,
        transform: (a) => ({
            ...a,
            traits: agile ? [...new Set([...a.traits, "agile"])] : a.traits,
            damage: a.damage.map((d, i) => (i === 0 ? { ...d, formula: `${d.formula}+${keyMod}` } : d)),
        }),
    });
    if (agile) claim(ctx, item(L.bala).name, "rule MultipleAttackPenalty");
    return out;
}

export const lineage = {
    id: "hollow",
    build(ctx, cfg) {
        for (const ref of [L.hollow, L.hierro, L.ceroBala, L.spirit]) ctx.modelled.add(item(ref).name);
        const resistances = {};
        const hierro = ruleValue(ruleOf(L.hierro, (r) => r.key === "Resistance" && r.type === "physical").value, ctx.level);
        for (const t of ["bludgeoning", "piercing", "slashing"]) resistances[t] = hierro;
        const speed = ruleValue(ruleOf(L.hierro, (r) => r.key === "FlatModifier" && r.selector === "speed").value, ctx.level);
        if (ctx.level >= 15) {
            ctx.modelled.add(item(L.segundaPiel).name);
            resistances.spirit = ruleValue(ruleOf(L.segundaPiel, (r) => r.key === "Resistance" && r.type === "spirit").value, ctx.level);
        }

        const actions = [];
        actions.push(...balaActions(ctx));
        actions.push(...techniqueActions(ctx, L.cero, { tier: "kido", needs: null, id: "cero" }));

        const plugins = [];
        if (ctx.level >= 5) {
            ctx.modelled.add(item(L.regen).name);
            const rules = item(L.regen).system.rules.filter((r) => r.key === "FastHealing").map((r) => ({ predicate: r.predicate, value: ruleValue(r.value, ctx.level) }));
            const optionsAt = ctx.hollow?.optionsAt ?? {};
            const optionsNow = (owner) => new Set(Object.entries(optionsAt).filter(([rung]) => atLeast(owner, rung)).flatMap(([, o]) => [...o]));
            // Spirit damage, or a holy or vitality effect, stops it until the end of your next turn; from Segunda Piel only spirit does.
            stated(L.regen, true, "suppressed until the end of your next turn whenever you take spirit damage");
            const stops = new Set(ctx.level >= 15 ? ["spirit"] : ["spirit", "holy", "vitality"]);
            const OFF = "regeneracion-suppressed";
            plugins.push({
                id: "regeneracion",
                on: {
                    // Fast healing at the start of the turn; turnStart is not emitted for a creature that is down (dying).
                    turnStart: ({ fight, owner, actor }) => {
                        if (actor !== owner || !E.isUp(owner) || E.has(owner, "dying") || owner.effects.some((e) => e.slug === OFF)) return;
                        const opts = optionsNow(owner);
                        const rule = rules.find((r) => E.predicateHolds(r.predicate, opts));
                        if (rule?.value > 0) E.heal(fight, owner, owner, rule.value, "Regeneración");
                    },
                    damage: ({ owner, actor, target, byType }) => {
                        if (target !== owner || ![...(byType?.keys() ?? []), ...(actor?.acting?.traits ?? [])].some((t) => stops.has(t))) return;
                        owner.effects = owner.effects.filter((e) => e.slug !== OFF);
                        E.addEffect(owner, { slug: OFF, feature: "Regeneración", expiry: { of: owner.id, phase: "end", turns: 1 } }, null);
                    },
                },
            });
        }
        dedupe(ctx);
        return { actions, plugins, iwr: { resistances }, speed };
    },
};

/* ------------------------------------------------------------------------------------------------ */
/*  The Spirits                                                                                      */
/* ------------------------------------------------------------------------------------------------ */

const PANTERA = {
    feature: "soulbound-class-features/pantera",
    resurreccion: "soulbound-class-features/pantera-resurreccion",
    segunda: "soulbound-class-features/pantera-segunda-etapa",
    effect: "soulbound-effects/effect-pantera-resurreccion",
    segundaEffect: "soulbound-effects/effect-pantera-segunda-etapa",
    claws: "soulbound-equipment/pantera-claws",
    garra: "soulbound-techniques/garra-de-la-pantera",
    art: "soulbound-techniques/desgarron",
    segundaOption: "self:effect:pantera-segunda-etapa",
};

const MURCIELAGO = {
    feature: "soulbound-class-features/murcielago",
    resurreccion: "soulbound-class-features/murcielago-resurreccion",
    segunda: "soulbound-class-features/murcielago-segunda-etapa",
    segundaEffect: "soulbound-effects/effect-murcielago-segunda-etapa",
    luz: "soulbound-equipment/luz-de-la-luna",
    oscuras: "soulbound-techniques/cero-oscuras",
    lanza: "soulbound-techniques/lanza-del-relampago",
    art: "soulbound-techniques/cero-oscuras-ceniza",
};

const ARROGANTE = {
    feature: "soulbound-class-features/arrogante",
    resurreccion: "soulbound-class-features/arrogante-resurreccion",
    absoluta: "soulbound-class-features/respira-absoluta",
    effect: "soulbound-effects/effect-arrogante-resurreccion",
    absolutaEffect: "soulbound-effects/effect-respira-absoluta",
    caida: "soulbound-equipment/gran-caida",
    respira: "soulbound-techniques/respira",
    art: "soulbound-techniques/la-hora-final",
};

const LOBOS = {
    feature: "soulbound-class-features/los-lobos",
    resurreccion: "soulbound-class-features/los-lobos-resurreccion",
    colmillo: "soulbound-class-features/colmillo",
    effect: "soulbound-effects/effect-los-lobos-resurreccion",
    colmilloEffect: "soulbound-effects/effect-colmillo",
    sustain: "soulbound-class-features/cero-metralleta-sustain",
    pistols: "soulbound-equipment/los-lobos-pistols",
    metralleta: "soulbound-techniques/cero-metralleta",
    fang: "soulbound-techniques/colmillo-fang",
    art: "soulbound-techniques/aullido",
};

const TIBURON = {
    feature: "soulbound-class-features/tiburon",
    resurreccion: "soulbound-class-features/tiburon-resurreccion",
    hirviendo: "soulbound-class-features/hirviendo",
    blade: "soulbound-equipment/tiburon-blade",
    gota: "soulbound-techniques/la-gota",
    trident: "soulbound-techniques/trident",
    boil: "soulbound-techniques/hirviendo-boil",
    art: "soulbound-techniques/ola-azul",
};

export const spirits = {
    /**
     * Pantera: the claws (1d8, agile, finesse; 1d10 Refined by the effect's override), +10 Speed, Garra de la Pantera
     * (30-foot cone). Segunda Etapa (13th) takes Full Release's die step, adds deadly d10 (the effect's trait), a free
     * claw Strike on the first critical hit each round (a plugin), and a 60-foot Garra whose critical failures bleed
     * (the technique's own rider, under the Segunda Etapa's roll option). Desgarrón at 20th.
     */
    pantera: {
        name: "Pantera",
        build(ctx, cfg) {
            for (const ref of [PANTERA.feature, PANTERA.resurreccion]) ctx.modelled.add(item(ref).name);
            const w = weaponOf(PANTERA.claws);
            const override = dieOverride(PANTERA.effect, ctx.options);
            const released = { weapon: override ? { ...w, die: `d${override}` } : w, id: "pantera-claws", name: w.name };
            const forms = { sealed: SEALED, released };
            const actions = [];
            const plugins = [];
            if (ctx.options.has("feature:refined-release")) {
                // Refined: after Garra de la Pantera, a Step as a free action, taken to a flank.
                claim(ctx, item(PANTERA.garra).name, "rider on action-used");
                stated(PANTERA.garra, true, "you may Step as a free action");
                plugins.push({
                    id: "garra-step",
                    on: {
                        actionEnd: ({ fight, owner, actor, action }) => {
                            if (actor !== owner || !String(action.id).startsWith("garra") || !E.isUp(owner)) return;
                            const near = E.foesOf(fight, owner).sort((a, b) => E.distance(owner, a) - E.distance(owner, b))[0];
                            if (!near) return;
                            if (E.distance(owner, near) > 5 && E.distance(owner, near) <= 10) E.moveToward(fight, owner, near, 5, 5);
                            else flankStep(fight, owner, near);
                        },
                    },
                });
            }
            if (ctx.level >= 13) {
                ctx.modelled.add(item(PANTERA.segunda).name);
                const deadly = ruleOf(PANTERA.segundaEffect, (r) => r.key === "ItemAlteration" && r.property === "traits" && r.mode === "add").value;
                const cone = Number(ruleOf(PANTERA.segundaEffect, (r) => r.key === "ItemAlteration" && r.property === "area-size").value);
                forms.full = { ...released, addTraits: [deadly], addFullStep: true, name: `${w.name} (Segunda Etapa)` };
                if (!JSON.stringify(item(PANTERA.garra).flags).includes(PANTERA.segundaOption)) throw new Error("Garra de la Pantera's Segunda Etapa rider has moved");
                actions.push(...tech(ctx, PANTERA.garra, { until: "full", id: "garra" }));
                actions.push(...tech({ ...ctx, options: new Set([...ctx.options, PANTERA.segundaOption]) }, PANTERA.garra, {
                    id: "garra-segunda", needs: "full",
                    transform: (a) => ({ ...a, area: { ...a.area, size: cone }, feature: "Garra de la Pantera (Segunda Etapa)" }),
                }));
                plugins.push({
                    id: "pantera-segunda-etapa",
                    on: {
                        // Once a round, a critical hit with a claw grants another claw Strike against the same target.
                        strike: ({ fight, owner, actor, target, action, degree }) => {
                            if (actor !== owner || degree !== E.CRITICAL_SUCCESS || !String(action.id).startsWith("pantera-claws") || !atLeast(owner, "full")) return;
                            const m = stateOf(owner).spirit;
                            if (m.extraClawRound === fight.round || !E.isUp(target) || !E.isUp(owner)) return;
                            m.extraClawRound = fight.round;
                            E.strike(fight, owner, { action: { ...action, feature: "Pantera — Segunda Etapa (extra claw)" }, targets: [target] });
                        },
                    },
                });
                const faster = flatModifier(PANTERA.segundaEffect, "speed");
                cfg.speeds.push((actor) => ({ more: atLeast(actor, "full") ? faster : 0 }));
            } else {
                actions.push(...tech(ctx, PANTERA.garra, { id: "garra" }));
            }
            return { forms, actions, art: PANTERA.art, plugins, speed: flatModifier(PANTERA.effect, "speed") };
        },
    },

    /**
     * Murciélago: Luz de la Luna (1d10, reach — the plain `reach` trait, 10 feet), Cero Oscuras (spell attack at 90 feet;
     * Refined: off-guard on a critical hit, and a 5-foot splash at half damage, basic Reflex, on others — a plugin that
     * rolls the splash's dice and halves them, since the extractor drops the rider's `multiplier`). Segunda Etapa (13th):
     * Full Release's die step, resistance to all but spirit damage (half level; a plugin, applied to non-physical
     * damage, as Hierro already covers physical at the same value), Regeneración doubled (the effect's roll option, read by
     * the Lineage), and Lanza del Relámpago (a custom action: the spell attack, then its 15-foot fire burst whether or not
     * it hit). Ceniza at 20th.
     */
    murcielago: {
        name: "Murciélago",
        build(ctx, cfg) {
            for (const ref of [MURCIELAGO.feature, MURCIELAGO.resurreccion]) ctx.modelled.add(item(ref).name);
            const w = weaponOf(MURCIELAGO.luz);
            const released = { ref: MURCIELAGO.luz, id: "luz-de-la-luna", name: w.name, ...(w.traits.includes("reach") ? { reach: 10 } : {}) };
            const forms = { sealed: SEALED, released };
            const actions = [];
            const plugins = [];
            ctx.unmodelled.push({ item: item(MURCIELAGO.resurreccion).name, what: "the fly Speed: the grid has no height" });

            // Cero Oscuras: the extractor's off-guard rider stays; its splash is the plugin's, so its save effect is dropped.
            const riders = flagOf(MURCIELAGO.oscuras, "riders") ?? [];
            const splashRider = ctx.options.has("feature:refined-release") ? riders.find((r) => r.apply?.type === "save" && r.area) : null;
            actions.push(...tech(ctx, MURCIELAGO.oscuras, {
                id: "cero-oscuras",
                transform: (a) => ({
                    ...a, ceroOscuras: true,
                    effects: a.effects && Object.fromEntries(Object.entries(a.effects).map(([deg, list]) => [deg, list.filter((e) => e.type !== "save")])),
                }),
            }));
            if (splashRider) {
                const inner = splashRider.apply.riders[0].apply;
                const base = item(MURCIELAGO.oscuras).system.level.value;
                const formula = E.heightened(inner.formula, inner.perStep, Math.max(0, ctx.rank - base));
                const size = splashRider.area.value;
                plugins.push({
                    id: "cero-oscuras-splash",
                    on: {
                        strike: ({ fight, owner, actor, target, action, degree }) => {
                            if (actor !== owner || !action.ceroOscuras || degree < E.SUCCESS || !splashRider.outcomes.includes(degree === E.CRITICAL_SUCCESS ? "criticalSuccess" : "success")) return;
                            const area = { type: "burst", size };
                            const others = E.areaTargets(fight, owner, { area }, target).filter((t) => t !== target);
                            if (!others.length) return;
                            const half = Math.floor(E.rollFormula(formula, fight.rng) * (inner.multiplier ?? 1));
                            const action2 = saveSpec({ id: "cero-oscuras-splash", feature: "Cero Oscuras (Refined splash)", save: splashRider.apply.statistic, basic: !!splashRider.apply.basic, damage: [{ formula: String(half), type: inner.damageType }], area });
                            E.saveAction(fight, owner, { action: action2, targets: others });
                        },
                    },
                });
            }

            if (ctx.level >= 13) {
                ctx.modelled.add(item(MURCIELAGO.segunda).name);
                // The fly Speed is the one it fights on: 20 feet more of it.
                const faster = flatModifier(MURCIELAGO.segundaEffect, "fly-speed");
                cfg.speeds.push((actor) => ({ more: atLeast(actor, "full") ? faster : 0 }));
                const effectRules = item(MURCIELAGO.segundaEffect).system.rules;
                // Regeneración's doubled rule is gated on the roll option the Segunda Etapa's effect sets.
                ctx.hollow = { optionsAt: { full: new Set(effectRules.filter((r) => r.key === "RollOption").map((r) => r.option)) } };
                const resist = ruleValue(ruleOf(MURCIELAGO.segundaEffect, (r) => r.key === "Resistance" && r.type === "all-damage").value, ctx.level);
                plugins.push({
                    id: "murcielago-segunda-etapa",
                    on: {
                        beforeDamage: ({ fight, owner, target, hit, physical }) => {
                            if (target !== owner || physical || hit.amount <= 0 || !atLeast(owner, "full")) return;
                            const prevented = Math.min(hit.amount, resist);
                            hit.amount -= prevented;
                            fight.telemetry.add(owner.seat, "mitigated", prevented, "Murciélago — Segunda Etapa");
                        },
                    },
                });
                actions.push(lanzaAction(ctx));
            }
            return { forms, actions, art: MURCIELAGO.art, plugins };
        },
    },

    /**
     * Arrogante: Gran Caída (1d12, two-handed, forceful — the forceful bonus a plugin, as the monk's), immune to poison;
     * Respira (15-foot emanation, 20 Refined by its alternate area; enfeebled and clumsy by its riders), whose lingering
     * 1d6 (heightened every other rank) hits an enemy that ends its turn in the miasma before your next turn (a plugin).
     * Respira Absoluta (13th): an always-on 20-foot aura — an enemy ending its turn in it saves against 3d6 void and is
     * enfeebled on a failure — and a DC 5 flat check on a Strike aimed at you from inside it, until that creature passes
     * one (the effect's riders, played by a plugin). Respira itself stays usable (its unbound twin is free). La Hora Final.
     */
    arrogante: {
        name: "Arrogante",
        build(ctx) {
            for (const ref of [ARROGANTE.feature, ARROGANTE.resurreccion]) ctx.modelled.add(item(ref).name);
            const forms = { sealed: SEALED, released: { ref: ARROGANTE.caida, id: "gran-caida", name: item(ARROGANTE.caida).name } };
            const immunities = item(ARROGANTE.effect).system.rules.filter((r) => r.key === "Immunity").map((r) => r.type);
            // Sweep and forceful are the engine's (weapon-traits); doomed never passes 1.
            const doomCap = stated(ARROGANTE.resurreccion, 1, "never increases past 1");
            const plugins = E.weaponTraits ? [] : [forcefulPlugin(ctx)];
            // Its miasma lingers as the item's own `lingering` says (core's lingersOf): on entering it, and at a turn's end in it.
            const actions = tech(ctx, ARROGANTE.respira, { id: "respira" });
            claim(ctx, item(ARROGANTE.respira).name, "rule Note", "rider effect");
            plugins.push({
                id: "arrogante-doomed",
                on: {
                    effectApplied: ({ owner, target, effect }) => {
                        const doomed = target === owner && effect.slug === "doomed" ? owner.conditions.get("doomed") : null;
                        if (doomed?.value > doomCap) doomed.value = doomCap;
                    },
                },
            });

            if (ctx.level >= 13) {
                ctx.modelled.add(item(ARROGANTE.absoluta).name);
                plugins.push(respiraAbsolutaPlugin(ctx));
            }
            return { forms, actions, art: ARROGANTE.art, plugins, iwr: { immunities } };
        },
    },

    /**
     * Los Lobos: two pistols (one profile: 1d6, agile, range 60), Dexterity key, at the back; +5 Speed. Cero Metralleta as
     * a 60-foot cone or a 120-foot line (its `areaTargetingShapes`). Refined: the Sustain — as the content automates it,
     * a 1-action Sustain the round after a Cero Metralleta, then the Cero again at no Reiatsu Point (3 actions in all).
     * Colmillo (13th): 8 wolves, one regained each turn; Fang (1 action, 1 RP) spends one wolf per 10-foot burst, placed
     * so no creature is in two. Aullido at 20th spends every wolf; its prone and stunned need five or more.
     */
    "los-lobos": {
        name: "Los Lobos",
        key: "dex",
        build(ctx, cfg) {
            for (const ref of [LOBOS.feature, LOBOS.resurreccion]) ctx.modelled.add(item(ref).name);
            const w = weaponOf(LOBOS.pistols);
            // No sealed Strike: a melee profile would draw the policy into melee; after the Art it fights with Bala.
            const forms = { released: { ref: LOBOS.pistols, id: "los-lobos-pistols", name: w.name } };
            // Flash Step closes to the pistols' first range increment, not to melee.
            cfg.reachOf = () => w.range;
            const actions = [];
            const plugins = [];

            const shapes = flagOf(LOBOS.metralleta, "areaTargetingShapes") ?? [];
            const line = shapes.find((s) => s.type === "line");
            const cone = tech(ctx, LOBOS.metralleta, { id: "cero-metralleta", transform: (a) => ({ ...a, metralleta: true }) });
            const lineActs = line ? tech(ctx, LOBOS.metralleta, {
                id: "cero-metralleta-line",
                transform: (a) => ({ ...a, metralleta: true, area: { type: "line", size: line.value }, feature: "Cero Metralleta (line)" }),
            }) : [];
            actions.push(...cone, ...lineActs);
            if (ctx.options.has("feature:refined-release")) {
                const sustain = item(LOBOS.sustain);
                ctx.modelled.add(sustain.name);
                const sustainCost = Number(sustain.system.actions?.value ?? 1);
                const perRound = sustain.system.frequency?.per === "round" ? sustain.system.frequency.max : 1;
                for (const paid of [cone[0], lineActs[0]].filter(Boolean)) {
                    actions.push({
                        ...paid, id: `${paid.id}-sustained`, cost: sustainCost + paid.cost, resource: undefined, paidTwin: false, perfectedTwin: false,
                        perRound, feature: `${paid.feature} (Sustained)`,
                        allowed: (fight, actor, m) => m.spirit.metralletaRound === fight.round - 1,
                    });
                }
            }
            plugins.push({
                id: "cero-metralleta-sustain",
                on: { actionEnd: ({ fight, owner, actor, action }) => { if (actor === owner && action.metralleta) stateOf(owner).spirit.metralletaRound = fight.round; } },
            });

            if (ctx.level >= 13) {
                ctx.modelled.add(item(LOBOS.colmillo).name);
                actions.push(fangAction(ctx));
                plugins.push(wolvesPlugin());
            }
            return { forms, actions, art: LOBOS.art, artOptions: { transform: aullidoTransform(ctx) }, plugins, speed: flatModifier(LOBOS.effect, "speed"), formation: "back" };
        },
    },

    /**
     * Tiburón: the hollow-edged blade (1d12, two-handed). La Gota (30-foot cone, 40 Refined by its area tag; pushed 10 on a
     * failure, prone on a Refined critical failure — its riders). Hirviendo (13th): Full Release's die step, La Gota as a
     * 60-foot line too (its shape), Trident (three ranged Strikes with the blade at one multiple attack penalty, once a
     * round, 1 RP), Hirviendo — Boil (a free action once a round, 2d6 fire to enemies within 20 feet, 1 RP), and a 5-foot
     * push on the first hit each round — taken only with the turn's last action, when it costs the target a Stride
     * rather than the Tiburón its next Strike. Ola Azul at 20th.
     */
    tiburon: {
        name: "Tiburón",
        build(ctx) {
            for (const ref of [TIBURON.feature, TIBURON.resurreccion]) ctx.modelled.add(item(ref).name);
            const forms = { sealed: SEALED, released: { ref: TIBURON.blade, id: "tiburon-blade", name: item(TIBURON.blade).name } };
            ctx.unmodelled.push({ item: item(TIBURON.resurreccion).name, what: "the swim Speed and water breathing: no fight is under water" });
            const actions = [...tech(ctx, TIBURON.gota, { id: "la-gota" })];
            const plugins = [];
            if (ctx.level >= 13) {
                ctx.modelled.add(item(TIBURON.hirviendo).name);
                const tide = stated(TIBURON.hirviendo, 20, "20-foot emanation");
                stated(TIBURON.hirviendo, true, "difficult terrain for enemies");
                const lineShape = (flagOf(TIBURON.gota, "areaTargetingShapes") ?? []).find((s) => s.type === "line");
                if (lineShape) {
                    actions.push(...tech(ctx, TIBURON.gota, {
                        id: "la-gota-line", needs: "full",
                        transform: (a) => ({ ...a, area: { type: "line", size: lineShape.value }, feature: "La Gota (Hirviendo line)" }),
                    }));
                }
                actions.push(tridentAction(ctx), boilAction(ctx));
                const push = stated(TIBURON.hirviendo, 5, "push the target 5 feet");
                plugins.push({
                    id: "hirviendo-push",
                    on: {
                        encounterStart: ({ fight, owner }) => { if (E.addObstacle) slowingAura(fight, owner, "hirviendo", tide, () => atLeast(owner, "full")); },
                        strike: ({ fight, owner, actor, target, action, degree }) => {
                            if (actor !== owner || !action.spiritWeapon || degree < E.SUCCESS || !atLeast(owner, "full") || owner.actionsLeft > 0 || !E.isUp(target)) return;
                            const m = stateOf(owner).spirit;
                            if (m.pushRound === fight.round) return;
                            m.pushRound = fight.round;
                            E.applyEffects(fight, owner, target, [{ type: "push", feet: push }], "Hirviendo (push)");
                        },
                    },
                });
            }
            return { forms, actions, art: TIBURON.art, plugins };
        },
    },
};

/* ------------------------------------------------------------------------------------------------ */
/*  Custom actions and plugins                                                                       */
/* ------------------------------------------------------------------------------------------------ */

/** Forceful (monk.mjs's reading): +1 circumstance damage per weapon die on the second melee Strike of a turn, +2 after. */
function forcefulPlugin(ctx) {
    const dice = E.runes.strikingDice(ctx.level);
    return {
        id: "forceful",
        on: {
            strike: ({ owner, actor, action }) => {
                if (actor !== owner || !(action.traits ?? []).includes("forceful")) return;
                const per = Math.min(2, owner.attacksMade);
                if (per > 0) E.addEffect(owner, { slug: "forceful", feature: "Gran Caída (forceful)", modifiers: [{ domains: ["melee-damage"], value: per * dice, type: "circumstance" }] }, null);
            },
            turnEnd: ({ owner, actor }) => {
                if (actor === owner) owner.effects = owner.effects.filter((e) => e.slug !== "forceful");
            },
        },
    };
}

/** Lanza del Relámpago: 2 actions, 1 RP, once a round; the spell attack, then the burst at that point whether or not it hit. */
function lanzaAction(ctx) {
    const it = item(MURCIELAGO.lanza);
    const [paid] = techniqueActions(ctx, MURCIELAGO.lanza, { tier: "full-release", needs: "full", id: "lanza-del-relampago" });
    claim(ctx, it.name, "rider save on every outcome");
    const rider = flagOf(MURCIELAGO.lanza, "riders").find((r) => r.apply?.type === "save");
    const inner = rider.apply.riders[0].apply;
    const area = { type: "burst", size: rider.area.value };
    const burst = saveSpec({
        id: "lanza-del-relampago-burst", feature: "Lanza del Relámpago (burst)", save: rider.apply.statistic, basic: !!rider.apply.basic, area,
        damage: [{ formula: E.heightened(inner.formula, inner.perStep, Math.max(0, ctx.rank - it.system.level.value)), type: inner.damageType }],
    });
    const strikeSpec = { ...paid, id: "lanza-del-relampago-strike", resource: undefined };
    const perRound = it.system.frequency?.per === "round" ? it.system.frequency.max : 1;
    const caught = (fight, actor, target) => E.areaTargets(fight, actor, { area }, target);
    return {
        ...paid, kind: "custom", perRound,
        candidates: (fight, actor) => E.foesOf(fight, actor).filter((f) => E.distance(actor, f) <= paid.range).map((f) => ({ targets: [f] })),
        score: (fight, actor, cand, state) => E.scoreOf(fight, actor, { action: strikeSpec, targets: cand.targets }, state)
            + E.scoreOf(fight, actor, { action: burst, targets: caught(fight, actor, cand.targets[0]) }, state),
        run: (fight, actor, choice) => {
            const target = choice.targets[0];
            E.strike(fight, actor, { action: strikeSpec, targets: [target] });
            const targets = caught(fight, actor, target);
            if (targets.length && E.isUp(actor)) E.saveAction(fight, actor, { action: burst, targets });
        },
    };
}

/**
 * Respira Absoluta's two riders: the aura tick (an enemy ending its own turn within the radius saves, as the effect's
 * nested riders say) and the decay (a Strike at the Arrogante from inside the radius faces a DC 5 flat check — a
 * concealment effect put on for that one action — until the attacker has passed one).
 */
function respiraAbsolutaPlugin(ctx) {
    const radius = ruleOf(ARROGANTE.absolutaEffect, (r) => r.key === "Aura").radius;
    const riders = flagOf(ARROGANTE.absolutaEffect, "riders");
    const tick = riders.find((r) => r.event === "aura-tick").apply;
    const nested = E.ridersToEffects(tick.riders, { steps: 0, nestedSave: true });
    const aura = saveSpec({ id: "respira-absoluta", feature: "Respira Absoluta", save: tick.statistic, basic: !!tick.basic, damage: nested.damage, effects: nested.byDegree });
    const flat = riders.find((r) => r.apply?.type === "flat-check").apply.dc;
    if (flat !== 5) throw new Error("Respira Absoluta's flat check is no longer DC 5, which the engine's concealment stands in for");
    const SLUG = "respira-absoluta-decay";
    return {
        id: "respira-absoluta",
        on: {
            turnEnd: ({ fight, owner, actor }) => {
                const m = stateOf(owner).spirit;
                // A disrupted action never reaches actionEnd: the decay is lifted at its turn's end at the latest.
                if (m.decayFrom === actor.id) {
                    m.decayFrom = null;
                    owner.effects = owner.effects.filter((e) => e.slug !== SLUG);
                }
                if (actor.side === owner.side || !E.isUp(actor) || !E.isUp(owner) || !atLeast(owner, "full") || E.distance(owner, actor) > radius) return;
                E.saveAction(fight, owner, { action: aura, targets: [actor] });
            },
            actionStart: ({ fight, owner, actor, action, choice }) => {
                const attack = action.kind === "strike" || action.spell || (action.traits ?? []).includes("attack");
                if (actor.side === owner.side || !attack || !atLeast(owner, "full") || !choice?.targets?.includes(owner)) return;
                const m = stateOf(owner).spirit;
                m.decayImmune ??= new Set();
                if (m.decayImmune.has(actor.id) || E.distance(owner, actor) > radius) return;
                if (action.kind !== "strike") {
                    // A spell, or an attack of its own kind: the flat check is rolled here, and a failure ages it to nothing before it lands.
                    if (fight.rng.die(20) >= flat) return void m.decayImmune.add(actor.id);
                    fight.telemetry.add(owner.seat, "mitigated", Math.max(0, E.threatPerAction(fight, actor)), "Respira Absoluta");
                    choice.targets = choice.targets.filter((t) => t !== owner);
                    if (!choice.targets.length) choice.countered = true;
                    return;
                }
                E.addEffect(owner, { slug: SLUG, concealed: true, feature: "Respira Absoluta" }, owner.id);
                m.decayFrom = actor.id;
            },
            // The strike event fires only when the flat check passed: that creature is immune for the minute.
            strike: ({ owner, actor, target }) => {
                const m = stateOf(owner).spirit;
                if (target === owner && m.decayFrom === actor.id) m.decayImmune.add(actor.id);
            },
            actionEnd: ({ fight, owner, actor, action }) => {
                const m = stateOf(owner).spirit;
                if (m.decayFrom !== actor.id) return;
                // No strike event: the decay turned the blow away, and is credited with what it was expected to deal.
                if (!m.decayImmune.has(actor.id) && E.isUp(owner)) fight.telemetry.add(owner.seat, "mitigated", Math.max(0, E.scoreOf(fight, actor, { action, targets: [owner] }, actor)), "Respira Absoluta");
                m.decayFrom = null;
                owner.effects = owner.effects.filter((e) => e.slug !== SLUG);
            },
        },
    };
}

/** Colmillo's wolves: eight as the Full Release (or Severance) begins, one regained each turn, none once Aullido is spent. */
function wolvesPlugin() {
    const max = stated(LOBOS.colmillo, 8, /Eight spirit wolves/);
    const regain = flagOf(LOBOS.colmilloEffect, "chargeRefresh")?.regain ?? 1;
    return {
        id: "colmillo-wolves",
        on: {
            soulboundRung: ({ owner, actor, rung }) => {
                if (actor === owner && rung === "full") stateOf(owner).spirit.wolves = max;
            },
            turnStart: ({ owner, actor }) => {
                if (actor !== owner) return;
                const m = stateOf(owner).spirit;
                if (!atLeast(owner, "full")) m.wolves = 0;
                else if (m.wolves != null && !m.wolvesSpent) m.wolves = Math.min(max, m.wolves + regain);
            },
        },
    };
}

/** Bursts of `size` placed on foes in reach, each on a foe no earlier burst caught: one wolf each, no creature in two. */
function placeBursts(fight, actor, size, range, wolves) {
    let left = E.foesOf(fight, actor).filter((f) => E.distance(actor, f) <= range).sort((a, b) => E.distance(actor, a) - E.distance(actor, b));
    const groups = [];
    while (left.length && groups.length < wolves) {
        const caught = E.areaTargets(fight, actor, { area: { type: "burst", size } }, left[0]).filter((f) => left.includes(f));
        const group = caught.length ? caught : [left[0]];
        groups.push(group);
        left = left.filter((f) => !group.includes(f));
    }
    return groups;
}

/** Colmillo — Fang: 1 action, 1 RP; any number of wolves, each a 10-foot burst within 60 feet. */
function fangAction(ctx) {
    const it = item(LOBOS.fang);
    const [paid] = techniqueActions(ctx, LOBOS.fang, { tier: "full-release", needs: "full", id: "colmillo-fang" });
    claim(ctx, it.name, "chargeSpend", "overlap");
    const range = flagOf(LOBOS.fang, "areaTargeting")?.range ?? feetOf(it.system.range?.value);
    const upTo = flagOf(LOBOS.fang, "chargeSpend")?.upTo ?? 8;
    const burst = { ...paid, kind: "save", resource: undefined };
    return {
        ...paid, kind: "custom",
        allowed: (fight, actor, m) => (m.spirit.wolves ?? 0) >= 1,
        candidates: (fight, actor) => {
            const groups = placeBursts(fight, actor, paid.area.size, range, Math.min(upTo, stateOf(actor).spirit.wolves ?? 0));
            return groups.length ? [{ targets: groups.flat(), groups }] : [];
        },
        score: (fight, actor, cand, state) => cand.groups.reduce((s, g) => s + E.scoreOf(fight, actor, { action: burst, targets: g }, state), 0),
        run: (fight, actor, choice) => {
            const m = stateOf(actor).spirit;
            m.wolves -= choice.groups.length;
            for (const g of choice.groups) E.saveAction(fight, actor, { action: burst, targets: g.filter((f) => E.isUp(f)) });
        },
    };
}

/** Aullido: every wolf spent (none regained after); its prone and stunned on a critical failure only with five or more. */
function aullidoTransform(ctx) {
    const threshold = stated(LOBOS.art, 5, /five or more/);
    const it = item(LOBOS.art);
    const range = feetOf(it.system.range?.value);
    return (a) => {
        claim(ctx, it.name, "chargeSpend");
        const gated = (wolves) => ({ ...a, kind: "save", effects: wolves >= threshold ? a.effects : undefined });
        return {
            ...a, kind: "custom",
            candidates: (fight, actor) => {
                if ((stateOf(actor).spirit.wolves ?? 0) < 1) return [];
                return E.foesOf(fight, actor).filter((f) => E.distance(actor, f) <= range).map((f) => ({ targets: E.areaTargets(fight, actor, a, f) }));
            },
            score: (fight, actor, cand, state) => E.scoreOf(fight, actor, { action: gated(stateOf(actor).spirit.wolves), targets: cand.targets }, state),
            run: (fight, actor, choice) => {
                const m = stateOf(actor).spirit;
                const had = m.wolves ?? 0;
                m.wolves = 0;
                m.wolvesSpent = true;
                E.saveAction(fight, actor, { action: gated(had), targets: choice.targets });
            },
        };
    };
}

/** Trident: 2 actions, 1 RP, once a round; three ranged Strikes with the spirit weapon within 60 feet, at one MAP. */
function tridentAction(ctx) {
    const it = item(TIBURON.trident);
    ctx.modelled.add(it.name);
    const s = it.system;
    const count = flagOf(TIBURON.trident, "riders").find((r) => r.apply?.type === "strikes").apply.count;
    const range = feetOf(s.range?.value);
    const ranged = (actor) => {
        const m = strikeNow(actor);
        return m && { ...m, reach: undefined, range, traits: [...m.traits, "ranged"], feature: it.name };
    };
    return {
        id: "trident", kind: "custom", cost: Number(s.time?.value ?? 2), traits: [...(s.traits?.value ?? []), "attack"], feature: it.name,
        needs: "full", resource: { focus: 1 }, perRound: s.frequency?.per === "round" ? s.frequency.max : 1,
        candidates: (fight, actor) => (ranged(actor) ? E.foesOf(fight, actor).filter((f) => E.distance(actor, f) <= range).map((f) => ({ targets: [f] })) : []),
        score: (fight, actor, cand, state) => count * E.scoreOf(fight, actor, { action: ranged(actor), targets: cand.targets }, state),
        run: (fight, actor, choice) => {
            const strike = ranged(actor);
            const made = actor.attacksMade;
            for (let i = 0; i < count; i++) if (E.isUp(actor) && E.isUp(choice.targets[0])) E.strike(fight, actor, { action: strike, targets: choice.targets }, { attacksMade: made });
            actor.attacksMade = made + count;
        },
    };
}

/** Hirviendo — Boil: a free action, 1 RP, once a round; its damage to every enemy in its emanation, no save. */
function boilAction(ctx) {
    const it = item(TIBURON.boil);
    ctx.modelled.add(it.name);
    ctx.unmodelled.push({ item: it.name, what: "destroying water and ice: no creature of the benchmark makes any" });
    const s = it.system;
    const dmg = Object.values(s.damage)[0];
    const area = { type: s.area.type, size: s.area.value };
    return {
        id: "hirviendo-boil", kind: "custom", cost: /free/i.test(s.time?.value) ? 0 : Number(s.time?.value ?? 1), traits: s.traits?.value ?? [], feature: it.name,
        needs: "full", resource: { focus: 1 }, perRound: s.frequency?.per === "round" ? s.frequency.max : 1,
        candidates: (fight, actor) => {
            const caught = E.areaTargets(fight, actor, { area });
            // Small damage for a point: for two foes, or with a point to spare after it.
            return caught.length > 1 || (caught.length && actor.focus >= 2) ? [{ targets: caught }] : [];
        },
        score: (fight, actor, cand) => cand.targets.reduce((sum, t) => sum + Math.min(t.hp + t.temp, E.averageOf(dmg.formula)), 0),
        run: (fight, actor, choice) => {
            const amount = E.rollFormula(dmg.formula, fight.rng);
            for (const t of choice.targets) E.dealDamage(fight, { actor, target: t, byType: new Map([[dmg.type, amount]]), feature: it.name });
        },
    };
}
