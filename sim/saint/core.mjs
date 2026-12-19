/**
 * The Saint's own machinery, as the Simulator plays it (ADR 0008): the Sky, Cosmo spent from the Pool, the fist, the
 * Technique ladder and its sky tiers, the gates every action passes, and the Default line's feats.
 *
 * - **The Sky** is rolled once per simulated adventuring day, as `scripts/sky/tracker.mjs` rolls it: a sign uniform over
 *   the thirteen skies (`scripts/sky/signs.mjs` `SIGN_IDS`) and an aspect by the weights `ASPECTS` carries. It is the
 *   combatant's memory that carries it, and a combatant lives for one day, so the first fight of a day rolls it. The
 *   build option `picks.sky` (or `SAINT_SKY` in the environment, which the worker threads inherit) forces the day's
 *   relation to the Cloth: `neither` (a sign other than the Cloth's), `ascendant` (the Cloth's sign, any aspect but
 *   Exalted) or `zenith` (the Cloth's sign, Exalted). Each is the natural sky conditioned on that relation, so the three
 *   splits weighted 12/13 : 1/13 × (1 − p) : 1/13 × p (p the Exalted weight's share) are the natural average.
 * - **Terrain** (ADR 0001) is applied to every creature in the fight from the four `Sky: <aspect>` effects' own rules:
 *   the sign's Fortitude, Will and ranged-attack modifiers, Aries' first Strike (its initiative value), Libra's die.
 *   Unfailing Cosmo spares the Saint the Retrograde and Malefic days; Shelter of the Cloth softens them for its allies.
 * - **The tier** the Saint fights at — none, ascendant, zenith — is the day's, raised by Constellation of One, The
 *   Thirteenth and Two Skies, and for one fight by Burn Your Cosmo and Second Ascension. A Technique heightens
 *   `SKY_STEPS[tier]` steps more (`scripts/sky/steps.mjs`), the boon's flat modifiers and Strike dice are read from the
 *   `Sky: Ascendant (<Sign>)` and `Sky: Zenith (<Sign>)` effects, and every action carrying a `tier` or `needsTier` is
 *   gated on it.
 *
 * Every number is read from `content/`, or stated against the item's text with `stated`. The plugin keeps its state on
 * the combatant (`actor.memory.saint`), because specs are shared between trials.
 */
import { damageDice, item, stated, textOf } from "../content.mjs";
import * as E from "../engine.mjs";
import { ASPECTS, SIGN_IDS, adjacentSigns } from "../../scripts/sky/signs.mjs";
import { SKY_STEPS } from "../../scripts/sky/steps.mjs";

export const TIERS = ["none", "ascendant", "zenith"];
export const tierRank = (t) => TIERS.indexOf(t);
export const stepsOf = (tier) => SKY_STEPS[tier] ?? 0;

/** Content this module reads, by role. */
export const REF = {
    cls: "saint-class/saint",
    goldCloth: "saint-class/gold-cloth",
    cosmo: "saint-class-features/cosmo",
    cosmoStrike: "saint-class-features/cosmo-strike",
    expertCosmoStrike: "saint-class-features/expert-cosmo-strike",
    ascendant: "saint-class-features/ascendant-constellation",
    unfailing: "saint-class-features/unfailing-cosmo",
    shelter: "saint-class-features/shelter-of-the-cloth",
    sixth: "saint-class-features/sixth-sense",
    seventh: "saint-class-features/seventh-sense",
    attunement: "saint-class-features/cloth-attunement",
    eighth: "saint-class-features/eighth-sense-arayashiki",
    burn: "saint-class-features/burn-your-cosmo",
    attuned: "saint-class-features/attuned-casting",
    arayashiki: "saint-class-features/arayashiki",
    adapt: "saint-class-features/adapt",
    vowsAnswer: "saint-class-features/vows-answer",
    aspect: (a) => `saint-effects/sky-${a}`,
    boon: (tier, sign) => `saint-effects/sky-${tier}-${sign}`,
    feat: (slug) => `saint-feats/${slug}`,
};

