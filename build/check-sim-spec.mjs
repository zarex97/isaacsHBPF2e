/**
 * The Simulator specs against `content/` (ADR 0008): every Spirit built at every level from 1 to 20. A spec that names
 * an item no longer in `content/`, or states a number the item's text no longer says (`sim/content.mjs` `stated`),
 * throws here — so a changed die or a renamed technique fails the build instead of drifting out of the Simulator.
 *
 * The specs run on the automation's engine (`sim/` there, since its 1.10.0). When the checkout at AUTOMATION_PATH has
 * no `sim/` — CI tests against the version `module.json` requires — the check says so and passes.
 */
import fs from "node:fs";
import path from "node:path";
import { AUTOMATION_ROOT } from "./lib/automation.mjs";

if (!fs.existsSync(path.join(AUTOMATION_ROOT, "sim", "extract.mjs"))) {
    console.log(`Simulator spec check skipped: ${AUTOMATION_ROOT} has no sim/ (the required automation predates the Simulator).`);
    process.exit(0);
}

const specs = [["soulbound", "../sim/soulbound.mjs"], ["stargazer", "../sim/stargazer.mjs"], ["assimilator", "../sim/assimilator.mjs"]];
let built = 0;
const failures = [];
for (const [name, file] of specs) {
    const mod = await import(file);
    for (const subclass of mod.meta.subclasses) {
        for (let level = 1; level <= 20; level++) {
            try {
                const spec = mod.build(level, { subclass, seat: "seat4" });
                if (!spec.actions?.length) throw new Error("a Build with no actions");
                for (const a of spec.actions) if (!a.id || !a.kind) throw new Error(`an action with no id or kind (${JSON.stringify(a).slice(0, 80)})`);
                built += 1;
            } catch (err) {
                failures.push(`${name}/${subclass} at ${level}: ${err.message}`);
            }
        }
    }
}
// A homebrew Catalogue (ADR 0012) names every entry once, and each carries a verdict: nothing is left as "text only".
for (const [name, file] of specs) {
    const mod = await import(file);
    if (!mod.meta.catalogue?.items) continue;
    const seen = new Set();
    for (const e of mod.meta.catalogue.items()) {
        if (seen.has(e.slug)) failures.push(`${name}: the Catalogue names "${e.slug}" twice`);
        seen.add(e.slug);
        if (!mod.meta.marks?.[e.slug]) failures.push(`${name}: "${e.slug}" (${e.kind}) has no verdict in meta.marks`);
    }
    for (const slug of Object.keys(mod.meta.marks ?? {})) if (!seen.has(slug)) failures.push(`${name}: meta.marks names "${slug}", which is not in the Catalogue`);
}
const { LOOKUPS } = await import("../sim/content.mjs");
if (failures.length) {
    console.error(`Simulator spec check failed (${failures.length}):\n  ${[...new Set(failures)].slice(0, 40).join("\n  ")}`);
    process.exit(1);
}
console.log(`Simulator spec check passed: ${built} Builds, ${LOOKUPS.size} content lookups.`);
