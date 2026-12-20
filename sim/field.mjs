/**
 * What the homebrew classes leave on the battlefield, shared by their specs: areas that stay, auras that slow, ground a
 * Flash Step ignores, a creature slowed or kept from its actions.
 *
 *   shapeOf(actor, action, choice)        the area an action just covered, standing where it was cast
 *   addZone(fight, owner, zone)           an area that stays: burning ground, petals, folded space
 *   zoneHooks                             what a plugin calls as creatures move, start and end their turns in one
 *   slowingAura(fight, owner, id, feet)   difficult terrain for the owner's foes that goes where the owner goes
 *   unhindered(fight, move)               a move through creatures' spaces and over difficult terrain
 *   flankStep(fight, actor, target, reach) a Step to a square that flanks `target`, if one is in reach
 *   hobbleHooks, noStepHook               a foe's Speed lowered, actions barred to it, its Steps denied
 *
 * A zone is `{ id, feature, area | point + size, difficult?, spares?, start?, end?, enter?, until? }`. `area` is one of the
 * grid's shapes (`engine/grid.mjs` inArea); `point` and `size` are short for a burst. `start`, `end` and `enter` are called
 * with (fight, owner, creature) for a foe of the owner's that starts its turn, ends its turn or walks into it. `until` is
 * `{ phase: "start" | "end", turns }`, counted in the owner's turns after the one it was laid in; without it a zone lasts the
 * fight. `spares` leaves the owner's side out of the difficult terrain.
 */
import * as E from "./engine.mjs";

const MED = { size: "med" };

/** A creature as it stands now, to measure from later. */
const standing = (c) => ({ spec: c.spec, position: { ...c.position }, side: c.side });

/** The area an action covers when cast now, anchored: a burst at its point, the rest from where the caster stands. */
export function shapeOf(actor, action, choice) {
    const area = action.area;
    if (!area || area.type === "single") return null;
    const from = standing(actor);
    if (area.type === "emanation") return { type: "emanation", from, size: area.size };
    const at = choice?.centre ?? choice?.targets?.find((t) => t.side !== actor.side) ?? choice?.targets?.[0];
    if (!at) return null;
    if (area.type === "cone" || area.type === "line") return { type: area.type, from, toward: at.spec ? { x: at.position.x + 2.5, y: at.position.y + 2.5 } : { ...at }, size: area.size };
    return { type: "burst", point: at.spec ? E.cornerAt(at) : { ...at }, size: area.size };
}

const zoneArea = (z) => z.area ?? { type: "burst", point: z.point, size: z.size };
/** Whether a creature stands in a zone, its own maker included in an emanation it has since left. */
export const inZone = (z, c) => E.inArea(zoneArea(z), c);

function squaresOf(z) {
    const a = zoneArea(z);
    const o = a.point ?? a.from.position;
    const n = Math.ceil(Math.min(a.size, 120) / 5) * 5 + 20;
    const x0 = Math.round(o.x / 5) * 5;
    const y0 = Math.round(o.y / 5) * 5;
    const out = [];
    for (let x = x0 - n; x <= x0 + n; x += 5) for (let y = y0 - n; y <= y0 + n; y += 5) if (E.inArea(a, { spec: MED, position: { x, y } })) out.push({ x, y });
    return out;
}

const store = (owner) => (owner.memory.zones ??= []);
export const zonesOf = (fight, owner) => store(owner).filter((z) => z.fight === fight);

/** Lay a zone down; a second casting of the same one takes the first one's place. */
export function addZone(fight, owner, zone) {
    if (!zone.point && !zone.area) return;
    owner.memory.zones = [...zonesOf(fight, owner).filter((z) => z.id !== zone.id), { ...zone, fight, laid: fight.round }];
    E.removeObstacles(fight, owner.id, zone.id);
    if (zone.difficult) E.addObstacle(fight, { id: zone.id, owner: owner.id, kind: "difficult", ...(zone.spares ? { spares: owner.side } : {}), squares: squaresOf(zone) });
}

export function removeZone(fight, owner, id) {
    owner.memory.zones = store(owner).filter((z) => z.id !== id);
    E.removeObstacles(fight, owner.id, id);
}

const touched = (fight, owner, c, when) => (c.side === owner.side || !E.isUp(c) || c.inside ? [] : zonesOf(fight, owner).filter((z) => z[when] && inZone(z, c)));

/** Zones whose time is up as one of the owner's turns starts or ends. */
function lapse(fight, owner, phase) {
    for (const z of zonesOf(fight, owner)) if (z.until?.phase === phase && fight.round - z.laid >= (z.until.turns ?? 1)) removeZone(fight, owner, z.id);
}

