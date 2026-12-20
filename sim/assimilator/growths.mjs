/**
 * What an Assimilator's Lattice does beyond the Strike's own damage, the Carapace and the clauses (`core.mjs`): resistances
 * gone through, dice bent, conditions shed, darkness, the Channel's other shapes, the Battle Frame, and the few growths that
 * act on allies. A second plugin and a second list of actions, on the same state (`stateOf`).
 *
 * - **Resistances** (Ruby 3, Study, Manganese, Rot, Reaper's Edge): one effect on the Assimilator, rewritten for the
 *   creature it is acting on (`pierce`), so the engine's own table reads it. Study and Manganese say "your Mutations" and
 *   "a creature you damage": the Strike's own bludgeoning goes through as well.
 * - **Dice** (Citrine, Crowned Fortune, Jade): the engine's `rollRolled` tells what degree any face would give. An Imperial
 *   Strike is declared before the roll, on the first Strike of a turn; a Gilded Chance is spent on a failed first Strike or a
 *   critically failed save; Turn of Fortune on an enemy's critical hit, or in the day's last fight on an ally's near miss.
 * - **Darkness** (Onyx, Blind Hunter): the benchmark has no light, so Shadow Mantle is concealment for the one who made it, who
 *   sees through it. Who else has darkvision is not read.
 */
import { item, stated } from "../content.mjs";
import * as E from "../engine.mjs";
import { addZone, hobbleHooks, zoneHooks } from "../field.mjs";
import { guardFlank } from "../saint/field.mjs";
import { buffer, depthsNow, intact, scoringStrike, standingResistance, stateOf } from "./core.mjs";

const sub = (slug) => `assimilator-substrates/${slug}`;
const name = (slug) => substrateName(slug);
const substrateName = (slug) => item(sub(slug)).name.replace(/^Substrate: /, "");
const drop = (c, slug) => { c.effects = c.effects.filter((e) => e.slug !== slug); };
const levelDC = (level) => Math.round(14 + 1.3 * level);
const SUPERNATURAL = ["aberration", "fiend", "undead", "spirit"];
/** The conditions a cleanse is for: what a creature puts on a character that has a value, and the rest Purify can end. */
const VALUED = ["frightened", "sickened", "clumsy", "enfeebled", "stupefied", "drained", "slowed", "stunned"];
const PLAIN = ["blinded", "dazzled", "confused", "fascinated", "grabbed", "immobilized", "restrained", "paralyzed", "off-guard"];

/** A Substrate's Depth that works now: 3 and more switch off while the Carapace is broken. */
const live = (fight, owner, cfg, slug) => {
    const d = depthsNow(fight, owner, cfg)[slug] ?? 0;
    return d >= 3 && !intact(owner, cfg) ? 0 : d;
};
const highest = (fight, owner, cfg) => Math.max(0, ...Object.values(depthsNow(fight, owner, cfg)));

/* ------------------------------------------------------------------------------------------------ */
/*  Going through resistance                                                                         */
/* ------------------------------------------------------------------------------------------------ */

const ROT = () => [0, 0, stated(sub("manganese"), 2, "resistances reduced by 2"), stated(sub("manganese"), 5, "Reduced by 5"), stated(sub("manganese"), 10, "Reduced by 10")];

/** Rewrite what the Assimilator goes through on `target`, and Blind Hunter's off-guard inside its darkness. */
export function pierce(fight, owner, cfg, target) {
    const m = stateOf(owner, cfg);
    drop(owner, "assim-pierce");
    drop(owner, "blind-hunter");
    if (!m.enc || !target?.spec || target.side === owner.side) return;
    const rules = [];
    if (live(fight, owner, cfg, "ruby") >= 3) rules.push({ types: ["fire"], amount: stated(sub("ruby"), 5, "fire resistance as 5 lower") });
    if (m.enc.studied === target.id) rules.push({ types: "all", amount: 2 * highest(fight, owner, cfg) });
    const rotted = target.effects.some((e) => e.slug === "rotted" && e.source === owner.id) ? cfg.growth.rot[Math.min(4, live(fight, owner, cfg, "manganese"))] : 0;
    if (rotted) rules.push({ types: "all", amount: rotted });
    if (cfg.bondsOn.has("rot") && target.persistent.some((p) => p.type === "acid" && p.source === owner.id)) rules.push({ types: "all", amount: cfg.growth.rotBond });
    if (cfg.bondsOn.has("reapers-edge") && E.hasTrait(target, "incorporeal") && E.hasTrait(target, "undead")) rules.push({ types: ["void"], immunity: 0 });
    if (rules.length) E.addEffect(owner, { slug: "assim-pierce", ignoresResistance: rules.map((r) => ({ ...r, only: target.id })) }, owner.id);
    // Blind Hunter: an enemy inside your darkness is off-guard to you.
    if (cfg.bondsOn.has("blind-hunter") && m.enc.dark && E.distance(owner, target) <= 20 && !guardFlank(fight, target, owner, { kind: "strike", reach: 5 }, true) && !["off-guard", "prone"].some((s) => E.has(target, s))) {
        E.addEffect(owner, { slug: "blind-hunter", feature: "Blind Hunter", modifiers: [{ domains: ["attack"], value: 2, type: "untyped" }] }, owner.id);
    }
}

