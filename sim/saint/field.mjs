/**
 * What a Saint leaves on the battlefield and on its foes, shared by the Cloths (`cloths.mjs`, `libra.mjs`):
 *
 *   areaPoint(choice)                     where a burst was set down, read as the cast begins
 *   addZone(fight, owner, zone)           an area that stays: burning ground, petals, folded space
 *   zoneHooks                             what the plugin calls as creatures move, start and end their turns in one
 *   severalTargets(action, n)             a single-target save cast at up to `n` creatures at once (12th and 16th levels)
 *   banish(fight, owner, target, label)   out of the fight for its minute, back when nobody else is left to fight
 *   loseSense(fight, owner, target)       the next sense a creature loses: sight, hearing, smell and taste, touch
 *   guardFlank(fight, owner, actor)       not off-guard to this attack (the Sixth Sense, Reactive Cloth)
 *
 * A zone is `{ id, feature, point, size, difficult?, spares?, start?, end?, enter? }`: `start`, `end` and `enter` are
 * called with (fight, owner, creature) for a foe of the owner's that starts its turn, ends its turn or walks into it.
 */
import * as E from "../engine.mjs";

const MED = { size: "med" };

/** The grid point a burst is centred on: the corner nearest the creature it was aimed at, or the point itself. */
export const areaPoint = (choice) => {
    const c = choice?.centre ?? choice?.targets?.[0];
    return !c ? null : c.spec ? E.cornerAt(c) : c;
};

const zoneArea = (z) => ({ type: "burst", point: z.point, size: z.size });
export const inZone = (z, c) => E.inArea(zoneArea(z), c);

function squaresOf(z) {
    const out = [];
    const n = z.size + 5;
    for (let x = z.point.x - n; x <= z.point.x + n; x += 5) for (let y = z.point.y - n; y <= z.point.y + n; y += 5) if (E.inArea(zoneArea(z), { spec: MED, position: { x, y } })) out.push({ x, y });
    return out;
}

export const zonesOf = (owner) => owner.memory.saint?.fight?.zones ?? [];

/** Lay a zone down; a second casting of the same one takes the first one's place. */
export function addZone(fight, owner, zone) {
    if (!zone.point) return;
    const f = owner.memory.saint.fight;
    f.zones = [...(f.zones ?? []).filter((z) => z.id !== zone.id), zone];
    E.removeObstacles(fight, owner.id, zone.id);
    if (zone.difficult) E.addObstacle(fight, { id: zone.id, owner: owner.id, kind: "difficult", ...(zone.spares ? { spares: owner.side } : {}), squares: squaresOf(zone) });
}

const touched = (owner, c, when) => (c.side === owner.side || !E.isUp(c) || c.inside ? [] : zonesOf(owner).filter((z) => z[when] && inZone(z, c)));

export const zoneHooks = {
    turnStart: (fight, owner, c) => { for (const z of touched(owner, c, "start")) z.start(fight, owner, c); },
    turnEnd: (fight, owner, c) => { for (const z of touched(owner, c, "end")) z.end(fight, owner, c); },
    moved: (fight, owner, c, from) => { for (const z of touched(owner, c, "enter")) if (!inZone(z, { spec: c.spec, position: from })) z.enter(fight, owner, c); },
};

/* ------------------------------------------------------------------------------------------------ */

/** The worst foes in range first: what a creature's turn is worth to its side. */
const byThreat = (fight, foes) => [...foes].sort((a, b) => E.threatPerAction(fight, b) - E.threatPerAction(fight, a));

/**
 * A single-target save aimed at up to `n` creatures. `worth(fight, actor, target)` adds what the engine cannot price (a
 * banishment); `allowed` and `only` narrow when it is cast and at whom; `run(fight, actor, results, targets)` follows.
 */