/* ------------------------------------------------------------------------------------------------ */
/*  Numbers                                                                                          */
/* ------------------------------------------------------------------------------------------------ */

/** The Pool's size at a level: every `focus.max` add the class's features have granted by then. */
export function poolSize(level) {
    let size = 0;
    for (const entry of Object.values(item(REF.cls).system.items)) {
        if (entry.level > level) continue;
        const name = entry.uuid?.split(".").pop() ?? entry.name;
        let feature;
        try {
            feature = item(name);
        } catch {
            continue;
        }
        for (const r of feature.system.rules ?? []) {
            if (r.key === "ActiveEffectLike" && r.path === "system.resources.focus.max" && r.mode === "add") size += Number(r.value) || 0;
        }
    }
    return size;
}

/** The Gold Cloth: medium armour, its item bonus and Dexterity cap from the armour item. */
export function goldCloth() {
    const s = item(REF.goldCloth).system;
    return { category: s.category, item: Number(s.acBonus), dexCap: Number(s.dexCap) };
}

/** An `ItemAlteration` bracket value (`{ brackets: [{ start, end, value }] }`) at a level, or the plain value. */
export function bracket(value, level) {
    if (value && typeof value === "object" && Array.isArray(value.brackets)) {
        const b = value.brackets.find((x) => level >= (x.start ?? 0) && level <= (x.end ?? Infinity));
        return b ? Number(b.value) : null;
    }
    return Number(value);
}

/** A rule's value at a level: a number, `@actor.level`, or a small expression over it. */
export function levelValue(expr, level) {
    const src = String(expr).replace(/@actor\.level/g, String(level));
    if (!/^[\d\s+\-*/().]*$/.test(src)) return null;
    return Function(`return (${src});`)();
}

/** The fist (Cosmo Strike): its die from the rule that overrides it, its traits and per-die bonus from the text. */
export function fistOf() {
    const rule = item(REF.cosmoStrike).system.rules.find((r) => r.key === "ItemAlteration" && r.property === "damage-dice-faces");
    return {
        die: `d${rule.value}`,
        type: stated(REF.cosmoStrike, "bludgeoning", "bludgeoning damage"),
        traits: [...stated(REF.cosmoStrike, ["agile", "finesse", "nonlethal", "unarmed"], "agile, finesse, nonlethal, and unarmed"), "magical"],
        perDie: stated(REF.cosmoStrike, 1, "+1 circumstance bonus to damage per weapon damage die"),
    };
}

/** The flat modifiers a boon effect grants with no predicate, as engine modifiers (`ac`, `saving-throw`, a save). */
export function boonModifiers(ref) {
    const DOMAIN = { ac: ["ac"], "saving-throw": ["saving-throw"], fortitude: ["fortitude"], reflex: ["reflex"], will: ["will"], attack: ["attack"] };
    const out = [];
    for (const r of item(ref).system.rules ?? []) {
        if (r.key !== "FlatModifier" || r.predicate?.length) continue;
        const sels = [].concat(r.selector);
        const domains = sels.flatMap((s) => DOMAIN[s] ?? []);
        if (domains.length) out.push({ domains, value: Number(r.value), type: r.type ?? "untyped" });
    }
    return out;
}

/** A boon effect's extra dice on the fist (`DamageDice` on `unarmed-damage`), the fist's die and type where unsaid. */
export function boonFistDice(ref, fist) {
    return (item(ref).system.rules ?? [])
        .filter((r) => r.key === "DamageDice" && [].concat(r.selector).includes("unarmed-damage"))
        .map((r) => ({ formula: `${r.diceNumber ?? 1}${r.dieSize ?? fist.die}`, type: r.damageType ?? fist.type }));
}

