/**
 * The Soulbound's own machinery, as the Simulator plays it: the release ladder (sealed → released → full → severance),
 * Reiatsu Points spent from the Pool (the engine's focus pool, refilled one point a rest by Steady the Breath), Rising
 * Pressure, Full Release's pressure aura, Severance and its Severing Art, Flash Step, and the Default line's feats.
 *
 * Every number is read from `content/` (ADR 0008): rule elements where the item has them (`dieSteps`, `flatModifier`,
 * the focus cap), the item's text through `stated` where it does not. A Spirit and a Lineage arrive as kits
 * (`soul-reaper.mjs`, `hollow.mjs`, `quincy.mjs`) whose actions carry `needs` — the rung they are used on — and are
 * gated by `allowedNow` here.
 *
 * The plugin keeps the state on the combatant (`actor.memory.soulbound`), because specs are shared between trials.
 */
import { dieSteps, flatModifier, item, stated, textOf, weapon as weaponOf } from "../content.mjs";
import * as E from "../engine.mjs";
import { addZone, flankStep, hobbleHooks, noStepHook, shapeOf, unhindered, zoneHooks } from "../field.mjs";

export const RUNGS = ["sealed", "released", "full", "severance"];
const rank = (r) => RUNGS.indexOf(r);

/** Content this module reads, by role. */
export const REF = {
    cls: "soulbound-class/soulbound",
    release: "soulbound-class-features/release",
    reiatsu: "soulbound-class-features/reiatsu",
    risingPressure: "soulbound-class-features/rising-pressure",
    refined: "soulbound-class-features/refined-release",
    full: "soulbound-class-features/full-release",
    fullEffect: "soulbound-effects/effect-full-release",
    perfected: "soulbound-class-features/perfected-full-release",
    unsealed: "soulbound-class-features/unsealed",
    flashStep: "soulbound-class-features/flash-step",
    greaterFlashStep: "soulbound-class-features/greater-flash-step",
    severance: "soulbound-effects/effect-severance",
    finalRelease: "soulbound-feats/final-release",
    sheathedDraw: "soulbound-feats/sheathed-draw",
    pressureFlare: "soulbound-feats/pressure-flare",
    reiatsuBarrier: "soulbound-feats/reiatsu-barrier",
    reactiveStrike: "soulbound-feats/reactive-strike",
    risingTide: "soulbound-feats/rising-tide",
    perfectedTechnique: "soulbound-feats/perfected-technique",
    instantFullRelease: "soulbound-feats/instant-full-release",
    reiatsuFlood: "soulbound-feats/reiatsu-flood",
    beyondTheBlade: "soulbound-feats/beyond-the-blade",
};

/** The Default line (the class feats a Build takes when nothing is picked), by slot. Alternatives for phase 5. */
export const DEFAULT_LINE = {
    1: "sheathed-draw",
    2: "pressure-flare",
    4: "reiatsu-barrier",
    6: "reactive-strike",
    8: "rising-tide",
    10: "perfected-technique",
    14: "instant-full-release",
    16: "reiatsu-flood",
    18: "beyond-the-blade",
    20: "final-release",
};
/**
 * Where a Lineage's own line differs, from its Swaps (Docs/sim/soulbound-swaps.md): the fist that joins every Zanjutsu
 * technique (+2.5 on Zangetsu), and a die more on a Quincy's destruction kidō at a level the line left empty (+1.7 on The Miracle).
 */
const LINEAGE_LINE = { "soul-reaper": { 10: "zanjutsu-hakuda" }, quincy: { 12: "kido-mastery" } };
export const defaultsFor = (lineage) => ({ ...DEFAULT_LINE, ...(LINEAGE_LINE[lineage] ?? {}) });

/* ------------------------------------------------------------------------------------------------ */
/*  Numbers                                                                                          */
/* ------------------------------------------------------------------------------------------------ */

/** The Reiatsu Pool's size at a level: the highest focus cap any feature the class has by then sets. */
export function poolSize(level) {
    let cap = 0;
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
            if (r.key === "ActiveEffectLike" && r.path === "system.resources.focus.cap") cap = Math.max(cap, Number(r.value));
        }
    }
    return cap;
}

const DIES = ["d4", "d6", "d8", "d10", "d12"];

/** A die stepped up `n` times, stopping at d12 (`scripts/soulbound/die-steps.mjs`). */
export function stepDie(die, n) {
    const i = DIES.indexOf(die);
    return i < 0 ? die : DIES[Math.min(DIES.length - 1, i + Math.max(0, n))];
}

/** Every d6 in a formula stepped `n` times (Beyond the Blade: a technique's damage dice). */
export function stepFormula(formula, n) {
    if (!n) return formula;
    return String(formula).replace(/(\d+)d(4|6|8|10|12)\b/g, (m, count, faces) => `${count}${stepDie(`d${faces}`, n)}`);
}