/** The type fire lands as: with Conduction electricity, with Blackfire void, where the target resists that less. */
export function fireAs(cfg, target) {
    const types = ["fire", ...(cfg.bondsOn.has("conduction") ? ["electricity"] : []), ...(cfg.bondsOn.has("blackfire") && !E.hasTrait(target, "undead", "construct") ? ["void"] : [])];
    if (types.length === 1) return "fire";
    const iwr = target.spec.iwr ?? {};
    const worth = (t) => (iwr.immunities?.includes(t) ? -1e6 : (iwr.weaknesses?.[t] ?? 0) - (iwr.resistances?.[t] ?? 0));
    return types.reduce((a, b) => (worth(b) > worth(a) ? b : a));
}

/** Silver against what it is for: its dice on a Strike (Depth 2 and 3), or null. */
export function silverDie(fight, owner, cfg, target) {
    const d = live(fight, owner, cfg, "silver");
    if (d < 2 || !E.hasTrait(target, SUPERNATURAL)) return null;
    return d >= 3 ? stated(sub("silver"), "1d6", "+1d6 instead") : stated(sub("silver"), "1d4", "+1d4 damage against aberrations, fiends, undead and spirits");
}

/* ------------------------------------------------------------------------------------------------ */
/*  Conditions                                                                                       */
/* ------------------------------------------------------------------------------------------------ */

const ailments = (who, slugs, most) => [...who.conditions.values()].filter((c) => slugs.includes(c.slug) && c.value <= most && c.source !== who.id);
/** What a condition still costs the one who has it (`held`), as the foe who would lay it would price it. */
const burden = (fight, who, c) => {
    const foe = E.foesOf(fight, who)[0];
    return foe ? Math.max(0, E.effectValue(fight, foe, who, { type: "condition", slug: c.slug, value: c.value, duration: { turns: 2 } }, { held: true })) : 0;
};

/** An action that ends one condition on the Assimilator or an ally in range: the one that costs the most. */
function cleanse(cfg, { id, feature, cost, range, slugs = VALUED, most = 1, self = false, ...rest }) {
    const best = (fight, actor, who) => ailments(who, slugs, most).sort((a, b) => burden(fight, who, b) - burden(fight, who, a))[0];
    return {
        id, kind: "custom", cost, traits: [], assim: true, feature, ...rest,
        candidates: (fight, actor) => (self ? [actor] : E.alliesOf(fight, actor).filter((a) => E.distance(actor, a) <= range)).filter((a) => E.isUp(a) && best(fight, actor, a)).map((a) => ({ targets: [a] })),
        // A free one costs no action, so it goes first: the turn ends when the actions do.
        score: (fight, actor, cand) => {
            const eased = burden(fight, cand.targets[0], best(fight, actor, cand.targets[0]));
            if (cost > 0) return eased;
            // A day's use is kept for something that costs a good part of a turn, until the day's last fight.
            const least = (fight.fightsLeft ?? 1) > 1 ? 0.5 * Math.max(1, E.threatPerAction(fight, cand.targets[0])) : 0;
            return eased > least ? E.goesFirst(eased) : 0;
        },
        run: (fight, actor, choice) => {
            const c = best(fight, actor, choice.targets[0]);
            if (c) E.applyEffects(fight, actor, choice.targets[0], [{ type: "remove", slug: c.slug }], feature);
        },
    };
}

/* ------------------------------------------------------------------------------------------------ */
/*  Numbers, and what a Build has from the start                                                     */
/* ------------------------------------------------------------------------------------------------ */

/** What the plugin reads: `cfg.growth`. */
export function growthConfig(cfg, { classDC, athletics, lore }) {
    const d = cfg.depths;
    return {
        rot: d.manganese ? ROT() : [0, 0, 0, 0, 0],
        rotBond: cfg.bondsOn.has("rot") ? stated("assimilator-bonds/rot", 5, "an additional 5") : 0,
        modifier: classDC - 10, rank: Math.ceil(cfg.level / 2), athletics, lore,
    };
}

/** Immunities and senses that never leave: Alien Physiology (15th), Jade, Hematite, Tin. */
export function growthStatics(cfg) {
    const d = cfg.depths;
    const alien = cfg.level >= 15;
    const immunities = [...new Set([
        ...(alien ? [stated("assimilator-class-features/alien-physiology", "disease", "immune to disease"), stated("assimilator-class-features/alien-physiology", "precision", "immune to precision damage")] : []),
        ...((d.jade ?? 0) >= 2 ? [stated(sub("jade"), "disease", "immune to disease")] : []),
        ...((d.hematite ?? 0) >= 1 ? [stated(sub("hematite"), "bleed", "immune to persistent bleed")] : []),
    ])];
    const refuses = new Set([
        ...(alien || (d.hematite ?? 0) >= 3 || (d.jade ?? 0) >= 4 ? ["drained"] : []),
        ...((d.jade ?? 0) >= 4 ? ["enfeebled"] : []),
    ]);
    const standing = [];
    if ((d.silver ?? 0) >= 1) standing.push({ slug: "argent-edge", feature: name("silver"), damageTags: ["silver"], modifiers: [] });
    if ((d.tin ?? 0) >= 4) standing.push({ slug: "sensory-bloom", feature: name("tin"), seesConcealed: stated(sub("tin"), 30, "Precise tremorsense 30 feet"), modifiers: [] });
    if (cfg.bondsOn.has("quicksilver-gait")) standing.push({ slug: "quicksilver-gait", feature: "Quicksilver Gait", unanswered: ["move"], modifiers: [] });
    return { iwr: immunities.length ? { immunities } : null, refuses, standing, blindFight: (d.tin ?? 0) >= 3 };
}