/**
 * The terrain a creature wears for a sign and aspect: the aspect effect's modifiers gated on that sign alone, as engine
 * modifiers, and the two domains the effects cannot carry (Aries' first Strike, at its initiative value; Libra's die).
 */
export function terrainOf(sign, aspect) {
    if (!sign || sign === "starless" || !aspect || aspect === "none") return null;
    const DOMAIN = { fortitude: ["fortitude"], will: ["will"], "ranged-attack-roll": ["ranged-attack"] };
    const modifiers = [];
    let first = 0;
    for (const r of item(REF.aspect(aspect)).system.rules ?? []) {
        const pred = r.predicate ?? [];
        if (r.key !== "FlatModifier" || pred.length !== 1 || pred[0] !== `sky:sign:${sign}`) continue;
        if (r.selector === "initiative") first = Number(r.value);
        else if (DOMAIN[r.selector]) modifiers.push({ domains: DOMAIN[r.selector], value: Number(r.value), type: r.type ?? "circumstance" });
    }
    return { sign, aspect, modifiers, ariesFirst: sign === "aries" ? first : 0, libra: sign === "libra" };
}

/** Unfailing Cosmo and Shelter of the Cloth: Malefic → Retrograde → nothing, as Shelter's text says. */
export const MILDER = stated(REF.shelter, { malefic: "retrograde", retrograde: "none" }, "Malefic becomes Retrograde, and Retrograde becomes nothing");

/* ------------------------------------------------------------------------------------------------ */
/*  The day's sky                                                                                    */
/* ------------------------------------------------------------------------------------------------ */

const weightedAspect = (rng, exclude = []) => {
    const list = ASPECTS.filter((a) => !exclude.includes(a.id));
    const total = list.reduce((s, a) => s + a.weight, 0);
    let roll = rng.next() * total;
    for (const a of list) {
        roll -= a.weight;
        if (roll < 0) return a.id;
    }
    return list.at(-1).id;
};

/** The share of days that rise Exalted, from the aspect weights. */
export const EXALTED_SHARE = ASPECTS.find((a) => a.id === "exalted").weight / ASPECTS.reduce((s, a) => s + a.weight, 0);

/** One day's sky, as the tracker rolls it, or conditioned on the forced relation to the Cloth's sign. */
export function rollSky(rng, cloth, forced = null) {
    if (forced === "zenith") return { sign: cloth, aspect: "exalted" };
    if (forced === "ascendant") return { sign: cloth, aspect: weightedAspect(rng, ["exalted"]) };
    const signs = forced === "neither" ? SIGN_IDS.filter((s) => s !== cloth) : SIGN_IDS;
    return { sign: signs[Math.floor(rng.next() * signs.length)], aspect: weightedAspect(rng) };
}

/** The tier the day gives a Saint of `cloth`, with the feats that move it. */
export function dayTier(sky, cloth, feats, resonant = {}) {
    let tier = sky.sign === cloth ? (sky.aspect === "exalted" ? "zenith" : "ascendant") : "none";
    // The Thirteenth: a Starless sky is the Saint's own. Two Skies: a second Cloth's sign (the next in the zodiac) wakes
    // the Ascendant Boon, never the Zenith.
    if (tier === "none" && feats.has("the-thirteenth") && sky.sign === "starless") tier = "ascendant";
    if (tier === "none" && feats.has("two-skies") && sky.sign === adjacentSigns(cloth)[1]) tier = "ascendant";
    // Constellation of One: the Ascendant Boon every day, the Zenith on the Saint's own day.
    if (feats.has("constellation-of-one")) tier = tier === "none" ? "ascendant" : "zenith";
    // Golden Cosmo: a neighbour's day lends the boon alone — no heightening — at half effect, or whole if it rises Exalted.
    if (tier === "none" && feats.has("golden-cosmo") && adjacentSigns(cloth).includes(sky.sign)) {
        tier = "ascendant";
        resonant.borrowed = sky.aspect === "exalted" ? "full" : "half";
    }
    return tier;
}

