/**
 * ♎ Libra — the Weapons, as a kit for `sim/saint.mjs` (the contract is `cloths.mjs`'s header).
 *
 * Summoning an Arm is a free action and sets the last one down, so a turn may use several: the **Twin Swords** (agile,
 * finesse, The Crossing's bleed and opening, deadly from 8th), the **Nunchaku** (Rebound Rhythm's second Strike once a
 * turn), the **Sanjiegun** (The Whirling Circle, a Strike at everyone in reach) and the **Tridents** for their reach. The
 * Arm in hand as the turn ends is the one its Art answers with until the next (`holdFor`): the Tridents against foes still
 * to come (Setting the Tide), the Shields against those beside the Saint (The Twin Bulwark). Every Libra weapon runs on **The Arms Advance** — its potency and striking read from the Cloth's own
 * `ItemAlteration` brackets, a fifth die at 19th (Athena's Temper) — and on Cosmo Strike's untyped +1 a die, and the
 * second Strike each turn is the other half of the pair and takes the **twin** bonus (a player alternates hands).
 *
 * The Ascendant Boon (The Balance) reads its own brackets, one tier higher, and holds two Arms' Arts at once (the Tonfa's
 * Turning Guard — its parry with no action and its riposte — beside the Shields' or the Tridents'); Zenith holds all six.
 * The first natural 1 of the day counts as a 10 (the hour is the simulated day). At Zenith, Rozan Hyaku Ryū Ha once a round.
 */
import { item, stated, weapon as weaponOf } from "../content.mjs";
import * as E from "../engine.mjs";
import { REF, TIERS, bracket, chargeStrike, multiStrike, stateOf, tierRank } from "./core.mjs";
import { boonSave } from "./cloths.mjs";

const W = (name) => `saint-class-features/libra-weapons/${name}`;
const ART = (name) => `saint-class-features/libra-arts/${name}`;
const T = (slot, name) => `saint-techniques/${slot}/${name}`;
const ARMS = ["twin-sword", "trident", "nunchaku", "shield", "sanjiegun", "tonfa"];

