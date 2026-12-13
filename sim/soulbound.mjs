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
import { DEFAULT_LINE, REF, allowedNow, auraRadius, coreActions, corePlugin, fullReleaseRounds, poolSize, severingArt, spiritStrikes } from "./soulbound/core.mjs";
import { damageDice, dieSteps, stated } from "./content.mjs";
import * as soulReaper from "./soulbound/soul-reaper.mjs";
import * as hollow from "./soulbound/hollow.mjs";
import * as quincy from "./soulbound/quincy.mjs";

const LINEAGES = { "soul-reaper": soulReaper, hollow, quincy };
const SPIRITS = Object.fromEntries(Object.values(LINEAGES).flatMap((l) => Object.entries(l.spirits).map(([id, kit]) => [id, { ...kit, lineage: l.lineage.id }])));

export const meta = {
    id: "soulbound",
    name: "The Soulbound",
    subclasses: Object.keys(SPIRITS),
    defaultSubclass: "zangetsu",
    slots: Object.fromEntries(Object.entries(DEFAULT_LINE).map(([lvl, feat]) => [lvl, [feat, "none"]])),
};

let CLASS_DATA = null;
const classData = () => (CLASS_DATA ??= E.classFromContent(item(REF.cls), featureFor));

export function build(level, { subclass = meta.defaultSubclass, picks = {}, seat = "soulbound" } = {}) {
    const kit = SPIRITS[subclass];
    if (!kit) throw new Error(`No Spirit "${subclass}"; try ${meta.subclasses.join(", ")}`);
    const lineage = LINEAGES[kit.lineage];

    const key = kit.key ?? "str";
    const attributes = key === "dex"
        ? { dex: "key", str: "low", con: "mid", wis: "low", int: "dump", cha: "dump" }
        : { str: "key", dex: "high", con: "mid", wis: "low", int: "dump", cha: "dump" };
    const data = classData();
    // Departed Flesh's degree step is against poison only; the snapshot reader cannot see its predicate, so it is
    // left out here (the benchmark's creatures use no poison or disease).
    const saveData = { ...data, saveAdjustments: data.saveAdjustments.filter((a) => a.feature !== "Departed Flesh") };
    const c = E.chassisOf(data, { level, key, attributes, armor: { category: "light", item: 2, dexCap: 3 }, weapon: { category: "martial" } });

    const feats = new Set();
    for (const [lvl, feat] of Object.entries(DEFAULT_LINE)) {
        const chosen = picks[lvl] ?? feat;
        if (level >= Number(lvl) && chosen && chosen !== "none") feats.add(chosen);
    }
    const options = new Set();
    if (level >= 9) options.add("feature:refined-release");
    if (level >= 19) options.add("feature:unsealed");

    const ctx = {
        level, c, key, feats, options,
        classDC: c.classDC, attack: c.classDC - 10, rank: Math.min(10, Math.ceil(level / 2)),
        beyondSteps: feats.has("beyond-the-blade") ? stated(REF.beyondTheBlade, 2, "two steps") : 0,
        modelled: new Set([item(REF.cls).name]), unmodelled: [],
        E,
    };
    const pool = poolSize(level);
    const cfg = {
        level, key,
        fullSteps: dieSteps(REF.fullEffect),
        severanceDice: damageDice(REF.severance),
        gainCap: pool + (feats.has("reiatsu-flood") ? stated(REF.reiatsuFlood, 1, "increases by 1") : 0),
        risingTide: feats.has("rising-tide") ? Math.max(2, Math.floor(level / 2)) : 0,
        reiatsuBarrier: feats.has("reiatsu-barrier"),
        greaterFlashStep: level >= 11,
        releasesAtInitiative: feats.has("sheathed-draw") || !!kit.neverSealed,
        fullRounds: fullReleaseRounds(level),
        auraRadius: (rung) => (rung === "severance" ? 20 : auraRadius(level)),
        flashPerRound: 1,
        instantFull: feats.has("instant-full-release"),
        reachOf: (actor) => Math.max(5, ...actor.spec.actions.filter((a) => a.kind === "strike" && !a.range && allowedNow(null, actor, a)).map((a) => a.reach ?? 5)),
    };
    for (const ref of [REF.release, REF.reiatsu, REF.risingPressure, ...(level >= 3 ? [REF.flashStep] : []), ...(level >= 9 ? [REF.refined] : []),
        ...(level >= 11 ? [REF.greaterFlashStep] : []), ...(level >= 13 ? [REF.full] : []), ...(level >= 17 ? [REF.perfected] : [])]) ctx.modelled.add(item(ref).name);
    for (const f of feats) ctx.modelled.add(item(`soulbound-feats/${f}`).name);

    const spiritOut = kit.build(ctx, cfg);
    const lineageOut = lineage.lineage.build(ctx, cfg);
    if (spiritOut.flashPerRound) cfg.flashPerRound = spiritOut.flashPerRound;

    const strikes = spiritStrikes(c, spiritOut.forms, cfg);
    const art = level >= 20 && feats.has("final-release") && spiritOut.art ? severingArt(ctx, spiritOut.art, spiritOut.artOptions) : [];
    if (level >= 20 && feats.has("final-release")) ctx.unmodelled.push({ item: "Final Release", what: "Severance's +20 feet of Speed and second Flash Step" });
    const actions = [...strikes, ...coreActions(cfg, ctx), ...(spiritOut.actions ?? []), ...(lineageOut.actions ?? []), ...art];

    const iwr = mergeIwr(spiritOut.iwr, lineageOut.iwr);
    return {
        id: seat, name: `Soulbound (${kit.name})`, side: "party", level,
        hp: c.hp + (spiritOut.hpBonus ?? 0), ac: c.ac + (spiritOut.acBonus ?? 0),
        speed: 25 + (lineageOut.speed ?? 0) + (spiritOut.speed ?? 0),
        perception: c.perception, saves: c.saves, classDC: c.classDC, spellDC: c.classDC,
        saveAdjustments: E.saveAdjustmentsOf(saveData, level),
        reactions: feats.has("reactive-strike") ? ["reactive-strike"] : [],
        resources: { focus: pool },
        ...(iwr ? { iwr } : {}),
        ...(spiritOut.formation ? { formation: spiritOut.formation } : {}),
        actions,
        plugins: [corePlugin(cfg), ...(spiritOut.plugins ?? []), ...(lineageOut.plugins ?? [])],
        policy: {
            score: (cand, { fight, actor }) => (allowedNow(fight, actor, cand.action) ? undefined : 0),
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