/** Rounds a Full Release lasts: 1 minute, 2 at Perfected Full Release (17th). */
export function fullReleaseRounds(level) {
    return level >= 17 ? stated(REF.perfected, 20, /2 minutes|two minutes/i) : stated(REF.full, 10, /1 minute|one minute/i);
}

/** The pressure aura's radius: the effect's own Aura, 20 feet at Perfected Full Release. */
export function auraRadius(level) {
    const aura = item(REF.fullEffect).system.rules.find((r) => r.key === "Aura");
    return level >= 17 ? stated(REF.perfected, 20, /20 feet|20-foot/) : aura?.radius ?? 15;
}

/* ------------------------------------------------------------------------------------------------ */
/*  State                                                                                            */
/* ------------------------------------------------------------------------------------------------ */

export function stateOf(actor) {
    return (actor.memory.soulbound ??= {
        rung: "sealed", severed: false, freeRelease: true, gained: 0, gainRound: -1, unboundRound: -1,
        fullStart: null, severanceStart: null, auraImmune: new Set(), perfectedUsed: false, tideTemp: false,
        current: null, spirit: {}, perRound: {}, enemyAction: null,
    });
}

/** A fresh encounter: the ladder starts sealed (Sheathed Draw or a never-sealed Spirit releases it at once). */
function freshEncounter(actor) {
    const m = stateOf(actor);
    Object.assign(m, {
        rung: "sealed", freeRelease: true, gained: 0, gainRound: -1, unboundRound: -1, fullStart: null, severanceStart: null,
        auraImmune: new Set(), perfectedUsed: false, tideTemp: false, current: null, spirit: {}, perRound: {}, enemyAction: null,
        extended: 0, enemyFrom: null, unsealedRound: -1, lays: null, stepRound: -1,
    });
    return m;
}

export const rungOf = (actor) => stateOf(actor).rung;
export const atLeast = (actor, r) => rank(rungOf(actor)) >= rank(r);

/** Whether the policy may take `action` now: its rung, its once-per-round and once-per-encounter allowances. */
export function allowedNow(fight, actor, action) {
    const m = stateOf(actor);
    const needs = action.needs;
    if (needs === "sealed" && m.rung !== "sealed") return false;
    if (needs && needs !== "sealed" && rank(m.rung) < rank(needs)) return false;
    if (action.rung && action.rung !== weaponRung(m.rung)) return false;
    if (action.until && rank(m.rung) >= rank(action.until)) return false;
    if (action.unbound && m.unboundRound === fight?.round) return false;
    if (action.perfected && m.perfectedUsed) return false;
    if (action.severanceFree && m.rung !== "severance") return false;
    // A paid technique is not taken while the same one is free.
    if (action.paidTwin && (m.rung === "severance" || (rank(m.rung) >= rank("full") && m.unboundRound !== fight?.round) || (action.perfectedTwin && !m.perfectedUsed))) return false;
    const most = typeof action.perRound === "function" ? action.perRound(actor) : action.perRound;
    if (most && (m.perRound?.[action.id] ?? { round: -1 }).round === fight?.round && m.perRound[action.id].n >= most) return false;
    return action.allowed ? action.allowed(fight, actor, m) : true;
}

/** Which weapon profile a rung uses: Severance is the Full Release form with its extra dice. */
const weaponRung = (r) => r;

/* ------------------------------------------------------------------------------------------------ */
/*  Strikes                                                                                          */
/* ------------------------------------------------------------------------------------------------ */

const VERSATILE = { "versatile-p": "piercing", "versatile-s": "slashing", "versatile-b": "bludgeoning", "versatile-spirit": "spirit" };

/**
 * The spirit weapon's Strikes on each rung. A form is `{ ref | weapon, steps, twoHanded, addTraits, removeTraits,
 * reach, range, extra, id, name, attribute }`; a rung with no form of its own takes the one below it, plus Full
 * Release's die step on `full` (unless the form says `noFullStep`) and Severance's dice on `severance`.
 */