/* ------------------------------------------------------------------------------------------------ */
/*  State and gates                                                                                  */
/* ------------------------------------------------------------------------------------------------ */

export function stateOf(actor) {
    return (actor.memory.saint ??= { sky: null, dayTier: "none", tier: "none", day: {}, fight: {}, cracked: false, perRound: {}, quick: 0 });
}

const dayUse = (m, key) => m.day[key] ?? 0;
export const spendDay = (m, key) => (m.day[key] = dayUse(m, key) + 1);

/**
 * The tier a Technique heightens for: the fight's, except where Golden Cosmo lent only the boon (`m.borrowed`), and a boon
 * raised since (Second Ascension) heightens as usual.
 */
export const techTier = (m) => (m.borrowed && m.tier === "ascendant" ? "none" : m.tier);

/** Shared allowances several variant actions draw on: the limit for each, by day or by fight (an hour: the rests since its last use). */
const SHARED = {
    attuned: (m) => dayUse(m, "attuned") < 1,
    overflow: (m) => (m.fight.overflow ?? 0) < 1 && (tierRank(m.tier) >= 1 || (m.sinceOverflow ?? 60) >= 60),
};

const isStrikeLike = (action) => action.kind === "strike" ? !action.spellAttack : action.kind === "stride" || !!action.strikeLike;

/**
 * Whether the policy may take `action` now: its sky tier, its per-round and shared allowances, and the quick actions
 * (Strike or Stride only) that a non-Strike action may not spend.
 */
export function allowedNow(fight, actor, action, state = actor) {
    const m = stateOf(actor);
    if (action.tier && action.tier !== (action.technique ? techTier(m) : m.tier)) return false;
    if (action.needsTier && tierRank(m.tier) < tierRank(action.needsTier)) return false;
    if (action.perRound) {
        const r = m.perRound[action.perRoundKey ?? action.id];
        // A half boon's "once per round" is once a minute: once a fight.
        if (action.needsTier && m.borrowed === "half" && m.tier === "ascendant" && r) return false;
        if (r?.round === fight?.round && r.n >= action.perRound) return false;
    }
    if (action.shared && !SHARED[action.shared](m)) return false;
    if (state === actor && m.quick > 0 && !isStrikeLike(action) && (action.cost ?? 1) > actor.actionsLeft - m.quick) return false;
    return action.allowed ? action.allowed(fight, actor, m) : true;
}

/** Whether this is the day's last fight (a lone fight is its own last): a daily use waits for it. */
export const lastFight = (fight) => (fight?.fightsLeft ?? 1) <= 1;

/* ------------------------------------------------------------------------------------------------ */
/*  The fist                                                                                         */
/* ------------------------------------------------------------------------------------------------ */

/**
 * The fist's Strikes, one per sky tier when the tier changes them (a boon's dice, a boon's rider), else one. `kit`
 * adds `{ traits, onHit(tier), onCrit, extra(tier) }`.
 */
