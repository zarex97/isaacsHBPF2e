#!/usr/bin/env node
/**
 * node build/sim-mispricing.mjs [stargazer]
 *
 * The Stargazer's Mispricing (#155): each feature's credited value in the Simulator against the points price
 * `Docs/stargazer-guide-v3.md` gives it, appended to `Docs/sim/stargazer.md` as a "Mispricing" section (replacing an
 * earlier one). Reads the raw rows the family run keeps (`Docs/sim/stargazer.json`). `npm run sim -- stargazer` runs it
 * after the report is written.
 *
 * Method:
 *   1. Prices are read from the guide: the §2.3 feature ledger (level · feature · points), §6's Path abilities (each
 *      "**1st — Name (50).**") and §5.1's 30 points an Augury.
 *   2. Credit is the engine's per-feature Counterfactual credit, per round fought, averaged over the cells run, for the
 *      Path at that level (`features.seat4` in the rows). A feature whose upgrades the guide prices apart (Widen the Sky,
 *      Surer Thread, Threefold Thread on Fortune's Thread) is one group: its price is the sum of the parts the Build has.
 *   3. Only features both priced and credited are compared ("measured"). Over those, each one's share of the price and
 *      its share of the credit are set side by side; its *implied price* is its credit share times the measured price.
 *   4. A feature earning at least twice its price share is flagged **under-priced** (▲), one earning half or less
 *      **over-priced** (▼). A ledger feature with no credit label (Star Chart, Second Star: their worth is the Auguries
 *      they pay for) or played by nobody (the rewinds) is listed as unmeasured, not compared.
 *
 * Read with care: credit counts what a feature *did* in a benchmark fight — damage, rolls moved, damage prevented,
 * healing, denial. A down avoided by The Hour Is Not Come shows in the Safety KPI, not in its credit (it is credited
 * the 1 Hit Point it left), and a die rewritten (a Portent, Twin Fates) is credited by the spec's estimate of the
 * degree's worth, not by the engine's Shapley split. Information, exploration and the rewinds earn nothing here.
 */
import fs from "node:fs";
import path from "node:path";
import url from "node:url";

const ROOT = path.resolve(url.fileURLToPath(new URL(".", import.meta.url)), "..");
const cls = process.argv[2] ?? "stargazer";
if (cls !== "stargazer") {
    console.log(`No mispricing method for "${cls}" yet.`);
    process.exit(0);
}
const mdFile = path.join(ROOT, "Docs", "sim", "stargazer.md");
const jsonFile = path.join(ROOT, "Docs", "sim", "stargazer.json");
const guide = fs.readFileSync(path.join(ROOT, "Docs", "stargazer-guide-v3.md"), "utf8");
const { AUGURIES, nameOf } = await import("../sim/stargazer/auguries.mjs");

/* ---------------- Prices, from the guide ---------------- */

const clean = (s) => s.replace(/\*+/g, "").replace(/\(.*?\)/g, "").replace(/—.*$/, "").trim();
const ledger = [];
const section = guide.slice(guide.indexOf("### 2.3"), guide.indexOf("### **TOTAL"));
for (const line of section.split("\n")) {
    const m = /^\|\s*(\d+)\s*\|\s*(.+?)\s*\|\s*(\d+)\s*\|/.exec(line);
    if (m) ledger.push({ level: Number(m[1]), name: clean(m[2]), points: Number(m[3]) });
}
const pathPrices = {};
for (const m of guide.matchAll(/\*\*(\d+)(?:st|th) — (.+?) \((\d+)\)\.\*\*/g)) pathPrices[m[2].trim()] = { level: Number(m[1]), points: Number(m[3]) };
const auguryPrice = Number(/Priced at (\d+) each/.exec(guide)?.[1] ?? 30);
if (!ledger.length || !Object.keys(pathPrices).length) throw new Error("The guide's price tables were not found (§2.3, §6)");

/**
 * Credit labels each priced feature earns under. A ledger row not named here is unmeasured; the reason is beside it.
 */
