/**
 * The Stargazer as the Simulator plays it (ADR 0008; the automation's ADR 0012): the spec the engine runs
 * (`npm run sim -- stargazer`).
 *
 * A Subclass is a Path (the Weaver, the Herald, the Ephemeris, the Broken Thread). Each Build is the class chassis read
 * from `content/stargazer-class` (`classFromContent`), the core machinery (`stargazer/core.mjs`: Fortune's Thread armed
 * in advance, Chart the Course, the Portent, The Last Thing You See, the Night Vigil's Sky), the Auguries
 * (`stargazer/auguries.mjs`) and the Path's switches below. Numbers come out of `content/`.
 *
 * Attributes: Wisdom key, Dexterity high for light armour, Constitution mid. Studded leather (+2, Dexterity cap +3). The
 * Stargazer stands at the back (formation) and casts two occult cantrips, telekinetic projectile and daze.
 *
 * **Default lines come from the written rules alone.** There are no community guides for a homebrew class, so each
 * pick below cites the guide (`Docs/stargazer-guide-v3.md`) or the Path's own theme, and the Swaps (ADR 0012) are what
 * should overturn a bad one.
 *
 * **Slots.** The class feat Slots are pf2e's (1st and every even level). The Augury picks (1st, 5th, 7th … 19th) are Slots
 * too, keyed half a level below the feature (`0.5`, `4.5`, … `18.5`) so they never collide with a feat Slot and are
 * measured at the right Benchmark levels. The engine offers every class feat it can play at any Slot, an Augury Slot
 * included; a feat picked there is read as "this feat instead of that Augury".
 */
import { featureFor, item, itemsUnder, stated } from "./content.mjs";
import * as E from "./engine.mjs";
import { REF, chartActions, corePlugin, poolSize, rollSky, signAuguries, stateOf, threadNumbers } from "./stargazer/core.mjs";
import { AUGURIES, LEFT_OUT, augurySet, nameOf, slugOf } from "./stargazer/auguries.mjs";
import { rewindConfig, rewinding, rewindsOf } from "./stargazer/rewind.mjs";
import { cutsFrom } from "./removal/cuts.mjs";

/* ------------------------------------------------------------------------------------------------ */
/*  Paths and default lines                                                                          */
/* ------------------------------------------------------------------------------------------------ */

const PATHS = {
    weaver: { name: "The Weaver", item: "stargazer-class-features/the-weaver" },
    herald: { name: "The Herald", item: "stargazer-class-features/the-herald" },
    ephemeris: { name: "The Ephemeris", item: "stargazer-class-features/the-ephemeris" },
    "broken-thread": { name: "The Broken Thread", item: "stargazer-class-features/the-broken-thread" },
};

/** Each Path's abilities by level (guide §6), as the content files that grant them. */
const PATH_FEATURES = {
    weaver: { 1: "knotted-thread", 5: "doubled-strand", 13: "skein-of-fates", 17: "tapestry" },
    herald: { 1: "heralds-omen", 5: "the-announcement", 13: "sentence-passed", 17: "foregone-conclusion" },
    ephemeris: { 1: "perfect-recall", 5: "the-almanac", 13: "written-down", 17: "every-sky-ever-read" },
    "broken-thread": { 1: "deja-vu", 5: "second-sight", 13: "unmade-again", 17: "the-long-way-round" },
};

export const FEAT_LEVELS = [1, 2, 4, 6, 8, 10, 12, 14, 16, 18, 20];
export const AUGURY_LEVELS = [1, 5, 7, 9, 11, 13, 15, 17, 19];
const augurySlot = (level) => String(level - 0.5);