export function spiritStrikes(c, forms, cfg) {
    const strikes = [];
    const severanceDice = cfg.level >= 20 ? cfg.severanceDice : [];
    const list = (x) => (Array.isArray(x) ? x : [x]);
    let prev = null;
    for (const rung of RUNGS) {
        let use;
        if (forms[rung]) use = list(forms[rung]).map((f) => ({ ...f, steps: (f.steps ?? 0) + (rung === "full" && f.addFullStep ? cfg.fullSteps : 0) }));
        else if (prev) use = prev.map((f) => ({ ...f, steps: (f.steps ?? 0) + (rung === "full" && !f.noFullStep ? cfg.fullSteps : 0) }));
        else continue;
        for (const f of use) {
            const w = f.weapon ?? weaponOf(f.ref);
            const twoHandDie = w.traits.find((t) => /^two-hand-d\d+$/.test(t))?.split("-").pop();
            const base = f.twoHanded && twoHandDie ? twoHandDie : w.die;
            const traits = [...w.traits.filter((t) => !(f.removeTraits ?? []).includes(t) && !/^two-hand-/.test(t)), ...(f.addTraits ?? [])];
            const extra = [...(f.extra ?? []), ...(rung === "severance" ? severanceDice : [])];
            const ranged = f.range ?? w.range;
            const strike = E.weaponStrike(c, {
                id: `${f.id ?? "spirit-weapon"}${rung === "sealed" ? "" : `-${rung}`}`,
                name: f.name ?? w.name,
                die: f.die ?? stepDie(base, f.steps),
                type: f.type ?? w.type,
                traits,
                attribute: f.attribute ?? cfg.key,
                ...(ranged ? { range: ranged, damageAttribute: f.damageAttribute ?? null } : { reach: f.reach ?? w.reach ?? 5 }),
                ...(extra.length ? { extra } : {}),
            });
            // A versatile weapon deals whichever of its types hurts the target more.
            const alt = Object.entries(VERSATILE).filter(([t, type]) => traits.includes(t) && type !== strike.type).map(([, type]) => type);
            strikes.push({
                ...strike, rung, spiritWeapon: true, feature: f.feature ?? `${f.name ?? w.name} (${rung})`,
                ...(f.onCrit ? { onCrit: f.onCrit } : {}), ...(f.onHit ? { onHit: f.onHit } : {}), ...(f.effects ? { effects: f.effects } : {}),
                ...(alt.length ? { alt } : {}), ...(f.ignoresResistance ? { ignoresResistance: f.ignoresResistance } : {}),
                ...(f.ignoresCover ? { ignoresCover: true } : {}), ...(f.coverEase ? { coverEase: f.coverEase } : {}),
            });
        }
        prev = use;
    }
    return strikes;
}

/* ------------------------------------------------------------------------------------------------ */
/*  Techniques                                                                                       */
/* ------------------------------------------------------------------------------------------------ */

const flagIn = (it, key) => Object.values(it.flags ?? {}).find((scope) => scope?.[key] !== undefined)?.[key];
const holdsFor = (predicate, options) => (predicate ?? []).every((p) => (typeof p === "string" ? /^item:/.test(p) || options.has(p) : p?.not ? !options.has(p.not) : true));

const typesOf = (types) => (Array.isArray(types) ? [...new Set(types.flatMap((t) => (t === "physical" ? [t, "bludgeoning", "piercing", "slashing"] : [t])))] : types);

/** What an item's authored `bypass` ignores, as the engine reads it (`ignoresResistance`), or null. */
export function bypassOf(it, options = new Set()) {
    const rules = (flagIn(it, "bypass") ?? []).filter((b) => holdsFor(b.predicate, options)).map((b) => ({
        types: typesOf(b.resistance?.types ?? b.immunity?.types ?? "all"),
        ...(b.resistance?.max != null ? { amount: b.resistance.max } : {}),
        ...(b.immunity?.mode === "ignore" ? { immunity: 0 } : {}),
    }));
    return rules.length ? rules : null;
}

/**
 * What an item's authored `lingering` leaves where its area was, for `lay`: difficult terrain, and damage (heightened by
 * its own interval) to an enemy that enters it or ends its turn in it. Until your next turn starts, or ends where the text says so.
 */
export function lingersOf(it, ctx) {
    const l = flagIn(it, "lingering");
    if (!l || !holdsFor(l.predicate, ctx.options)) return null;
    const steps = Math.floor(Math.max(0, ctx.rank - (it.system.level?.value ?? 1)) / (l.damage?.perStepInterval ?? 1));
    return {
        id: it.name, feature: `${it.name} (lingering)`, difficult: !!l.difficultTerrain, spares: l.affects === "enemies",
        until: { phase: /until the end of your next turn/i.test(textOf(it)) ? "end" : "start", turns: 1 },
        ...(l.damage ? { damage: { formula: l.damage.perStep ? E.heightened(l.damage.formula, l.damage.perStep, steps) : l.damage.formula, type: l.damage.type } } : {}),
    };
}

/** Lay down what an action leaves behind, where its area stood. */
function lay(fight, owner, area, spec) {
    const burn = spec.damage && ((f, o, c) => E.dealDamage(f, { actor: o, target: c, byType: new Map([[spec.damage.type, E.rollFormula(spec.damage.formula, f.rng)]]), feature: spec.feature }));
    addZone(fight, owner, { ...spec, area, ...(burn ? { enter: burn, end: burn } : {}) });
}

/**
 * The kidō whose hold is an effect item: what it takes from the creature (`field.mjs` hobbleHooks), for the rounds each
 * degree lasts. Hainawa's numbers are its effect's rule; what a creature can't do is the text's.
 */
