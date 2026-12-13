#!/usr/bin/env node
/**
 * npm run sim -- [soulbound | stargazer | assimilator | saint] [--sky neither|ascendant|zenith] [--trials 2000] [--levels 1,5,10,15,20] [--cells …] [--subclasses a,b] [--workers n]
 *
 * A homebrew class through the Simulator (the automation's `sim/`, ADR 0011 there; this repo's ADR 0008): every
 * Subclass against the Band, written to `Docs/sim/<class>.md`, with the raw rows beside it in `Docs/sim/<class>.json` (not committed: large and regenerated).
 */
import { spawnSync } from "node:child_process";
import path from "node:path";
import url from "node:url";
import { AUTOMATION_ROOT } from "./lib/automation.mjs";

const ROOT = path.resolve(url.fileURLToPath(new URL(".", import.meta.url)), "..");
const args = process.argv.slice(2);
const cls = args[0] && !args[0].startsWith("--") ? args.shift() : "soulbound";
// --sky neither|ascendant|zenith (the Saint): the day's sky forced for every Cloth, through SAINT_SKY, which the
// engine's worker threads inherit; the report goes to Docs/sim/<class>-<state>.md (build/sim-sky.mjs runs all three).
const skyAt = args.indexOf("--sky");
const sky = skyAt >= 0 ? args.splice(skyAt, 2)[1] : null;
const name = sky ? `${cls}-${sky}` : cls;
const spec = path.join(ROOT, "sim", `${cls}.mjs`);
const out = path.join(ROOT, "Docs", "sim", `${name}.md`);
const json = path.join(ROOT, "Docs", "sim", `${name}.json`);
const env = sky ? { ...process.env, SAINT_SKY: sky } : process.env;
const run = spawnSync(process.execPath, [path.join(AUTOMATION_ROOT, "sim", "cli.mjs"), spec, "--family", "--out", out, "--json", json, ...args], { stdio: "inherit", env });
// A class with a price ledger in its guide gets its Mispricing section from the same rows: the Stargazer's
// (build/sim-mispricing.mjs) and the Assimilator's (build/sim-assimilator-mispricing.mjs, #156).
if (run.status === 0 && cls === "stargazer") {
    const mis = spawnSync(process.execPath, [path.join(ROOT, "build", "sim-mispricing.mjs"), cls], { stdio: "inherit" });
    process.exit(mis.status ?? 1);
}
if (run.status === 0 && cls === "assimilator" && !args.includes("--swaps")) {
    const mis = spawnSync(process.execPath, [path.join(ROOT, "build", "sim-assimilator-mispricing.mjs"), "--json", json], { stdio: "inherit" });
    process.exit(mis.status ?? 1);
}
process.exit(run.status ?? 1);
