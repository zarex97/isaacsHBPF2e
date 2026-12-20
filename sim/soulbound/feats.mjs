/**
 * The Soulbound's class feats beyond the Default line, and the choices a Lineage makes as it levels: the Kidō picks
 * and the Zanjutsu technique (ADR 0008; the automation's ADR 0012). Each one is playable when a Build picks it at its
 * Slot (`build(level, { picks })`), so a Swap can measure it.
 *
 * - `lineFor` reads a Build's picks: the class feats at the feat levels (prerequisites checked from the feats' own
 *   `prerequisites`: a Lineage, or an earlier feat), the six Kidō picks, Additional Kidō's, and the Zanjutsu techniques.
 * - `featActions`, `featPlugin` and `featTransforms` play what the feats do. Numbers come from `content/` (`stated` for
 *   what only the text holds).
 *
 * Slot keys are levels. The 1st-level Kidō pair sits at 0.8 and 0.9 (a Slot key is a level, and 1 is the feat Slot);
 * the Zanjutsu technique, chosen at 5th beside a Kidō pick, at 4.9. Both are measured at 1st/5th and 5th/10th.
 */
import { flatModifier, item, itemsIn, stated } from "../content.mjs";
import * as E from "../engine.mjs";
import { unhindered } from "../field.mjs";
import { defaultsFor, flashMove, stateOf, techniqueActions } from "./core.mjs";
import { ZANJUTSU_TECHNIQUES, shoActions } from "./soul-reaper.mjs";
import { balaActions } from "./hollow.mjs";

/** pf2e's class feat levels: the Soulbound's feat Slots. */
export const FEAT_LEVELS = [1, 2, 4, 6, 8, 10, 12, 14, 16, 18, 20];

/** The class feats in `content/`, by file. */
export const FEATS = new Map(itemsIn("soulbound-feats").map((e) => [e.file, e.item]));
const FEAT_BY_NAME = new Map([...FEATS].map(([slug, it]) => [it.name, slug]));
const ref = (slug) => `soulbound-feats/${slug}`;

/**
 * The Kidō Slots (Kidō Adept: two at 1st, one at 5th, 9th, 13th and 17th) and each one's default: the strongest combat
 * pick learnable then (a kidō of level n needs rank n, ceil(level / 2)) — two blasts at 1st, a binding at 5th, the
 * 60-foot line at 9th, a silence at 13th, the Black Coffin at 17th.
 */
export const KIDO_SLOTS = { 0.8: "byakurai", 0.9: "shakkaho", 5: "sai", 9: "soren-sokatsui", 13: "kin", 17: "kurohitsugi" };
/** The other kidō a Kidō Slot or Additional Kidō may take, in the order Additional Kidō takes them. */
export const OTHER_KIDO = ["sokatsui", "rikujokoro", "hainawa", "kaido", "danku"];
/** The Zanjutsu Slot: the free technique Zanjutsu grants at 5th (any of level 2 or lower). */
export const ZANJUTSU_SLOT = 4.9;
export const ZANJUTSU_FREE = ["sokotsu", "hitotsume-nadegiri"];

const slotLevel = (key) => Math.max(1, Math.ceil(Number(key)));
const kidoLevel = (slug) => item(`soulbound-kido/${slug}`).system.level.value;
const learnable = (slug, level) => kidoLevel(slug) <= Math.ceil(level / 2);
const lineageOf = (text) => text.toLowerCase().replace(/\s+lineage$/, "").replace(/\s+/g, "-");

/** Why a feat cannot be taken on this line, or null: a Lineage it is not, or a feat it does not hold. */
function unmet(slug, lineage, feats) {
    for (const p of FEATS.get(slug).system.prerequisites?.value ?? []) {
        const text = String(p.value ?? "");
        if (/lineage$/i.test(text)) {
            if (lineageOf(text) !== lineage) return `needs the ${text}`;
        } else if (FEAT_BY_NAME.has(text)) {
            if (!feats.has(FEAT_BY_NAME.get(text))) return `needs ${text} earlier on the line`;
        }
        // Anything else is a class feature the Lineage gives (Zanjutsu, the Soul Reaper's): its Lineage line covers it.
    }
    return null;
}