const HOLDS = {
    hainawa: (ctx) => ({ slows: -flatModifier("soulbound-effects/effect-crawling-rope", "speed"), noStep: stated("soulbound-kido/hainawa", true, "can't Step"), rounds: [1, 1] }),
    rikujokoro: () => stated("soulbound-kido/rikujokoro", { bars: (a) => (a.traits ?? []).includes("manipulate"), rounds: [1, 2] }, "can't use manipulate actions"),
    kin: () => stated("soulbound-kido/kin", { bars: (a) => !!a.spell, rounds: [1, 2] }, "can't cast spells"),
};
/** The kidō a critical failure holds for a minute with "a new save at the end of each of its turns". */
const RESAVED = ["soulbound-kido/sai", "soulbound-kido/gritz"];
/** Whether a creature already has a foe in reach: held in place then, it loses next to nothing. */
const engaged = (fight, t) => {
    const reach = Math.max(0, ...t.spec.actions.filter((a) => a.kind === "strike" && !(a.range > 0)).map((a) => a.reach ?? 5));
    return E.foesOf(fight, t).some((f) => E.withinReach(t, f, reach));
};

/** An odds-weighted price for what a save's failure takes that the engine cannot see: `share` of the target's turn. */
export const deniedWorth = (action, share) => (fight, actor, cand) => cand.targets.reduce((s, t) => {
    if (!share(fight, t)) return s;
    const p = E.saveEV(fight, actor, action, t).p;
    return s + (p[0] * 2 + p[1]) * share(fight, t) * E.threatPerAction(fight, t);
}, 0);

/**
 * A technique or kidō read from its item as a paid action (1 Reiatsu Point) and, for a Release Technique, its free
 * twins: Full Release's Unbound Technique (once a round), Perfected Technique (once an encounter) and Severance's.
 * `tier` is "release" (the Release Technique and what a form adds), "kido", "cantrip" (free) or "art".
 */
export function techniqueActions(ctx, ref, { tier = "release", needs = "released", until, id, cost, bonusSteps = 0, transform } = {}) {
    const it = item(ref);
    const { action, unmodelled } = E.spellAction(it, { rank: ctx.rank, dc: ctx.classDC, attack: ctx.attack, options: ctx.options, cost });
    ctx.modelled.add(it.name);
    const ignoresResistance = bypassOf(it, ctx.options);
    const lingers = lingersOf(it, ctx);
    const hold = HOLDS[ref.split("/").pop()]?.(ctx);
    const played = new Set(["bypass", "lingering", ...(hold ? ["rider effect"] : [])]);
    for (const what of unmodelled) if (!played.has(what) && !/the Escape is not modelled/.test(what)) ctx.unmodelled.push({ item: it.name, what });
    if (!action) return [];
    let base = { ...action, id: id ?? action.id, feature: it.name, needs, tier, ...(ignoresResistance ? { ignoresResistance } : {}), ...(lingers ? { lingers } : {}) };
    // Sai and Gritz only hold a creature where it stands: worth a point against one that still has to come to somebody.
    if (RESAVED.includes(ref)) base.weighs = (fight, actor, cand) => (cand.targets.some((t) => engaged(fight, t)) ? 0.25 : 1);
    if (hold) {
        const { rounds, ...does } = hold;
        const mark = (turns) => ({ type: "effect", effect: { slug: `hold-${it.name}`, feature: it.name, ...does, duration: { turns, phase: "start" } } });
        const of = base.effects ?? {};
        base.effects = { ...of, failure: [...(of.failure ?? []), mark(rounds[0])], criticalFailure: [...(of.criticalFailure ?? []), mark(rounds[1])] };
        const share = hold.bars ? (fight, t) => (t.spec.actions.some((a) => hold.bars(a)) ? 1.2 : 0) : (fight, t) => (t.spec.formation === "back" ? 0 : 0.3);
        base.adds = deniedWorth(action, share);
    }
    if (base.kind === "save" || base.kind === "strike") {
        const steps = bonusSteps + (tier === "release" ? ctx.beyondSteps : 0);
        if (steps && Array.isArray(base.damage)) base.damage = base.damage.map((d, i) => (i === 0 ? { ...d, formula: stepFormula(d.formula, steps) } : d));
    }
    if (base.dc != null && typeof base.dc === "number") base.dc = "class";
    if (transform) base = transform(base);
    if (tier === "cantrip") return [base];
    const paid = { ...base, resource: { focus: 1 }, paidTwin: tier === "release", perfectedTwin: tier === "release" && ctx.feats.has("perfected-technique") };
    const out = [paid];
    if (tier === "release" && ctx.level >= 13) out.push({ ...base, id: `${base.id}-unbound`, needs: "full", unbound: true });
    if (tier === "release" && ctx.feats.has("perfected-technique")) out.push({ ...base, id: `${base.id}-perfected`, perfected: true });
    if ((tier === "release" || tier === "kido") && ctx.feats.has("final-release")) out.push({ ...base, id: `${base.id}-severance`, needs: "severance", severanceFree: true });
    if (tier === "kido") paid.paidTwin = false;
    // A technique a higher rung replaces (Tensa Zangetsu's one-action Getsuga) stops at that rung, twins and all.
    return until ? out.filter((a) => rank(a.needs ?? "released") < rank(until)).map((a) => ({ ...a, until })) : out;
}

