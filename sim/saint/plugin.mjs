/**
 * The Saint's plugin and the Default line's feats: the Sky (rolled once a day, applied to every creature), the tier
 * each fight is fought at, quick actions, the Gold Cloth cracking, and the reactions and daily uses the class and its
 * feats carry — Rise, Arayashiki, Twin Cosmo, Not by the Same Attack, Rising Cosmo, Saint's Vow, Burn Your Cosmo,
 * Second Ascension, Speed of Light, Heated-Up Cosmo, Burning Cosmo.
 *
 * `cfg` is built in `sim/saint.mjs`: `{ level, cloth, feats, forcedSky, armorItem, quick(tier), onTier, ... }`.
 */
import { item, stated } from "../content.mjs";
import * as E from "../engine.mjs";
import { MILDER, REF, TIERS, allowedNow, boonModifiers, dayTier, kill, lastFight, levelValue, rollSky, spendDay, stateOf, terrainOf, tierRank } from "./core.mjs";
import { areaPoint, banishedTurn, guardFlank, oddsOf, recall, zoneHooks } from "./field.mjs";

const F = (slug) => REF.feat(slug);

/* ------------------------------------------------------------------------------------------------ */
/*  The tier                                                                                         */
/* ------------------------------------------------------------------------------------------------ */

/** Put the tier's boon on the Saint: the boon effect's flat modifiers, and whatever the Cloth adds. */
export function setTier(fight, owner, cfg, tier) {
    const m = stateOf(owner);
    m.tier = tier;
    owner.effects = owner.effects.filter((e) => e.slug !== "saint-boon");
    if (tier !== "none") {
        const ref = REF.boon(tier, cfg.cloth.sign);
        // Golden Cosmo's half boon: each bonus halved, 1 at least.
        const modifiers = boonModifiers(ref).map((b) => (m.borrowed === "half" && tier === "ascendant" ? { ...b, value: Math.max(1, Math.floor(b.value / 2)) } : b));
        if (modifiers.length) E.addEffect(owner, { slug: "saint-boon", feature: item(ref).name, modifiers }, owner.id);
    }
    cfg.onTier?.(fight, owner, m, tier);
}

/* ------------------------------------------------------------------------------------------------ */
/*  The plugin                                                                                       */
/* ------------------------------------------------------------------------------------------------ */