/**
 * A Build's line at `level`: the class feats it holds (`feats`, and `taken`: `[slot, slug]` in order), its chosen kidō
 * and its Zanjutsu techniques. A pick it cannot hold is noted in `ctx.unmodelled` and left out.
 */
export function lineFor(level, lineage, picks, ctx) {
    const feats = new Set();
    const taken = [];
    const line = defaultsFor(lineage);
    for (const slot of FEAT_LEVELS) {
        if (slot > level) continue;
        const slug = picks[slot] ?? line[slot];
        if (!slug || slug === "none") continue;
        const it = FEATS.get(slug);
        if (!it) throw new Error(`No Soulbound feat "${slug}" (Slot ${slot})`);
        if ((it.system.level?.value ?? 1) > slot) throw new Error(`"${it.name}" is a ${it.system.level.value}th-level feat, picked at Slot ${slot}`);
        const why = unmet(slug, lineage, feats) ?? (feats.has(slug) && slug !== "additional-kido" ? "already taken" : null);
        if (why) {
            ctx.unmodelled.push({ item: it.name, what: `not taken at Slot ${slot}: ${why}` });
            continue;
        }
        feats.add(slug);
        taken.push([slot, slug]);
    }

    const kido = [];
    if (lineage === "soul-reaper") {
        for (const [key, def] of Object.entries(KIDO_SLOTS)) {
            if (slotLevel(key) > level) continue;
            const pick = picks[key] ?? `kido:${def}`;
            if (pick === "none") continue;
            const slug = String(pick).replace(/^kido:/, "");
            if (!learnable(slug, slotLevel(key)) || kido.includes(slug)) {
                ctx.unmodelled.push({ item: "Kidō Adept", what: `${slug} at the Kidō Slot ${key}: ${kido.includes(slug) ? "already known" : "not learnable at that level"}` });
                continue;
            }
            kido.push(slug);
        }
        // Additional Kidō: the next kidō no Slot takes, learnable at the feat's own Slot.
        const defaults = new Set(Object.values(KIDO_SLOTS));
        for (const [slot, slug] of taken) {
            if (slug !== "additional-kido") continue;
            const extra = OTHER_KIDO.find((k) => learnable(k, slot) && !kido.includes(k) && !defaults.has(k));
            if (extra) kido.push(extra);
            else ctx.unmodelled.push({ item: FEATS.get(slug).name, what: `no combat kidō left to learn at ${slot}th` });
        }
    }

    const zanjutsu = [];
    if (lineage === "soul-reaper" && level >= 5) {
        const free = String(picks[ZANJUTSU_SLOT] ?? `zanjutsu:${ZANJUTSU_FREE[0]}`).replace(/^zanjutsu:/, "");
        if (free !== "none") zanjutsu.push(free);
        for (const [, slug] of taken) {
            const tech = slug.replace(/^zanjutsu-/, "");
            if (!slug.startsWith("zanjutsu-") || !ZANJUTSU_TECHNIQUES.includes(tech)) continue;
            if (zanjutsu.includes(tech)) ctx.unmodelled.push({ item: FEATS.get(slug).name, what: "its technique is already known (the free Zanjutsu pick)" });
            else zanjutsu.push(tech);
        }
    }
    return { feats, taken, kido, zanjutsu };
}

/* ------------------------------------------------------------------------------------------------ */
/*  Borrowed Nature, Deeper Crossing, Second Nature                                                  */
/* ------------------------------------------------------------------------------------------------ */