export function fistStrikes(ctx, kit = {}) {
    const fist = fistOf();
    const dice = E.runes.strikingDice(ctx.level);
    const onCrit = [...(kit.onCrit ?? [])];
    if (ctx.level >= 5) {
        // Brawling critical specialization (Cosmo Strike's 5th-level half): Fortitude or slowed 1 until the end of your next turn.
        ctx.modelled.add(item(REF.expertCosmoStrike).name);
        onCrit.push({ type: "save", save: "fortitude", dc: "class", feature: "Expert Cosmo Strike",
            effects: { failure: [{ type: "condition", slug: "slowed", value: 1, duration: { turns: 2, phase: "end" } }], criticalFailure: [{ type: "condition", slug: "slowed", value: 1, duration: { turns: 2, phase: "end" } }] } });
    }
    if (ctx.feats.has("fists-of-the-constellation")) {
        onCrit.push({ type: "persistent", formula: String(stated(REF.feat("fists-of-the-constellation"), dice, "equal to your number of weapon damage dice")), damageType: ctx.cloth.element ?? "force", feature: "Fists of the Constellation" });
        // A Signature that deals no damage: the critical hit dazzles (Virgo) or leaves the target off-guard (Gemini) as well.
        const instead = { virgo: { slug: "dazzled", turns: 1 }, gemini: { slug: "off-guard", turns: 2 } }[ctx.cloth.id];
        if (instead) onCrit.push({ type: "condition", slug: stated(REF.feat("fists-of-the-constellation"), instead.slug, instead.slug), duration: { turns: instead.turns, phase: "end" }, feature: "Fists of the Constellation" });
    }
    const variant = (tier) => {
        const extra = [...(tier === "none" ? [] : boonFistDice(REF.boon(tier, ctx.cloth.sign), fist)), ...(kit.extra?.(tier) ?? [])];
        // Fists of the Constellation: the fist deals the Signature's element instead of bludgeoning.
        const type = ctx.feats.has("fists-of-the-constellation") ? ctx.cloth.element ?? "force" : fist.type;
        const s = E.weaponStrike(ctx.c, {
            id: tier === "none" ? "fist" : `fist-${tier}`, name: "Fist", die: fist.die, type,
            traits: [...fist.traits, ...(kit.traits ?? [])], attribute: ctx.key, bonusDamage: fist.perDie * dice, reach: 5,
            ...(extra.length ? { extra } : {}),
        });
        const onHit = kit.onHit?.(tier) ?? [];
        // A choice of types (Capricorn's versatile S): whichever does most to the target.
        const alt = (kit.traits ?? []).filter((t) => /^versatile-/.test(t)).map((t) => ({ s: "slashing", p: "piercing", b: "bludgeoning" })[t.split("-")[1]] ?? null).filter(Boolean);
        const pierce = kit.ignoresResistance?.(tier) ?? [];
        return { ...s, feature: "Cosmo Strike", unarmed: true, ...(alt.length ? { alt } : {}), ...(pierce.length ? { ignoresResistance: pierce } : {}), ...(onHit.length ? { onHit } : {}), ...(onCrit.length ? { onCrit } : {}) };
    };
    ctx.modelled.add(item(REF.cosmoStrike).name);
    const base = variant("none");
    const lit = ["ascendant", "zenith"].map(variant);
    const same = lit.every((s) => JSON.stringify({ ...s, id: base.id }) === JSON.stringify(base));
    return same ? [base] : [{ ...base, tier: "none" }, { ...lit[0], tier: "ascendant" }, { ...lit[1], tier: "zenith" }];
}

/** The fist Strike usable now (the tier's), for activities that make Strikes. */
export const fistNow = (actor) => actor.spec.actions.find((a) => a.kind === "strike" && a.unarmed && (!a.tier || a.tier === stateOf(actor).tier));

/* ------------------------------------------------------------------------------------------------ */
/*  Techniques                                                                                       */
/* ------------------------------------------------------------------------------------------------ */

const flagsOf = (it, key) => {
    for (const scope of Object.values(it.flags ?? {})) if (scope?.[key] !== undefined) return scope[key];
    return undefined;
};

const plainHolds = (predicate, options) => (Array.isArray(predicate) ? predicate : predicate ? [predicate] : [])
    .every((p) => (typeof p === "string" ? options.has(p) : p?.not !== undefined && typeof p.not === "string" ? !options.has(p.not) : false));

const durationOf = (d) => (d?.unit === "rounds" ? { turns: d.value ?? 1, phase: d.expiry === "turn-start" ? "start" : "end" } : null);

