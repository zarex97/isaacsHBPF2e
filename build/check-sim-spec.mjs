/**
 * The Simulator specs against `content/` (ADR 0008): every Subclass built at every level from 1 to 20 (the Saint's under
 * each forced sky state as well). A spec that names
 * an item no longer in `content/`, or states a number the item's text no longer says (`sim/content.mjs` `stated`),
 * throws here — so a changed die or a renamed technique fails the build instead of drifting out of the Simulator.
 *
 * Each spec's Catalogue is held to its Builds as well (below).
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

const specs = [["soulbound", "../sim/soulbound.mjs"], ["stargazer", "../sim/stargazer.mjs"], ["assimilator", "../sim/assimilator.mjs"], ["saint", "../sim/saint.mjs"]];
let built = 0;
const failures = [];
for (const [name, file] of specs) {
    const mod = await import(file);
    // A spec whose Subclasses read the Sky (the Saint) is also built under each forced sky state.
    const skies = [undefined, ...(mod.meta.skyStates ?? [])];
    for (const subclass of mod.meta.subclasses) for (const sky of skies) {
        for (let level = 1; level <= 20; level++) {
            try {
                const spec = mod.build(level, { subclass, seat: "seat4", ...(sky ? { picks: { sky } } : {}) });
                if (!spec.actions?.length) throw new Error("a Build with no actions");
                for (const a of spec.actions) if (!a.id || !a.kind) throw new Error(`an action with no id or kind (${JSON.stringify(a).slice(0, 80)})`);
                built += 1;
            } catch (err) {
                failures.push(`${name}/${subclass}${sky ? ` (${sky})` : ""} at ${level}: ${err.message}`);
            }
        }
    }
}
/**
 * The Catalogue against the Builds (ADR 0012 there): every Slot alternative builds, with no two actions sharing an id;
 * every item the spec says it plays (`meta.handles`) is named by some Build's `coverage.modelled` once picked; every
 * entry has a verdict (handled, or marked with a reason); the Catalogue names each entry once, and every mark names
 * one of its entries.
 */
// Feat chains a single Swap cannot hold (a feat and the ones it is the prerequisite of), per class.
const CHAINS = { soulbound: [{ 6: "borrowed-nature", 12: "deeper-crossing", 18: "second-nature" }] };
// Classes whose every handled item must be named by some Build's coverage (the Soulbound's kits report each).
const STRICT = new Set(["soulbound"]);
let picked = 0;
for (const [name, file] of specs) {
    const mod = await import(file);
    const meta = mod.meta;
    if (!meta.catalogue?.items) continue;
    const named = new Set();
    for (const subclass of meta.subclasses) {
        const runs = [...(CHAINS[name] ?? []).map((picks) => [20, picks])];
        for (const [slot, alts] of Object.entries(meta.slots ?? {})) {
            for (const pick of alts) for (const level of new Set([Math.max(1, Math.ceil(Number(slot))), 20])) runs.push([level, { [slot]: pick }]);
        }
        for (let level = 1; level <= 20; level++) runs.push([level, {}]);
        for (const [level, picks] of runs) {
            try {
                const spec = mod.build(level, { subclass, picks, seat: "seat4" });
                const ids = spec.actions.map((a) => a.id);
                const twice = ids.filter((id, i) => ids.indexOf(id) !== i);
                if (twice.length) throw new Error(`two actions with the id ${twice[0]}`);
                for (const n of spec.coverage?.modelled ?? []) named.add(n);
                picked += 1;
            } catch (err) {
                failures.push(`${name}/${subclass} at ${level} with ${JSON.stringify(picks)}: ${err.message}`);
            }
        }
    }
    const handled = new Set(meta.handles ?? []);
    const seen = new Set();
    for (const e of meta.catalogue.items()) {
        if (seen.has(e.slug)) failures.push(`${name}: the Catalogue names "${e.slug}" twice`);
        seen.add(e.slug);
        if (handled.has(e.slug) && meta.marks?.[e.slug] && meta.marks[e.slug].status !== "modelled") failures.push(`${name}: "${e.slug}" is handled but marked ${meta.marks[e.slug].status}`);
        else if (STRICT.has(name) && handled.has(e.slug) && !named.has(e.item.name)) failures.push(`${name}: "${e.slug}" is handled, but no Build names ${e.item.name} as modelled`);
        else if (!handled.has(e.slug) && !meta.marks?.[e.slug]) failures.push(`${name}: "${e.slug}" (${e.item.name}) has no verdict`);
        else if (meta.marks?.[e.slug] && meta.marks[e.slug].status !== "modelled" && !meta.marks[e.slug].reason) failures.push(`${name}: "${e.slug}" is marked ${meta.marks[e.slug].status} with no reason`);
    }
    for (const slug of Object.keys(meta.marks ?? {})) if (!seen.has(slug)) failures.push(`${name}: meta.marks names "${slug}", which is not in the Catalogue`);
}
// A negated creature ability is called off: run with no target, it would crash the fight (Swallow Whole, a Pounce).
const { negate } = await import("../sim/saint/cloths.mjs");
for (const [kind, off] of [["custom", true], ["strike", false]]) {
    const choice = { targets: [] };
    negate({ telemetry: { add() {} } }, { seat: "seat4" }, {}, { kind }, choice, "Sever");
    if (Boolean(choice.countered) !== off) failures.push(`saint: a negated ${kind} action is ${off ? "not " : ""}called off`);
}
const { LOOKUPS } = await import("../sim/content.mjs");
if (failures.length) {
    console.error(`Simulator spec check failed (${failures.length}):\n  ${[...new Set(failures)].slice(0, 40).join("\n  ")}`);
    process.exit(1);
}
console.log(`Simulator spec check passed: ${built} Builds, ${picked} Builds with a Slot picked, ${LOOKUPS.size} content lookups.`);