/**
 * The Lineage a Build borrows (Borrowed Nature's choice): the Hollow's Mask for a Soul Reaper (a Visored) and a
 * Quincy, the Soul Reaper's Discipline for a Hollow (its Cero free while the Face is on).
 */
export const BORROWS = { "soul-reaper": "hollow", hollow: "soul-reaper", quincy: "hollow" };
const ASPECT = { hollow: "soulbound-effects/effect-hollows-mask", "soul-reaper": "soulbound-effects/effect-soul-reapers-discipline" };
const FACE = "soulbound-class-features/don-the-other-face";
const VENE = "soulbound-effects/effect-blut-vene";

/** A rule's value at a level: a number, or pf2e's `max(1,floor(@actor.level/4))`, `@actor.level*2`. */
function valueAt(value, level) {
    if (typeof value === "number") return value;
    const src = String(value).replace(/@actor\.level/g, String(level));
    if (!/^[\d\s+\-*/().,]*$/.test(src.replace(/\b(max|min|floor|ceil)\b/g, ""))) throw new Error(`Unreadable rule value: ${value}`);
    return Function("max", "min", "floor", "ceil", `return (${src});`)(Math.max, Math.min, Math.floor, Math.ceil);
}

/** The Hollow's Mask at a level, base and deepened (Deeper Crossing), read from the effect's own rules. */
function maskAt(level) {
    const rules = item(ASPECT.hollow).system.rules;
    const deep = (r) => (r.predicate ?? []).includes("soulbound:deeper-crossing");
    const pick = (key, isDeep) => valueAt(rules.find((r) => r.key === key && deep(r) === isDeep).value, level);
    const speeds = rules.filter((r) => r.key === "FlatModifier" && r.selector === "speed");
    return {
        base: { temp: pick("TempHP", false), resist: pick("Resistance", false), speed: speeds.filter((r) => !deep(r)).reduce((s, r) => s + r.value, 0) },
        deep: { temp: pick("TempHP", true), resist: pick("Resistance", true), speed: speeds.reduce((s, r) => s + r.value, 0) },
    };
}

/** The Aspect's Will penalty, unless Second Nature lifts it. */
function willPenalty(lineage) {
    const r = item(ASPECT[lineage]).system.rules.find((x) => x.key === "FlatModifier" && x.selector === "will");
    return r ? [{ domains: ["will"], value: Number(r.value), type: r.type ?? "status" }] : [];
}

const faceOn = (actor) => actor.effects.some((e) => e.slug === "other-face");
const fs = (actor) => (actor.memory.soulboundFeats ??= {});

/** Which version of the Aspect holds now: the deepened one while the Face is on (with Deeper Crossing), the base one, or none. */
function aspectNow(actor, ctx) {
    if (faceOn(actor)) return ctx.feats.has("deeper-crossing") ? "deep" : "base";
    return ctx.feats.has("second-nature") ? "base" : null;
}

/* ------------------------------------------------------------------------------------------------ */
/*  Actions                                                                                          */
/* ------------------------------------------------------------------------------------------------ */

/** The spirit weapon's melee Strike on the rung the combatant is on now. */
const strikeNow = (actor) => actor.spec.actions.find((a) => a.kind === "strike" && a.spiritWeapon && !a.range && a.rung === stateOf(actor).rung);

