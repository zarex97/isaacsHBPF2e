#!/usr/bin/env node
/**
 * npm run sim:sky -- [--trials 2000] [--levels …] [--cells …] [--subclasses …] [--no-rolled] [--from-json]
 *
 * The Saint's family run split by the day's Sky (issue #154): every Cloth with the sky forced `neither` (a sign not
 * its own), `ascendant` (its sign, any aspect but Exalted) and `zenith` (its sign, Exalted), and — unless `--no-rolled`
 * — the rolled sky the world rolls (`Docs/sim/saint.md`). Each forced state is the natural sky conditioned on that
 * relation, so the three weighted by the tracker's own odds — 12/13 neither, 1/13 × (1 − p) ascendant, 1/13 × p zenith,
 * p the Exalted weight's share in `scripts/sky/signs.mjs` — are the expected average, with far less noise than the
 * rolled run's handful of lit days. Writes `Docs/sim/saint-sky.md` from the four runs' JSON (`--from-json` re-renders
 * without running).
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import url from "node:url";
import { ASPECTS, SIGN_IDS } from "../scripts/sky/signs.mjs";

const ROOT = path.resolve(url.fileURLToPath(new URL(".", import.meta.url)), "..");
const args = process.argv.slice(2);
const pass = args.filter((a) => !["--no-rolled", "--from-json"].includes(a));
const STATES = ["neither", "ascendant", "zenith"];
const runs = [...STATES.map((s) => ({ sky: s, name: `saint-${s}` })), ...(args.includes("--no-rolled") ? [] : [{ sky: null, name: "saint" }])];

if (!args.includes("--from-json")) {
    for (const r of runs) {
        console.error(`\n== the Saint, sky ${r.sky ?? "rolled"}`);
        const run = spawnSync(process.execPath, [path.join(ROOT, "build", "sim.mjs"), "saint", ...(r.sky ? ["--sky", r.sky] : []), ...pass], { stdio: "inherit" });
        if (run.status !== 0) process.exit(run.status ?? 1);
    }
}

const exalted = ASPECTS.find((a) => a.id === "exalted").weight / ASPECTS.reduce((s, a) => s + a.weight, 0);
const lit = 1 / SIGN_IDS.length;
const WEIGHT = { neither: 1 - lit, ascendant: lit * (1 - exalted), zenith: lit * exalted };

const read = (name) => {
    const file = path.join(ROOT, "Docs", "sim", `${name}.json`);
    return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : null;
};
const data = Object.fromEntries(runs.map((r) => [r.sky ?? "rolled", read(r.name)]).filter(([, d]) => d));
if (!STATES.every((s) => data[s])) {
    console.error("sim-sky: a forced run's JSON is missing; run without --from-json");
    process.exit(1);
}

/** Mean VORP over the cells, by subclass and level. */
const meanBy = (d) => {
    const out = {};
    for (const row of d.rows) {
        const k = `${row.subclass}|${row.level}`;
        (out[k] ??= []).push(row.vorp.score);
    }
    return Object.fromEntries(Object.entries(out).map(([k, v]) => [k, v.reduce((a, b) => a + b, 0) / v.length]));
};
const means = Object.fromEntries(Object.entries(data).map(([k, d]) => [k, meanBy(d)]));
const base = data.neither;
const fmt = (v) => (v == null ? "—" : v.toFixed(1));

const lines = [
    "# The Saint — results by the day's Sky",
    "",
    `VORP (points out of 100, mean over the cells run: ${base.cells.join(", ")}) for each Cloth with the day's sky forced, `
    + "and the expected average weighted by the sky's own odds "
    + `(neither ${(100 * WEIGHT.neither).toFixed(2)}%, Ascendant ${(100 * WEIGHT.ascendant).toFixed(2)}%, Zenith ${(100 * WEIGHT.zenith).toFixed(2)}%: `
    + "a sign uniform over the thirteen skies, Exalted by its aspect weight). The rolled column is the run in which the sky was rolled each day, "
    + "as the world rolls it; it should sit near the weighted average, within its noise.",
    "",
    "Forced means the world's sky, not the Saint's effective tier: on a `neither` day a Saint with Constellation of One "
    + "still fights Ascendant, and Burn Your Cosmo and Second Ascension still lift a fight.",
    "",
    `| Cloth | Level | Neither | Ascendant | Zenith | Weighted | Rolled |`,
    `| :-- | --: | --: | --: | --: | --: | --: |`,
];
for (const sub of base.subclasses) {
    for (const level of base.levels) {
        const k = `${sub}|${level}`;
        const v = Object.fromEntries(STATES.map((s) => [s, means[s][k]]));
        const weighted = STATES.every((s) => v[s] != null) ? STATES.reduce((a, s) => a + WEIGHT[s] * v[s], 0) : null;
        lines.push(`| ${sub} | ${level} | ${fmt(v.neither)} | ${fmt(v.ascendant)} | ${fmt(v.zenith)} | ${fmt(weighted)} | ${fmt(means.rolled?.[k])} |`);
    }
}
const out = path.join(ROOT, "Docs", "sim", "saint-sky.md");
fs.writeFileSync(out, `${lines.join("\n")}\n`);
console.error(`  wrote ${out}`);