export const zoneHooks = {
    turnStart: (fight, owner, c) => {
        if (c === owner) lapse(fight, owner, "start");
        for (const z of touched(fight, owner, c, "start")) z.start(fight, owner, c);
    },
    turnEnd: (fight, owner, c) => {
        if (c === owner) lapse(fight, owner, "end");
        for (const z of touched(fight, owner, c, "end")) z.end(fight, owner, c);
    },
    moved: (fight, owner, c, from) => {
        for (const z of touched(fight, owner, c, "enter")) if (!inZone(z, { spec: c.spec, position: from })) z.enter(fight, owner, c);
    },
};

/** An emanation of difficult terrain for the owner's foes, wherever the owner stands while `on()` holds. */
export function slowingAura(fight, owner, id, feet, on = () => true) {
    E.removeObstacles(fight, owner.id, id);
    let key = null;
    let squares = [];
    E.addObstacle(fight, { id, owner: owner.id, kind: "difficult", spares: owner.side, get squares() {
        if (!E.isUp(owner) || !on()) return [];
        const now = `${owner.position.x},${owner.position.y}`;
        if (now !== key) [key, squares] = [now, squaresOf({ area: { type: "emanation", from: standing(owner), size: feet } })];
        return squares;
    } });
}

/** Run a move that passes through creatures' spaces and over difficult terrain. */
export function unhindered(fight, move) {
    const { tumble } = fight;
    const ground = fight.obstacles;
    const own = Object.hasOwn(fight, "tumble");
    fight.tumble = () => true;
    if (ground) fight.obstacles = ground.filter((o) => o.kind === "wall");
    try {
        return move();
    } finally {
        if (own) fight.tumble = tumble;
        else delete fight.tumble;
        if (ground) fight.obstacles = ground;
    }
}

/** A Step (it draws no reaction) to a free square beside the actor that flanks `target` within `reach`. Returns whether it took one. */
export function flankStep(fight, actor, target, reach = 5) {
    if (!E.isUp(target) || !E.flankers || E.flankers(fight, actor, target).length) return false;
    const from = { ...actor.position };
    const taken = new Set(fight.combatants.filter((c) => c !== actor && E.isUp(c)).flatMap((c) => squaresUnder(c)));
    for (const dx of [-5, 0, 5]) for (const dy of [-5, 0, 5]) {
        if (!dx && !dy) continue;
        const at = { x: from.x + dx, y: from.y + dy };
        if (taken.has(`${at.x},${at.y}`)) continue;
        actor.position = at;
        if (E.withinReach(actor, target, reach) && E.flankers(fight, actor, target).length) return true;
    }
    actor.position = from;
    return false;
}

function squaresUnder(c) {
    const s = { lg: 2, large: 2, huge: 3, grg: 4, gargantuan: 4 }[c.spec.size ?? "med"] ?? 1;
    const out = [];
    for (let i = 0; i < s; i++) for (let j = 0; j < s; j++) out.push(`${c.position.x + 5 * i},${c.position.y + 5 * j}`);
    return out;
}

/**
 * What an effect of the owner's takes from a foe on its turn: `slows: n` feet of Speed (the worst of them, a status
 * penalty), `bars: (action) => bool` the actions it cannot use. The engine reads both off the spec, so the foe plays the
 * turn with a copy of its own and gets the original back as it ends. `noStep` is asked by `noStepHook`.
 */
export const hobbleHooks = {
    turnStart: (owner, c) => {
        if (c.side === owner.side) return;
        const held = c.effects.filter((e) => e.source === owner.id && (e.slows || e.bars));
        if (!held.length) return;
        const slows = Math.max(0, ...held.map((e) => e.slows ?? 0));
        const bars = held.filter((e) => e.bars).map((e) => e.bars);
        c.memory.unhobbled ??= c.spec;
        c.spec = { ...c.spec, speed: Math.max(5, (c.spec.speed ?? 25) - slows), ...(bars.length ? { actions: c.spec.actions.filter((a) => !bars.some((b) => b(a))) } : {}) };
    },
    turnEnd: (c) => {
        if (!c.memory.unhobbled) return;
        c.spec = c.memory.unhobbled;
        delete c.memory.unhobbled;
    },
};

/** A creature that cannot Step (Chain Anchor, Crawling Rope) Strides those 5 feet instead, and a Stride draws reactions. */
export function noStepHook(fight, owner, actor, action) {
    if (action.kind === "step" && actor.effects.some((e) => e.noStep && e.source === owner.id)) E.offerReactiveStrikes(fight, actor, "move");
}