export function severalTargets(inner, n, { only = () => true, worth = null, after = null, ...rest } = {}) {
    const pool = (fight, actor) => byThreat(fight, E.foesOf(fight, actor).filter((f) => E.distance(actor, f) <= (inner.range ?? 30) && (!E.lineOfEffect || E.lineOfEffect(actor, f)) && only(fight, actor, f)));
    const one = (fight, actor, t, state) => E.scoreOf(fight, actor, { action: inner, targets: [t] }, state) + (worth?.(fight, actor, t) ?? 0);
    return {
        ...inner, kind: "custom", inner, ...rest,
        candidates: (fight, actor) => {
            const foes = pool(fight, actor);
            if (!foes.length) return [];
            return n > 1 ? [{ targets: foes.slice(0, n) }] : foes.map((f) => ({ targets: [f] }));
        },
        score: (fight, actor, cand, state) => cand.targets.reduce((s, t) => s + one(fight, actor, t, state), 0),
        run: (fight, actor, choice) => {
            const targets = choice.targets.filter(E.isUp);
            const results = E.saveAction(fight, actor, { action: inner, targets });
            after?.(fight, actor, results, targets);
        },
    };
}

/** The chance a save ends at each degree, for what a Technique does that the engine cannot price. */
export const oddsOf = (fight, actor, action, target) => E.saveEV(fight, actor, action, target).p;

/* ------------------------------------------------------------------------------------------------ */

/** Nowhere: a creature `inside` it reaches nobody and nobody reaches it (the engine's rule for a swallowed creature). */
const NOWHERE = { dead: true, hp: 0, conditions: new Map(), spec: {} };

/**
 * Banished: gone from the board for its minute. When nobody else is left standing the party waits for it, so it comes
 * back there and then rather than running out the fight's clock.
 */
export function banish(fight, owner, target, feature) {
    if (!E.isUp(target) || target.inside) return;
    target.memory.banished = { by: owner.id, feature, worth: Math.max(0, E.threatPerAction(fight, target)), rounds: 10 };
    target.inside = NOWHERE;
    recall(fight, owner);
}

export function recall(fight, owner) {
    const foes = fight.combatants.filter((c) => c.side !== owner.side && E.isUp(c));
    if (foes.some((c) => !c.inside)) return;
    for (const c of foes) if (c.memory.banished) unbanish(c);
}

function unbanish(c) {
    c.inside = null;
    delete c.memory.banished;
}

/** A banished creature's turn: lost, and credited as the actions it could not take; after ten of them it returns. */
export function banishedTurn(fight, owner, c) {
    const b = c.memory.banished;
    if (!b || b.by !== owner.id) return;
    fight.creditDenial(owner.id, 3, 3 * b.worth, b.feature);
    if (--b.rounds <= 0) unbanish(c);
}

/* ------------------------------------------------------------------------------------------------ */

/** Sight, hearing, smell and taste (nothing in a fight), then touch: −4 to attack rolls. `n` senses at once. */
export function loseSense(fight, owner, target, feature, n = 1) {
    const by = { source: owner.id, feature };
    for (let i = 0; i < n; i++) {
        const lost = (target.memory.sensesLost = (target.memory.sensesLost ?? 0) + 1);
        if (lost === 1) E.addCondition(target, { slug: "blinded", ...by });
        else if (lost === 2) E.addCondition(target, { slug: "deafened", ...by });
        else if (lost === 4) E.addEffect(target, { slug: "touch-lost", feature, modifiers: [{ domains: ["attack"], value: -4, type: "untyped" }] }, owner.id);
    }
}

/* ------------------------------------------------------------------------------------------------ */

const OFF_GUARD = ["off-guard", "prone", "grabbed", "restrained", "paralyzed", "confused", "blinded", "unconscious"];

/**
 * Whether a melee attack by `actor` finds `owner` off-guard only because it is flanked, or hidden from: the Sixth Sense
 * refuses both. `every` (Reactive Cloth's first round) refuses off-guard from anywhere.
 */
export function guardFlank(fight, owner, actor, action, every = false) {
    if (!actor || !action) return false;
    const held = OFF_GUARD.some((s) => E.has(owner, s)) || owner.effects.some((e) => (e.modifiers ?? []).some((m) => m.slug === "off-guard"));
    if (held) return every;
    const melee = !E.isRanged(action) && (action.kind === "strike" || (action.traits ?? []).includes("attack"));
    return (melee && E.flankers(fight, actor, owner).length > 0) || actor.effects.some((e) => e.hidden && e.from?.has(owner.id));
}