/**
 * The riders the extractor leaves out that a fight can play: a teleport with no direction (a push that far), a death
 * (the Saint's kill marker, with its Hit Point fraction), a banishment or an entombing (out of the fight: stunned for
 * its minute), a choice of senses (the first, blinded), a Scarlet Needle. Returns the effects by degree and the
 * extractor's reasons they answer.
 */
function patchRiders(it, options) {
    const byDegree = {};
    const answered = new Set();
    const OUT = { type: "condition", slug: "stunned", value: 30 };
    for (const r of flagsOf(it, "riders") ?? []) {
        const answeredHere = [];
        if (r.event || !r.outcomes?.length || (r.predicate && !plainHolds(r.predicate, options))) continue;
        const a = r.apply ?? {};
        const effects = [];
        if (a.type === "teleport" && !a.direction) {
            // A mile away is out of the fight: removed (its Hit Points credited), or the fight could never clear.
            effects.push((a.distance ?? 5) >= 1000 ? { type: "effect", effect: { slug: "saint-kill" } } : { type: "push", feet: a.distance ?? 5 });
            answeredHere.push("teleport");
        } else if (a.type === "death") {
            effects.push({ type: "effect", effect: { slug: "saint-kill", hpFraction: a.hpFraction ?? null } });
            answeredHere.push("rider death");
        } else if (a.type === "banish") {
            effects.push(OUT);
            answeredHere.push("rider banish");
        } else if (a.type === "encasement") {
            for (const c of a.conditions ?? []) effects.push(c === "petrified" ? OUT : { type: "condition", slug: c });
            answeredHere.push("rider encasement");
            answeredHere.push(`${(a.conditions ?? [])[0]}: the Escape is not modelled`);
        } else if (!a.type && Array.isArray(a.options)) {
            const first = a.options[0]?.apply;
            if (first?.type === "condition") effects.push({ type: "condition", slug: first.slug, value: first.value ?? 1, duration: durationOf(r.duration) });
            answeredHere.push("rider (no type)");
        } else if (a.type === "effect" && /Scarlet Needle/.test(a.uuid ?? "")) {
            effects.push({ type: "effect", effect: { slug: "saint-needle" } });
            answeredHere.push("rider effect");
        }
        if (!effects.length) continue;
        for (const w of answeredHere) answered.add(w);
        for (const o of r.outcomes) (byDegree[o] ??= []).push(...effects);
    }
    return { byDegree, answered };
}

/**
 * A Technique as actions, one per sky tier (heightened `SKY_STEPS[tier]` steps more), each costing a Focus Point, and
 * the free twins the Build has: Attuned Casting (17th, once a day, two actions or fewer), Cosmo Overflow (once a day,
 * once a fight on a lit day), and a Cloth's own free cast (`free: { needsTier, perRound }`). `transform(action, {
 * tier, steps, rank })` may reshape an action (or return a list, or null); `custom` builds it whole instead. `played`: the
 * transform plays what the extractor says it leaves out.
 */
