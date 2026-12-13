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
import { dieSteps, flatModifier, item, stated, weapon as weaponOf } from "../content.mjs";
import * as E from "../engine.mjs";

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
        extended: 0, enemyFrom: null, unsealedRound: -1,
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
    if (action.perRound && (m.perRound?.[action.id] ?? { round: -1 }).round === fight?.round && m.perRound[action.id].n >= action.perRound) return false;
    return action.allowed ? action.allowed(fight, actor, m) : true;
}

/** Which weapon profile a rung uses: Severance is the Full Release form with its extra dice. */
const weaponRung = (r) => r;

/* ------------------------------------------------------------------------------------------------ */
/*  Strikes                                                                                          */
/* ------------------------------------------------------------------------------------------------ */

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
            strikes.push({
                ...strike, rung, spiritWeapon: true, feature: f.feature ?? `${f.name ?? w.name} (${rung})`,
                ...(f.onCrit ? { onCrit: f.onCrit } : {}), ...(f.onHit ? { onHit: f.onHit } : {}), ...(f.effects ? { effects: f.effects } : {}),
            });
        }
        prev = use;
    }
    return strikes;
}

/* ------------------------------------------------------------------------------------------------ */
/*  Techniques                                                                                       */
/* ------------------------------------------------------------------------------------------------ */

/**
 * A technique or kidō read from its item as a paid action (1 Reiatsu Point) and, for a Release Technique, its free
 * twins: Full Release's Unbound Technique (once a round), Perfected Technique (once an encounter) and Severance's.
 * `tier` is "release" (the Release Technique and what a form adds), "kido", "cantrip" (free) or "art".
 */
export function techniqueActions(ctx, ref, { tier = "release", needs = "released", until, id, cost, bonusSteps = 0, transform } = {}) {
    const it = item(ref);
    const { action, unmodelled } = E.spellAction(it, { rank: ctx.rank, dc: ctx.classDC, attack: ctx.attack, options: ctx.options, cost });
    ctx.modelled.add(it.name);
    for (const what of unmodelled) ctx.unmodelled.push({ item: it.name, what });
    if (!action) return [];
    let base = { ...action, id: id ?? action.id, feature: it.name, needs, tier };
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

function flashStepAction(cfg) {
    return {
        id: "flash-step", kind: "custom", cost: 1, traits: ["soulbound"], feature: "Flash Step", perRound: cfg.flashPerRound,
        candidates: (fight, actor, state) => {
            if (E.has(actor, "immobilized") || E.has(actor, "grabbed")) return [];
            const foes = E.foesOf(fight, actor);
            if (!foes.length) return [];
            const reach = cfg.reachOf(actor);
            const nearest = foes.reduce((a, b) => (E.distance(actor, a) <= E.distance(actor, b) ? a : b));
            if (E.distance(actor, nearest) <= reach) return [];
            return [{ targets: [nearest], stopAt: reach }];
        },
        // A Stride that draws no reaction: preferred over the plain Stride the engine would offer.
        score: (fight, actor) => 1.2 * Math.max(1, E.threatPerAction(fight, actor)),
        run: (fight, actor, choice) => {
            const target = choice.targets[0];
            const gap = target.position - actor.position;
            const move = Math.max(0, Math.min(actor.spec.speed ?? 25, Math.abs(gap) - choice.stopAt));
            actor.position += Math.sign(gap) * move;
        },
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
    return {
        id: "soulbound",
        on: {
            encounterStart: ({ fight, owner }) => {
                const m = freshEncounter(owner);
                if (!E.isUp(owner) || m.severed) return;
                // Sheathed Draw, or a never-sealed Spirit: released as initiative is rolled, using the free Release.
                if (cfg.releasesAtInitiative) {
                    m.freeRelease = false;
                    m.rung = "released";
                }
            },
            turnStart: ({ fight, owner, actor }) => {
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
                owner.effects = owner.effects.filter((e) => e.slug !== "greater-flash-step");
            },
            turnEnd: ({ fight, owner, actor }) => {
                const m = stateOf(owner);
                if (actor === owner) {
                    // Greater Flash Step: until the next turn, the first attack each round needs a DC 5 flat check.
                    if (cfg.greaterFlashStep && E.isUp(owner)) E.addEffect(owner, { slug: "greater-flash-step", concealed: true, feature: "Greater Flash Step" }, owner.id);
                    return;
                }
                // Full Release's pressure: an enemy ending its turn within the aura saves or is frightened.
                pressure(fight, owner, actor);
            },
            actionStart: ({ fight, owner, actor, action }) => {
                const m = stateOf(owner);
                if (actor !== owner) {
                    if (actor.side !== owner.side) {
                        m.enemyAction = action;
                        m.enemyFrom = actor.position;
                    }
                    return;
                }
                m.current = action;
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
                        && Math.abs(m.enemyFrom - owner.position) > cfg.auraRadius(m.rung)) pressure(fight, owner, actor);
                    m.enemyFrom = null;
                    return;
                }
                m.current = null;
                if (action.unbound) m.unboundRound = fight.round;
                if (action.perfected) m.perfectedUsed = true;
                if (action.art) sever(fight, owner);
            },
            strike: ({ fight, owner, actor, target, action, degree }) => {
                if (target === owner) owner.effects = owner.effects.filter((e) => e.slug !== "greater-flash-step");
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