const GROUPS = {
    "Fortune's Thread": { parts: ["Fortune's Thread", "Widen the Sky", "Surer Thread", "Threefold Thread"], labels: ["Fortune's Thread"] },
    "Chart the Course": { parts: ["Chart the Course"], labels: ["Chart the Course"] },
    "Night Vigil": { parts: ["Night Vigil", "Constellation Mastery"], labels: ["Forewarned"] },
    Portent: { parts: ["Portent"], labels: ["Portent"] },
    "The Last Thing You See": { parts: ["The Last Thing You See"], labels: ["The Last Thing You See"] },
    "Twin Fates": { parts: ["Twin Fates"], labels: ["Twin Fates"] },
};
const UNMEASURED = {
    "Star Chart": "its worth is the Auguries it pays for",
    "Second Star": "its worth is the Auguries it pays for",
    "Astronomy Lore": "a skill; what it rolls is credited to the action that rolls it",
    "Stargazer's Path": "its worth is the Path's abilities",
    "Unmake the Moment": "not modelled (a rewind)",
    "Rewrite the Ending": "not modelled (a rewind)",
};
const PATH_GROUPS = {
    weaver: { "Knotted Thread": ["Knotted Thread"], Tapestry: ["Tapestry"], "Doubled Strand": null, "Skein of Fates": null },
    herald: { "Herald's Omen": ["Herald's Omen", nameOf("coiling-doubt")], "The Announcement": ["The Announcement"], "Sentence Passed": ["Sentence Passed"], "Foregone Conclusion": ["Foregone Conclusion"] },
    ephemeris: { "Perfect Recall": null, "The Almanac": null, "Written Down": ["Written Down"], "Every Sky Ever Read": null },
    "broken-thread": { "Deja Vu": ["Deja Vu"], "Second Sight": null, "Unmade Again": null, "The Long Way Round": null },
};
// A Path ability with no label of its own adds its price to the group it widens.
const PATH_FOLD = { "Doubled Strand": "Chart the Course", "Skein of Fates": "Fortune's Thread", "Second Sight": "Deja Vu" };

/* ---------------- Credit, from the rows ---------------- */

if (!fs.existsSync(jsonFile)) throw new Error(`No ${path.relative(ROOT, jsonFile)}: run npm run sim -- stargazer first`);
const family = JSON.parse(fs.readFileSync(jsonFile, "utf8"));
const credit = {}; // [sub][level][label] → credit per round, averaged over cells
for (const sub of family.subclasses) {
    credit[sub] = {};
    for (const level of family.levels) {
        const rows = family.rows.filter((r) => r.subclass === sub && r.level === level);
        const sums = {};
        for (const r of rows) for (const [f, v] of Object.entries(r.test.features?.seat4 ?? {})) sums[f] = (sums[f] ?? 0) + v.credit / rows.length;
        credit[sub][level] = sums;
    }
}

function groupsFor(sub, level) {
    const known = new Set(family.coverage?.[sub]?.[level]?.modelled ?? []);
    const groups = new Map();
    const unmeasured = [];
    const add = (name, points, labels) => {
        const g = groups.get(name) ?? { name, points: 0, labels };
        g.points += points;
        groups.set(name, g);
    };
    for (const row of ledger.filter((r) => r.level <= level)) {
        if (/augury/i.test(row.name) || /path ability/i.test(row.name)) continue;
        const [name, g] = Object.entries(GROUPS).find(([, x]) => x.parts.some((p) => row.name.startsWith(p))) ?? [];
        if (g) add(name, row.points, g.labels);
        else unmeasured.push(`${row.name} (${row.points}): ${Object.entries(UNMEASURED).find(([k]) => row.name.startsWith(k))?.[1] ?? "no credit label"}`);
    }
    for (const [ability, labels] of Object.entries(PATH_GROUPS[sub] ?? {})) {
        const price = pathPrices[ability];
        if (!price || price.level > level) continue;
        if (labels) add(ability, price.points, labels);
        else if (PATH_FOLD[ability] && groups.has(PATH_FOLD[ability])) groups.get(PATH_FOLD[ability]).points += price.points;
        else unmeasured.push(`${ability} (${price.points}): nothing it does is credited in a fight`);
    }
    for (const slug of AUGURIES) {
        const name = nameOf(slug);
        if (!known.has(name) || (sub === "herald" && slug === "coiling-doubt")) continue;
        add(name, auguryPrice, [name]);
    }
    return { groups: [...groups.values()], unmeasured };
}

