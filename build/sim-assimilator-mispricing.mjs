#!/usr/bin/env node
/**
 * node build/sim-assimilator-mispricing.mjs [--json Docs/sim/assimilator.json] [--out Docs/sim/assimilator-mispricing.md]
 *
 * The Assimilator's mispricing (#156): each priced line of `Docs/assimilator-guide-v1.md` §2 against the feature
 * credit the Simulator gave it, from a family run's raw rows (`npm run sim -- assimilator` writes them).
 *
 * The method, in full (the report repeats it):
 *
 * 1. **Prices** are read from the guide's own tables: §2.2's feature lines and §2.1's "Crit Spec @7" (the only chassis
 *    line a feature of its own plays). Nothing is typed in here.
 * 2. **Credit** is the report's feature credit: per round, what each feature earned in damage dealt, allies' rolls
 *    moved, damage prevented, healing and denial (the engine's Counterfactual credit), averaged over the run's cells.
 * 3. **Labels to lines.** The primary Instinct's clause → Instinct; Carapace Block → The Carapace; Symbiotic Reflex
 *    (both modes) → Symbiotic Reflex; Living Weapon → Crit Spec; every Bond's label → the Bond slots, shared by the
 *    slots held. **A Substrate's credit is split over the Depth steps it stands on**: Depth 1 is Assimilation's, Depth
 *    2 Second Skin's, 3 Third Skin's, 4 Fourth Skin's, equally per step (a step past the cap is Deep Vein's or Fifth
 *    Depth's, feats, and left out). A second Instinct clause is Two Instincts' (a feat). Lines whose worth only flows
 *    through others — Growth, the Mass the Bonds carry, Apotheosis's +3 Mass and its Manifest — are listed as not
 *    separable, with no ratio. The Carapace Strike is the chassis's attack line, not a feature, and is left out.
 * 4. **The going rate** at a level is the credit of every separable line held by then over their points; a line's
 *    expected credit is its points × that rate, and its ratio is credit ÷ expected. A ratio above 2 is flagged as
 *    underpriced (it earns more than twice what its price says), below ½ as overpriced.
 * 5. **Substrates** cost Mass, not points: the second table is each Substrate's credit per Mass paid, against the
 *    median Substrate's, over every Build that holds it.
 *
 * Caveats: feature credit is attribution, not marginal value — a Substrate's damage is credited after the Strike's
 * own (`sim/assimilator/core.mjs`), so overkill falls on the Substrate; a Skin's split assumes each Depth step is
 * worth the same; and a feature inert against the benchmark (Alien Physiology) reads as overpriced here though it
 * may earn its price elsewhere.
 */
import fs from "node:fs";
import path from "node:path";
import url from "node:url";

const ROOT = path.resolve(url.fileURLToPath(new URL(".", import.meta.url)), "..");
const args = process.argv.slice(2);
const flag = (name, fallback) => {
    const i = args.indexOf(`--${name}`);
    return i >= 0 ? args[i + 1] : fallback;
};
const jsonFile = path.resolve(flag("json", path.join(ROOT, "Docs", "sim", "assimilator.json")));
const outFile = path.resolve(flag("out", path.join(ROOT, "Docs", "sim", "assimilator-mispricing.md")));
if (!fs.existsSync(jsonFile)) {
    console.error(`No raw rows at ${jsonFile}: run npm run sim -- assimilator first (it writes them beside the report).`);
    process.exit(2);
}
const family = JSON.parse(fs.readFileSync(jsonFile, "utf8"));
const A = await import("../sim/assimilator.mjs");
const { substrates, bonds } = await import("../sim/assimilator/content.mjs");

/* ---------------------------------------------------------------------------------------------- */
/*  Prices, from the guide                                                                         */
/* ---------------------------------------------------------------------------------------------- */

const guide = fs.readFileSync(path.join(ROOT, "Docs", "assimilator-guide-v1.md"), "utf8");
const PRICES = [];
for (const m of guide.matchAll(/^\| (\d+) \| \*\*(.+?)\*\*(.*?)\| (\d+) \|$/gm)) PRICES.push({ level: Number(m[1]), line: m[2] + (m[2] === "Growth" ? ` (${m[1]})` : ""), points: Number(m[4]) });
const crit = /^\| Crit Spec @(\d+) \| .*? \| (\d+) \|$/m.exec(guide);
if (crit) PRICES.push({ level: Number(crit[1]), line: "Crit Spec", points: Number(crit[2]) });
if (!PRICES.length) throw new Error("The guide's §2 tables no longer parse");

const SKIN = { 1: "Assimilation", 2: "Second Skin", 3: "Third Skin", 4: "Fourth Skin" };
const BOND_LINES = ["First Bond", "Second Bond", "Third Bond", "Fourth Bond", "Fifth Bond"];
/** Lines whose worth flows only through other lines' credit. */
const NOT_SEPARABLE = new Set(["Growth (3)", "Growth (14)", "Apotheosis"]);
/** The Mass a Bond line carries is not a Bond: Second and Fifth Bond are 40 = 30 for the slot and 10 for Mass (§2.3). */
const bondPoints = (line) => 30;