/** What the feats add to a Build's actions, and its static parts (Second Nature's Speed and resistance). */
export function featActions(ctx, cfg) {
    const actions = [];
    const out = { actions, speed: 0, iwr: null, unmodelled: [] };
    const has = (slug) => ctx.feats.has(slug);
    const threat = (fight, actor) => Math.max(1, E.threatPerAction(fight, actor));

    if (has("pressure-crush")) {
        const r = ref("pressure-crush");
        actions.push({
            id: "pressure-crush", feature: item(r).name, kind: "save", cost: 2, dc: "class", save: "fortitude", resource: { focus: stated(r, 1, "Cost 1 Reiatsu Point") },
            area: { type: "emanation", size: stated(r, 20, "20-foot emanation") }, traits: ["concentrate", "reiatsu", "soulbound"],
            effects: Object.fromEntries(["failure", "criticalFailure"].map((d) => [d, [{ type: "condition", slug: "clumsy", value: stated(r, 1, "clumsy 1"), duration: { turns: stated(r, 10, "for 1 minute"), phase: "end" } },
                { type: "effect", effect: { slug: "pressure-crush", feature: item(r).name, slows: -flatModifier("soulbound-effects/effect-pressure-crush", "speed"), duration: { turns: 10, phase: "end" } } }]])),
        });
    }

    if (has("shunpo-strike") && ctx.level >= 3) {
        const it = item(ref("shunpo-strike"));
        // Flash Step, then Strike: a Stride that draws no reaction (so no `move` trait here) and a Strike, outside Flash Step's once a round.
        actions.push({
            id: "shunpo-strike", kind: "custom", cost: 2, traits: ["soulbound"], feature: it.name, spiritWeapon: true,
            candidates: (fight, actor) => {
                const s = strikeNow(actor);
                if (!s || E.has(actor, "immobilized") || E.has(actor, "grabbed")) return [];
                const reach = s.reach ?? 5;
                return E.foesOf(fight, actor).filter((f) => !E.withinReach(actor, f, reach) && E.distance(actor, f) <= reach + (actor.spec.speed ?? 25)).map((f) => ({ targets: [f] }));
            },
            score: (fight, actor, cand, state) => E.scoreOf(fight, actor, { action: strikeNow(actor), targets: cand.targets }, state) + 0.4 * threat(fight, actor),
            run: (fight, actor, choice) => {
                const s = strikeNow(actor);
                const t = choice.targets[0];
                flashMove(cfg, fight, () => E.moveToward(fight, actor, t, actor.spec.speed ?? 25, s.reach ?? 5));
                if (E.withinReach(actor, t, s.reach ?? 5)) E.strike(fight, actor, { action: { ...s, feature: it.name }, targets: [t] });
            },
        });
    }

    if (has("descorrer")) {
        const it = item(ref("descorrer"));
        // A Garganta: you and up to 5 allies arrive beside the foe worth reaching. Taken when it is more than a Stride away.
        const allies = stated(ref("descorrer"), 5, "up to 5 allies");
        const far = stated(ref("descorrer"), 500, "up to 500 feet");
        const walkers = (fight, actor, t) => [actor, ...E.alliesOf(fight, actor, false).filter((a) => E.isUp(a) && a.spec.formation !== "back")]
            .filter((a) => E.distance(a, t) > cfg.reachOf(actor) + (a.spec.speed ?? 25) && !E.has(a, "grabbed") && !E.has(a, "restrained")).slice(0, allies + 1);
        actions.push({
            id: "descorrer", kind: "custom", cost: Number(it.system.actions.value), traits: it.system.traits.value, feature: it.name, frequency: { per: "encounter", max: it.system.frequency.max },
            candidates: (fight, actor) => (cfg.holdsBack ? [] : E.foesOf(fight, actor).filter((f) => walkers(fight, actor, f).includes(actor)).map((f) => ({ targets: [f] }))),
            // Each one that arrives keeps the actions the walk would have taken it (your own first move is a Flash Step's).
            score: (fight, actor, cand) => walkers(fight, actor, cand.targets[0]).reduce((s, a) => {
                const walk = Math.ceil((E.distance(a, cand.targets[0]) - (a === actor ? cfg.reachOf(actor) : 5)) / Math.max(5, a.spec.speed ?? 25));
                return s + 1.2 * Math.min(3, walk) * Math.max(1, E.threatPerAction(fight, a));
            }, 0),
            run: (fight, actor, choice) => {
                const [t] = choice.targets;
                for (const a of walkers(fight, actor, t)) unhindered(fight, () => E.moveToward(fight, a, t, Math.min(far, 300), a === actor ? cfg.reachOf(actor) : 5));
            },
        });
    }

    if (has("borrowed-nature")) {
        const borrowed = BORROWS[ctx.lineage];
        const deeper = has("deeper-crossing");
        const second = has("second-nature");
        ctx.modelled.add(item(FACE).name);
        // The borrowed Lineage's free cantrip.
        if (borrowed === "soul-reaper") actions.push(...shoActions(ctx, { id: "borrowed-sho" }));
        else if (borrowed === "hollow") actions.push(...balaActions(ctx, { id: "borrowed-bala" }));
        // Deeper Crossing, the Soul Reaper's Discipline: a second kidō (the strongest learnable at 12th).
        if (deeper && borrowed === "soul-reaper") {
            const slug = ["soren-sokatsui", "shakkaho", "sokatsui"].find((k) => learnable(k, ctx.level));
            actions.push(...techniqueActions(ctx, `soulbound-kido/${slug}`, { tier: "kido", needs: null, id: `borrowed-${slug}` }));
        }
        const mask = borrowed === "hollow" ? maskAt(ctx.level) : null;
        const vene = ctx.lineage === "quincy" ? valueAt(item(VENE).system.rules.find((r) => r.key === "Resistance" && (r.predicate ?? []).every((p) => p?.not)).value, ctx.level) : 0;
        // Resistances do not stack: a Quincy's own Blut Vene covers the Mask's.
        const maskResist = (v) => Math.max(0, v - vene);
        if (second && mask) {
            out.speed += mask.base.speed;
            const r = maskResist(mask.base.resist);
            if (r) out.iwr = { resistances: { bludgeoning: r, piercing: r, slashing: r } };
        }
        if (mask) cfg.speeds.push((actor) => ({ status: faceOn(actor) ? mask[deeper ? "deep" : "base"].speed : 0 }));
        const uses = deeper ? item(ref("deeper-crossing")).system.rules.find((r) => r.key === "ItemAlteration" && r.property === "frequency-max").value : 1;
        actions.push({
            id: "don-the-other-face", kind: "custom", cost: 1, traits: ["concentrate", "reiatsu", "soulbound"], feature: item(FACE).name,
            resource: { focus: stated(FACE, 1, "Cost 1 Reiatsu Point") }, frequency: { per: "encounter", max: uses },
            allowed: (fight, actor) => !faceOn(actor) && E.foesOf(fight, actor).length > 0,
            candidates: () => [{ targets: [] }],
            score: (fight, actor) => {
                if (fight.round > 2) return 0;
                if (mask) {
                    const m = mask[deeper ? "deep" : "base"];
                    return 0.5 * (m.temp + 4 * maskResist(m.resist)) * (second ? 0.5 : 1);
                }
                // The Discipline: the kidō it frees, worth the most with points short.
                return actor.focus >= 1 ? 0.6 * threat(fight, actor) : 0;
            },
            run: (fight, actor) => {
                const turns = stated(FACE, 10, "For 1 minute");
                E.addEffect(actor, { slug: "other-face", feature: item(FACE).name, modifiers: second ? [] : willPenalty(borrowed), expiry: { of: actor.id, phase: "start", turns } }, actor.id);
                if (mask) actor.temp = Math.max(actor.temp, mask[deeper ? "deep" : "base"].temp);
            },
        });
        out.mask = mask;
        out.maskResist = maskResist;
        if (borrowed === "quincy") out.unmodelled.push({ item: "Quincy's Discipline", what: "not borrowed by these Builds" });
    }
    return out;
}

