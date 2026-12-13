/**
 * ♎ Libra — the Weapons, as a kit for `sim/saint.mjs` (the contract is `cloths.mjs`'s header).
 *
 * The Default Arm is the **Twin Swords** (the Cloth's offence: agile, finesse, The Crossing's bleed and opening, deadly
 * from 8th). Every Libra weapon runs on **The Arms Advance** — its potency and striking read from the Cloth's own
 * `ItemAlteration` brackets, a fifth die at 19th (Athena's Temper) — and on Cosmo Strike's untyped +1 a die, and the
 * second Strike each turn is the other half of the pair and takes the **twin** bonus (a player alternates hands).
 *
 * The Ascendant Boon (The Balance) reads its own brackets, one tier higher, and its second Arm is the **Tonfa**: the
 * Turning Guard's parry with no action and its riposte. The first natural 1 of the day counts as a 10 (the hour is the
 * simulated day). At Zenith, Rozan Hyaku Ryū Ha once a round. The other Arms' Arts — Setting the Tide, Rebound Rhythm,
 * The Twin Bulwark, The Whirling Circle — are not the Default's and are listed unmodelled.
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
            const s = E.weaponStrike(ctx.c, {
                id, name: w.name, die: w.die, type: w.type, attribute: ctx.key, traits: [...w.traits.filter((t) => !/^thrown|^versatile|^reach$/.test(t)), ...extraTraits],
                bonusDamage: cosmoPerDie * adv.dice + (twin ? adv.dice : 0), itemBonus: adv.potency - E.runes.potency(L), reach: w.traits.includes("reach") ? 10 : 5,
            });
            return { ...s, damage: s.damage.replace(/^\d+/, String(adv.dice)), libra: true, feature: w.name };
        };
        const swords = TIERS.map((tier) => ({ ...strikeOf("twin-sword", tier, { id: tier === "none" ? "libra-twin-swords" : `libra-twin-swords-${tier}`, extraTraits: deadly ? [deadly] : [] }), tier }));
        const tonfa = (tier) => strikeOf("tonfa", tier, { id: `libra-tonfa-${tier}` });
        ctx.modelled.add(cloth.name);
        ctx.modelled.add(item(ART("the-crossing")).name);
        ctx.modelled.add(item(W("libra-twin-sword-right")).name);
        ctx.modelled.add(item(W("libra-twin-sword-left")).name);
        ctx.modelled.add("Summon an Arm");
        for (const art of ["setting-the-tide", "rebound-rhythm", "the-twin-bulwark", "the-whirling-circle"]) ctx.unmodelled.push({ item: item(ART(art)).name, what: "an Arm the Default does not hold (Twin Swords, and the Tonfa on a lit day)" });
        if (L >= 19) ctx.modelled.add("Athena's Temper");
        if (L >= 19) ctx.unmodelled.push({ item: "Athena's Temper", what: "the daily property rune (the benchmark buys none for anyone)" });
        const swordNow = (actor) => actor.spec.actions.find((a) => a.libra && a.id.startsWith("libra-twin-swords") && a.tier === stateOf(actor).tier);

        const actions = [...swords];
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
        const tonfas = Object.fromEntries(["ascendant", "zenith"].map((t) => [t, tonfa(t)]));
        return {
            actions,
            hooks: {
                onTier: (fight, owner, m, tier) => {
                    owner.effects = owner.effects.filter((e) => e.slug !== "turning-guard");
                    if (tierRank(tier) >= 1) E.addEffect(owner, { slug: "turning-guard", feature: "The Turning Guard", modifiers: parry.map((r) => ({ domains: [r.selector], value: Number(r.value), type: "circumstance" })) }, owner.id);
                },
                actionStart: (fight, owner, m, action) => {
                    // The twin bonus: the second Strike this turn is the other half of the pair.
                    if (!action.libra || action.id.startsWith("arsenal-")) return;
                    const n = m.fight.libraRound === fight.round ? m.fight.libraStrikes : 0;
                    m.fight.libraRound = fight.round;
                    m.fight.libraStrikes = n + 1;
                    if (n >= 1) E.addEffect(owner, { slug: "libra-twin", feature: "Twin", modifiers: [{ domains: ["strike-damage"], value: advance(m.tier).dice, type: "circumstance" }] }, owner.id);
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
                    // The Turning Guard (a lit day's Tonfa): a melee attack on the Saint critically fails (any miss from 8th) —
                    // a Tonfa Strike back, not raising the penalty; a second reaction for it from 14th.
                    if (target === owner && actor.side !== owner.side && tierRank(m.tier) >= 1 && E.isUp(owner) && E.isUp(actor)
                        && !((action.range ?? 0) > 0) && (degree === E.CRITICAL_FAILURE || (L >= 8 && degree === E.FAILURE)) && E.distance(owner, actor) <= 5) {
                        const free = L >= 14 && m.fight.guardRound !== fight.round;
                        if (owner.reactionUsed && !free) return;
                        if (free) m.fight.guardRound = fight.round;
                        else owner.reactionUsed = true;
                        E.strike(fight, owner, { action: { ...tonfas[m.tier], feature: "The Turning Guard" }, targets: [actor] }, { attacksMade: 0, reaction: true });
                    }
                },
                turnEnd: (fight, owner, m, actor) => {
                    if (!m.fight.arsenal || actor.side === owner.side || !E.isUp(actor) || E.distance(owner, actor) > 5) return;
                    E.dealDamage(fight, { actor: owner, target: actor, byType: new Map([["slashing", E.rollFormula(circling, fight.rng)]]), feature: "Athena's Arsenal: Overdrive" });
                },
                // The Balance: the first natural 1 of the day (the hour) counts as a 10.
                balance: (owner, m, rolled) => {
                    if (tierRank(m.tier) >= 1 && rolled.die === 1 && !m.day.balance) {
                        m.day.balance = true;
                        rolled.die = 10;
                    }
                },
            },
        };
    },
};

export { libra };