export function corePlugin(cfg) {
    const { level, feats } = cfg;
    // Numbers the feats state in their text, read at build time so a drifted guide fails `check:sim`, not a fight.
    const N = {
        risingMax: feats.has("rising-cosmo") ? stated(F("rising-cosmo"), 3, "to a maximum of +3") : 0,
        nbtsaBonus: feats.has("not-by-the-same-attack") ? stated(F("not-by-the-same-attack"), 2, "+2 circumstance bonus to your AC and saving throw") : 0,
        nbtsaKept: feats.has("not-by-the-same-attack") ? stated(F("not-by-the-same-attack"), 5, "up to five distinct effects") : 0,
        vowBonus: feats.has("saints-vow") ? stated(F("saints-vow"), 1, "+1 circumstance bonus to attack rolls") : 0,
        vowFeet: feats.has("saints-vow") ? stated(F("saints-vow"), 30, "within 30 feet") : 0,
    };
    const rising = (owner, m, by = 1) => {
        if (!feats.has("rising-cosmo")) return;
        m.fight.rising = Math.min(N.risingMax, (m.fight.rising ?? 0) + by);
        const b = m.fight.rising;
        const modifiers = [{ domains: ["strike-damage"], value: b, type: "status" }, { domains: ["class-dc"], value: b, type: "status" }];
        if (b >= 2) modifiers.push({ domains: ["attack", "saving-throw"], value: 1, type: "status" });
        E.addEffect(owner, { slug: "rising-cosmo", feature: "Rising Cosmo", modifiers }, owner.id);
    };
    const crack = (owner, m) => {
        m.cracked = true;
        E.addEffect(owner, { slug: "cloth-cracked", feature: "The Cloth (cracked)", modifiers: [{ domains: ["ac"], value: -cfg.armorItem, type: "untyped" }] }, null);
    };
    // Cloth Resonance (12th): two of its four benefits, all four on a lit day; Runic Echo's property runes are the standard
    // armour's resistances, which no Technique can use, so the pair is Reactive Cloth and Cosmo Conduit.
    const resonates = (m, what) => feats.has("cloth-resonance") && (tierRank(m.dayTier) >= 1 || ["reactive", "conduit"].includes(what));
    const adaptKey = (actor, action) => `${actor.id}:${action?.id ?? "?"}`;
    const adapted = (m, actor, action) => (m.day.adapted ?? []).includes(adaptKey(actor, action));

    return {
        id: "saint",
        on: {
            encounterStart: ({ fight, owner }) => {
                const m = stateOf(owner);
                // The day's sky: rolled in the day's first fight, kept by the combatant for the rest of it.
                if (!m.sky) {
                    m.sky = rollSky(fight.rng, cfg.cloth.sign, cfg.forcedSky);
                    m.dayTier = dayTier(m.sky, cfg.cloth.sign, feats, m);
                    if (cfg.noSky) m.dayTier = "none";
                    m.dayBorrowed = m.borrowed ?? null;
                }
                m.borrowed = m.dayBorrowed;
                m.fight = {};
                m.perRound = {};
                m.quick = 0;
                // Terrain for every creature, softened for the Saint (Unfailing Cosmo) and its allies (Shelter).
                for (const c of fight.combatants) {
                    let aspect = m.sky.aspect;
                    if (c === owner && MILDER[aspect]) aspect = "none";
                    else if (c.side === owner.side && c !== owner && MILDER[aspect] && E.distance(c, owner) <= cfg.shelterFeet) aspect = MILDER[aspect];
                    const t = terrainOf(m.sky.sign, aspect);
                    c.memory.skyTerrain = t;
                    if (t?.modifiers.length) E.addEffect(c, { slug: "sky-terrain", feature: "The Sky", modifiers: t.modifiers }, null);
                    if (t?.ariesFirst) E.addEffect(c, { slug: "sky-aries-first", feature: "The Sky", modifiers: [{ domains: ["strike"], value: t.ariesFirst, type: "circumstance" }] }, null);
                }
                let tier = m.dayTier;
                // Burn Your Cosmo (15th): a free action on a day the sign is up, the Zenith Boon for the minute — spent on
                // the day's last fights, as many as it has uses (twice with Zenith Reach).
                const burns = feats.has("zenith-reach") ? 2 : 1;
                if (level >= 15 && m.sky.sign === cfg.cloth.sign && tier === "ascendant" && (m.day.burn ?? 0) < burns && burns - (m.day.burn ?? 0) >= (fight.fightsLeft ?? 1)) {
                    spendDay(m, "burn");
                    tier = "zenith";
                } else if (level >= 15 && m.sky.sign === cfg.cloth.sign && tier === "zenith" && (m.day.burn ?? 0) < burns && burns - (m.day.burn ?? 0) >= (fight.fightsLeft ?? 1)) {
                    // The day is Exalted already: the Zenith Boon goes out to the allies within 30 feet for the minute — what of it
                    // is not the Saint's own fist or Technique: its bonuses, and the Lion's extra action.
                    spendDay(m, "burn");
                    const ref = REF.boon("zenith", cfg.cloth.sign);
                    for (const a of E.alliesOf(fight, owner, false).filter((x) => E.isUp(x) && E.distance(owner, x) <= 30)) {
                        const modifiers = boonModifiers(ref);
                        if (modifiers.length) E.addEffect(a, { slug: "saint-boon-shared", feature: "Burn Your Cosmo", modifiers }, owner.id);
                        if (cfg.quick?.("zenith").quickened) E.addCondition(a, { slug: "quickened", value: 1, source: owner.id, feature: "Burn Your Cosmo" });
                    }
                }
                setTier(fight, owner, cfg, tier);
                if (feats.has("speed-of-sound") && tierRank(tier) >= 1) E.addEffect(owner, { slug: "speed-of-sound", feature: "Speed of Sound", speedBonus: 10 }, owner.id);
                cfg.begin?.(fight, owner, m);
                if (m.cracked) crack(owner, m);
                // Saint's Vow: the ward is chosen at the day's preparations — the ally with the lowest AC.
                if (feats.has("saints-vow") && !m.day.vow) m.day.vow = E.alliesOf(fight, owner, false).filter((a) => !a.spec.companionOf).sort((a, b) => a.spec.ac - b.spec.ac)[0]?.id;
                if (feats.has("rising-cosmo") && tierRank(tier) >= 1) rising(owner, m, 1);
            },
            turnStart: ({ fight, owner, actor }) => {
                const m = stateOf(owner);
                banishedTurn(fight, owner, actor);
                zoneHooks.turnStart(fight, owner, actor);
                if (actor.memory.noReactions === owner.id) actor.reactionUsed = true;
                if (actor !== owner) return cfg.turnStart?.(fight, owner, m, actor);
                // Quick actions, Strike or Stride only: the Leo boon's, Speed of Light's quickened (which do not stack).
                const own = cfg.quick?.(m.tier) ?? { quickened: 0, extra: 0 };
                const q = Math.max(own.quickened, m.fight.sol ? 1 : 0) + own.extra;
                m.quick = q;
                owner.actionsLeft += q;
                cfg.turnStart?.(fight, owner, m, actor);
            },
            turnEnd: ({ fight, owner, actor }) => {
                const m = stateOf(owner);
                if (actor === owner) {
                    m.quick = 0;
                    m.fight.vowMarks = new Map();
                } else zoneHooks.turnEnd(fight, owner, actor);
                cfg.turnEnd?.(fight, owner, m, actor);
            },
            moved: ({ fight, owner, actor, from }) => {
                zoneHooks.moved(fight, owner, actor, from);
                cfg.moved?.(fight, owner, stateOf(owner), actor, from);
            },
            forcedMove: ({ owner, actor, target, move }) => cfg.forcedMove?.(owner, actor, target, move),
            actionStart: ({ fight, owner, actor, action, choice }) => {
                const m = stateOf(owner);
                if (actor !== owner) {
                    if (actor.side !== owner.side) {
                        m.enemyAction = action;
                        const aimed = choice?.targets ?? [];
                        // The Sixth Sense (7th) refuses a flank and whoever is hidden; Reactive Cloth, all of it in the first round.
                        const reactive = fight.round === 1 && resonates(m, "reactive");
                        if (aimed.includes(owner) && (level >= 7 || reactive) && guardFlank(fight, owner, actor, action, reactive)) {
                            E.addEffect(owner, { slug: "sixth-sense", feature: level >= 7 ? "Sixth Sense" : "Cloth Resonance", modifiers: [{ domains: ["ac"], value: 2, type: "untyped" }] }, owner.id);
                        }
                        // Saint's Vow: an attempt to put a condition on the ward marks its maker as a wound would.
                        if (feats.has("saints-vow") && aimed.some((t) => t.id === m.day.vow)) {
                            const lists = [...Object.values(action.effects ?? {}), action.onHit, action.onCrit];
                            if (lists.some((l) => l?.some((e) => e.type === "condition" && !e.self))) (m.fight.vowMarks ??= new Map()).set(actor.id, true);
                        }
                        // Not by the Same Attack: +2 circumstance to AC and saves against an attack it has adapted to.
                        if (feats.has("not-by-the-same-attack") && (choice?.targets ?? []).includes(owner) && adapted(m, actor, action)) {
                            const v = N.nbtsaBonus;
                            E.addEffect(owner, { slug: "nbtsa", feature: "Not by the Same Attack", modifiers: [{ domains: ["ac", "saving-throw"], value: v, type: "circumstance" }] }, owner.id);
                        }
                    }
                    cfg.enemyActionStart?.(fight, owner, m, actor, action, choice);
                    return;
                }
                if (action.perRound) {
                    const key = action.perRoundKey ?? action.id;
                    const r = m.perRound[key];
                    m.perRound[key] = r?.round === fight.round ? { round: fight.round, n: r.n + 1 } : { round: fight.round, n: 1 };
                }
                if (action.shared === "attuned") spendDay(m, "attuned");
                if (action.shared === "overflow") {
                    spendDay(m, "overflow");
                    m.sinceOverflow = 0;
                    m.fight.overflow = (m.fight.overflow ?? 0) + 1;
                }
                const strikeLike = action.kind === "strike" ? !action.spellAttack : action.kind === "stride" || action.strikeLike;
                if (strikeLike && m.quick > 0) m.quick = Math.max(0, m.quick - (action.cost ?? 1));
                m.current = action;
                m.actionSeq = (m.actionSeq ?? 0) + 1;
                // Saint's Vow: +1 circumstance to attack a creature that harmed the Vow's ward since your last turn ended.
                const t = choice?.targets?.[0];
                if (feats.has("saints-vow") && t && m.fight.vowMarks?.has(t.id) && (action.kind === "strike" || (action.traits ?? []).includes("attack"))) {
                    E.addEffect(owner, { slug: "saints-vow", feature: "Saint's Vow", modifiers: [{ domains: ["attack"], value: N.vowBonus, type: "circumstance" }] }, owner.id);
                }
                if (action.onDone) m.castAt = areaPoint(choice);
                cfg.actionStart?.(fight, owner, m, action, choice);
            },
            actionEnd: ({ fight, owner, actor, action, choice }) => {
                const m = stateOf(owner);
                owner.effects = owner.effects.filter((e) => e.slug !== "nbtsa" && e.slug !== "saints-vow" && e.slug !== "sixth-sense");
                if (actor === owner) {
                    // What a Technique leaves behind once it has resolved, where it was set down.
                    action.onDone?.(fight, owner, m, m.castAt, choice);
                    m.castAt = null;
                    m.current = null;
                    cfg.actionEnd?.(fight, owner, m, action, choice);
                } else {
                    if (m.enemyAction === action) m.enemyAction = null;
                    cfg.enemyActionEnd?.(fight, owner, m, actor, action, choice);
                }
            },
            strike: (p) => {
                const { fight, owner, actor, target, degree } = p;
                const m = stateOf(owner);
                // Aries' terrain touches the first Strike a creature makes in an encounter.
                actor.effects = actor.effects.filter((e) => e.slug !== "sky-aries-first");
                if (target === owner && degree === E.CRITICAL_SUCCESS) rising(owner, m, 1);
                cfg.strike?.(p, m);
            },
            rollRolled: ({ fight, owner, roller, rolled, target, kind, degreeAt }) => {
                // Libra's domain is the die: Benefic and Exalted, the first natural 1 a day counts as a 10; Retrograde
                // and Malefic, the first natural 20. The Libra Cloth's own Balance is its boon's (cfg.balance).
                const t = roller.memory?.skyTerrain;
                if (t?.libra && !roller.memory.libraUsed) {
                    const want = t.aspect === "benefic" || t.aspect === "exalted" ? 1 : 20;
                    if (rolled.die === want) {
                        // The Sky is everybody's: nobody is credited for it.
                        E.changeDie(rolled, 10, null, "The Sky");
                        roller.memory.libraUsed = true;
                    }
                }
                if (roller === owner && cfg.balance) cfg.balance(owner, stateOf(owner), rolled);
                cfg.rolled?.(fight, owner, roller, rolled, { target, kind, degreeAt });
            },
            effectApplied: ({ fight, owner, actor, target, effect }) => {
                // Conditions the Saint, or an ally it shelters, cannot have (Pride of the Lion, Tenpōrin'in).
                if (effect?.type === "condition" && actor?.side !== owner.side && target.side === owner.side && cfg.immuneTo?.(owner, target)?.includes(effect.slug)) {
                    E.removeCondition(target, effect.slug);
                    return;
                }
                if (actor !== owner || effect?.type !== "effect") return;
                const slug = effect.effect?.slug;
                if (slug === "saint-kill") {
                    target.effects = target.effects.filter((e) => e.slug !== "saint-kill");
                    const f = effect.effect.hpFraction;
                    if (!f || target.hp <= target.maxHp * f) kill(fight, owner, target, effect.feature ?? owner.memory.saint?.current?.feature ?? "death");
                }
                cfg.effectApplied?.(fight, owner, stateOf(owner), target, effect);
            },
            beforeDamage: ({ fight, owner, actor, target, hit, physical }) => {
                const m = stateOf(owner);
                const enemy = actor && actor.side !== owner.side;
                if (target === owner && enemy) {
                    // Not by the Same Attack: the first damage from an attack is learned (on a lit day, before it lands);
                    // after that its damage is resisted by the level, twice the level with Adapt (a reaction).
                    if (feats.has("not-by-the-same-attack")) {
                        const action = m.enemyAction;
                        if (!adapted(m, actor, action) && tierRank(m.tier) >= 1) learn(m, actor, action);
                        if (adapted(m, actor, action)) {
                            let r = level;
                            if (!owner.reactionUsed && hit.amount > level) {
                                owner.reactionUsed = true;
                                r = 2 * level;
                            }
                            const prevented = Math.min(hit.amount, r);
                            hit.amount -= prevented;
                            fight.telemetry.add(owner.seat, "mitigated", prevented, "Not by the Same Attack");
                        }
                    }
                }
                cfg.beforeDamage?.(fight, owner, m, actor, target, hit, physical);
                // The Vow's Answer: the ward would drop while within 30 feet — Stride to it and it holds at 1.
                if (feats.has("saints-vow") && enemy && target.id === m.day.vow && !owner.reactionUsed && E.isUp(owner) && (m.sinceVow ?? 60) >= 60
                    && hit.amount >= target.hp + target.temp && E.distance(owner, target) <= Math.min(N.vowFeet, (owner.spec.speed ?? 25) + 5)) {
                    owner.reactionUsed = true;
                    m.sinceVow = 0;
                    E.moveToward(null, owner, target, 1000, 5);
                    const prevented = hit.amount - (target.hp + target.temp - 1);
                    hit.amount -= prevented;
                    fight.telemetry.add(owner.seat, "mitigated", prevented, "Saint's Vow");
                }
                if (target !== owner || hit.amount < owner.hp + owner.temp) return;
                // Rise (a reaction, once a day): stay at 1 Hit Point, wounded 1 more.
                if (feats.has("rise") && !owner.reactionUsed && !(m.day.rise > 0)) {
                    owner.reactionUsed = true;
                    spendDay(m, "rise");
                    hit.amount = owner.hp + owner.temp - 1;
                    E.addCondition(owner, { slug: "wounded", value: E.valueOf(owner, "wounded") + 1 });
                    fight.telemetry.add(owner.seat, "mitigated", 0, "Rise");
                    return;
                }
                // Arayashiki (19th, free, once a day): keep acting for the minute, never below 1 Hit Point.
                if (level >= 19 && !cfg.noArayashiki && !(m.day.arayashiki > 0)) {
                    spendDay(m, "arayashiki");
                    m.fight.arayashiki = true;
                }
                if (m.fight.arayashiki) {
                    const prevented = hit.amount - (owner.hp + owner.temp - 1);
                    hit.amount -= prevented;
                    fight.telemetry.add(owner.seat, "mitigated", prevented, "Arayashiki");
                }
            },
            damage: ({ fight, owner, actor, target, amount }) => {
                const m = stateOf(owner);
                if (feats.has("saints-vow") && target.id === m.day.vow && actor && actor.side !== owner.side) (m.fight.vowMarks ??= new Map()).set(actor.id, true);
                if (target === owner && actor && actor.side !== owner.side) {
                    if (feats.has("not-by-the-same-attack")) learn(m, actor, m.enemyAction);
                    if (!m.fight.halved && owner.hp <= owner.maxHp / 2) {
                        m.fight.halved = true;
                        rising(owner, m, 1);
                    }
                }
                cfg.damage?.(fight, owner, m, actor, target, amount);
            },
            downed: ({ fight, owner, target }) => {
                const m = stateOf(owner);
                if (target === owner) {
                    // Self-Mending: the Cloth that would crack gives temporary Hit Points instead, once a fight.
                    if (resonates(m, "mending") && !m.fight.mended) {
                        m.fight.mended = true;
                        owner.temp = Math.max(owner.temp, level);
                    } else crack(owner, m);
                    rising(owner, m, 1);
                    return;
                }
                // Twin Cosmo (8th, a reaction once a day): an ally within 30 feet drops — a Technique answers.
                if (feats.has("twin-cosmo") && target.side === owner.side && !target.spec.companionOf && E.isUp(owner) && !owner.reactionUsed
                    && !(m.day.twinCosmo > 0) && owner.focus >= 1 && E.distance(owner, target) <= 30) twinCosmo(fight, owner, m);
            },
            died: ({ fight, owner, target }) => {
                if (target.side !== owner.side) recall(fight, owner);
            },
            encounterEnd: ({ fight, owner }) => {
                const m = stateOf(owner);
                // Arayashiki ends: dying 3, the Cloth shattered.
                if (m.fight.arayashiki && !owner.dead) {
                    owner.hp = 0;
                    E.addCondition(owner, { slug: "unconscious" });
                    owner.conditions.set("dying", { slug: "dying", value: 3, source: null, expiry: null });
                    m.cracked = true;
                }
            },
            rest: ({ owner, minutes }) => {
                const m = stateOf(owner);
                m.sinceVow = (m.sinceVow ?? 60) + (minutes ?? 10);
                m.sinceOverflow = (m.sinceOverflow ?? 60) + (minutes ?? 10);
                // Cosmo Conduit: once a day a Refocus gives two points.
                if (resonates(m, "conduit") && !m.day.conduit && owner.focus < owner.focusMax) {
                    spendDay(m, "conduit");
                    owner.focus += 1;
                }
                // Aries' Cloth Mending repairs a cracked Cloth in ten minutes.
                if (cfg.mendsCloth) m.cracked = false;
                cfg.rest?.(owner, m);
            },
        },
    };

    function learn(m, actor, action) {
        if (!action || adapted(m, actor, action)) return;
        const list = (m.day.adapted ??= []);
        list.push(adaptKey(actor, action));
        if (list.length > N.nbtsaKept) list.shift();
    }

    function twinCosmo(fight, owner, m) {
        const options = owner.spec.actions.filter((a) => a.technique && a.resource?.focus && (a.cost ?? 2) <= 2 && ["save", "strike", "custom"].includes(a.kind) && allowedNow(fight, owner, { ...a, cost: 0 }, {}));
        let best = null;
        for (const a of options) {
            if (a.kind === "custom") {
                for (const cand of a.candidates(fight, owner, owner)) {
                    const s = a.score(fight, owner, { action: a, ...cand }, owner);
                    if (!best || s > best.s) best = { a, targets: cand.targets, choice: { action: a, ...cand }, s };
                }
                continue;
            }
            for (const f of E.foesOf(fight, owner)) {
                if (E.distance(owner, f) > (a.range ?? 30) && !["emanation", "cone", "line"].includes(a.area?.type)) continue;
                const targets = a.area && a.area.type !== "single" ? E.areaTargets(fight, owner, a, f) : [f];
                if (!targets.length) continue;
                const s = E.scoreOf(fight, owner, { action: a, targets }, owner);
                if (!best || s > best.s) best = { a, targets, s };
            }
        }
        if (!best) return;
        owner.reactionUsed = true;
        spendDay(m, "twinCosmo");
        owner.focus -= 1;
        const action = { ...best.a, feature: "Twin Cosmo" };
        if (action.kind === "custom") action.run(fight, owner, { ...best.choice, action });
        else if (action.kind === "save") E.saveAction(fight, owner, { action, targets: best.targets });
        else E.strike(fight, owner, { action, targets: best.targets }, { reaction: true });
    }
}