export function techniqueActions(ctx, ref, { transform, custom, free, cost, id: idOverride, gate, played = false } = {}) {
    const it = item(ref);
    ctx.modelled.add(it.name);
    const out = [];
    const notes = new Set();
    // Cosmo Overflow on a lit day casts one step higher still (`extraStep`).
    let extraStep = 0;
    let index = 0;
    const overflowing = (tier) => {
        extraStep = 1;
        const a = build(tier)[index];
        extraStep = 0;
        return a ? resolveLevelFormulas(a, ctx.level) : {};
    };
    const build = (tier) => {
        const steps = stepsOf(tier) + extraStep;
        const rank = ctx.rank + steps;
        let actions;
        if (custom) {
            actions = [].concat(custom({ tier, steps, rank, item: it }) ?? []);
        } else {
            const { action, unmodelled } = E.spellAction(it, { rank, dc: ctx.classDC, attack: ctx.spellAttack, options: ctx.options, cost });
            const { byDegree, answered } = patchRiders(it, ctx.options);
            for (const u of unmodelled) if (!answered.has(u)) notes.add(u);
            if (!action) return [];
            let a = { ...action };
            if (typeof a.dc === "number") a.dc = "class";
            if (a.kind === "strike") a.spellAttack = true;
            if (Object.keys(byDegree).length) {
                const effects = { ...(a.effects ?? {}) };
                for (const [o, list] of Object.entries(byDegree)) effects[o] = [...(effects[o] ?? []), ...list];
                a.effects = effects;
            }
            actions = transform ? [].concat(transform(a, { tier, steps, rank, item: it }) ?? []) : [a];
        }
        return actions;
    };
    for (const tier of TIERS) {
        for (const [i, a0] of build(tier).entries()) {
            index = i;
            const a = resolveLevelFormulas(a0, ctx.level);
            const base = { ...a, id: `${idOverride ?? a.id}${tier === "none" ? "" : `-${tier}`}`, feature: it.name, tier, technique: true, ...(gate ? { allowed: gate } : {}) };
            if (a.noFocus) {
                out.push(base);
                continue;
            }
            const twins = [];
            const two = (base.cost ?? 2) <= 2;
            if (free) twins.push({ ...base, id: `${base.id}-free`, ...free, free: true });
            if (two && ctx.level >= 17) twins.push({ ...base, id: `${base.id}-attuned`, shared: "attuned", free: true });
            if (two && ctx.feats.has("cosmo-overflow")) twins.push({ ...base, ...(tier === "none" ? {} : overflowing(tier)), id: `${base.id}-overflow`, shared: "overflow", cost: 2, free: true });
            // Free twins first: the greedy policy keeps the first of equal scores.
            out.push(...twins, { ...base, resource: { focus: 1 } });
        }
    }
    if (!played) for (const what of notes) ctx.unmodelled.push({ item: it.name, what });
    return out;
}

/** Rider formulas that change at named levels (`{ base, at: { 9: "2d6" } }`) resolved at the Build's level. */
function resolveLevelFormulas(a, level) {
    if (!a.effects) return a;
    const fix = (e) => (e.formula && typeof e.formula === "object" ? { ...e, formula: Object.entries(e.formula.at ?? {}).reduce((v, [l, f]) => (level >= Number(l) ? f : v), e.formula.base) } : e);
    return { ...a, effects: Object.fromEntries(Object.entries(a.effects).map(([o, l]) => [o, l.map(fix)])) };
}

/** A save technique as a custom action that runs `after(fight, actor, choice, results)` once it has resolved. */
export function withAfter(inner, after) {
    return {
        ...inner, kind: "custom", inner,
        candidates: (fight, actor) => {
            const foes = E.foesOf(fight, actor);
            if (["emanation", "cone", "line"].includes(inner.area?.type)) {
                const caught = E.areaTargets(fight, actor, inner, null);
                return caught.length ? [{ targets: caught }] : [];
            }
            return foes.filter((f) => E.distance(actor, f) <= (inner.range ?? 30)).map((f) => ({ targets: inner.area && inner.area.type !== "single" ? E.areaTargets(fight, actor, inner, f) : [f] }));
        },
        score: (fight, actor, cand, state) => E.scoreOf(fight, actor, { ...cand, action: inner }, state),
        run: (fight, actor, choice) => {
            const up = choice.targets.filter(E.isUp);
            const results = E.saveAction(fight, actor, { action: inner, targets: choice.targets });
            after(fight, actor, choice, results, up);
        },
    };
}

/** Kill a creature outright (a death rider that landed): its Hit Points as damage, credited to `feature`. */
export function kill(fight, actor, target, feature) {
    if (!E.isUp(target)) return;
    E.dealDamage(fight, { actor, target, byType: new Map([["untyped", target.hp + target.temp]]), feature });
}