/* ------------------------------------------------------------------------------------------------ */
/*  Transforms: what feats change about actions the kits already made                                */
/* ------------------------------------------------------------------------------------------------ */

const traitsHas = (a, t) => (a.traits ?? []).includes(t);
const isKido = (a) => traitsHas(a, "kido");
const HADO = new Set(itemsIn("soulbound-kido").filter((e) => e.rel.includes("/hado/")).map((e) => e.item.name));

/** One more die of a damage's own size (Kidō Mastery; the Discipline's deepened hadō). */
const oneMoreDie = (a) => {
    if (!Array.isArray(a.damage) || !a.damage.length) return a;
    const faces = String(a.damage[0].formula).match(/d(\d+)/)?.[1];
    return faces ? { ...a, damage: a.damage.map((d, i) => (i === 0 ? { ...d, formula: E.addDice(d.formula, `1d${faces}`) } : d)) } : a;
};

/** `allowed` with a further condition. */
const also = (a, cond) => ({ ...a, allowed: (fight, actor, m) => cond(fight, actor, m) && (a.allowed ? a.allowed(fight, actor, m) : true) });

export function featTransforms(actions, ctx, extras = {}) {
    const has = (slug) => ctx.feats.has(slug);
    let out = actions;

    // Kidō Mastery: a destruction kidō deals one more die of its damage.
    if (has("kido-mastery")) out = out.map((a) => (isKido(a) && traitsHas(a, "destruction") ? oneMoreDie(a) : a));

    // Cut the Cord: the spirit weapon's Strikes ignore the first 5 points of resistance to spirit.
    if (has("cut-the-cord")) {
        const amount = stated(ref("cut-the-cord"), 5, "first 5 points");
        out = out.map((a) => (a.kind === "strike" && a.spiritWeapon ? { ...a, ignoresResistance: [...(a.ignoresResistance ?? []), { amount, types: ["spirit"] }] } : a));
    }

    // Cero Doble: Cero may be a 30-foot cone, pushing 10 feet on a critical failure.
    if (has("cero-doble")) {
        const r = ref("cero-doble");
        const cone = { type: "cone", size: stated(r, 30, "30-foot cone") };
        const push = { type: "push", feet: stated(r, 10, "pushed 10 feet") };
        out = out.flatMap((a) => (a.feature === "Cero" && a.area?.type === "line"
            ? [a, { ...a, id: `${a.id}-doble`, area: cone, effects: { ...(a.effects ?? {}), criticalFailure: [...(a.effects?.criticalFailure ?? []), push] } }] : [a]));
    }

    // Gintō Reserve: three Gritz a day for no point, used before the points.
    if (has("ginto-reserve")) {
        const n = stated(ref("ginto-reserve"), 3, "prepare 3");
        out = out.flatMap((a) => (a.feature === "Gritz" && a.resource?.focus ? [{ ...a, id: `${a.id}-ginto`, resource: undefined, frequency: { per: "day", max: n } }, a] : [a]));
    }

    // Borrowed Nature, the Soul Reaper's Discipline: every kidō free while the Face is on; deepened, a hadō one die more.
    if (has("borrowed-nature") && BORROWS[ctx.lineage] === "soul-reaper") {
        const deep = has("deeper-crossing");
        const on = (fight, actor) => aspectNow(actor, ctx) != null;
        const deepOn = (fight, actor) => aspectNow(actor, ctx) === "deep";
        out = out.flatMap((a) => {
            if (!isKido(a) || a.severanceFree) return [a];
            const paid = !!a.resource?.focus;
            const hado = deep && HADO.has(a.feature) && Array.isArray(a.damage) && a.damage.length;
            if (!paid && !hado) return [a];
            const free = { ...a, id: `${a.id}-discipline`, resource: undefined, paidTwin: false };
            // Deepened, the hadō with its extra die, while the Face is on; the plain free twin while the base Aspect holds.
            const deepTwin = hado ? [also({ ...oneMoreDie(free), id: `${a.id}-discipline-deep` }, deepOn)] : [];
            if (!paid) return [also(a, (f, ac) => !deepOn(f, ac)), ...deepTwin];
            return [also(a, (f, ac) => !on(f, ac)), also(free, (f, ac) => on(f, ac) && !(hado && deepOn(f, ac))), ...deepTwin];
        });
    }

    // Kidō Combination: right after a destruction kidō, a binding kidō at the same target for one point less, once an encounter.
    if (has("kido-combination")) {
        out = out.flatMap((a) => {
            if (!isKido(a) || !traitsHas(a, "binding") || !a.resource?.focus) return [a];
            const twin = also({ ...a, id: `${a.id}-combination`, resource: undefined, combination: true },
                (fight, actor) => fs(actor).lastDestruction?.round === fight.round && !fs(actor).combinationUsed);
            return [a, twin];
        });
    }

    // Twin Fang: the second Strike each round with an agile or twin spirit weapon takes one less multiple attack penalty.
    if (has("twin-fang")) {
        out = out.flatMap((a) => (a.kind === "strike" && a.spiritWeapon && (traitsHas(a, "agile") || traitsHas(a, "twin"))
            ? [a, also({ ...a, id: `${a.id}-twin-fang`, attack: a.attack + 1, twinFang: true }, (fight, actor) => fs(actor).ownTurn && fs(actor).strikes === 1)] : [a]));
    }

    // Kidō Focus: one more action for a −1 circumstance penalty to the target's save (the DC one higher).
    if (has("kido-focus")) {
        const plus = stated(ref("kido-focus"), 1, "1 circumstance penalty");
        out = out.flatMap((a) => (isKido(a) && a.kind === "save" && (a.cost ?? 1) < 3
            ? [a, { ...a, id: `${a.id}-focus`, cost: (a.cost ?? 1) + 1, extraActions: 1, dc: ctx.classDC + plus, feature: `${a.feature} (Kidō Focus)` }] : [a]));
    }
    return out;
}