/**
 * The class feat line, from the written rules:
 *   1  Astrological Sign — the only 1st-level feat a fight reads (a Portent pushed toward the edge).
 *   2  Twin Portent — guide §4.5: "The 2nd-level feat Twin Portent exists because of this."
 *   4  Omen of Blades — the only 4th-level feat a fight reads.
 *   6  Prophecy's Weight (an action of its own: Demoralize with its core skill); the Herald, who has it at 5th, takes
 *      Second Chance at Fate.
 *   8  Conjunction — guide §4.9: the third Focus Point "comes from a class feat — Conjunction, 8th".
 *  10  Two Warnings — guide §4.8 and §9.4: "the feat that resolves the class's central action-economy squeeze".
 *  12  Thread of Warning (2nd): the Thread on an initiative roll beat Prophesied Ally and Cascade on every Path its Swaps
 *      measured (+1.7 to +2.5).
 *  14  Inevitable — the only 14th-level feat a fight reads.
 *  16  Foretold Escape — the class's last word on its 8 Hit Points (guide §4.8).
 *  18  Two Skies — guide §7: "the Stargazer's answer to the Saint's 18th-level The Thirteenth".
 *  20  Fixed Sky — a Portent that is always a 20, beside Twin Portent's.
 */
const FEAT_LINE = {
    1: "astrological-sign", 2: "twin-portent", 4: "omen-of-blades", 6: "prophecys-weight", 8: "conjunction", 10: "two-warnings",
    12: "thread-of-warning", 14: "inevitable", 16: "foretold-escape", 18: "two-skies", 20: "fixed-sky",
};
const FEAT_LINES = {
    weaver: FEAT_LINE,
    herald: { ...FEAT_LINE, 6: "second-chance-at-fate" },
    ephemeris: FEAT_LINE,
    "broken-thread": FEAT_LINE,
};

/**
 * The Augury line (nine, at 1, 5, 7 … 19), from the written rules: Death Foretold first wherever the Path needs a
 * self-defence ("This is the class's answer to being touched, and it is available at 1st level", §5.2), Guiding Star
 * ("the flagship"), The Hour Is Not Come at 7th when Second Star gives the pool its second point to pay for it. The
 * Weaver, the ally-buffing Path, opens on Guiding Star; the Herald (Coiling Doubt free) takes Hunted by the Sky for its
 * Snarl; the Ephemeris Perfect Ledger for its Recall Knowledge; the Broken Thread its reprieves early.
 *
 * Re-picked from the Swaps (Docs/sim/stargazer-swaps.md): Shell of Hours opens (+1.0 to +1.6); The Hour Is Not Come helps
 * at 1st and 5th and costs 1.7 to 2.5 from 10th, so it goes; First Blood comes in at 9th (+1.2 to +1.7); and an Augury
 * Slot holds a class feat where that was worth more (Second Chance at Fate, Fate's Favourite, Widened Chart, Second
 * Portent). The Ephemeris was not measured: it follows the Weaver.
 */
const AUGURY_LINES = {
    weaver: ["shell-of-hours", "death-foretold", "second-chance-at-fate", "first-blood", "iron-auspice", "widened-chart", "fates-favourite", "two-roads", "deep-dream"],
    herald: ["shell-of-hours", "guiding-star", "first-blood", "death-foretold", "fates-favourite", "iron-auspice", "borrowed-second", "alms-of-fate", "deep-dream"],
    ephemeris: ["shell-of-hours", "death-foretold", "second-chance-at-fate", "first-blood", "perfect-ledger", "iron-auspice", "fates-favourite", "widened-chart", "deep-dream"],
    "broken-thread": ["shell-of-hours", "guiding-star", "second-chance-at-fate", "first-blood", "second-portent", "iron-auspice", "two-roads", "fates-favourite", "deep-dream"],
};

/** A Path's whole Default line by Slot: its class feats, and what sits in its Augury Slots. */
export const lineOf = (path) => ({ ...FEAT_LINES[path], ...Object.fromEntries(AUGURY_LEVELS.map((l, i) => [augurySlot(l), AUGURY_LINES[path][i]])) });

/** Which Augury of the Day is worth most in the Simulator, for a choice the class makes (Starless, Doubled Reading). */
const DAY_RANK = ["coiling-doubt", "shell-of-hours", "iron-auspice", "first-blood", "alms-of-fate", "hunted-by-the-sky", "two-roads", "deep-dream", "fixed-point", "crown-of-fire", "poured-knowing", "perfect-ledger"];