/**
 * Several Strikes as one activity (Lightning Plasma, Pleiades Nova, Crimson Flurry, Double Excalibur): each at the
 * multiple attack penalty the activity started at (less `step` per Strike after the first), the activity counting as
 * `counts` attacks afterward. `strikeOf(fight, actor, i)` gives the Strike; targets are the foes within `range`.
 */
export function multiStrike({ id, feature, cost = 3, strikes, range = 5, counts = 3, step = 0, strikeOf, single = false, atMapZero = false, after, ...rest }) {
    const pick = (fight, actor, n) => {
        const foes = E.foesOf(fight, actor).filter((f) => E.distance(actor, f) <= range);
        return foes.sort((a, b) => a.hp - b.hp).slice(0, single ? 1 : n);
    };
    return {
        id, feature, kind: "custom", cost, traits: ["attack", "concentrate", "cosmo"], ...rest,
        candidates: (fight, actor) => (pick(fight, actor, 1).length ? [{ targets: pick(fight, actor, 1) }] : []),
        score: (fight, actor, cand, state) => {
            let total = 0;
            for (let i = 0; i < strikes; i++) {
                const s = strikeOf(fight, actor, i);
                if (s) total += E.scoreOf(fight, actor, { action: { ...s, attack: s.attack - i * step }, targets: cand.targets }, { ...state, attacksMade: state.attacksMade ?? actor.attacksMade });
            }
            return total * 0.9;
        },
        run: (fight, actor) => {
            const made = actor.attacksMade;
            const hits = [];
            for (let i = 0; i < strikes; i++) {
                const t = (single ? pick(fight, actor, 1) : pick(fight, actor, strikes)).sort((a, b) => a.hp - b.hp)[0];
                const s = strikeOf(fight, actor, i);
                if (!t || !s || !E.isUp(actor)) break;
                const r = E.strike(fight, actor, { action: { ...s, attack: s.attack - i * step, feature }, targets: [t] }, { attacksMade: atMapZero ? 0 : made });
                hits.push({ target: t, degree: r?.degree ?? -1 });
            }
            actor.attacksMade = made + counts;
            after?.(fight, actor, hits);
        },
    };
}

/**
 * A move and one Strike (Jumping Stone, Rozan Ryū Hi Shō): close up to `feet` without drawing reactions, then Strike
 * with `extra` dice and `attackBonus`.
 */
export function chargeStrike({ id, feature, cost = 2, feet, extra, attackBonus = 0, bonusAfter = 0, strikeOf, onCrit = [], ...rest }) {
    const reachable = (fight, actor) => E.foesOf(fight, actor).filter((f) => E.distance(actor, f) <= feet + 5);
    const made = (fight, actor, t) => {
        const s = strikeOf(fight, actor);
        const moved = t ? E.distance(actor, t) - 5 : 0;
        return s ? { ...s, attack: s.attack + (moved >= bonusAfter ? attackBonus : 0), extra: [...(s.extra ?? []), ...extra], onCrit: [...(s.onCrit ?? []), ...onCrit], feature } : null;
    };
    return {
        id, feature, kind: "custom", cost, traits: ["attack", "concentrate", "cosmo", "move"], strikeLike: false, ...rest,
        candidates: (fight, actor) => (E.has(actor, "immobilized") ? [] : reachable(fight, actor).map((f) => ({ targets: [f] }))),
        score: (fight, actor, cand, state) => {
            const s = made(fight, actor, cand.targets[0]);
            return s ? E.scoreOf(fight, actor, { action: s, targets: cand.targets }, state) + (E.distance(actor, cand.targets[0]) > 5 ? 0.6 * Math.max(1, E.threatPerAction(fight, actor)) : 0) : 0;
        },
        run: (fight, actor, choice) => {
            const t = choice.targets[0];
            const s = made(fight, actor, t);
            E.moveToward(fight, actor, t, 1000, 5);
            if (s && E.isUp(t)) E.strike(fight, actor, { action: s, targets: [t] });
        },
    };
}