/* ------------------------------------------------------------------------------------------------ */
/*  The ladder's own actions                                                                         */
/* ------------------------------------------------------------------------------------------------ */

/**
 * Whether this is the day's last fight (`fight.fightsLeft`, from the engine's day; a lone fight is its own last). A
 * use that costs the rest of the day — Severance, which Severs the soul; Letzt Stil — waits for it, as a player saves
 * the week's one Final Release for the fight that ends the day.
 */
export const lastFight = (fight) => (fight?.fightsLeft ?? 1) <= 1;

function releaseAction(cfg) {
    return {
        id: "release", kind: "custom", cost: 1, traits: ["concentrate", "soulbound"], feature: "Release", needs: "sealed",
        allowed: (fight, actor, m) => !m.severed && (m.freeRelease || actor.focus >= 1),
        candidates: () => [{ targets: [] }],
        score: (fight, actor) => 4 * Math.max(1, E.threatPerAction(fight, actor)),
        run: (fight, actor) => release(fight, actor, cfg),
    };
}

function release(fight, actor, cfg) {
    const m = stateOf(actor);
    if (m.severed) return;
    if (!m.freeRelease) actor.focus -= 1;
    m.freeRelease = false;
    m.rung = "released";
    fight.emit("soulboundRung", { actor, rung: "released" });
}

function fullReleaseAction(cfg) {
    return {
        id: "full-release", kind: "custom", cost: cfg.instantFull ? 1 : 2, traits: ["concentrate", "soulbound"], feature: "Full Release",
        needs: "released", until: "full", frequency: { per: "day", max: cfg.level >= 19 ? 2 : 1 },
        allowed: (fight, actor) => actor.focus >= 1 && (!cfg.fullReleaseLastFight || lastFight(fight)),
        candidates: () => [{ targets: [] }],
        // Worth a few rounds of the bigger die and the free technique — taken early in a fight that has some left.
        score: (fight, actor) => (fight.round <= 3 ? 5 : 2) * Math.max(1, E.threatPerAction(fight, actor)),
        run: (fight, actor) => {
            const m = stateOf(actor);
            m.rung = "full";
            m.fullStart = fight.round;
            m.extended = 0;
            m.auraImmune = new Set();
            fight.emit("soulboundRung", { actor, rung: "full" });
        },
    };
}

function finalReleaseAction(cfg) {
    return {
        id: "final-release", kind: "custom", cost: 3, traits: ["concentrate", "soulbound"], feature: "Final Release",
        needs: "full", until: "severance", frequency: { per: "day", max: 1 },
        allowed: (fight) => lastFight(fight),
        candidates: () => [{ targets: [] }],
        score: (fight, actor) => (fight.round <= 2 ? 9 : 3) * Math.max(1, E.threatPerAction(fight, actor)),
        run: (fight, actor) => {
            const m = stateOf(actor);
            m.rung = "severance";
            m.severanceStart = fight.round;
            fight.emit("soulboundRung", { actor, rung: "severance" });
        },
    };
}

/** Severance ends — by its Art or its ten rounds — and the soul is Severed for the week: no release, no pool. */
export function sever(fight, actor) {
    const m = stateOf(actor);
    m.rung = "sealed";
    m.severed = true;
    m.severanceStart = null;
    m.fullStart = null;
    actor.focus = 0;
    fight.emit("soulboundRung", { actor, rung: "severed" });
}

/** Severance's round, counting the one it began in as 1; the Waning dice are 22 − 2 × that, from 20d6 down to 8d6. */
export function severanceRound(fight, actor) {
    const m = stateOf(actor);
    return m.severanceStart == null ? null : fight.round - m.severanceStart + 1;
}

/**
 * The Severing Art from its item: two actions, no cost, its leading 20d6 replaced by the Waning dice of the round,
 * unusable from the 8th round; using it ends Severance.
 */
export function severingArt(ctx, ref, { transform } = {}) {
    const [base] = techniqueActions(ctx, ref, { tier: "cantrip", needs: "severance" });
    if (!base) return [];
    const waning = (n) => (d, i) => (i === 0 ? { ...d, formula: String(d.formula).replace(/^\s*20d6/, `${n}d6`) } : d);
    const variants = [];
    for (let round = 1; round <= 7; round++) {
        let a = { ...base, id: `${base.id}-r${round}`, feature: base.feature, art: true, damage: base.damage?.map(waning(22 - 2 * round)) };
        if (transform) a = transform(a);
        variants.push({ ...a, allowed: (fight, actor) => severanceRound(fight, actor) === round });
    }
    return variants;
}