/* ------------------------------------------------------------------------------------------------ */
/*  The plugin                                                                                       */
/* ------------------------------------------------------------------------------------------------ */

export function growthsPlugin(cfg) {
    const has = (f) => cfg.feats.has(f);
    const g = cfg.growth;
    const uses = (m, key, most, scope = "day") => {
        const box = scope === "day" ? m.day.used : m.enc;
        if ((box[key] ?? 0) >= most) return false;
        box[key] = (box[key] ?? 0) + 1;
        return true;
    };

    /** Citrine, Crowned Fortune and Jade, on a die that has fallen and not been judged. */
    const fortune = (p) => {
        const { fight, owner, actor, roller, rolled, kind, degreeAt } = p;
        const m = stateOf(owner, cfg);
        if (!m.enc || !E.isUp(owner)) return;
        const mine = roller === owner;
        const degree = () => degreeAt(rolled.die);
        if (mine && kind === "save" && (p.domains ?? []).includes("fortitude") && degree() === E.SUCCESS && degreeAt(20) === E.CRITICAL_SUCCESS) {
            const jade = live(fight, owner, cfg, "jade");
            if (jade >= 4 ? m.enc.jadeRound !== fight.round : jade === 3 && uses(m, "jade", 1)) {
                m.enc.jadeRound = fight.round;
                E.changeDie(rolled, 20, owner, "Jade");
            }
        }
        const first = mine && kind === "strike" && owner.attacksMade === 0;
        // Imperial: declared before the roll, so it is spent whatever the die.
        if (first && cfg.bondsOn.has("crowned-fortune") && actor === owner && uses(m, "imperial", 1, "enc") && degree() === E.SUCCESS && degreeAt(20) === E.CRITICAL_SUCCESS) E.changeDie(rolled, 20, owner, "Crowned Fortune");
        const citrine = live(fight, owner, cfg, "citrine");
        if (!citrine) return;
        // Gilded Chance: one failed check rerolled, the second result kept; twice a day and +2 at Depth 2.
        const failed = (first && degree() <= E.FAILURE) || (mine && kind === "save" && degree() === E.CRITICAL_FAILURE);
        if (failed && uses(m, "gilded-chance", citrine >= 2 ? stated(sub("citrine"), 2, "Twice per day") : 1)) {
            const again = fight.rng.die(20);
            E.changeDie(rolled, citrine >= 2 && again < 20 ? Math.min(19, again + 2) : again, owner, "Citrine");
        }
        // Depth 3, once an encounter: an enemy's critical success on a save against you is a success.
        if (citrine >= 3 && kind === "save" && actor === owner && roller.side !== owner.side && degree() === E.CRITICAL_SUCCESS && E.distance(owner, roller) <= 30) {
            const face = [...Array(20).keys()].map((i) => 20 - i).find((f) => degreeAt(f) === E.SUCCESS);
            if (face && uses(m, "gilded-refusal", 1, "enc")) E.changeDie(rolled, face, owner, "Citrine");
        }
        // Turn of Fortune, once a day: any roll within 30 feet moved by 5 after it is seen.
        if (citrine >= 4 && !(m.day.used["turn-of-fortune"] >= 1) && E.distance(owner, roller) <= 30 && kind === "strike") {
            const enemy = roller.side !== owner.side;
            const to = enemy ? Math.max(2, rolled.die - 5) : Math.min(19, rolled.die + 5);
            const now = degree();
            const worthIt = enemy ? now === E.CRITICAL_SUCCESS && degreeAt(to) < now : (fight.fightsLeft ?? 1) <= 1 && now === E.FAILURE && degreeAt(to) >= E.SUCCESS;
            if (worthIt && uses(m, "turn-of-fortune", 1)) E.changeDie(rolled, to, owner, "Citrine");
        }
    };

    /** Whoever is rolling a save now: the roll's end is told without its kind. */
    let saving = null;

    return {
        id: "assimilator-growths",
        on: {
            encounterStart: ({ fight, owner }) => {
                const m = stateOf(owner, cfg);
                if (!m.enc) return;
                for (const k of ["imperial", "gilded-refusal", "cleansing"]) m.enc[k] = 0;
                Object.assign(m.enc, { dark: false, apart: false, wall: false, jadeRound: -1, leadRound: -1, chaseRound: -1, zincTypes: null });
                owner.effects = owner.effects.filter((e) => !["assim-pierce", "blind-hunter", "shadow-mantle", "battle-frame"].includes(e.slug));
                // Assimilate: what it took from a fallen creature's remains, in the ten minutes after that fight, for the rest of the day.
                const took = m.day.assimilated;
                if (took) E.addEffect(owner, { slug: "assimilated", feature: "Assimilate", resistances: { [took.type]: took.value }, modifiers: [] }, owner.id);
            },
            moved: ({ fight, owner, actor, from }) => zoneHooks.moved(fight, owner, actor, from),
            turnStart: ({ fight, owner, actor }) => {
                const m = stateOf(owner, cfg);
                if (!m.enc) return;
                hobbleHooks.turnStart(owner, actor);
                zoneHooks.turnStart(fight, owner, actor);
                if (actor !== owner) {
                    if (actor.side === owner.side) return;
                    // Argent Edge, Depth 4: no reactions until the end of its next turn.
                    if (actor.effects.some((e) => e.slug === "argent" && e.source === owner.id)) actor.reactionUsed = true;
                    // Null Weight, Depth 3: within 10 feet, spell attack rolls and spell DCs are 1 lower.
                    if (live(fight, owner, cfg, "lead") >= 3 && E.isUp(owner) && E.distance(owner, actor) <= 10) {
                        E.addEffect(actor, { slug: "null-weight", feature: name("lead"), modifiers: [{ domains: ["spell-attack", "spell-dc"], value: -1, type: "status" }], expiry: { of: actor.id, phase: "end", turns: 1 } }, owner.id);
                    }
                    return;
                }
                if (!E.isUp(owner)) return;
                // Reading Eye, Depth 2: a Recall Knowledge as a free action, and on a success allies find the creature easier to hit.
                if (live(fight, owner, cfg, "lapis-lazuli") >= 2) {
                    const foe = E.foesOf(fight, owner).sort((a, b) => E.distance(owner, a) - E.distance(owner, b))[0];
                    if (foe && E.judge(fight.rng.die(20), g.lore, levelDC(foe.level)) >= E.SUCCESS) {
                        E.addEffect(foe, { slug: "reading-eye", feature: name("lapis-lazuli"), modifiers: [{ domains: ["ac"], value: -stated(sub("lapis-lazuli"), 1, "+1 circumstance to attacks against it"), type: "untyped" }], expiry: { of: owner.id, phase: "start", turns: 1 } }, owner.id);
                    }
                }
            },
            turnEnd: ({ fight, owner, actor }) => {
                hobbleHooks.turnEnd(actor);
                zoneHooks.turnEnd(fight, owner, actor);
                const m = stateOf(owner, cfg);
                if (actor !== owner || !m.enc) return;
                drop(owner, "battle-frame");
                // The Thing That Wears You acts on its own, with your Strikes, while it is away.
                const thing = m.enc.apart ? fight.byId.get(m.enc.apart) : null;
                if (thing && E.isUp(thing)) fight.subTurn(thing, 3);
            },
            actionStart: ({ fight, owner, actor, action, choice }) => {
                const m = stateOf(owner, cfg);
                if (!m.enc) return;
                if (actor === owner) return void pierce(fight, owner, cfg, choice?.targets?.[0]);
                if (actor.side === owner.side) return;
                // Adamant Shell: never off-guard for being flanked.
                if (cfg.bondsOn.has("adamant-shell") && choice?.targets?.includes(owner) && guardFlank(fight, owner, actor, action)) {
                    E.addEffect(owner, { slug: "adamant-stance", feature: "Adamant Shell", modifiers: [{ domains: ["ac"], value: 2, type: "untyped" }] }, owner.id);
                }
                // Prism Reflection: a spell that targets only you, back at its caster unless it makes the Will save.
                if (action.spell && choice?.targets?.length === 1 && choice.targets[0] === owner && (!action.area || action.area.type === "single")
                    && live(fight, owner, cfg, "quartz") >= 4 && !owner.reactionUsed && E.isUp(owner) && uses(m, "reflection", 1)) {
                    owner.reactionUsed = true;
                    const label = item("assimilator-class-features/prism-reflection").name;
                    const [r] = E.saveAction(fight, owner, { action: { id: "prism-reflection", feature: label, kind: "save", dc: "class", save: "will", basic: false, damage: [], area: { type: "single" } }, targets: [actor] });
                    if (r && r.degree <= E.FAILURE) {
                        choice.countered = true;
                        const byType = new Map([].concat(action.damage ?? []).map((x) => [x?.type ?? action.type ?? "untyped", Math.round(E.averageOf(String(x?.formula ?? x)))]));
                        if (byType.size) E.dealDamage(fight, { actor: owner, target: actor, byType, feature: label });
                        E.applyEffects(fight, owner, actor, action.effects?.failure ?? action.onHit ?? [], label);
                    }
                }
            },
            actionEnd: ({ owner, actor, action }) => {
                const m = stateOf(owner, cfg);
                if (!m.enc) return;
                if (actor !== owner) return void drop(owner, "adamant-stance");
                // Battle Frame, Depth 2: after a Stride of 10 feet, the turn's next Strike is +1 to hit.
                if (["stride", "step"].includes(action.kind) && m.enc.moved >= 10 && (cfg.depths.bronze ?? 0) >= 2) {
                    E.addEffect(owner, { slug: "battle-frame", feature: name("bronze"), modifiers: [{ domains: ["attack"], value: stated(sub("bronze"), 1, "+1 circumstance bonus to hit"), type: "circumstance" }] }, owner.id);
                }
            },
            rollRolled: (p) => {
                saving = p.kind === "save" ? p.roller : null;
                fortune(p);
            },
            // Null Weight, Depth 2: the next save it made is behind it.
            rollJudged: ({ owner, roller }) => {
                if (!saving || saving !== roller) return;
                saving = null;
                roller.effects = roller.effects.filter((e) => !(e.slug === "null-touch" && e.source === owner.id));
            },
            strike: ({ fight, owner, actor, target, action, degree }) => {
                const m = stateOf(owner, cfg);
                if (!m.enc || actor !== owner || !action.assim) return;
                drop(owner, "battle-frame");
                // The Reservoir fed by your own ranged Strikes (Storm Battery).
                if (cfg.bondsOn.has("storm-battery") && action.range > 0) m.enc.charges = Math.min(cfg.reservoirMax(depthsNow(fight, owner, cfg)), m.enc.charges + 1);
                if (degree === E.CRITICAL_SUCCESS) {
                    if (live(fight, owner, cfg, "sapphire") >= 2) E.addEffect(target, { slug: "glacial", feature: name("sapphire"), slows: stated(sub("sapphire"), 5, "Speeds by 5 feet"), expiry: { of: target.id, phase: "end", turns: 1 } }, owner.id);
                    if (live(fight, owner, cfg, "silver") >= 4 && E.hasTrait(target, SUPERNATURAL)) {
                        target.reactionUsed = true;
                        E.addEffect(target, { slug: "argent", feature: name("silver"), modifiers: [], expiry: { of: target.id, phase: "end", turns: 1 } }, owner.id);
                    }
                    if (live(fight, owner, cfg, "ruby") >= 4 && E.cornerAt) {
                        const burn = (f, o, c) => E.dealDamage(f, { actor: o, target: c, byType: new Map([["fire", E.rollFormula("1d6", f.rng)]]), feature: name("ruby") });
                        addZone(fight, owner, { id: "furnace", feature: name("ruby"), point: E.cornerAt(target), size: 5, end: stated(sub("ruby"), burn, "a creature ending its turn there takes 1d6 fire") });
                    }
                }
                if (!E.isUp(target) && (depthsNow(fight, owner, cfg).jet ?? 0) >= 2) buffer(m, owner, stated(sub("jet"), 2, "Gain 2 temporary Hit Points"), name("jet"));
                // Kinetic Spurs and Battle Frame, Depth 4: on toward another enemy, half a Speed, once the one struck is down.
                const spurs = live(fight, owner, cfg, "carnelian") >= 4 || (degree === E.CRITICAL_SUCCESS && live(fight, owner, cfg, "bronze") >= 4);
                if (spurs && !E.isUp(target) && m.enc.chaseRound !== fight.round) {
                    const next = E.foesOf(fight, owner).sort((a, b) => E.distance(owner, a) - E.distance(owner, b))[0];
                    if (next && E.distance(owner, next) > 5) {
                        m.enc.chaseRound = fight.round;
                        E.offerReactiveStrikes(fight, owner, "move");
                        if (E.isUp(owner)) E.moveToward(fight, owner, next, Math.floor((owner.spec.speed ?? 25) / 2), 5);
                    }
                }
            },
            damage: ({ fight, owner, actor, target, byType }) => {
                const m = stateOf(owner, cfg);
                if (!m.enc) return;
                if (actor === owner && target.side !== owner.side && E.isUp(target)) {
                    if (live(fight, owner, cfg, "manganese") >= 2) E.addEffect(target, { slug: "rotted", feature: name("manganese"), modifiers: [], expiry: { of: target.id, phase: "end", turns: 1 } }, owner.id);
                    if (live(fight, owner, cfg, "lead") >= 2 && m.enc.leadRound !== fight.round) {
                        m.enc.leadRound = fight.round;
                        E.addEffect(target, { slug: "null-touch", feature: name("lead"), modifiers: [{ domains: ["saving-throw"], value: -stated(sub("lead"), 1, "1 status to its next save"), type: "status" }], expiry: { of: owner.id, phase: "start", turns: 2 } }, owner.id);
                    }
                    return;
                }
                // Living Armour: an ally within 15 feet hurt, and the symbiont learns the type.
                if (cfg.bondsOn.has("living-armour") && target !== owner && target.side === owner.side && actor && actor.side !== owner.side && !owner.reactionUsed && E.isUp(owner) && E.distance(owner, target) <= 15) {
                    const moon = cfg.moonstoneDepth(depthsNow(fight, owner, cfg), intact(owner, cfg));
                    const type = [...(byType?.entries() ?? [])].sort((a, b) => b[1] - a[1])[0]?.[0];
                    if (!moon || !type || m.enc.resisted.has(type) || m.enc.moonUses >= moon.uses) return;
                    owner.reactionUsed = true;
                    m.enc.moonUses += 1;
                    if (m.enc.resisted.size >= moon.types) m.enc.resisted.delete(m.enc.resisted.keys().next().value);
                    m.enc.resisted.set(type, moon.value);
                }
            },
            save: ({ fight, owner, actor, action }) => {
                const m = stateOf(owner, cfg);
                if (!m.enc) return;
                // Cleansing Light: the Flare ends a condition of value 1 on every ally inside it.
                if (actor === owner && action.mutation === "magnesium" && cfg.bondsOn.has("cleansing-light")) {
                    for (const a of E.alliesOf(fight, owner)) {
                        const c = E.distance(owner, a) <= action.area.size ? ailments(a, VALUED, 1)[0] : null;
                        if (c) E.applyEffects(fight, owner, a, [{ type: "remove", slug: c.slug }], "Cleansing Light");
                    }
                }
            },
            effectApplied: ({ fight, owner, target, effect }) => {
                if (target !== owner || effect.type !== "condition") return;
                const m = stateOf(owner, cfg);
                if (cfg.refuses.has(effect.slug)) {
                    if (effect.slug === "drained") owner.maxHp = Math.min(owner.spec.hp, owner.maxHp + owner.level * (effect.value ?? 1));
                    E.removeCondition(owner, effect.slug);
                    return;
                }
                // Shed Skin: the reaction, and five Hit Points of plate for each point of the condition.
                const held = owner.conditions.get(effect.slug);
                if (!has("shed-skin") || !m.enc || owner.reactionUsed || !held || !VALUED.includes(effect.slug) || held.value > stated("assimilator-feats/shed-skin", 2, "value 2 or lower")) return;
                const price = 5 * held.value;
                if (!cfg.unbreakable && m.day.plate - price < cfg.plate.threshold) return;
                owner.reactionUsed = true;
                if (!cfg.unbreakable) m.day.plate -= price;
                E.applyEffects(fight, owner, owner, [{ type: "remove", slug: effect.slug }], "Shed Skin");
            },
            beforeDamage: ({ fight, owner, actor, target, hit, byType }) => {
                // Diamond, Depth 2: persistent damage 2 lower (it arrives with no action under way).
                if (target !== owner || hit.amount <= 0 || actor?.acting || live(fight, owner, cfg, "diamond") < 2 || !owner.persistent.some((p) => byType?.has(p.type))) return;
                const r = Math.min(hit.amount, stated(sub("diamond"), 2, "persistent damage you take by 2"));
                hit.amount -= r;
                fight.telemetry.add(owner.seat, "mitigated", r, name("diamond"));
            },
            died: ({ fight, owner, target }) => {
                // Assimilate: one resistance of a creature of your level or lower, the day's first one worth having, once a day.
                if (has("assimilate") && target.side !== owner.side && target.level <= owner.level) {
                    const day = stateOf(owner, cfg).day;
                    const best = Object.entries(target.spec.iwr?.resistances ?? {}).filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1])[0];
                    if (best && !day.assimilated) day.assimilated = { type: best[0], value: best[1] };
                }
                // Second Heart: once a day, 1 Hit Point and stunned 1 instead of a death.
                const m = stateOf(owner, cfg);
                if (target !== owner || !cfg.bondsOn.has("second-heart") || !uses(m, "heart", 1)) return;
                stated("assimilator-bonds/second-heart", 1, "drop to 1 Hit Point and are stunned 1");
                owner.dead = false;
                owner.hp = 1;
                for (const s of ["dying", "unconscious"]) E.removeCondition(owner, s);
                E.addCondition(owner, { slug: "stunned", value: 1, source: null });
                fight.telemetry.add(owner.seat, "deaths", -1);
            },
        },
    };
}