/* ------------------------------------------------------------------------------------------------ */
/*  The Catalogue                                                                                    */
/* ------------------------------------------------------------------------------------------------ */

const CHASSIS = ["expert-stargazer", "master-stargazer", "legendary-stargazer", "vigilant-senses", "incredible-senses", "great-fortitude", "lightning-reflexes", "resolve", "greater-resolve", "weapon-expertise", "armor-expertise"];

const MARKS = E.catalogueMarks({
    modelled: {
        "-": [
            "star-chart", "night-vigil", "fortunes-thread", "chart-the-course", "portent", "the-last-thing-you-see", "widen-the-sky", "second-star", "surer-thread",
            "twin-fates", "threefold-thread", "constellation-mastery", "stargazers-path", ...AUGURY_LEVELS.map((l) => `augury-${l === 1 ? "1st" : `${l}th`}`),
            "the-weaver", "the-herald", "the-ephemeris", "the-broken-thread",
            "knotted-thread", "doubled-strand", "skein-of-fates", "tapestry", "heralds-omen", "the-announcement", "sentence-passed", "foregone-conclusion",
            "perfect-recall", "written-down", "deja-vu", "second-sight",
            "astrological-sign", "twin-portent", "augury-adept", "omen-of-blades", "widened-chart", "second-chance-at-fate", "prophecys-weight", "long-thread",
            "conjunction", "second-portent", "doubled-reading", "fates-favourite", "unspent-thread", "two-warnings", "cascade", "prophesied-ally", "inevitable",
            "foretold-escape", "private-sign", "two-skies", "fixed-sky",
            "unmake-the-moment", "unmade-again", "the-long-way-round", "rewrite-the-ending", "unbroken-chain", "the-sky-answers", "thread-of-warning",
        ],
        "the chassis reads its proficiency (classFromContent)": CHASSIS,
        "its rank is read for the Astronomy Lore checks the Build rolls": ["astronomy-lore-3rd", "astronomy-lore-7th", "astronomy-lore-15th"],
    },
    inert: {
        "a memory of the lost round: no creature plays by one": ["echo-of-the-unmade"],
        "information, not a roll the benchmark makes": ["the-almanac", "every-sky-ever-read", "cartographer-of-endings", "reckoning-of-days", "cold-read", "read-the-room"],
        "exploration or downtime": ["sky-reader", "borrowed-eyes", "written-in-advance", "patient-watcher"],
        "the benchmark's sky is never clouded": ["sky-anchor"],
        "the benchmark's party is four, and Forewarned briefs five already": ["wide-vigil"],
        "the Build already casts the cantrips the engine plays best": ["star-touched-cantrip"],
        "a familiar that gathers information changes no roll": ["companion-of-the-watch"],
        "the engine ends every effect with its fight, and the rests between fights are 10 minutes": ["long-now"],
        "the benchmark's foes are always seen": ["star-marked-enemy"],
        "a rewind's weekly cooldown: no simulated day holds two": ["the-long-vigil"],
    },
});

/** What a Build leaves out of an item it plays, by slug. */
const PARTIAL = {
    "fortunes-thread": "a Thread is priced on the next attack, though a save or a check may spend it first; range checked as it is armed, not as it fires",
    "night-vigil": "the Forecast, Libra's die and the Sky's non-combat domains; Forewarned is played as the swing it makes on a hostile day",
    "constellation-mastery": "Trade the Day (a world-wide swap the foes wear too)",
    "sentence-passed": "its refusal of fortune effects: the benchmark's creatures have none",
    "perfect-recall": "a Recall Knowledge reveals nothing else the policy reads",
    "written-down": "Fortune's Thread on a Recall Knowledge after the roll; the +1 is read as an untyped −1 to the creatures' AC and DCs",
    "private-sign": "its aspect over the domain it governs",
    "unbroken-chain": "its use comes back with every rest between fights: the once an hour is not counted",
    "rewrite-the-ending": "one simulated day in seven has its week's use",
    "the-announcement": "Demoralize's immunity is the engine's (once a target per fight)",
};