/* ------------------------------------------------------------------------------------------------ */
/*  The feats' actions                                                                               */
/* ------------------------------------------------------------------------------------------------ */

export function featActions(ctx, cfg) {
    const { feats, level } = ctx;
    const out = [];
    const threat = (fight, actor) => Math.max(1, E.threatPerAction(fight, actor));
    if (feats.has("heated-up-cosmo")) {
        out.push({
            id: "heated-up-cosmo", feature: "Heated-Up Cosmo", kind: "custom", cost: 1, traits: ["concentrate", "saint"], frequency: { per: "day", max: 1 },
            allowed: (fight, actor) => actor.focus === 0 && actor.focusMax > 0,
            candidates: () => [{ targets: [] }],
            score: (fight, actor, cand, state) => ((state.actionsLeft ?? 0) >= 3 && fight.round <= 4 ? 1.5 * threat(fight, actor) : 0),
            run: (fight, actor) => (actor.focus = Math.min(actor.focusMax, actor.focus + 1)),
        });
    }
    if (feats.has("burning-cosmo")) {
        const ref = F("burning-cosmo");
        const mod = ctx.intimidation;
        const range = stated(ref, 60, "within 60 feet");
        out.push({
            id: "demoralize", feature: "Burning Cosmo", kind: "check", cost: 1, skill: "intimidation-demoralize", against: "will", range, oncePerTarget: true,
            traits: ["auditory", "concentrate", "emotion", "fear", "mental"],
            effects: { success: [{ type: "condition", slug: "frightened", value: 1 }], criticalSuccess: [{ type: "condition", slug: "frightened", value: 2 }] },
        });
        // On a lit day, every enemy in a 30-foot emanation at once — rolled as each one's Will save against the
        // Demoralize's DC (10 + the modifier), the same odds read from the other side of the die.
        const wave = { id: "burning-cosmo-wave", feature: "Burning Cosmo", kind: "save", dc: 10 + mod, save: "will", basic: false, damage: [],
            area: { type: "emanation", size: stated(ref, 30, "30-foot emanation") }, effects: { failure: [{ type: "condition", slug: "frightened", value: 1 }], criticalFailure: [{ type: "condition", slug: "frightened", value: 2 }] } };
        out.push({
            ...wave, kind: "custom", cost: 1, needsTier: "ascendant", traits: ["concentrate", "emotion", "fear", "mental"],
            candidates: (fight, actor) => {
                const t = E.areaTargets(fight, actor, wave, null).filter((f) => !f.immuneTo.has(`demoralize:${actor.id}`));
                return t.length > 1 ? [{ targets: t }] : [];
            },
            score: (fight, actor, cand, state) => E.scoreOf(fight, actor, { ...cand, action: wave }, state),
            run: (fight, actor, choice) => {
                E.saveAction(fight, actor, { action: wave, targets: choice.targets });
                for (const t of choice.targets) t.immuneTo.add(`demoralize:${actor.id}`);
            },
        });
    }
    if (feats.has("second-ascension") && level >= 12) {
        out.push({
            id: "second-ascension", feature: "Second Ascension", kind: "custom", cost: 1, traits: ["concentrate", "saint"],
            allowed: (fight, actor, m) => lastFight(fight) && !(m.day.secondAscension > 0) && (tierRank(m.tier) < 2),
            candidates: () => [{ targets: [] }],
            score: (fight, actor) => (fight.round <= 2 ? 3 : 1) * threat(fight, actor),
            run: (fight, actor) => {
                const m = stateOf(actor);
                spendDay(m, "secondAscension");
                // A boon Golden Cosmo lent becomes the Saint's own day; the Saint's own day becomes Exalted.
                const lent = m.borrowed && m.tier === "ascendant";
                m.borrowed = null;
                setTier(fight, actor, cfg, lent ? "ascendant" : TIERS[tierRank(m.tier) + 1]);
            },
        });
    }
    if (feats.has("speed-of-light") && level >= 14) {
        out.push({
            id: "speed-of-light", feature: "Speed of Light", kind: "custom", cost: 1, traits: ["concentrate", "saint"], frequency: { per: "day", max: 1 },
            allowed: (fight, actor, m) => lastFight(fight) && !m.fight.sol,
            candidates: () => [{ targets: [] }],
            score: (fight, actor) => (fight.round <= 2 ? 2.5 : 0.5) * threat(fight, actor),
            run: (fight, actor) => {
                stateOf(actor).fight.sol = true;
                // "You also do not trigger reactions based on your movement."
                E.addEffect(actor, { slug: "speed-of-light", feature: "Speed of Light", unanswered: ["move"] }, actor.id);
            },
        });
    }
    if (feats.has("entrust-your-cosmo") && level >= 18) out.push(entrust(ctx));
    return out;
}

