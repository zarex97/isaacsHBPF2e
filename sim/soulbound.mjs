/**
 * The Soulbound as the Simulator plays it (ADR 0008): the spec the automation's engine runs
 * (`npm run sim -- soulbound`, or `npm run sim -- ../isaacsHBPF2e/sim/soulbound.mjs` from the automation).
 *
 * A Subclass is a Spirit, which fixes its Lineage. Each Build is the class chassis read from
 * `content/soulbound-class` (`classFromContent`), the release ladder and Default line (`soulbound/core.mjs`), the
 * Lineage's kit and the Spirit's kit (`soulbound/soul-reaper.mjs`, `hollow.mjs`, `quincy.mjs`). Numbers come out of
 * `content/`; a kit adds only what JSON cannot say — which form a rung uses, when the policy spends a point.
 *
 * Attributes follow the engine's tiers: Strength key (Dexterity for a bow or finesse Spirit), Dexterity high for a
 * light-armour frontliner, Constitution mid. Studded leather (+2, Dexterity cap +3) is the light armour. Runes follow
 * the standard wealth curve — the spirit weapon takes ordinary runes (Soul-Etched only moves them for free).
 */
import { featureFor, item } from "./content.mjs";
import * as E from "./engine.mjs";
import { DEFAULT_LINE, REF, allowedNow, auraRadius, coreActions, corePlugin, fullReleaseRounds, poolSize, rungOf, severingArt, spiritStrikes } from "./soulbound/core.mjs";
import { damageDice, dieSteps, flatModifier, stated } from "./content.mjs";
import * as soulReaper from "./soulbound/soul-reaper.mjs";
import * as hollow from "./soulbound/hollow.mjs";
import * as quincy from "./soulbound/quincy.mjs";
import { FEATS, FEAT_LEVELS, KIDO_SLOTS, OTHER_KIDO, ZANJUTSU_FREE, ZANJUTSU_SLOT, featActions, featPlugin, featTransforms, lineFor, targetsOk } from "./soulbound/feats.mjs";
import { MARKS, PLAYED_FEATS, catalogueItems, playedFeatures } from "./soulbound/catalogue.mjs";
import { cutsFrom } from "./removal/cuts.mjs";

const LINEAGES = { "soul-reaper": soulReaper, hollow, quincy };
const SPIRITS = Object.fromEntries(Object.values(LINEAGES).flatMap((l) => Object.entries(l.spirits).map(([id, kit]) => [id, { ...kit, lineage: l.lineage.id }])));

/**
 * The Slots a Swap changes (the automation's `sim/swaps.mjs`), the default first:
 * - each class feat level: every class feat of that level or lower the spec plays (a feat another Lineage's Build
 *   cannot take is a no-op for it, noted in its coverage), and "none";
 * - the Kidō picks (0.8 and 0.9 for the 1st-level pair, then 5, 9, 13, 17): the default kidō or another learnable
 *   then that no other Kidō Slot takes, as `kido:<file>`;
 * - the Zanjutsu technique at 5th (4.9), as `zanjutsu:<file>`.
 */
function slotTable() {
    const out = {};
    for (const lvl of FEAT_LEVELS) {
        const def = DEFAULT_LINE[lvl] ?? "none";
        const alts = PLAYED_FEATS.filter((f) => f !== def && (FEATS.get(f).system.level?.value ?? 1) <= lvl);
        out[lvl] = [def, ...alts, ...(def === "none" ? [] : ["none"])];
    }
    for (const [key, def] of Object.entries(KIDO_SLOTS)) {
        const at = Math.max(1, Math.ceil(Number(key)));
        const alts = OTHER_KIDO.filter((k) => item(`soulbound-kido/${k}`).system.level.value <= Math.ceil(at / 2));
        out[key] = [`kido:${def}`, ...alts.map((k) => `kido:${k}`), "none"];
    }
    out[ZANJUTSU_SLOT] = ZANJUTSU_FREE.map((z) => `zanjutsu:${z}`);
    return out;
}

export const meta = {
    id: "soulbound",
    name: "The Soulbound",
    subclasses: Object.keys(SPIRITS),
    defaultSubclass: "zangetsu",
    // The class feat levels; the Kidō and Zanjutsu Slots are kept free of feats.
    featLevels: FEAT_LEVELS,
    slots: slotTable(),
    catalogue: { items: catalogueItems },
    get handles() {
        return [...PLAYED_FEATS, ...playedFeatures()];
    },
    marks: MARKS,
};

let CLASS_DATA = null;
const classData = () => (CLASS_DATA ??= E.classFromContent(item(REF.cls), featureFor));