/** A move of the Flash Step's kind: no reaction to it, and through bodies and rough ground where a feat or a Schrift says so. */
export const flashMove = (cfg, fight, move) => (cfg.unhindered ? unhindered(fight, move) : move());

function flashStepAction(cfg) {
    return {
        id: "flash-step", kind: "custom", cost: 1, traits: ["soulbound"], feature: "Flash Step", perRound: (actor) => cfg.flashesOf(actor),
        candidates: (fight, actor, state) => {
            if (E.has(actor, "immobilized") || E.has(actor, "grabbed")) return [];
            const foes = E.foesOf(fight, actor);
            if (!foes.length) return [];
            // A bow fights from the back: its Flash Step leaves a melee foe's reach, and no reaction answers it.
            if (cfg.holdsBack) {
                const close = foes.filter((f) => f.spec.actions.some((a) => a.kind === "strike" && !(a.range > 0) && E.withinReach(actor, f, a.reach ?? 5)));
                return close.length ? [{ targets: [], away: close.reduce((a, b) => (E.threatPerAction(fight, a) >= E.threatPerAction(fight, b) ? a : b)) }] : [];
            }
            const reach = cfg.reachOf(actor);
            const nearest = foes.reduce((a, b) => (E.distance(actor, a) <= E.distance(actor, b) ? a : b));
            if (E.withinReach(actor, nearest, reach)) return [];
            return [{ targets: [nearest], stopAt: reach }];
        },
        // A Stride that draws no reaction: preferred over the plain Stride the engine would offer.
        // Away, it costs the foe it leaves the action of following.
        score: (fight, actor, cand) => (cand.away ? 0.7 * E.threatPerAction(fight, cand.away) : 1.2 * Math.max(1, E.threatPerAction(fight, actor))),
        run: (fight, actor, choice) => flashMove(cfg, fight, () => {
            if (choice.away) E.retreat(fight, actor, choice.away, actor.spec.speed ?? 25);
            else E.moveToward(fight, actor, choice.targets[0], actor.spec.speed ?? 25, choice.stopAt);
        }),
    };
}

/* ------------------------------------------------------------------------------------------------ */
/*  The plugin                                                                                       */
/* ------------------------------------------------------------------------------------------------ */