const subByLabel = new Map(Object.values(substrates()).map((s) => [s.label, s.slug]));
const bondLabels = new Set(["Molten Carapace", "Solar Core", "Living Flame", "Cold Reading", "Exsanguinary", "Hammerform", "Rime Flow", "Runaway Growth", "Lightning Lash", "Blackfire", "Chitin Bloom", "Adamant Shell", "Chimera", "Transmutation"]);
for (const b of Object.values(bonds())) bondLabels.add(b.name);

/* ---------------------------------------------------------------------------------------------- */
/*  Credit, by line                                                                                */
/* ---------------------------------------------------------------------------------------------- */

const builds = new Map();
const buildOf = (level, sub) => {
    const key = `${level}:${sub}`;
    if (!builds.has(key)) builds.set(key, A.build(level, { subclass: sub, seat: "seat4" }));
    return builds.get(key);
};

const byLevel = new Map(); // level → Map(line → credit sum), and the row count
const perColourInstinct = new Map(); // level → Map(colour → { credit, rows })
const perSubstrate = new Map(); // slug → { credit, mass, rows }
const feats = new Map(); // level → Map(label → credit)
for (const row of family.rows) {
    const b = buildOf(row.level, row.subclass);
    const { paid, depths, instinct } = b.lattice;
    const lines = (byLevel.get(row.level) ?? byLevel.set(row.level, { lines: new Map(), rows: 0 }).get(row.level));
    lines.rows += 1;
    const add = (line, v) => lines.lines.set(line, (lines.lines.get(line) ?? 0) + v);
    const fl = (feats.get(row.level) ?? feats.set(row.level, new Map()).get(row.level));
    const bondSlots = PRICES.filter((p) => BOND_LINES.includes(p.line) && p.level <= row.level).length;
    for (const [label, v] of Object.entries(row.test.features?.seat4 ?? {})) {
        const credit = v.credit ?? 0;
        const inst = /^Instinct \((\w+)\)$/.exec(label);
        const subLabel = label.replace(/ \(.+\)$/, "");
        if (inst) {
            if (inst[1].toLowerCase() === instinct) {
                add("Instinct", credit);
                const pc = (perColourInstinct.get(row.level) ?? perColourInstinct.set(row.level, new Map()).get(row.level));
                const e = pc.get(instinct) ?? { credit: 0, rows: 0 };
                e.credit += credit;
                pc.set(instinct, e);
            } else fl.set("Two Instincts (second clause)", (fl.get("Two Instincts (second clause)") ?? 0) + credit);
        } else if (label === "Carapace Block") add("The Carapace", credit);
        else if (label === "Symbiotic Reflex") add("Symbiotic Reflex", credit);
        else if (label === "Living Weapon") add("Crit Spec", credit);
        else if (subByLabel.has(subLabel)) {
            const slug = subByLabel.get(subLabel);
            const d = Math.min(4, depths[slug] ?? 1);
            const cap = b.lattice.mass.depthCap;
            for (let step = 1; step <= Math.min(d, cap); step++) add(SKIN[step], credit / Math.max(d, 1));
            const s = perSubstrate.get(slug) ?? { credit: 0, mass: 0, rows: 0 };
            s.credit += credit;
            s.mass += paid[slug] ?? 0;
            s.rows += 1;
            perSubstrate.set(slug, s);
        } else if (bondLabels.has(label)) {
            for (let i = 0; i < bondSlots; i++) add(BOND_LINES[i], credit / bondSlots);
        } else if (label !== "Carapace Strike" && label !== "flanking") fl.set(label, (fl.get(label) ?? 0) + credit);
    }
    const pc = perColourInstinct.get(row.level) ?? perColourInstinct.set(row.level, new Map()).get(row.level);
    const e = pc.get(instinct) ?? { credit: 0, rows: 0 };
    e.rows += 1;
    pc.set(instinct, e);
}

/* ---------------------------------------------------------------------------------------------- */
/*  The report                                                                                     */
/* ---------------------------------------------------------------------------------------------- */