export function build(level, { subclass = meta.defaultSubclass, picks = {}, seat = "soulbound" } = {}) {
    const cuts = cutsFrom(picks, ["release", "rising-pressure", "pressure", "greater-flash-step"]);
    const kit = SPIRITS[subclass];
    if (!kit) throw new Error(`No Spirit "${subclass}"; try ${meta.subclasses.join(", ")}`);
    const lineage = LINEAGES[kit.lineage];

    const key = kit.key ?? "str";
    const attributes = key === "dex"
        ? { dex: "key", str: "low", con: "mid", wis: "low", int: "dump", cha: "dump" }
        : { str: "key", dex: "high", con: "mid", wis: "low", int: "dump", cha: "dump" };
    const data = classData();
    // Departed Flesh's degree step is against poison only, a predicate the snapshot reader cannot see: the core plugin
    // plays it (`cfg.departedFlesh`), so it is left out here.
    const saveData = { ...data, saveAdjustments: data.saveAdjustments.filter((a) => a.feature !== "Departed Flesh") };
    const c = E.chassisOf(data, { level, key, attributes, armor: { category: "light", item: 2, dexCap: 3 }, weapon: { category: "martial" } });

    const unmodelled = [];
    const line = lineFor(level, kit.lineage, picks, { unmodelled });
    const feats = line.feats;
    const options = new Set();
    if (level >= 9) options.add("feature:refined-release");
    if (level >= 19) options.add("feature:unsealed");

    const ctx = {
        level, c, key, feats, options,
        classDC: c.classDC, attack: c.classDC - 10, rank: Math.min(10, Math.ceil(level / 2)),
        beyondSteps: feats.has("beyond-the-blade") ? stated(REF.beyondTheBlade, 2, "two steps") : 0,
        modelled: new Set([item(REF.cls).name]), unmodelled,
        lineage: kit.lineage, kido: line.kido, zanjutsu: line.zanjutsu,
        E,
    };
    // Zanjutsu: Hakuda's fist (its own Strike rule), struck as part of every Zanjutsu technique.
    if (feats.has("zanjutsu-hakuda")) {
        const h = item("soulbound-feats/zanjutsu-hakuda").system.rules.find((r) => r.key === "Strike");
        ctx.hakudaName = h.label;
        ctx.hakuda = E.weaponStrike(c, { id: "hakuda", name: h.label, die: h.damage.base.die, type: h.damage.base.damageType, traits: h.traits, attribute: key, reach: 5 });
    }
    const pool = poolSize(level);
    const severance = item(REF.severance).system.rules;
    const cfg = {
        level, key,
        fullSteps: dieSteps(REF.fullEffect),
        severanceDice: damageDice(REF.severance),
        gainCap: cuts.has("rising-pressure") ? 0 : pool + (feats.has("reiatsu-flood") ? stated(REF.reiatsuFlood, 1, "increases by 1") : 0),
        risingTide: feats.has("rising-tide") ? Math.max(2, Math.floor(level / 2)) : 0,
        reiatsuBarrier: feats.has("reiatsu-barrier"),
        greaterFlashStep: level >= 11 && !cuts.has("greater-flash-step"),
        releasesAtInitiative: !cuts.has("release") && (feats.has("sheathed-draw") || !!kit.neverSealed),
        fullRounds: fullReleaseRounds(level),
        auraRadius: (rung) => (cuts.has("pressure") ? -1 : rung === "severance" ? 20 : auraRadius(level)),
        // Flash Steps a round: one, two in Severance (its ItemAlteration), and whatever a form adds (`cfg.flashes`).
        flashes: [(actor) => (rungOf(actor) === "severance" ? Number(severance.find((r) => r.property === "frequency-max" && r.predicate?.includes("item:slug:flash-step"))?.value ?? 1) : 1)],
        flashesOf: (actor) => Math.max(...cfg.flashes.map((f) => f(actor))),
        unhindered: feats.has("ghost-step"),
        // Speed that comes and goes: `fn(actor) → { status, more }` (core's syncSpeed).
        speeds: [(actor) => ({ more: rungOf(actor) === "severance" ? flatModifier(REF.severance, "speed") : 0 })],
        departedFlesh: level >= 3,
        stepsOnCrit: feats.has("zanjutsu-footwork"),
        instantFull: feats.has("instant-full-release"),
        twinPressure: feats.has("twin-pressure"),
        endurance: feats.has("vollstandig-endurance") ? stated("soulbound-feats/vollstandig-endurance", 3, "up to three times") : 0,
        unsealed: level >= 19,
        reachOf: (actor) => Math.max(5, ...actor.spec.actions.filter((a) => a.kind === "strike" && !a.range && allowedNow(null, actor, a)).map((a) => a.reach ?? 5)),
    };
    for (const ref of [REF.release, REF.reiatsu, REF.risingPressure, ...(level >= 3 ? [REF.flashStep, "soulbound-class-features/departed-flesh"] : []), ...(level >= 9 ? [REF.refined] : []),
        ...(level >= 11 ? [REF.greaterFlashStep] : []), ...(level >= 13 ? [REF.full] : []), ...(level >= 17 ? [REF.perfected] : []), ...(level >= 19 ? [REF.unsealed] : [])]) ctx.modelled.add(item(ref).name);
    for (const f of feats) {
        if (PLAYED_FEATS.includes(f)) ctx.modelled.add(item(`soulbound-feats/${f}`).name);
        else ctx.unmodelled.push({ item: item(`soulbound-feats/${f}`).name, what: MARKS[f]?.reason ?? "not played" });
    }

    const spiritOut = kit.build(ctx, cfg);
    const lineageOut = lineage.lineage.build(ctx, cfg);

    const strikes = spiritStrikes(c, spiritOut.forms, cfg);
    const art = level >= 20 && feats.has("final-release") && spiritOut.art ? severingArt(ctx, spiritOut.art, spiritOut.artOptions) : [];
    const featOut = featActions(ctx, cfg);
    ctx.unmodelled.push(...featOut.unmodelled);
    const actions = featTransforms([...strikes, ...coreActions(cfg, ctx), ...(spiritOut.actions ?? []), ...(lineageOut.actions ?? []), ...featOut.actions, ...art], ctx);

    const iwr = mergeIwr(spiritOut.iwr, lineageOut.iwr, featOut.iwr, level >= 3 ? { immunities: ["disease"] } : null);
    cfg.statusSpeed = Math.max(lineageOut.speed ?? 0, featOut.speed);
    cfg.baseSpeed = 25 + cfg.statusSpeed + (spiritOut.speed ?? 0);
    return {
        id: seat, name: `Soulbound (${kit.name})`, side: "party", level,
        hp: c.hp + (spiritOut.hpBonus ?? 0), ac: c.ac + (spiritOut.acBonus ?? 0),
        speed: cfg.baseSpeed,
        perception: c.perception, saves: c.saves, classDC: c.classDC, spellDC: c.classDC,
        saveAdjustments: E.saveAdjustmentsOf(saveData, level),
        reactions: feats.has("reactive-strike") ? ["reactive-strike"] : [],
        resources: { focus: pool },
        ...(iwr ? { iwr } : {}),
        ...(spiritOut.formation ? { formation: spiritOut.formation } : {}),
        actions,
        plugins: [corePlugin(cfg), ...(E.weaponTraits ? [E.weaponTraits()] : []), ...(spiritOut.plugins ?? []), ...(lineageOut.plugins ?? []), featPlugin(ctx, cfg, featOut)],
        policy: {
            score: (cand, { fight, actor, base }) => {
                if (!allowedNow(fight, actor, cand.action) || !targetsOk(fight, actor, cand) || cfg.forbids?.(fight, actor, cand)) return 0;
                if (!cand.action.extraActions && !cand.action.adds && !cand.action.weighs) return undefined;
                // `weighs`: how much of the engine's price holds here (a hold on a creature already in melee). `adds`: what the engine's price leaves out (a spell barred, half your Hit Points spent). An action on top of an
                // action's own (Kidō Focus) is the Soulbound's own best action forgone.
                return base * (cand.action.weighs?.(fight, actor, cand) ?? 1) + (cand.action.adds?.(fight, actor, cand) ?? 0) - (cand.action.extraActions ?? 0) * 0.8 * Math.max(1, E.threatPerAction(fight, actor));
            },
        },
        coverage: { modelled: [...ctx.modelled], unmodelled: [...new Map(ctx.unmodelled.map((u) => [`${u.item}\u0000${u.what}`, u])).values()] },
    };
}

function mergeIwr(...parts) {
    const out = { resistances: {}, immunities: [], weaknesses: {} };
    let any = false;
    for (const p of parts) {
        if (!p) continue;
        any = true;
        for (const [t, v] of Object.entries(p.resistances ?? {})) out.resistances[t] = Math.max(out.resistances[t] ?? 0, v);
        out.immunities.push(...(p.immunities ?? []));
        Object.assign(out.weaknesses, p.weaknesses ?? {});
    }
    return any ? out : null;
}