export function corePlugin(cfg) {
    const auraSave = {
        id: "full-release-pressure", feature: "Full Release (pressure)", kind: "save", dc: "class", save: "will",
        traits: ["emotion", "fear", "mental"],
        effects: {
            failure: [{ type: "condition", slug: "frightened", value: 1 }],
            criticalFailure: [{ type: "condition", slug: "frightened", value: 2 }],
        },
    };
    /** Full Release's pressure on one enemy: a Will save, frightened on a failure, immune for the fight on a success. */
    const pressure = (fight, owner, actor) => {
        const m = stateOf(owner);
        if (actor.side === owner.side || !E.isUp(actor) || !E.isUp(owner) || rank(m.rung) < rank("full")) return;
        if (m.auraImmune.has(actor.id) || E.distance(owner, actor) > cfg.auraRadius(m.rung)) return;
        const [result] = E.saveAction(fight, owner, { action: auraSave, targets: [actor] });
        if (result && result.degree >= E.SUCCESS) m.auraImmune.add(actor.id);
    };
    /** A minute-long hold with a new save at the end of each of the creature's turns (Sai, Gritz): a success ends it. */
    const held = new Map(RESAVED.map((ref) => item(ref)).map((it) => [it.name, it.system.defense?.save?.statistic ?? "reflex"]));
    const resave = (fight, owner, actor) => {
        if (actor.side === owner.side || !E.isUp(actor)) return;
        for (const slug of ["immobilized", "restrained"]) {
            const cond = actor.conditions.get(slug);
            const save = cond?.source === owner.id && !(cond.expiry && cond.expiry.turns < 2) ? held.get(String(cond.feature).replace(/ \(Kidō Focus\)$/, "")) : null;
            if (!save) continue;
            const [r] = E.saveAction(fight, owner, { action: { id: `${slug}-again`, feature: cond.feature, kind: "save", dc: "class", save, basic: false, damage: [], area: { type: "single" } }, targets: [actor] });
            if (r?.degree >= E.SUCCESS) E.removeCondition(actor, slug);
        }
    };
    const gain = (fight, owner) => {
        const m = stateOf(owner);
        if (m.severed || m.gainRound === fight.round || m.gained >= cfg.gainCap) return;
        m.gainRound = fight.round;
        if (owner.focus >= owner.focusMax) return;
        owner.focus += 1;
        m.gained += 1;
        // Rising Tide: temporary Hit Points the first time each round Rising Pressure pays.
        if (cfg.risingTide && E.isUp(owner)) {
            owner.temp = Math.max(owner.temp, cfg.risingTide);
            m.tideTemp = true;
        }
    };
    /** Speed now: the Build's own, the best status bonus a form or an aspect gives, and what adds to it whatever its type. */
    const syncSpeed = (owner) => {
        let status = cfg.statusSpeed ?? 0;
        let more = 0;
        for (const f of cfg.speeds) {
            const s = f(owner) ?? {};
            status = Math.max(status, s.status ?? 0);
            more += s.more ?? 0;
        }
        owner.spec.speed = cfg.baseSpeed + status - (cfg.statusSpeed ?? 0) + more;
    };
    /** Frightened does not land in Severance, nor in an Unsealed soul's Full Release: both are immune to fear. */
    const fearless = (owner) => rungOf(owner) === "severance" || (cfg.unsealed && rungOf(owner) === "full");
    return {
        id: "soulbound",
        on: {
            soulboundRung: ({ owner, actor }) => {
                if (actor !== owner) return;
                syncSpeed(owner);
                if (fearless(owner)) E.removeCondition(owner, "frightened");
            },
            effectApplied: ({ owner, target, effect }) => {
                if (target === owner && effect.type === "condition" && effect.slug === "frightened" && fearless(owner)) E.removeCondition(owner, "frightened");
            },
            moved: ({ fight, owner, actor, from }) => zoneHooks.moved(fight, owner, actor, from),
            // Departed Flesh: a success on a save against poison is a critical success.
            rollRolled: ({ owner, roller, rolled, kind, traits, degreeAt }) => {
                if (cfg.departedFlesh && roller === owner && kind === "save" && (traits ?? []).includes("poison") && degreeAt(rolled.die) === E.SUCCESS && degreeAt(20) === E.CRITICAL_SUCCESS) E.changeDie(rolled, 20, owner, "Departed Flesh");
            },
            encounterStart: ({ fight, owner }) => {
                syncSpeed(owner);
                const m = freshEncounter(owner);
                if (!E.isUp(owner) || m.severed) return;
                // Sheathed Draw, or a never-sealed Spirit: released as initiative is rolled, using the free Release.
                if (cfg.releasesAtInitiative) {
                    m.freeRelease = false;
                    m.rung = "released";
                    syncSpeed(owner);
                }
            },
            turnStart: ({ fight, owner, actor }) => {
                hobbleHooks.turnStart(owner, actor);
                zoneHooks.turnStart(fight, owner, actor);
                if (actor !== owner) return;
                const m = stateOf(owner);
                if (m.tideTemp) {
                    owner.temp = 0;
                    m.tideTemp = false;
                }
                // The Full Release lasts its minute; Severance its ten rounds. Vollständig Endurance buys a round at a
                // time with a point, three times.
                if (m.rung === "full" && m.fullStart != null && fight.round - m.fullStart >= cfg.fullRounds) {
                    if (cfg.endurance && m.extended < cfg.endurance && owner.focus >= 1) {
                        owner.focus -= 1;
                        m.extended += 1;
                        m.fullStart += 1;
                    } else m.rung = "released";
                }
                if (m.rung === "severance" && severanceRound(fight, owner) > 10) sever(fight, owner);
                syncSpeed(owner);
                owner.effects = owner.effects.filter((e) => e.slug !== "greater-flash-step");
            },
            turnEnd: ({ fight, owner, actor }) => {
                const m = stateOf(owner);
                hobbleHooks.turnEnd(actor);
                zoneHooks.turnEnd(fight, owner, actor);
                resave(fight, owner, actor);
                if (actor === owner) {
                    syncSpeed(owner);
                    // Greater Flash Step: until the next turn, the first attack each round needs a DC 5 flat check.
                    if (cfg.greaterFlashStep && E.isUp(owner)) E.addEffect(owner, { slug: "greater-flash-step", concealed: true, feature: "Greater Flash Step" }, owner.id);
                    return;
                }
                // Full Release's pressure: an enemy ending its turn within the aura saves or is frightened.
                pressure(fight, owner, actor);
            },
            actionStart: ({ fight, owner, actor, action, choice }) => {
                const m = stateOf(owner);
                if (actor !== owner) {
                    if (actor.side !== owner.side) {
                        noStepHook(fight, owner, actor, action);
                        m.enemyAction = action;
                        m.enemyFrom = E.pointOf(actor);
                    }
                    return;
                }
                m.current = action;
                m.lays = action.lingers ? shapeOf(owner, action, choice) : null;
                if (action.perRound) {
                    const r = m.perRound[action.id];
                    m.perRound[action.id] = r?.round === fight.round ? { round: fight.round, n: r.n + 1 } : { round: fight.round, n: 1 };
                }
            },
            actionEnd: ({ fight, owner, actor, action }) => {
                const m = stateOf(owner);
                if (actor !== owner) {
                    if (m.enemyAction === action) m.enemyAction = null;
                    // Twin Pressure: an enemy that enters the aura saves then, as well as at the end of its turn.
                    if (cfg.twinPressure && actor.side !== owner.side && m.enemyFrom != null && rank(m.rung) >= rank("full")
                        && E.distanceTo(owner, m.enemyFrom) > cfg.auraRadius(m.rung)) pressure(fight, owner, actor);
                    m.enemyFrom = null;
                    return;
                }
                m.current = null;
                if (m.lays) lay(fight, owner, m.lays, action.lingers);
                m.lays = null;
                if (action.unbound) m.unboundRound = fight.round;
                syncSpeed(owner);
                if (action.perfected) m.perfectedUsed = true;
                if (action.art) sever(fight, owner);
            },
            strike: ({ fight, owner, actor, target, action, degree }) => {
                if (target === owner) owner.effects = owner.effects.filter((e) => e.slug !== "greater-flash-step");
                // A Step as a free action on a critical hit (Zanjutsu Footwork) or a form's first hit each round (Tensa Zangetsu):
                // taken to a square that flanks, while the turn is the Soulbound's own.
                if (actor === owner && action.spiritWeapon && degree >= E.SUCCESS && !(action.range > 0)) {
                    const m = stateOf(owner);
                    const once = cfg.stepsOnHit?.(owner) && m.stepRound !== fight.round;
                    if ((once || (cfg.stepsOnCrit && degree === E.CRITICAL_SUCCESS)) && flankStep(fight, owner, target, action.reach ?? 5) && once) m.stepRound = fight.round;
                }
                // Unsealed: in a Full Release, the first critical hit each round with the spirit weapon regains a point.
                if (cfg.unsealed && actor === owner && action.spiritWeapon && degree === E.CRITICAL_SUCCESS) {
                    const m = stateOf(owner);
                    if (rank(m.rung) >= rank("full") && m.unsealedRound !== fight.round) {
                        m.unsealedRound = fight.round;
                        if (owner.focus < owner.focusMax) owner.focus += 1;
                    }
                }
            },
            damage: ({ fight, owner, actor, target }) => {
                // Rising Pressure: the first time each round you damage an enemy with the spirit weapon or an enemy damages you.
                const m = stateOf(owner);
                if (actor === owner && target.side !== owner.side && m.current?.spiritWeapon) gain(fight, owner);
                else if (target === owner && actor && actor.side !== owner.side) gain(fight, owner);
            },
            beforeDamage: ({ fight, owner, actor, target, hit }) => {
                // Reiatsu Barrier: when hit by an attack, 1 Reiatsu Point for resistance equal to the level.
                if (!cfg.reiatsuBarrier || target !== owner || !actor || actor.side === owner.side || owner.reactionUsed) return;
                const m = stateOf(owner);
                const attack = m.enemyAction && (m.enemyAction.kind === "strike" || (m.enemyAction.traits ?? []).includes("attack"));
                if (!attack || owner.focus < 1 || hit.amount < cfg.level) return;
                const desperate = owner.hp + owner.temp - hit.amount <= owner.maxHp * 0.4;
                if (owner.focus < 2 && !desperate) return;
                owner.reactionUsed = true;
                owner.focus -= 1;
                const prevented = Math.min(hit.amount, cfg.level);
                hit.amount -= prevented;
                fight.telemetry.add(owner.seat, "mitigated", prevented, "Reiatsu Barrier");
            },
        },
    };
}