const f1 = (n) => (Number.isFinite(n) ? n.toFixed(2) : "—");
const out = [
    "# The Assimilator — mispricing",
    "",
    `From \`${path.relative(ROOT, jsonFile).replace(/\\/g, "/")}\`: ${family.subclasses.length} Instincts, levels ${family.levels.join(", ")}, cells ${family.cells.join(", ")}, ${family.rows[0]?.test.trials ?? "?"} trials a cell.`,
    "Generated by `build/sim-assimilator-mispricing.mjs`; its header states the method, summarised here:",
    "",
    "- **Price**: the guide's §2 points (§2.2's features, §2.1's Crit Spec), read from the guide.",
    "- **Credit**: the Simulator's feature credit per round (damage, rolls moved, damage prevented, healing, denial), mean over every Instinct and cell at the level.",
    "- A Substrate's credit is split equally over the Depth steps it stands on: Depth 1 → Assimilation, 2 → Second Skin, 3 → Third Skin, 4 → Fourth Skin. Bond credit is shared by the Bond slots held. The primary clause is the Instinct's; a second clause is a feat's.",
    "- **Going rate** = separable credit ÷ separable points at that level. **Ratio** = credit ÷ (points × rate): above 2 ⇒ *underpriced*, below ½ ⇒ *overpriced*. Lines that only act through others (Growth, Apotheosis) have no ratio.",
    "- Feature credit is attribution, not marginal value; a Skin's split assumes every Depth step is worth the same; a feature inert against the benchmark reads as overpriced.",
    "",
];
const flags = [];
for (const [level, { lines, rows }] of [...byLevel].sort((a, b) => a[0] - b[0])) {
    const held = PRICES.filter((p) => p.level <= level);
    const sep = held.filter((p) => !NOT_SEPARABLE.has(p.line));
    const credit = (line) => (lines.get(line) ?? 0) / rows;
    const pts = (p) => (BOND_LINES.includes(p.line) ? bondPoints(p.line) : p.points);
    const rate = sep.reduce((s, p) => s + credit(p.line), 0) / Math.max(1, sep.reduce((s, p) => s + pts(p), 0));
    out.push(`## Level ${level}`, "", `Going rate: ${f1(rate * 100)} credit per round per 100 points.`, "", "| Line | Points | Credit / round | Expected | Ratio | Verdict |", "| --- | --- | --- | --- | --- | --- |");
    for (const p of held) {
        if (NOT_SEPARABLE.has(p.line)) {
            out.push(`| ${p.line} | ${p.points} | — | — | — | not separable: acts through the Substrates' credit |`);
            continue;
        }
        const c = credit(p.line);
        const exp = pts(p) * rate;
        const ratio = exp > 0 ? c / exp : NaN;
        const verdict = ratio > 2 ? "**underpriced**" : ratio < 0.5 ? "**overpriced**" : "in line";
        if (verdict !== "in line") flags.push(`- **${p.line}** at ${level}: ratio ${f1(ratio)} (${f1(c)} credit for ${pts(p)} points) — ${verdict.replace(/\*/g, "")}`);
        out.push(`| ${p.line} | ${pts(p)}${pts(p) !== p.points ? ` (of ${p.points})` : ""} | ${f1(c)} | ${f1(exp)} | ${f1(ratio)} | ${verdict} |`);
    }
    const fl = feats.get(level);
    if (fl?.size) {
        out.push("", "Feats and other unpriced credit at this level (per round): " + [...fl].sort((a, b) => b[1] - a[1]).filter(([, v]) => v / rows >= 0.05).map(([k, v]) => `${k} ${f1(v / rows)}`).join(" · "));
    }
    const pc = perColourInstinct.get(level);
    if (pc?.size) {
        out.push("", "The Instinct line per Instinct (50 points each; the Subclass):", "", "| Instinct | Credit / round | Ratio |", "| --- | --- | --- |");
        const instPts = PRICES.find((p) => p.line === "Instinct")?.points ?? 50;
        for (const [colour, e] of [...pc].sort((a, b) => b[1].credit / b[1].rows - a[1].credit / a[1].rows)) {
            const c = e.credit / Math.max(1, e.rows);
            out.push(`| ${colour} | ${f1(c)} | ${f1(c / (instPts * rate))} |`);
        }
        for (const colour of family.subclasses) if (!pc.has(colour)) out.push(`| ${colour} | 0.00 | 0.00 |`);
        out.push("", "Gold's and Purple's clauses act only by lifting Depths, so their worth is in the Substrates' credit, not this line's; Gray's Hardness share is credited through Carapace Block's split.");
    }
    out.push("");
}

out.push("## Substrates: credit per Mass paid", "", "Over every Build at every level that holds the Substrate; the price is the Mass paid (a Depth N Substrate costs N). Ratio is against the median Substrate.", "",
    "| Substrate | Colour | Credit / round per Mass | Ratio to median |", "| --- | --- | --- | --- |");
const perMass = [...perSubstrate].map(([slug, s]) => [slug, s.credit / Math.max(1, s.mass)]);
const sorted = perMass.map(([, v]) => v).sort((a, b) => a - b);
const median = sorted[Math.floor(sorted.length / 2)] || 1;
for (const [slug, v] of perMass.sort((a, b) => b[1] - a[1])) out.push(`| ${substrates()[slug].label} | ${substrates()[slug].colour} | ${f1(v)} | ${f1(v / median)} |`);
const silent = Object.keys(substrates()).filter((s) => !perSubstrate.has(s));
if (silent.length) out.push("", `No credit of their own in this run (inert against the benchmark, unmodelled, or acting through Hardness and the reactions): ${silent.map((s) => substrates()[s].label).join(", ")}.`);
out.push("", "## Disagreements", "", ...(flags.length ? flags : ["None at these levels."]), "");

fs.mkdirSync(path.dirname(outFile), { recursive: true });
fs.writeFileSync(outFile, out.join("\n"));
console.log(`wrote ${path.relative(ROOT, outFile)} (${flags.length} disagreements)`);