/** Whether a candidate's targets suit its action: Kidō Combination goes to the destruction kidō's own target. */
export function targetsOk(fight, actor, cand) {
    if (!cand.action.combination) return true;
    const ids = fs(actor).lastDestruction?.targets ?? new Set();
    return cand.targets.some((t) => ids.has(t.id));
}

/* ------------------------------------------------------------------------------------------------ */
/*  The plugin                                                                                       */
/* ------------------------------------------------------------------------------------------------ */

export function featPlugin(ctx, cfg, parts = {}) {
    const has = (slug) => ctx.feats.has(slug);
    const guard = has("guard-the-threshold") ? {
        within: stated(ref("guard-the-threshold"), 15, "within 15 feet"),
        reduce: 2 + ctx.level,
        types: ["undead", "spirit", "incorporeal"],
    } : null;
    if (guard) stated(ref("guard-the-threshold"), 2, "2 + your level");
    const anchor = has("chain-anchor") ? item(ref("chain-anchor")).name : null;
    const piel = has("segunda-piel-temprana") ? item(ref("segunda-piel-temprana")).name : null;
    const unbroken = has("unbroken-chain");
    const deepBreath = has("deep-breath") ? stated(ref("deep-breath"), 1, "2 Reiatsu Points instead of 1") : 0;
    const mask = parts.mask;
    const second = has("second-nature");
    const day = (actor) => (actor.memory.soulboundDay ??= {});

    return {
        id: "soulbound-feats",
        on: {
            encounterStart: ({ owner }) => {
                const f = fs(owner);
                Object.assign(f, { combinationUsed: false, lastDestruction: null, ownTurn: false, strikes: 0 });
                // Second Nature: the Mask is always on; its temporary Hit Points arrive once, as the day begins.
                if (mask && second && !day(owner).maskTemp) {
                    day(owner).maskTemp = true;
                    owner.temp = Math.max(owner.temp, mask.base.temp);
                }
            },
            turnStart: ({ owner, actor }) => {
                if (actor !== owner) return;
                Object.assign(fs(owner), { ownTurn: true, strikes: 0 });
            },
            turnEnd: ({ owner, actor }) => {
                if (actor === owner) fs(owner).ownTurn = false;
            },
            strike: ({ owner, actor, target, action, degree }) => {
                if (actor === owner && action.spiritWeapon) fs(owner).strikes = (fs(owner).strikes ?? 0) + 1;
                // Chain Anchor: a critical hit, and the creature can't Step away until the end of its next turn.
                if (anchor && actor === owner && action.spiritWeapon && degree === E.CRITICAL_SUCCESS) {
                    E.addEffect(target, { slug: "chain-anchor", feature: anchor, noStep: true, expiry: { of: target.id, phase: "end", turns: 1 } }, owner.id);
                }
                // Segunda Piel Temprana: critically hit, Hierro covers spirit damage for a round.
                if (piel && target === owner && actor.side !== owner.side && degree === E.CRITICAL_SUCCESS) {
                    E.addEffect(owner, { slug: "segunda-piel-temprana", feature: piel, resistances: { spirit: owner.spec.iwr?.resistances?.slashing ?? 0 }, expiry: { of: owner.id, phase: "start", turns: 1 } }, owner.id);
                }
            },
            actionEnd: ({ fight, owner, actor, action, choice }) => {
                if (actor !== owner) return;
                const f = fs(owner);
                if (action.combination) f.combinationUsed = true;
                f.lastDestruction = isKido(action) && traitsHas(action, "destruction") ? { round: fight.round, targets: new Set((choice?.targets ?? []).map((t) => t.id)) } : null;
            },
            rest: ({ owner }) => {
                // Deep Breath: the day's first Steady the Breath restores one more point.
                if (!deepBreath || day(owner).deepBreath || owner.dead) return;
                day(owner).deepBreath = true;
                owner.focus = Math.min(owner.focusMax, owner.focus + deepBreath);
            },
            beforeDamage: ({ fight, owner, actor, target, hit, physical }) => {
                // Guard the Threshold: an ally within 15 feet hurt by an undead, spirit or incorporeal creature.
                if (guard && target !== owner && target.side === owner.side && actor && actor.side !== owner.side && !owner.reactionUsed && E.isUp(owner)
                    && E.distance(owner, target) <= guard.within && (actor.spec.traits ?? []).some((t) => guard.types.includes(t))) {
                    owner.reactionUsed = true;
                    const prevented = Math.min(hit.amount, guard.reduce);
                    hit.amount -= prevented;
                    fight.telemetry.add(owner.seat, "mitigated", prevented, "Guard the Threshold");
                }
                if (target !== owner || hit.amount <= 0) return;
                // The Hollow's Mask while the Face is on (beyond what Second Nature already wrote into the spec).
                if (mask && physical && faceOn(owner)) {
                    const now = parts.maskResist(mask[has("deeper-crossing") ? "deep" : "base"].resist) - (second ? parts.maskResist(mask.base.resist) : 0);
                    const prevented = Math.min(hit.amount, Math.max(0, now));
                    if (prevented) {
                        hit.amount -= prevented;
                        fight.telemetry.add(owner.seat, "mitigated", prevented, "Hollow's Mask");
                    }
                }
                // Unbroken Chain: once a day, released, a point keeps the Soulbound at 1 Hit Point.
                if (unbroken && !day(owner).unbroken && !owner.reactionUsed && owner.focus >= 1 && stateOf(owner).rung !== "sealed"
                    && owner.hp + owner.temp - hit.amount <= 0 && owner.hp > 0) {
                    day(owner).unbroken = true;
                    owner.reactionUsed = true;
                    owner.focus -= 1;
                    const prevented = hit.amount - (owner.hp + owner.temp - 1);
                    hit.amount -= prevented;
                    fight.telemetry.add(owner.seat, "mitigated", prevented, "Unbroken Chain");
                }
            },
        },
    };
}
