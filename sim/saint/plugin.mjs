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
        const modifiers = boonModifiers(ref);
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
                    m.dayTier = dayTier(m.sky, cfg.cloth.sign, feats);
                }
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
                }
                setTier(fight, owner, cfg, tier);
                if (m.cracked) crack(owner, m);
                // Saint's Vow: the ward is chosen at the day's preparations — the ally with the lowest AC.
                if (feats.has("saints-vow") && !m.day.vow) m.day.vow = E.alliesOf(fight, owner, false).filter((a) => !a.spec.companionOf).sort((a, b) => a.spec.ac - b.spec.ac)[0]?.id;
                if (feats.has("rising-cosmo") && tierRank(tier) >= 1) rising(owner, m, 1);
            },
            turnStart: ({ fight, owner, actor }) => {
                const m = stateOf(owner);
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
                }
                cfg.turnEnd?.(fight, owner, m, actor);
            },
            actionStart: ({ fight, owner, actor, action, choice }) => {
                const m = stateOf(owner);
                if (actor !== owner) {
                    if (actor.side !== owner.side) {
                        m.enemyAction = action;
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
                cfg.actionStart?.(fight, owner, m, action, choice);
            },
            actionEnd: ({ fight, owner, actor, action, choice }) => {
                const m = stateOf(owner);
                owner.effects = owner.effects.filter((e) => e.slug !== "nbtsa" && e.slug !== "saints-vow");
                if (actor === owner) {
                    m.current = null;
                    cfg.actionEnd?.(fight, owner, m, action, choice);
                } else if (m.enemyAction === action) m.enemyAction = null;
            },
            strike: (p) => {
                const { fight, owner, actor, target, degree } = p;
                const m = stateOf(owner);
                // Aries' terrain touches the first Strike a creature makes in an encounter.
                actor.effects = actor.effects.filter((e) => e.slug !== "sky-aries-first");
                if (target === owner && degree === E.CRITICAL_SUCCESS) rising(owner, m, 1);
                cfg.strike?.(p, m);
            },
            rollRolled: ({ fight, owner, roller, rolled }) => {
                // Libra's domain is the die: Benefic and Exalted, the first natural 1 a day counts as a 10; Retrograde
                // and Malefic, the first natural 20. The Libra Cloth's own Balance is its boon's (cfg.balance).
                const t = roller.memory?.skyTerrain;
                if (t?.libra && !roller.memory.libraUsed) {
                    const want = t.aspect === "benefic" || t.aspect === "exalted" ? 1 : 20;
                    if (rolled.die === want) {
                        rolled.die = 10;
                        roller.memory.libraUsed = true;
                    }
                }
                if (roller === owner && cfg.balance) cfg.balance(owner, stateOf(owner), rolled);
            },
            effectApplied: ({ fight, owner, actor, target, effect }) => {
                if (actor !== owner || effect?.type !== "effect") return;
                const slug = effect.effect?.slug;
                if (slug === "saint-kill") {
                    target.effects = target.effects.filter((e) => e.slug !== "saint-kill");
                    const f = effect.effect.hpFraction;
                    if (!f || target.hp <= target.maxHp * f) kill(fight, owner, target, effect.feature ?? owner.memory.saint?.current?.feature ?? "death");
                }
                cfg.effectApplied?.(fight, owner, stateOf(owner), target, effect);
            },
            beforeDamage: ({ fight, owner, actor, target, hit }) => {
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
                cfg.beforeDamage?.(fight, owner, m, actor, target, hit);
                // The Vow's Answer: the ward would drop while within 30 feet — Stride to it and it holds at 1.
                if (feats.has("saints-vow") && enemy && target.id === m.day.vow && !owner.reactionUsed && E.isUp(owner) && !m.day.vowSaved
                    && hit.amount >= target.hp + target.temp && E.distance(owner, target) <= N.vowFeet) {
                    owner.reactionUsed = true;
                    m.day.vowSaved = true;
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
                if (level >= 19 && !(m.day.arayashiki > 0)) {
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
                    crack(owner, m);
                    rising(owner, m, 1);
                    return;
                }
                // Twin Cosmo (8th, a reaction once a day): an ally within 30 feet drops — a Technique answers.
                if (feats.has("twin-cosmo") && target.side === owner.side && !target.spec.companionOf && E.isUp(owner) && !owner.reactionUsed
                    && !(m.day.twinCosmo > 0) && owner.focus >= 1 && E.distance(owner, target) <= 30) twinCosmo(fight, owner, m);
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
            rest: ({ owner }) => {
                const m = stateOf(owner);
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
        const options = owner.spec.actions.filter((a) => a.technique && a.resource?.focus && (a.cost ?? 2) <= 2 && ["save", "strike"].includes(a.kind) && allowedNow(fight, owner, { ...a, cost: 0 }, {}));
        let best = null;
        for (const a of options) {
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
        if (action.kind === "save") E.saveAction(fight, owner, { action, targets: best.targets });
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
            allowed: (fight, actor, m) => lastFight(fight) && !(m.day.secondAscension > 0) && tierRank(m.tier) < 2,
            candidates: () => [{ targets: [] }],
            score: (fight, actor) => (fight.round <= 2 ? 3 : 1) * threat(fight, actor),
            run: (fight, actor) => {
                const m = stateOf(actor);
                spendDay(m, "secondAscension");
                setTier(fight, actor, cfg, TIERS[tierRank(m.tier) + 1]);
            },
        });
    }
    if (feats.has("speed-of-light") && level >= 14) {
        out.push({
            id: "speed-of-light", feature: "Speed of Light", kind: "custom", cost: 1, traits: ["concentrate", "saint"], frequency: { per: "day", max: 1 },
            allowed: (fight, actor, m) => lastFight(fight) && !m.fight.sol,
            candidates: () => [{ targets: [] }],
            score: (fight, actor) => (fight.round <= 2 ? 2.5 : 0.5) * threat(fight, actor),
            run: (fight, actor) => (stateOf(actor).fight.sol = true),
        });
    }
    return out;
}

/** The Saint's policy: every gate in `allowedNow`, and a free twin preferred to its paid one. */
export function policy() {
    return {
        score: (cand, { fight, actor, state, base }) => {
            if (!allowedNow(fight, actor, cand.action, state)) return 0;
            if (cand.action.targetOk && !(cand.targets ?? []).every(cand.action.targetOk)) return 0;
            if (cand.action.free && Number.isFinite(base)) return base * 1.05;
            return undefined;
        },
    };
}

export { levelValue };