/**
 * Entrust Your Cosmo (18th): every Focus Point left, given to the ally whose turns are worth most — +1 status to attacks,
 * saves and skills and temporary Hit Points; with 2, 1d6 of the Cloth's element a Strike; with 3, quickened. The Saint is
 * enfeebled 1 for it. The Last Gift (dying 3 for one more) is a death the policy never chooses.
 */
function entrust(ctx) {
    const ref = F("entrust-your-cosmo");
    stated(ref, 1, "A +1 status bonus to attack rolls, saving throws, and skill checks");
    const die = stated(ref, "1d6", "additional 1d6 damage of your Cloth's element");
    const threat = (fight, c) => Math.max(1, E.threatPerAction(fight, c));
    const best = (fight, actor) => E.alliesOf(fight, actor, false)
        .filter((a) => E.isUp(a) && !a.spec.companionOf && !a.memory.entrusted && E.distance(actor, a) <= (tierRank(stateOf(actor).tier) >= 1 ? 30 : 5))
        .sort((a, b) => threat(fight, b) - threat(fight, a))[0];
    const worth = (fight, ally, n) => 3 * (0.15 * threat(fight, ally) + (n >= 2 ? 0.6 * 3.5 * 2 : 0) + (n >= 3 ? 0.8 * threat(fight, ally) : 0)) + 0.5 * ctx.level;
    return {
        id: "entrust-your-cosmo", feature: "Entrust Your Cosmo", kind: "custom", cost: 2, traits: ["concentrate", "saint"],
        allowed: (fight, actor, m) => actor.focus >= 1 && !m.fight.entrusted && (m.day.entrusted ?? 0) < 1,
        candidates: (fight, actor) => (best(fight, actor) ? [{ targets: [best(fight, actor)] }] : []),
        score: (fight, actor, cand) => worth(fight, cand.targets[0], actor.focus) - actor.focus * threat(fight, actor),
        run: (fight, actor, choice) => {
            const [ally] = choice.targets;
            const n = Math.min(3, actor.focus);
            const m = stateOf(actor);
            actor.focus = 0;
            m.fight.entrusted = true;
            spendDay(m, "entrusted");
            ally.memory.entrusted = true;
            ally.temp = Math.max(ally.temp, ctx.level);
            E.addEffect(ally, { slug: "entrusted", feature: "Entrust Your Cosmo", modifiers: [{ domains: ["attack", "saving-throw", "skill"], value: 1, type: "status" }],
                ...(n >= 2 ? { extraDamage: [{ damage: die, type: ctx.cloth.element ?? "force" }] } : {}), ...(n >= 3 ? { seesConcealed: 1000 } : {}) }, actor.id);
            if (n >= 3) E.addCondition(ally, { slug: "quickened", value: 1, source: actor.id, feature: "Entrust Your Cosmo" });
            E.addCondition(actor, { slug: "enfeebled", value: 1, feature: "Entrust Your Cosmo" });
        },
    };
}