/* ------------------------------------------------------------------------------------------------ */
/*  The actions                                                                                      */
/* ------------------------------------------------------------------------------------------------ */

export function growthActions(cfg) {
    const out = [];
    const d = cfg.depths;
    const has = (f) => cfg.feats.has(f);
    const g = cfg.growth;
    const at = (slug, n) => (d[slug] ?? 0) >= n;
    const ok = (slug, n) => (fight, actor) => !!fight && live(fight, actor, cfg, slug) >= n;
    const act = (slug) => item(`assimilator-class-features/${slug}`);
    const strikeOf = (actor, id) => actor.spec.actions.find((a) => a.id === id);
    const worth = (fight, actor, s, t, state) => E.scoreOf(fight, actor, { action: scoringStrike(fight, actor, cfg, s, t), targets: [t] }, state);

    /* --- The Channel's other shapes ------------------------------------------------------------- */
    const channels = (o) => ({
        kind: "custom", cost: 1, traits: ["attack"], assim: true, range: 120, ...o,
        score: (fight, actor, cand, state) => cand.targets.reduce((s, t) => s + worth(fight, actor, strikeOf(actor, "arcane-channel"), t, state), 0),
        run: (fight, actor, choice) => {
            const made = actor.attacksMade;
            const s = { ...strikeOf(actor, "arcane-channel"), feature: o.feature };
            o.pay?.(actor);
            for (const t of choice.targets) if (E.isUp(t) && E.isUp(actor)) {
                pierce(fight, actor, cfg, t);
                E.strike(fight, actor, { action: s, targets: [t] }, { attacksMade: made });
            }
            actor.attacksMade = made + choice.targets.length;
        },
    });
    if (at("cobalt", 4)) {
        const range = stated(sub("cobalt"), 120, "Range 120 feet");
        out.push(channels({
            id: "forked-channel", feature: act("forked-channel").name, perRound: act("forked-channel").system.frequency.max, allowed: ok("cobalt", 4),
            candidates: (fight, actor, state) => {
                const s = strikeOf(actor, "arcane-channel");
                const foes = E.foesOf(fight, actor).filter((f) => E.distance(actor, f) <= range && (!E.lineOfEffect || E.lineOfEffect(actor, f)));
                return s && foes.length > 1 ? [{ targets: foes.sort((a, b) => worth(fight, actor, s, b, state) - worth(fight, actor, s, a, state)).slice(0, 2) }] : [];
            },
        }));
    }
    if (cfg.bondsOn.has("storm-battery") && d.cobalt) {
        const price = stated("assimilator-class-features/storm-channel", 3, "Spend 3 charges");
        const cone = { area: { type: "cone", size: stated("assimilator-class-features/storm-channel", 15, "15-foot cone") } };
        out.push(channels({
            id: "storm-channel", feature: act("storm-channel").name, allowed: (fight, actor, m) => (m.enc?.charges ?? 0) >= price,
            pay: (actor) => { stateOf(actor, cfg).enc.charges -= price; },
            candidates: (fight, actor) => {
                if (!strikeOf(actor, "arcane-channel")) return [];
                const best = E.foesOf(fight, actor).filter((f) => E.distance(actor, f) <= 15).map((f) => E.areaTargets(fight, actor, cone, f)).sort((a, b) => b.length - a.length)[0];
                return best?.length > 1 ? [{ targets: best }] : [];
            },
        }));
    }

    /* --- Frame Rush: a Strike and a Trip, one action ---------------------------------------------- */
    if (at("bronze", 3)) {
        const label = act("frame-rush").name;
        const trip = {
            id: "frame-rush-trip", feature: label, kind: "check", skill: "athletics", against: "reflex", cost: 0, traits: ["attack"],
            effects: { criticalSuccess: [{ type: "condition", slug: "prone" }, { type: "damage", formula: "1d6", damageType: "bludgeoning" }], success: [{ type: "condition", slug: "prone" }], criticalFailure: [{ type: "condition", slug: "prone", self: true }] },
        };
        out.push({
            id: "frame-rush", kind: "custom", cost: 1, traits: ["attack"], assim: true, feature: label, perRound: act("frame-rush").system.frequency.max, allowed: ok("bronze", 3),
            candidates: (fight, actor) => E.foesOf(fight, actor).filter((f) => E.distance(actor, f) <= 5 && !E.has(f, "prone")).map((f) => ({ targets: [f] })),
            score: (fight, actor, cand, state) => worth(fight, actor, strikeOf(actor, "carapace-strike"), cand.targets[0], state)
                + E.scoreOf(fight, actor, { action: trip, targets: cand.targets }, { ...state, attacksMade: state.attacksMade + 1 }),
            run: (fight, actor, choice) => {
                const [t] = choice.targets;
                E.strike(fight, actor, { action: { ...strikeOf(actor, "carapace-strike"), feature: label }, targets: [t] });
                if (E.isUp(t) && E.isUp(actor)) E.checkAction(fight, actor, { action: trip, targets: [t] });
            },
        });
    }

    /* --- Conditions shed -------------------------------------------------------------------------- */
    if (at("pearl", 1)) out.push(cleanse(cfg, { id: "clear-tide", feature: act("clear-tide").name, cost: 0, self: true, frequency: { per: "day", max: 1 } }));
    if (at("pearl", 2)) {
        out.push(cleanse(cfg, { id: "cleansing-tide", feature: act("cleansing-tide").name, cost: act("cleansing-tide").system.actions.value, range: at("pearl", 3) ? stated(sub("pearl"), 30, "Range 30 feet") : 5,
            frequency: { per: "encounter", max: at("pearl", 4) ? stated(sub("pearl"), 2, "Twice per encounter") : 1 } }));
    }
    if (cfg.clause("white")) {
        out.push(cleanse(cfg, { id: "purify", feature: act("purify").name, cost: 0, range: 30, slugs: [...VALUED, ...PLAIN], most: Infinity,
            frequency: { per: "day", max: stated("assimilator-class-features/purify", Math.max(1, ...Object.values(d)), "per day equal to your highest Depth") } }));
    }

    /* --- Magic suppressed ------------------------------------------------------------------------- */
    const counter = { modifier: g.modifier + (at("cobalt", 3) ? 1 : 0), rank: g.rank };
    const ready = (fight, actor, on = null) => E.counteractValue?.(fight, actor, { ...counter, on }) ?? 0;
    if (at("quartz", 2)) {
        const it = act("prism-counteract");
        out.push({
            id: "prism-counteract", kind: "custom", cost: it.system.actions.value, traits: [], assim: true, feature: it.name, frequency: { per: "day", max: at("quartz", 4) ? 2 : 1 }, allowed: ok("quartz", 2),
            candidates: (fight, actor) => (ready(fight, actor) > 0 ? [{ targets: [] }] : []),
            score: (fight, actor) => ready(fight, actor),
            run: (fight, actor) => {
                const before = ready(fight, actor);
                E.counteractBest(fight, actor, counter);
                if (ready(fight, actor) < before && live(fight, actor, cfg, "quartz") >= 3) stateOf(actor, cfg).enc.quartz = true;
            },
        });
    }
    if (at("lead", 4)) {
        const it = act("null-field");
        const inside = (fight, actor) => E.foesOf(fight, actor).filter((f) => E.distance(actor, f) <= 15 && ready(fight, actor, f) > 0);
        out.push({
            id: "null-field", kind: "custom", cost: it.system.actions.value, traits: [], assim: true, feature: it.name, frequency: { per: "encounter", max: 1 }, allowed: ok("lead", 4),
            candidates: (fight, actor) => (inside(fight, actor).length ? [{ targets: [] }] : []),
            score: (fight, actor) => inside(fight, actor).reduce((s, f) => s + ready(fight, actor, f), 0),
            run: (fight, actor) => { for (const f of inside(fight, actor)) E.counteractBest(fight, actor, { ...counter, on: f }); },
        });
    }

    /* --- Darkness --------------------------------------------------------------------------------- */
    if (at("onyx", 2)) {
        const it = act("shadow-mantle");
        const size = stated("assimilator-class-features/shadow-mantle", 20, "20-foot emanation of magical darkness for 1 minute");
        out.push({
            id: "shadow-mantle", kind: "custom", cost: it.system.actions.value, traits: [], assim: true, feature: it.name, frequency: { per: "day", max: 1 }, allowed: ok("onyx", 2),
            candidates: (fight, actor) => (!stateOf(actor, cfg).enc.dark && E.foesOf(fight, actor).some((f) => E.distance(actor, f) <= size + (f.spec.speed ?? 25)) ? [{ targets: [] }] : []),
            // A fifth of what is aimed at it, over the fight that is left: kept for a fight worth it.
            score: (fight, actor) => (fight.fightsLeft > 1 && E.foesOf(fight, actor).length < 2 ? 0.3 : 0.6) * E.foesOf(fight, actor).reduce((s, f) => s + Math.max(0, E.threatPerAction(fight, f)), 0),
            run: (fight, actor) => {
                stateOf(actor, cfg).enc.dark = true;
                const guard = live(fight, actor, cfg, "onyx") >= 3 ? [{ domains: ["ac"], value: stated(sub("onyx"), 1, "+1 circumstance to AC"), type: "circumstance" }] : [];
                E.addEffect(actor, { slug: "shadow-mantle", feature: it.name, concealed: true, modifiers: guard, expiry: { of: actor.id, phase: "start", turns: 10 } }, actor.id);
                // Null Shroud: the darkness itself counteracts the magic inside it.
                if (cfg.bondsOn.has("null-shroud")) for (const f of E.foesOf(fight, actor)) if (E.distance(actor, f) <= size && ready(fight, actor, f) > 0) E.counteractBest(fight, actor, { ...counter, on: f });
            },
        });
    }

    /* --- For the others, and apart ------------------------------------------------------------------ */
    if (has("wall-of-me")) {
        const it = item("assimilator-feats/wall-of-me");
        const length = stated("assimilator-feats/wall-of-me", 10, "10-foot line of Carapace");
        const place = (fight, actor) => E.bestWall?.(fight, actor, { length, range: 10, kind: "wall", cover: true });
        out.push({
            id: "wall-of-me", kind: "custom", cost: 2, traits: [], assim: true, feature: it.name, frequency: { per: "encounter", max: 1 },
            candidates: (fight, actor) => { const w = place(fight, actor); return w ? [{ targets: [], wall: w }] : []; },
            score: (fight, actor, cand) => cand.wall.worth,
            run: (fight, actor, choice) => {
                E.addObstacle(fight, { id: "wall-of-me", owner: actor.id, kind: "wall", cover: true, squares: choice.wall.squares });
                stateOf(actor, cfg).enc.wall = true;
            },
        });
    }
    if (has("sympathetic-growth")) {
        const it = item("assimilator-feats/sympathetic-growth");
        /** Half of each resistance held now; physical as its three types. */
        const halves = (fight, actor) => Object.fromEntries(["bludgeoning", "piercing", "slashing", "acid", "cold", "electricity", "fire", "poison", "void", "mental"]
            .map((t) => [t, Math.floor(standingResistance(fight, actor, cfg, t).value / 2)]).filter(([, v]) => v > 0));
        out.push({
            id: "sympathetic-growth", kind: "custom", cost: 1, traits: ["manipulate"], assim: true, feature: it.name, frequency: { per: "day", max: 1 },
            candidates: (fight, actor) => (Object.keys(halves(fight, actor)).length ? E.alliesOf(fight, actor, false).filter((a) => E.isUp(a) && E.distance(actor, a) <= 5 && !a.spec.companionOf).map((a) => ({ targets: [a] })) : []),
            score: (fight, actor, cand) => {
                const h = halves(fight, actor);
                // One resistance: the one the foes' Strikes ask for.
                const asked = (t) => E.foesOf(fight, actor).filter((f) => f.spec.actions.some((a) => a.kind === "strike" && a.type === t)).length;
                cand.type = Object.keys(h).sort((a, b) => asked(b) * h[b] - asked(a) * h[a])[0];
                return 2 * h[cand.type] * asked(cand.type);
            },
            run: (fight, actor, choice) => {
                const h = halves(fight, actor);
                const type = choice.type ?? Object.keys(h)[0];
                if (type) E.addEffect(choice.targets[0], { slug: "sympathetic-growth", feature: it.name, resistances: { [type]: h[type] }, modifiers: [] }, actor.id);
            },
        });
    }
    if (has("the-thing-that-wears-you")) {
        const it = item("assimilator-feats/the-thing-that-wears-you");
        out.push({
            id: "the-thing-that-wears-you", kind: "custom", cost: 3, traits: [], assim: true, feature: it.name, frequency: { per: "day", max: 1 },
            allowed: (fight, actor, m) => !!fight && !m.enc.apart && (fight.fightsLeft ?? 1) <= 1,
            candidates: (fight, actor) => (E.foesOf(fight, actor).some((f) => E.distance(actor, f) <= 60) ? [{ targets: [] }] : []),
            // Another you for the rest of the fight, less what you are without it.
            score: (fight, actor) => (fight.round <= 2 ? 5 : 2) * Math.max(1, E.threatPerAction(fight, actor)),
            run: (fight, actor) => {
                const m = stateOf(actor, cfg);
                const foe = E.foesOf(fight, actor).sort((a, b) => E.distance(actor, a) - E.distance(actor, b))[0];
                const strikes = actor.spec.actions.filter((a) => a.kind === "strike" && !a.needsMoved && !a.perRound).map((a) => ({ ...scoringStrike(fight, actor, cfg, a, foe), assim: false, feature: it.name }));
                const thing = fight.summon(actor, { name: it.name, level: actor.level, hp: stated("assimilator-feats/the-thing-that-wears-you", actor.maxHp, "your Hit Points as its own"), ac: actor.spec.ac, speed: actor.spec.speed, perception: actor.spec.perception, saves: actor.spec.saves, classDC: actor.spec.classDC, size: "med", actions: strikes });
                m.enc.apart = thing.id;
                // Unarmoured and unmutated while it is away: no Depths (core's depthsNow), and the plate's runes gone from the AC.
                E.addEffect(actor, { slug: "unworn", feature: it.name, modifiers: [{ domains: ["ac"], value: -E.runes.potency(cfg.level), type: "untyped" }] }, actor.id);
            },
        });
    }
    return out;
}