/* ------------------------------------------------------------------------------------------------ */
/*  The ladder and the Default line's actions, for a Build                                           */
/* ------------------------------------------------------------------------------------------------ */

export function coreActions(cfg, ctx) {
    const out = [releaseAction(cfg)];
    if (ctx.level >= 3) out.push(flashStepAction(cfg));
    // Hirenkyaku Drill: Flash Step from 1st level, once an encounter until 3rd.
    else if (ctx.feats.has("hirenkyaku-drill")) out.push({ ...flashStepAction(cfg), frequency: { per: "encounter", max: stated("soulbound-feats/hirenkyaku-drill", 1, "only once per encounter") } });
    if (ctx.level >= 13) out.push(fullReleaseAction(cfg));
    if (ctx.feats.has("final-release")) out.push(finalReleaseAction(cfg));
    if (ctx.feats.has("pressure-flare")) {
        out.push({
            id: "pressure-flare", feature: "Pressure Flare", kind: "save", cost: 1, dc: "class", save: "will",
            area: { type: "emanation", size: stated(REF.pressureFlare, 15, "within 15 feet") }, frequency: { per: "encounter", max: 1 },
            traits: ["emotion", "fear", "mental", "soulbound"],
            effects: { failure: [{ type: "condition", slug: "frightened", value: 1 }], criticalFailure: [{ type: "condition", slug: "frightened", value: 1 }] },
        });
    }
    return out;
}