/** What a death rider adds to a save's worth, which the engine prices at nothing: the Hit Points it would take, by its odds. */
function killWorth(fight, actor, action, targets) {
    const effects = action.effects ?? {};
    const deadly = DEGREES.map((d) => effects[d]?.find((e) => e.effect?.slug === "saint-kill"));
    if (!deadly.some(Boolean)) return 0;
    return targets.reduce((sum, t) => {
        if (t.side === actor.side) return sum;
        const p = oddsOf(fight, actor, action, t);
        const left = t.hp + t.temp;
        return sum + deadly.reduce((s, e, d) => s + (e && (!e.effect.hpFraction || t.hp <= t.maxHp * e.effect.hpFraction) ? p[d] * (left + E.threatPerAction(fight, t)) : 0), 0);
    }, 0);
}
const DEGREES = ["criticalFailure", "failure", "success", "criticalSuccess"];

/** The Saint's policy: every gate in `allowedNow`, and a free twin preferred to its paid one. */
export function policy(cfg = {}) {
    return {
        score: (cand, { fight, actor, state, base: plain }) => {
            // What a Cloth adds to a choice the engine cannot see the rest of (The Crossing's second sword).
            const base = Number.isFinite(plain) ? plain + (cfg.worth?.(fight, actor, cand, state) ?? 0) : plain;
            if (!allowedNow(fight, actor, cand.action, state)) return 0;
            if (cand.action.targetOk && !(cand.targets ?? []).every(cand.action.targetOk)) return 0;
            if (!Number.isFinite(base)) return undefined;
            const extra = cand.action.kind === "save" ? killWorth(fight, actor, cand.action, cand.targets) : 0;
            if (cand.action.free) return (base + extra) * 1.05;
            return base + extra;
        },
    };
}

export { levelValue };