/* ---------------- The section ---------------- */

const fmt = (x, d = 1) => (Number.isFinite(x) ? x.toFixed(d) : "—");
const lines = [
    "## Mispricing",
    "",
    "Each feature's credited value against the points price `Docs/stargazer-guide-v3.md` gives it (`build/sim-mispricing.mjs`,",
    "whose header has the method). Over the features both priced and credited, a feature's **implied price** is its share",
    "of the credit times their summed price. ▲ marks one earning at least twice its price share (under-priced), ▼ one",
    "earning half or less (over-priced). Credit misses what a fight does not measure: downs avoided (The Hour Is Not",
    "Come), information, exploration and the rewinds.",
];
const flags = [];
for (const sub of family.subclasses) {
    lines.push("", `### ${sub}`, "", `| Feature | ${family.levels.map((l) => `${l}: price → implied (credit/round)`).join(" | ")} |`, `| --- | ${family.levels.map(() => "---").join(" | ")} |`);
    const perLevel = Object.fromEntries(family.levels.map((l) => [l, groupsFor(sub, l)]));
    const names = [...new Set(family.levels.flatMap((l) => perLevel[l].groups.map((g) => g.name)))];
    const cells = {};
    for (const level of family.levels) {
        const { groups } = perLevel[level];
        const c = credit[sub][level];
        const measured = groups.map((g) => ({ ...g, credit: g.labels.reduce((s, lab) => s + (c[lab] ?? 0), 0) }));
        const totalPrice = measured.reduce((s, g) => s + g.points, 0);
        const totalCredit = measured.reduce((s, g) => s + Math.max(0, g.credit), 0);
        for (const g of measured) {
            const implied = totalCredit > 0 ? (Math.max(0, g.credit) / totalCredit) * totalPrice : 0;
            const ratio = g.points ? implied / g.points : 0;
            const mark = ratio >= 2 ? " ▲" : ratio <= 0.5 ? " ▼" : "";
            if (mark) flags.push({ sub, level, name: g.name, points: g.points, implied, mark });
            (cells[g.name] ??= {})[level] = `${g.points} → ${fmt(implied, 0)}${mark} (${fmt(g.credit, 2)})`;
        }
    }
    for (const n of names) lines.push(`| ${n} | ${family.levels.map((l) => cells[n]?.[l] ?? "").join(" | ")} |`);
    const un = [...new Set(family.levels.flatMap((l) => perLevel[l].unmeasured))];
    if (un.length) lines.push("", `Unmeasured: ${un.join("; ")}.`);
}
lines.push("", "### Disagreements", "");
if (!flags.length) lines.push("None: every measured feature earns between half and twice its price share.");
else {
    lines.push("| Path | Level | Feature | Price | Implied | |", "| --- | --- | --- | --- | --- | --- |");
    for (const f of flags.sort((a, b) => a.sub.localeCompare(b.sub) || a.level - b.level || b.implied / b.points - a.implied / a.points)) {
        lines.push(`| ${f.sub} | ${f.level} | ${f.name} | ${f.points} | ${fmt(f.implied, 0)} | ${f.mark === " ▲" ? "▲ under-priced" : "▼ over-priced"} |`);
    }
}

const md = fs.existsSync(mdFile) ? fs.readFileSync(mdFile, "utf8") : "";
const kept = md.replace(/\n## Mispricing[\s\S]*$/, "").trimEnd();
fs.writeFileSync(mdFile, `${kept}\n\n${lines.join("\n")}\n`);
console.error(`  mispricing: ${flags.length} disagreements → ${path.relative(ROOT, mdFile)}`);