const slugOfFile = (file) => file;
const CATALOGUE = () => [
    ...itemsUnder("stargazer-class-features").filter((e) => e.item.type === "feat").map((e) => ({ slug: slugOfFile(e.file), kind: "feature", level: e.item.system.level?.value ?? 1, ref: e.ref, item: { ...E.slimItem(e.item), slug: e.file } })),
    ...itemsUnder("stargazer-feats").map((e) => ({ slug: slugOfFile(e.file), kind: "feat", level: e.item.system.level?.value ?? 1, ref: e.ref, item: { ...E.slimItem(e.item), slug: e.file } })),
];
let ENTRIES = null;
const entries = () => (ENTRIES ??= CATALOGUE());
const entry = (slug) => entries().find((e) => e.slug === slug);
const FEATS = () => entries().filter((e) => e.kind === "feat");

/* ------------------------------------------------------------------------------------------------ */
/*  meta                                                                                             */
/* ------------------------------------------------------------------------------------------------ */

const modelledFeats = () => FEATS().filter((e) => MARKS[e.slug]?.status === "modelled").map((e) => e.slug);

export const meta = {
    id: "stargazer",
    name: "The Stargazer",
    subclasses: Object.keys(PATHS),
    defaultSubclass: "broken-thread",
    catalogue: { items: () => entries().map(({ ref, ...e }) => e) },
    marks: MARKS,
    get handles() {
        return Object.entries(MARKS).filter(([, m]) => m.status === "modelled").map(([s]) => s);
    },
    get slots() {
        const out = {};
        for (const l of FEAT_LEVELS) out[l] = [FEAT_LINE[l], ...modelledFeats().filter((s) => entry(s).level === l && s !== FEAT_LINE[l])];
        AUGURY_LEVELS.forEach((l, i) => {
            const def = AUGURY_LINES.weaver[i];
            out[augurySlot(l)] = [def, ...AUGURIES.filter((a) => a !== def)];
        });
        return out;
    },
};

/* ------------------------------------------------------------------------------------------------ */
/*  build                                                                                            */
/* ------------------------------------------------------------------------------------------------ */

let CLASS_DATA = null;
const classData = () => (CLASS_DATA ??= E.classFromContent(item(REF.cls), featureFor));

/** GM Core's DCs by level (Table 10–5), for a Recall Knowledge against a creature. */
const LEVEL_DC = [14, 15, 16, 18, 19, 20, 22, 23, 24, 26, 27, 28, 30, 31, 32, 34, 35, 36, 38, 39, 40, 42, 44, 46, 48, 50];