const libra = {
    id: "libra", sign: "libra", name: "Libra — the Weapons", role: "offense", element: "force",
    ref: "saint-class-features/cloths/libra-the-weapons",
    techniques: [T("slot-1-signature", "rozan-sho-ryu-ha"), T("slot-2", "the-twelve-arms"), T("slot-3-cloth-ability", "rozan-ryu-hi-sho"), T("slot-4-ultimate", "athenas-arsenal-overdrive")],
    usesWeapons: true,
    build(ctx) {
        const cloth = item(this.ref);
        const L = ctx.level;
        const alter = (it, property) => it.system.rules.filter((r) => r.key === "ItemAlteration" && r.property === property);
        // The Arms Advance: potency and striking by level, a fifth die at 19th; The Balance's brackets one tier higher.
        const advance = (tier) => {
            const src = tier === "none" ? cloth : item(REF.boon(tier, "libra"));
            const potency = Math.max(0, ...alter(src, "runes-potency").map((r) => bracket(r.value, L) ?? 0));
            const striking = Math.max(0, ...alter(src, "runes-striking").filter((r) => !r.predicate?.some((p) => p?.gte && L < p.gte[1])).map((r) => bracket(r.value, L) ?? 0));
            const fifth = Math.max(0, ...alter(cloth, "damage-dice-number").filter((r) => !r.predicate?.some((p) => p?.gte && L < p.gte[1])).map((r) => Number(r.value)));
            const base = tier === "none" ? null : advance("none");
            return {
                potency: Math.max(potency, base?.potency ?? 0, E.runes.potency(L)),
                dice: Math.min(5, Math.max(1 + striking, fifth, base?.dice ?? 0, E.runes.strikingDice(L))),
            };
        };
        const cosmoPerDie = /value/.test(JSON.stringify(cloth.system.rules.find((r) => r.slug === "cosmo-strike-libra"))) ? 1 : 0;
        const deadly = L >= 14 ? stated(ART("the-crossing"), "deadly-d10", "d10") : L >= 8 ? stated(ART("the-crossing"), "deadly-d8", "deadly d8") : null;
        const strikeOf = (arm, tier, { id, twin = false, extraTraits = [] } = {}) => {
            const w = arm === "shield" ? { name: "Libra Shield", die: "d6", type: "bludgeoning", traits: ["magical", "twin", "shove"], reach: 5 } : weaponOf(W(`libra-${arm}-right`));
            const adv = advance(tier);
            // Athena's Temper (19th): a property rune of choice on every Arm, one the standard gear's do not repeat (shock).
            const rune = L >= 19 ? [{ formula: "1d6", type: "electricity" }] : [];
            const s = E.weaponStrike(ctx.c, {
                ...(rune.length ? { extra: rune } : {}),
                id, name: w.name, die: w.die, type: w.type, attribute: ctx.key, traits: [...w.traits.filter((t) => !/^thrown|^versatile|^reach$/.test(t)), ...extraTraits],
                bonusDamage: cosmoPerDie * adv.dice + (twin ? adv.dice : 0), itemBonus: adv.potency - E.runes.potency(L), reach: arm === "trident" && L >= 8 ? stated(ART("setting-the-tide"), 15, "15 feet") : w.traits.some((t) => /^reach/.test(t)) ? 10 : 5,
            });
            return { ...s, damage: s.damage.replace(/^\d+/, String(adv.dice)), libra: true, arm, feature: w.name };
        };
        const swords = TIERS.map((tier) => ({ ...strikeOf("twin-sword", tier, { id: tier === "none" ? "libra-twin-swords" : `libra-twin-swords-${tier}`, extraTraits: deadly ? [deadly] : [] }), tier }));
        const tonfa = (tier) => strikeOf("tonfa", tier, { id: `libra-tonfa-${tier}` });
        ctx.modelled.add(cloth.name);
        ctx.modelled.add(item(ART("the-crossing")).name);
        ctx.modelled.add(item(W("libra-twin-sword-right")).name);
        ctx.modelled.add(item(W("libra-twin-sword-left")).name);
        ctx.modelled.add("Summon an Arm");
        for (const art of ["setting-the-tide", "rebound-rhythm", "the-twin-bulwark", L >= 8 ? "the-whirling-circle-greater" : "the-whirling-circle", ...(L >= 14 ? ["the-twin-bulwark-riposte"] : [])]) ctx.modelled.add(item(ART(art)).name);
        if (L >= 19) ctx.modelled.add("Athena's Temper");
        const each = (make) => Object.fromEntries(TIERS.map((tier) => [tier, make(tier)]));
        const now = (byTier, actor) => byTier[stateOf(actor).tier];
        const tridents = each((tier) => strikeOf("trident", tier, { id: tier === "none" ? "libra-tridents" : `libra-tridents-${tier}` }));
        const tideReach = tridents.none.reach;

        // Rebound Rhythm: a Nunchaku Strike that hits (from 14th, or misses) whips back for another with the twin bonus, once a
        // turn; from 8th that one leaves the multiple attack penalty where it was.
        const chain = each((tier) => strikeOf("nunchaku", tier, { id: `libra-nunchaku-${tier}` }));
        const whip = each((tier) => ({ ...strikeOf("nunchaku", tier, { id: `libra-rebound-${tier}`, twin: true }), feature: item(ART("rebound-rhythm")).name }));
        const rebound = {
            id: "rebound-rhythm", feature: item(ART("rebound-rhythm")).name, kind: "custom", cost: 1, traits: ["attack"], strikeLike: true, perRound: 1, libra: true, arm: "nunchaku",
            candidates: (fight, actor) => E.foesOf(fight, actor).filter((f) => E.distance(actor, f) <= 5).map((f) => ({ targets: [f] })),
            score: (fight, actor, cand, state) => {
                const made = state.attacksMade ?? actor.attacksMade;
                const first = E.strikeOutlook(fight, actor, now(chain, actor), cand.targets[0], { attacksMade: made });
                const lands = L >= 14 ? 1 : first.p[2] + first.p[3];
                return E.scoreOf(fight, actor, { action: now(chain, actor), targets: cand.targets }, state) + lands * E.scoreOf(fight, actor, { action: now(whip, actor), targets: cand.targets }, { ...state, attacksMade: made + 1 });
            },
            run: (fight, actor, choice) => {
                const [t] = choice.targets;
                const r = E.strike(fight, actor, { action: now(chain, actor), targets: [t] });
                if (!r || !E.isUp(actor) || !(r.degree >= E.SUCCESS || (L >= 14 && r.degree >= 0))) return;
                const next = E.isUp(t) ? t : E.foesOf(fight, actor).find((f) => E.distance(t, f) <= 5 && E.distance(actor, f) <= 5);
                if (!next) return;
                const made = actor.attacksMade;
                E.strike(fight, actor, { action: now(whip, actor), targets: [next] });
                if (L >= 8) actor.attacksMade = made;
            },
        };

        // The Whirling Circle: a Sanjiegun Strike at every enemy in reach at one multiple attack penalty; from 8th for two
        // actions and 5 feet further, from 14th whoever is hit saves or falls.
        const staves = each((tier) => ({ ...strikeOf("sanjiegun", tier, { id: `libra-sanjiegun-${tier}` }), feature: item(ART("the-whirling-circle")).name }));
        const whirlReach = staves.none.reach + (L >= 8 ? stated(ART("the-whirling-circle-greater"), 5, "increases by 5 feet") : 0);
        const fall = { id: "whirling-circle-fall", feature: item(ART("the-whirling-circle")).name, kind: "save", dc: "class", save: "reflex", basic: false, damage: [], area: { type: "single" }, effects: { failure: [{ type: "condition", slug: "prone" }], criticalFailure: [{ type: "condition", slug: "prone" }] } };
        const whirl = {
            id: "the-whirling-circle", feature: fall.feature, kind: "custom", cost: L >= 8 ? 2 : 3, traits: ["attack"], perRound: 1, libra: true, arm: "sanjiegun",
            candidates: (fight, actor) => {
                const near = E.foesOf(fight, actor).filter((f) => E.withinReach(actor, f, whirlReach));
                return near.length >= 2 ? [{ targets: near }] : [];
            },
            score: (fight, actor, cand, state) => cand.targets.reduce((s, t) => s + E.scoreOf(fight, actor, { action: now(staves, actor), targets: [t] }, state), 0),
            run: (fight, actor, choice) => {
                const made = actor.attacksMade;
                let n = 0;
                for (const t of choice.targets) {
                    if (!E.isUp(actor)) break;
                    const r = E.strike(fight, actor, { action: now(staves, actor), targets: [t] }, { attacksMade: made });
                    n += 1;
                    if (L >= 14 && r?.degree >= E.SUCCESS && E.isUp(t)) {
                        if (r.degree === E.CRITICAL_SUCCESS) E.addCondition(t, { slug: "prone", source: actor.id, feature: fall.feature });
                        else E.saveAction(fight, actor, { action: fall, targets: [t] });
                    }
                }
                actor.attacksMade = made + n;
            },
        };
        const swordNow = (actor) => actor.spec.actions.find((a) => a.libra && a.id.startsWith("libra-twin-swords") && a.tier === stateOf(actor).tier);

        const actions = [...swords, ...TIERS.map((tier) => ({ ...tridents[tier], tier })), rebound, whirl];
        // Rozan Shō Ryū Ha: a cylinder centred on the Saint, played as an emanation.
        actions.push(...ctx.tech(0, { transform: (a) => ({ ...a, area: { type: "emanation", size: a.area.size } }) }));
        // The Twelve Arms: up to five allies within 30 feet wield an Arm at the Saint's Advance for 3 rounds (+1 a step,
        // 15 at most) — what that adds over the standard runes they carry, as attack and an average die.
        const ta = T("slot-2", "the-twelve-arms");
        actions.push(...ctx.tech(1, {
            custom: ({ item: it, rank, tier }) => {
                const steps = rank - it.system.level.value;
                const rounds = Math.min(stated(ta, 15, "15 rounds, the hard maximum"), stated(ta, 3, "For 3 rounds") + steps);
                const adv = advance(tier);
                const dPot = adv.potency - E.runes.potency(L);
                const dDice = adv.dice - E.runes.strikingDice(L);
                if (dPot <= 0 && dDice <= 0) return [];
                const effect = { slug: "the-twelve-arms", feature: it.name, duration: { turns: rounds, phase: "start" }, modifiers: [
                    ...(dPot > 0 ? [{ domains: ["attack"], value: dPot, type: "untyped" }] : []), ...(dDice > 0 ? [{ domains: ["strike-damage"], value: Math.round(4.5 * dDice), type: "untyped" }] : [])] };
                const allies = (fight, actor) => E.alliesOf(fight, actor, false).filter((a) => E.isUp(a) && !a.spec.companionOf && E.distance(actor, a) <= 30 && !a.effects.some((e) => e.slug === "the-twelve-arms")).slice(0, 5);
                return {
                    id: "the-twelve-arms", kind: "custom", cost: 2, traits: ["concentrate", "cosmo"],
                    candidates: (fight, actor) => (allies(fight, actor).length ? [{ targets: allies(fight, actor) }] : []),
                    score: (fight, actor, cand) => cand.targets.reduce((s, t) => s + 2 * Math.min(3, rounds) * (0.05 * dPot * Math.max(1, E.threatPerAction(fight, t)) + 0.6 * 4.5 * Math.max(0, dDice)), 0),
                    run: (fight, actor, choice) => { for (const t of choice.targets) E.addEffect(t, { ...effect }, actor.id); },
                };
            },
        }));
        if (L >= ctx.slotLevels[1]) ctx.unmodelled.push({ item: "The Twelve Arms", what: "the lent Arms' own dice and Arts: the Advance over standard runes only" });
        // Rozan Ryū Hi Shō: fly up to 60 feet (+10 a step) and Strike for +6d8 (+1d8 a step); a critical hit knocks prone.
        const rh = T("slot-3-cloth-ability", "rozan-ryu-hi-sho");
        actions.push(...ctx.tech(2, {
            custom: ({ item: it, rank }) => {
                const steps = rank - it.system.level.value;
                return chargeStrike({ id: "rozan-ryu-hi-sho", feature: it.name, cost: 2, feet: stated(rh, 60, "up to 60 feet") + 10 * steps,
                    extra: [{ formula: `${stated(rh, 6, "+6d8") + steps}d8`, type: "bludgeoning" }], onCrit: [{ type: "condition", slug: "prone" }], strikeOf: (fight, actor) => swordNow(actor) });
            },
        }));
        // Athena's Arsenal: Overdrive — six Strikes, one with each Arm, +2d8 (+1d8 a step), the twin bonus always, no
        // penalty, three attacks; then the circling weapons, +2 circumstance AC and 2d8 slashing to the adjacent.
        const aa = T("slot-4-ultimate", "athenas-arsenal-overdrive");
        const aaEffect = item("saint-effects/effect-athenas-arsenal");
        const aaAc = Number(aaEffect.system.rules.find((r) => r.key === "FlatModifier").value);
        const circling = stated("saint-effects/effect-athenas-arsenal", "2d8", "2d8");
        actions.push(...ctx.tech(3, {
            custom: ({ item: it, rank, tier }) => {
                const steps = rank - it.system.level.value;
                const extra = [{ formula: `${2 + steps}d8`, type: "slashing" }];
                stated(aa, null, "+2d8");
                const arms = ARMS.map((arm) => ({ ...strikeOf(arm, tier, { id: `arsenal-${arm}`, twin: true }), range: 60, extra }));
                return multiStrike({ id: "athenas-arsenal-overdrive", feature: it.name, cost: 3, strikes: 6, range: 60, counts: 3, atMapZero: true,
                    strikeOf: (fight, actor, i) => arms[i], after: (fight, actor) => {
                        stateOf(actor).fight.arsenal = true;
                        E.addEffect(actor, { slug: "athenas-arsenal", feature: it.name, modifiers: [{ domains: ["ac"], value: aaAc, type: "circumstance" }] }, actor.id);
                    } });
            },
        }));
        const hyaku = boonSave("saint-class-features/rozan-hyaku-ry-ha", { id: "rozan-hyaku-ryu-ha", cost: 3, area: { type: "line", size: stated("saint-class-features/rozan-hyaku-ry-ha", 60, "60-foot line") }, perRound: 1, needsTier: "zenith" });
        actions.push(hyaku);
        ctx.modelled.add(hyaku.feature);
        ctx.modelled.add(item(ART("the-turning-guard")).name);
        const guard = item(ART("the-turning-guard")).system.rules.filter((r) => r.key === "FlatModifier");
        const parry = L >= 8 ? guard.filter((r) => /Greater/.test(r.label)) : guard.filter((r) => !/Greater/.test(r.label));
        const tonfas = each(tonfa);

        /* The Arm in hand between turns, whose Art answers. */
        const raised = stated(ART("the-twin-bulwark"), 2, "Raise a Shield");
        const shieldHardness = stated(ART("the-twin-bulwark"), 1, "Hardness equal to your level") * L;
        const shieldHp = stated(ART("the-twin-bulwark"), 8, /8 (×|&times;)? ?your level|Hit Points equal to 8/) * L;
        const guards = { reach: L >= 14 ? stated(ART("the-twin-bulwark"), 15, "any ally within 15 feet") : L >= 8 ? 5 : 0, free: L >= 8 ? 1 : 0 };
        const tide = item(ART("setting-the-tide")).name;
        const hold = (fight, owner, m) => {
            const coming = E.foesOf(fight, owner).some((f) => E.distance(owner, f) > 5 && f.spec.actions.some((a) => a.kind === "strike" && !E.isRanged(a)));
            const order = coming ? ["trident", "shield", "tonfa"] : ["shield", "tonfa", "trident"];
            m.fight.held = new Set(order.slice(0, [1, 2, 3][tierRank(m.tier)]));
            owner.effects = owner.effects.filter((e) => e.slug !== "turning-guard" && e.slug !== "twin-bulwark");
            if (m.fight.held.has("tonfa")) E.addEffect(owner, { slug: "turning-guard", feature: "The Turning Guard", modifiers: parry.map((r) => ({ domains: [r.selector], value: Number(r.value), type: "circumstance" })) }, owner.id);
            if (m.fight.held.has("shield")) E.addEffect(owner, { slug: "twin-bulwark", feature: "The Twin Bulwark", modifiers: [{ domains: ["ac"], value: raised, type: "circumstance" }] }, owner.id);
        };
        /** Setting the Tide: a reaction, and one more a round of its own from 14th. Returns the Strike's degree. */
        const setTide = (fight, owner, m, foe) => {
            const extra = L >= 14 && m.fight.tideRound !== fight.round;
            if (!E.isUp(owner) || !E.isUp(foe) || (owner.reactionUsed && !extra)) return null;
            if (extra) m.fight.tideRound = fight.round;
            else owner.reactionUsed = true;
            const r = E.strike(fight, owner, { action: { ...now(tridents, owner), feature: tide }, targets: [foe] }, { attacksMade: 0, reaction: true });
            return r?.degree ?? null;
        };
        return {
            actions,
            hooks: {
                // The Crossing is worth the second sword it takes: its bleed and opening once the first has landed, a share before.
                worth: (fight, actor, cand, state) => {
                    if (cand.action.arm !== "twin-sword" || cand.action.kind !== "strike") return 0;
                    const m = stateOf(actor);
                    const [t] = cand.targets;
                    const crossed = m.fight.crossed === fight.round;
                    if (crossed || t.persistent.some((p) => p.feature === "The Crossing")) return 0;
                    const dice = advance(m.tier).dice;
                    const gain = Math.min(t.hp, 3 * dice * (L >= 14 ? 4.5 : 3.5)) + E.effectValue(fight, actor, t, { type: "condition", slug: "off-guard", duration: { turns: 2 } });
                    const p = E.strikeOutlook(fight, actor, cand.action, t, { attacksMade: state.attacksMade ?? actor.attacksMade }).p;
                    const first = m.fight.crossing?.get(`${fight.round}:${t.id}`) === 1;
                    return (p[2] + p[3]) * gain * (first ? 1 : (state.actionsLeft ?? actor.actionsLeft) >= 2 ? 0.4 : 0);
                },
                begin: (fight, owner, m) => {
                    m.fight.shields = [shieldHp, shieldHp];
                    hold(fight, owner, m);
                },
                moved: (fight, owner, m, actor, from) => {
                    if (actor.side === owner.side || !m.fight.held?.has("trident") || m.fight.settingTide) return;
                    const was = E.distanceTo(owner, from);
                    const is = E.distance(owner, actor);
                    // It moved inside the Tridents' reach, or out of it.
                    if (!(is < tideReach || was <= tideReach)) return;
                    m.fight.settingTide = true;
                    const degree = setTide(fight, owner, m, actor);
                    if (degree >= E.SUCCESS && E.isUp(actor)) {
                        // Its movement ends there: at the edge it came in by, or where it stood.
                        if (was <= tideReach) actor.position = { ...from };
                        else E.applyEffects(fight, owner, actor, [{ type: "push", feet: Math.max(5, tideReach - is) }], tide);
                        if (degree === E.CRITICAL_SUCCESS) E.applyEffects(fight, owner, actor, [{ type: "push", feet: stated(ART("setting-the-tide"), 10, "pushed 10 feet") }, { type: "condition", slug: "prone" }], tide);
                    }
                    m.fight.settingTide = false;
                },
                enemyActionStart: (fight, owner, m, actor, action, choice) => {
                    // From 8th a manipulate action draws it too, and a critical hit disrupts it.
                    if (L < 8 || !m.fight.held?.has("trident") || !(action.traits ?? []).includes("manipulate") || !E.withinReach(owner, actor, tideReach)) return;
                    if (setTide(fight, owner, m, actor) === E.CRITICAL_SUCCESS) choice.countered = true;
                },
                // The Twin Bulwark: Shield Block at the level's Hardness; from 8th a second one that costs no reaction, and for an ally
                // beside the Saint (15 feet from 14th, when a blow stopped whole is answered with the Shield's dice).
                beforeDamage: (fight, owner, m, actor, target, hit, physical) => {
                    if (!physical || !actor || actor.side === owner.side || target.side !== owner.side || !m.fight.held?.has("shield") || !E.isUp(owner)) return;
                    if (target !== owner && (!guards.reach || E.distance(owner, target) > guards.reach)) return;
                    const i = m.fight.shields.findIndex((hp) => hp > shieldHp / 2);
                    if (i < 0 || hit.amount < shieldHardness / 2) return;
                    const spare = guards.free && m.fight.blockRound !== fight.round;
                    if (owner.reactionUsed && !spare) return;
                    if (spare) m.fight.blockRound = fight.round;
                    else owner.reactionUsed = true;
                    const blocked = Math.min(hit.amount, shieldHardness);
                    hit.amount -= blocked;
                    m.fight.shields[i] -= hit.amount;
                    fight.telemetry.add(owner.seat, "mitigated", blocked, "The Twin Bulwark");
                    if (L >= 14 && hit.amount <= 0 && E.isUp(actor)) E.dealDamage(fight, { actor: owner, target: actor, byType: new Map([["bludgeoning", E.rollFormula(`${advance(m.tier).dice}d6`, fight.rng)]]), feature: item(ART("the-twin-bulwark-riposte")).name });
                },
                onTier: (fight, owner, m) => { if (m.fight.held) hold(fight, owner, m); },
                actionStart: (fight, owner, m, action) => {
                    // The twin bonus: the second Strike this turn with one pair is its other half; on a lit day any two Arms are a pair.
                    if (!action.libra || action.id.startsWith("arsenal-")) return;
                    if (m.fight.libraRound !== fight.round) m.fight.libraArms = new Map();
                    const arm = tierRank(m.tier) >= 1 ? "any" : action.arm;
                    const n = m.fight.libraArms.get(arm) ?? 0;
                    m.fight.libraRound = fight.round;
                    m.fight.libraArms.set(arm, n + 1);
                    if (n >= 1 && action.kind === "strike") E.addEffect(owner, { slug: "libra-twin", feature: "Twin", modifiers: [{ domains: ["strike-damage"], value: advance(m.tier).dice, type: "circumstance" }] }, owner.id);
                },
                actionEnd: (fight, owner) => (owner.effects = owner.effects.filter((e) => e.slug !== "libra-twin")),
                strike: ({ fight, owner, actor, target, action, degree }, m) => {
                    // The Crossing: both Twin Swords hit one creature this turn — bleed of the dice (d8s at 14th), off-guard.
                    if (actor === owner && action.libra && action.id.startsWith("libra-twin-swords") && degree >= E.SUCCESS) {
                        const k = `${fight.round}:${target.id}`;
                        const hits = (m.fight.crossing ??= new Map());
                        hits.set(k, (hits.get(k) ?? 0) + 1);
                        if (hits.get(k) === 2 && m.fight.crossed !== fight.round && E.isUp(target)) {
                            m.fight.crossed = fight.round;
                            const dice = advance(m.tier).dice;
                            target.persistent.push({ formula: `${dice}${L >= 14 ? "d8" : "d6"}`, type: "bleed", source: owner.id, feature: "The Crossing" });
                            E.addCondition(target, { slug: "off-guard", source: owner.id, expiry: { of: owner.id, phase: "end", turns: 2 }, feature: "The Crossing" });
                        }
                    }
                    // The Turning Guard (the Tonfa in hand): a melee attack on the Saint critically fails (any miss from 8th) — a
                    // Tonfa Strike back, not raising the penalty; a second reaction for it from 14th.
                    if (target === owner && actor.side !== owner.side && m.fight.held?.has("tonfa") && E.isUp(owner) && E.isUp(actor)
                        && !((action.range ?? 0) > 0) && (degree === E.CRITICAL_FAILURE || (L >= 8 && degree === E.FAILURE)) && E.distance(owner, actor) <= 5) {
                        const free = L >= 14 && m.fight.guardRound !== fight.round;
                        if (owner.reactionUsed && !free) return;
                        if (free) m.fight.guardRound = fight.round;
                        else owner.reactionUsed = true;
                        E.strike(fight, owner, { action: { ...tonfas[m.tier], feature: "The Turning Guard" }, targets: [actor] }, { attacksMade: 0, reaction: true });
                    }
                },
                turnEnd: (fight, owner, m, actor) => {
                    if (actor === owner) return hold(fight, owner, m);
                    if (!m.fight.arsenal || actor.side === owner.side || !E.isUp(actor) || E.distance(owner, actor) > 5) return;
                    E.dealDamage(fight, { actor: owner, target: actor, byType: new Map([["slashing", E.rollFormula(circling, fight.rng)]]), feature: "Athena's Arsenal: Overdrive" });
                },
                // The Balance: the first natural 1 of the day (the hour) counts as a 10.
                balance: (owner, m, rolled) => {
                    if (tierRank(m.tier) >= 1 && rolled.die === 1 && !m.day.balance) {
                        m.day.balance = true;
                        E.changeDie(rolled, 10, owner, "The Balance");
                    }
                },
            },
        };
    },
};

export { libra };