export function build(level, { subclass = meta.defaultSubclass, picks = {}, seat = "stargazer" } = {}) {
    const cuts = cutsFrom(picks, ["portent", "thread", "tltys", "rewind", "auguries", "path"]);
    const path = PATHS[subclass];
    if (!path) throw new Error(`No Path "${subclass}"; try ${meta.subclasses.join(", ")}`);
    const data = classData();
    const c = E.chassisOf(data, {
        level, key: "wis", attributes: { wis: "key", dex: "high", con: "mid", str: "low", int: "dump", cha: "dump" },
        armor: { category: "light", item: 2, dexCap: 3 }, weapon: { category: "simple" }, spellAttribute: "wis",
    });
    const rank = Math.min(10, Math.ceil(level / 2));
    const has = (lvl) => level >= lvl;

    // Feats and Auguries from the line and the picks.
    const featSlugs = new Set(FEATS().map((e) => e.slug));
    const feats = new Set();
    const known = new Set();
    for (const l of FEAT_LEVELS) {
        const pick = picks[l] ?? FEAT_LINES[subclass][l];
        if (has(l) && pick && pick !== "none") feats.add(pick);
    }
    AUGURY_LEVELS.forEach((l, i) => {
        const pick = picks[augurySlot(l)] ?? AUGURY_LINES[subclass][i];
        if (!has(l) || !pick || pick === "none") return;
        if (featSlugs.has(pick)) feats.add(pick); // a feat in an Augury Slot: that feat instead of the Augury
        else known.add(pick);
    });
    if (feats.has("augury-adept")) {
        const next = [...AUGURY_LINES[subclass], ...DAY_RANK].find((a) => !known.has(a) && !featSlugs.has(a));
        if (next) known.add(next);
    }
    if (subclass === "herald") known.add("coiling-doubt");

    const pathAt = (l) => (has(l) ? PATH_FEATURES[subclass][l] : null);
    const pathHas = (slug) => Object.entries(PATH_FEATURES[subclass]).some(([l, s]) => s === slug && has(Number(l)));
    const thread = threadNumbers(level, { feats, skein: pathHas("skein-of-fates") });
    if (cuts.has("thread")) thread.value = 0;
    if (cuts.has("auguries")) known.clear();
    const loreRank = level >= 15 ? 4 : level >= 7 ? 3 : level >= 3 ? 2 : 1;
    stated(REF.lore3, 2, "increases to expert");
    const lore = E.skillModifier(c.attr.wis, loreRank, level);
    const spellRank = E.at(data.ranks.spellcasting, level);
    const focusMax = poolSize(level, feats);
    const signs = signAuguries();
    const SIGN = Object.fromEntries(Object.entries(signs).map(([s, name]) => [s, slugOf(name)]));
    const bestUnknown = (list) => list.filter((s) => !known.has(s)).sort((a, b) => DAY_RANK.indexOf(a) - DAY_RANK.indexOf(b))[0] ?? null;
    const privateSign = feats.has("private-sign") ? bestUnknown(DAY_RANK) : null;

    const cfg = {
        level, rank, focusMax, thread,
        reactions: feats.has("two-warnings") ? stated("stargazer-feats/two-warnings", 2, "second reaction") : 1,
        chartNames: pathHas("doubled-strand") ? (has(11) ? stated("stargazer-class-features/doubled-strand", 3, "three from 11th") : 2) : has(11) ? stated(REF.chart, 2, "two creatures from 11th level") : 1,
        chartRange: feats.has("widened-chart") ? stated("stargazer-feats/widened-chart", 120, "120 feet") : stated(REF.chart, 60, "within 60 feet"),
        unspentThread: feats.has("unspent-thread"),
        threadOfWarning: feats.has("thread-of-warning"),
        prophesiedAlly: feats.has("prophesied-ally"),
        twin: has(15) ? (feats.has("cascade") ? stated("stargazer-feats/cascade", 3, "up to three") : stated(REF.twinFates, 2, "up to two of its targets")) : feats.has("cascade") ? 1 : 0,
        tapestry: pathHas("tapestry"),
        knotted: pathHas("knotted-thread") ? stated("stargazer-class-features/knotted-thread", 1, "+1 circumstance bonus to AC") : 0,
        heraldOmen: pathHas("heralds-omen") ? c.attr.wis : 0,
        foregone: pathHas("foregone-conclusion"),
        huntedSnarl: has(9) ? stated("stargazer-auguries/hunted-by-the-sky", 4, "4 once you have Surer Thread") : stated("stargazer-auguries/hunted-by-the-sky", 3, "−3"),
        omenOfBlades: feats.has("omen-of-blades") ? 2 + 2 * spellRank : 0,
        tltys: has(5) && !cuts.has("tltys"),
        hour: known.has("the-hour-is-not-come"),
        dejaVu: pathHas("deja-vu"),
        secondSight: pathHas("second-sight"),
        secondChance: feats.has("second-chance-at-fate"),
        fatesFavourite: feats.has("fates-favourite"),
        inevitable: feats.has("inevitable"),
        foretoldEscape: feats.has("foretold-escape"),
        portent: {
            count: 1 + (feats.has("twin-portent") ? 1 : 0) + (feats.has("twin-portent") && feats.has("second-portent") ? 1 : 0),
            speaks: 1 + (feats.has("twin-portent") ? 1 : 0) + (feats.has("second-portent") ? 1 : 0),
            astrological: feats.has("astrological-sign") ? stated("stargazer-feats/astrological-sign", 3, "within 3") : 0,
            fixedSky: feats.has("fixed-sky"),
        },
        sky: {
            foreordained: has(13),
            second: feats.has("two-skies"),
            /** The day's Auguries of the Day, by the Night Vigil's rules and the feats that bend them. */
            today(sky, rng) {
                const out = new Set();
                let mine = sky.sign === "starless" ? (privateSign ?? (has(13) ? bestUnknown(Object.values(SIGN)) : null)) : SIGN[sky.sign];
                if (feats.has("doubled-reading")) {
                    const tomorrow = SIGN[rollSky(rng).sign] ?? null;
                    if (tomorrow && (!mine || DAY_RANK.indexOf(tomorrow) < DAY_RANK.indexOf(mine))) mine = tomorrow;
                }
                if (mine) out.add(mine);
                let second = null;
                if (feats.has("two-skies")) {
                    second = rollSky(rng);
                    if (SIGN[second.sign]) out.add(SIGN[second.sign]);
                }
                return { auguries: out, second };
            },
        },
    };
    if (cuts.has("portent")) cfg.portent = { count: 0, speaks: 0, astrological: 0, fixedSky: false };
    if (cuts.has("auguries")) cfg.sky.today = () => ({ auguries: new Set(), second: null });
    if (cuts.has("auguries")) cfg.sky.second = false;
    if (cuts.has("path")) Object.assign(cfg, { dejaVu: false, secondSight: false });
    cfg.available = (owner, slug) => known.has(slug) || !!stateOf(owner).today?.auguries.has(slug);

    const turn = cuts.has("rewind") ? null : rewindConfig(level, { feats, pathHas });
    const back = rewinding(turn);
    // Actions: the cantrips, Chart the Course, the Auguries, Demoralize with Astronomy Lore, Sentence Passed.
    const cantrips = ["telekinetic-projectile", "daze"].map((s) => { const a = E.castSpell(s, c, { rank }); return { ...a, feature: a.name }; });
    const augs = augurySet(level, c);
    const actions = [...cantrips, ...chartActions(cfg), ...augs.actions, ...back.actions];
    const skills = { "astronomy-lore": lore };
    if (pathHas("the-announcement") || feats.has("prophecys-weight")) {
        const via = pathHas("the-announcement") ? "The Announcement" : "Prophecy's Weight";
        actions.push({
            id: "demoralize-astronomy", name: `Demoralize (${via})`, feature: via, kind: "check", skill: "astronomy-lore", against: "will", cost: 1,
            range: stated(pathHas("the-announcement") ? "stargazer-class-features/the-announcement" : "stargazer-feats/prophecys-weight", 60, "60 feet"),
            traits: ["concentrate", "emotion", "mental"], oncePerTarget: true,
            effects: { criticalSuccess: [E.cond("frightened", 2)], success: [E.cond("frightened", 1)] },
        });
    }
    if (pathHas("sentence-passed")) {
        const it = item("stargazer-class-features/sentence-passed");
        actions.push({
            id: "sentence-passed", name: it.name, feature: it.name, kind: "save", dc: "spell", save: "will", basic: false, damage: [], cost: 2, range: 60,
            area: { type: "single" }, traits: ["concentrate", "misfortune", "prediction"], frequency: { per: "encounter", max: 1 },
            effects: {
                failure: [{ type: "effect", effect: { slug: "sg-sentence", sentence: true, feature: it.name, modifiers: [] } }],
                criticalFailure: [{ type: "effect", effect: { slug: "sg-sentence", sentence: true, feature: it.name, modifiers: [] } }, { type: "condition", slug: "doomed", value: stated("stargazer-class-features/sentence-passed", 1, "doomed 1") }],
            },
            worth: (fight, actor, cand) => 0.15 * E.threatPerAction(fight, cand.targets[0]),
        });
    }

    // The Ephemeris: Perfect Recall's free Recall Knowledge each fight, and Written Down on a critical success.
    const pathHooks = {};
    if (pathHas("perfect-recall")) {
        pathHooks.turnStart = ({ fight, owner }) => {
            const m = stateOf(owner);
            if (m.encounter.has("recall")) return;
            m.encounter.add("recall");
            const foe = E.foesOf(fight, owner).sort((a, b) => b.level - a.level)[0];
            if (!foe) return;
            const penalty = level >= 7 ? 0 : -2;
            const degree = E.judge(fight.rng.die(20), lore + penalty, LEVEL_DC[Math.max(0, Math.min(25, foe.level))]);
            if (degree === 3 && pathHas("written-down")) {
                // The same kind of creature: a synthetic archetype, or the same bestiary creature (an Elite one too).
                const kind = (c) => c.spec.archetype ?? c.spec.bestiary?.id?.replace(/\+elite$/, "") ?? c.spec.name;
                for (const f of E.foesOf(fight, owner).filter((x) => kind(x) === kind(foe))) {
                    E.addEffect(f, { slug: "sg-written-down", feature: "Written Down", modifiers: [{ domains: ["ac", "spell-dc", "class-dc", "fortitude-dc", "reflex-dc", "will-dc"], value: -1, type: "untyped" }] }, owner.id);
                }
            }
        };
    }

    // Coverage: what the Build plays, and what it leaves out.
    const modelled = new Set([item(REF.cls).name]);
    const unmodelled = [];
    const note = (slug, refName) => {
        const mark = MARKS[slug];
        const name = refName ?? entry(slug)?.item.name ?? slug;
        if (!mark || mark.status === "unmodelled") unmodelled.push({ item: name, what: mark?.reason ?? "not looked at" });
        else {
            modelled.add(name);
            if (PARTIAL[slug]) unmodelled.push({ item: name, what: PARTIAL[slug] });
        }
    };
    for (const e of entries()) {
        if (e.kind !== "feature" || e.level > level || PATH_ITEMS.has(e.slug) || PATHS_OF.has(e.slug) && e.slug !== path.item.split("/").pop()) continue;
        note(e.slug);
    }
    for (const l of [1, 5, 13, 17]) if (pathAt(l)) note(pathAt(l));
    for (const f of feats) note(f);
    for (const a of known) {
        modelled.add(nameOf(a));
        if (LEFT_OUT[a]) unmodelled.push({ item: nameOf(a), what: LEFT_OUT[a] });
    }

    return {
        id: seat, name: `Stargazer (${path.name})`, side: "party", level,
        hp: c.hp, ac: c.ac, speed: 25, perception: c.perception, saves: c.saves, classDC: c.classDC, spellDC: c.spellDC,
        attributes: c.attr, skills,
        saveAdjustments: E.saveAdjustmentsOf(data, level),
        ...(turn ? { rewinds: rewindsOf(turn) } : {}),
        reactions: [], resources: { focus: focusMax }, formation: "back",
        actions,
        plugins: [corePlugin(cfg, [augs.hooks, pathHooks, back.hooks])],
        policy: {
            score: (cand, ctx) => {
                const a = cand.action;
                if (a.augury) {
                    if (!cfg.available(ctx.actor, a.augury)) return 0;
                    // The last Focus Point is kept for The Hour Is Not Come once an ally is hurt enough to need it.
                    const hurt = E.alliesOf(ctx.fight, ctx.actor).some((x) => E.isUp(x) && x.hp < 0.5 * x.maxHp);
                    if (cfg.hour && a.resource?.focus && ctx.actor.focus <= 1 && focusMax >= 2 && hurt) return 0;
                }
                if (a.worth && a.kind !== "custom" && Number.isFinite(ctx.base)) return ctx.base + a.worth(ctx.fight, ctx.actor, cand);
                return undefined;
            },
        },
        coverage: { modelled: [...modelled], unmodelled },
    };
}

/** The Path abilities (played through the Path's own list) and the four Path items (only the Build's own counts). */
const PATH_ITEMS = new Set(Object.values(PATH_FEATURES).flatMap((p) => Object.values(p)));
const PATHS_OF = new Set(Object.values(PATHS).map((p) => p.item.split("/").pop()));
