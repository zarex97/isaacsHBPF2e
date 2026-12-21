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
import url from "node:url";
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
// What the Saint leaves on the board, on a small one (an engine with the grid; the released one may still have the line).
const E = await import("../sim/engine.mjs");
if (E.addObstacle) {
    const { addZone, banish, banishedTurn, guardFlank, loseSense, severalTargets, zoneHooks } = await import("../sim/saint/field.mjs");
    const who = (id, side, x, y) => ({ id, side, seat: id, level: 10, hp: 100, maxHp: 100, temp: 0, spec: { size: "med", speed: 25, ac: 28, saves: { will: 18, fortitude: 18, reflex: 18 }, actions: [{ id: "claw", kind: "strike", attack: 20, damage: "2d8+10", type: "slashing", reach: 5 }] },
        position: { x, y }, conditions: new Map(), effects: [], persistent: [], memory: {}, immuneTo: new Set(), attacksMade: 0 });
    const board = () => {
        const saint = who("saint", "party", 0, 0), foe = who("foe", "enemy", 0, 5), other = who("other", "enemy", 0, -5), far = who("far", "enemy", 60, 60);
        saint.memory.saint = { fight: {} };
        const combatants = [saint, foe, other, far];
        return { saint, foe, other, far, fight: { combatants, byId: new Map(combatants.map((c) => [c.id, c])), round: 1, denied: 0, creditDenial(id, n) { this.denied += n; } } };
    };
    const want = (ok, what) => { if (!ok) failures.push(`saint: ${what}`); };
    {
        const { saint, foe, far, fight } = board();
        const hit = [];
        addZone(fight, saint, { id: "petals", point: { x: 0, y: 10 }, size: 10, difficult: true, spares: true, start: (f, o, c) => hit.push(`start ${c.id}`), enter: (f, o, c) => hit.push(`enter ${c.id}`) });
        for (const c of [saint, foe, far]) zoneHooks.turnStart(fight, saint, c);
        far.position = { x: 5, y: 10 };
        zoneHooks.moved(fight, saint, far, { x: 60, y: 60 });
        want(hit.join(", ") === "start foe, enter far", `a zone touched ${hit.join(", ") || "nobody"}, not the foe in it and the one that walked in`);
        want(fight.obstacles?.length === 1 && fight.obstacles[0].spares === "party", "a zone's difficult terrain does not spare its own side");
    }
    {
        const { saint, foe, other, far, fight } = board();
        banish(fight, saint, foe, "Another Dimension");
        want(!E.foesOf(fight, saint).includes(foe) && !E.foesOf(fight, foe).length, "a banished creature can still be fought");
        banishedTurn(fight, saint, foe);
        want(fight.denied === 3, "a banished creature's turn is not credited");
        for (const c of [other, far]) c.dead = true;
        banish(fight, saint, foe, "Another Dimension");
        const { recall } = await import("../sim/saint/field.mjs");
        recall(fight, saint);
        want(E.foesOf(fight, saint).includes(foe), "a banished creature does not come back once nobody else is left");
    }
    {
        const { saint, foe, fight } = board();
        want(guardFlank(fight, saint, foe, foe.spec.actions[0]), "the Sixth Sense does not see a flank");
        saint.conditions.set("prone", { slug: "prone", value: 1 });
        want(!guardFlank(fight, saint, foe, foe.spec.actions[0]), "the Sixth Sense lifts off-guard it should not (prone)");
        want(guardFlank(fight, saint, foe, foe.spec.actions[0], true), "Reactive Cloth does not refuse off-guard in the first round");
        loseSense(fight, saint, foe, "test", 2);
        want(E.has(foe, "blinded") && E.has(foe, "deafened"), "two senses lost are not sight and hearing");
        const one = severalTargets({ id: "x", kind: "save", dc: 30, save: "will", damage: [], range: 30, area: { type: "single" } }, 2);
        want(one.candidates(fight, saint)[0].targets.length === 2, "a Technique for two creatures does not take two");
    }
    // Techniques that once built no action at all.
    const { build } = await import("../sim/saint.mjs");
    for (const [subclass, ids] of Object.entries({ gemini: ["another-dimension", "another-dimension-shadow"], virgo: ["tenbu-horin"], aries: ["crystal-wall"], libra: ["rebound-rhythm", "the-whirling-circle", "libra-tridents"] })) {
        const have = new Set(build(20, { subclass }).actions.map((a) => a.id));
        for (const id of ids) want(have.has(id), `${subclass} has no ${id}`);
    }
}
// What the other classes leave on the board (`sim/field.mjs`), and what a hold takes from a creature on its turn.
if (E.addObstacle) {
    const { addZone, flankStep, hobbleHooks, inZone, shapeOf, slowingAura, unhindered, zoneHooks, zonesOf } = await import("../sim/field.mjs");
    const who = (id, side, x, y, spec = {}) => ({ id, side, seat: id, level: 10, hp: 100, maxHp: 100, temp: 0, spec: { size: "med", speed: 25, ac: 28, saves: {}, actions: [{ id: "claw", kind: "strike", reach: 5, traits: [] }, { id: "fireball", kind: "save", spell: true, traits: ["manipulate"] }], ...spec },
        position: { x, y }, conditions: new Map(), effects: [], persistent: [], memory: {}, immuneTo: new Set(), attacksMade: 0 });
    const want = (ok, what) => { if (!ok) failures.push(`field: ${what}`); };
    const me = who("me", "party", 0, 0), ally = who("ally", "party", 0, 10), foe = who("foe", "enemy", 0, 5), far = who("far", "enemy", 60, 60);
    const combatants = [me, ally, foe, far];
    const fight = { combatants, byId: new Map(combatants.map((c) => [c.id, c])), round: 1 };
    const hit = [];
    const area = shapeOf(me, { area: { type: "emanation", size: 10 } }, null);
    addZone(fight, me, { id: "embers", area, difficult: true, spares: true, until: { phase: "start", turns: 1 }, enter: (f, o, c) => hit.push(`enter ${c.id}`), end: (f, o, c) => hit.push(`end ${c.id}`) });
    me.position = { x: 50, y: 50 };
    want(inZone(zonesOf(fight, me)[0], foe), "an emanation left behind follows its caster");
    for (const c of combatants) zoneHooks.turnEnd(fight, me, c);
    far.position = { x: 5, y: 5 };
    zoneHooks.moved(fight, me, far, { x: 60, y: 60 });
    want(hit.join(", ") === "end foe, enter far", `an area left behind touched ${hit.join(", ") || "nobody"}`);
    want(fight.obstacles?.[0]?.squares.length > 8 && fight.obstacles[0].spares === "party", "its difficult terrain is missing, or slows its own side");
    zoneHooks.turnStart(fight, me, me);
    want(zonesOf(fight, me).length === 1, "an area left until the next turn starts ends in the turn it was laid");
    fight.round = 2;
    zoneHooks.turnStart(fight, me, me);
    want(!zonesOf(fight, me).length && !fight.obstacles.length, "an area left until the next turn starts outlives it");
    let on = true;
    slowingAura(fight, me, "tide", 10, () => on);
    const at = () => fight.obstacles[0].squares.some((s) => s.x === me.position.x + 5 && s.y === me.position.y);
    const first = at();
    me.position = { x: 0, y: 0 };
    want(first && at(), "an aura of difficult terrain does not go where its owner goes");
    on = false;
    want(!fight.obstacles[0].squares.length, "an aura of difficult terrain stands while its owner is not in the form that has it");
    on = true;
    want(unhindered(fight, () => fight.obstacles.length) === 0 && fight.obstacles.length === 1 && !Object.hasOwn(fight, "tumble"), "an unhindered move leaves the board changed");
    foe.effects.push({ source: "me", slows: 10 }, { source: "me", bars: (a) => !!a.spell });
    const own = foe.spec;
    hobbleHooks.turnStart(me, foe);
    want(foe.spec.speed === 15 && foe.spec.actions.map((a) => a.id).join() === "claw", "a held creature keeps its Speed or the spell barred to it");
    hobbleHooks.turnEnd(foe);
    want(foe.spec === own, "a held creature does not get its own spec back after its turn");
    ally.position = { x: 0, y: 10 };
    me.position = { x: 5, y: 0 };
    want(flankStep({ combatants: [me, ally, foe], round: 1 }, me, foe) && me.position.x === 0 && me.position.y === 0, `a free Step does not take the flank (${JSON.stringify(me.position)})`);
    // What the Soulbound's items say in flags reaches its actions.
    const { build } = await import("../sim/soulbound.mjs");
    const act = (subclass, id, picks = {}) => build(20, { subclass, picks }).actions.find((a) => a.id === id);
    want(act("zangetsu", "Mugetsu-r1")?.ignoresResistance?.[0]?.immunity === 0, "Mugetsu is resisted");
    want(act("arrogante", "respira")?.lingers?.damage, "Respira leaves no miasma");
    want(act("pantera", "garra")?.lingers?.spares, "Garra de la Pantera's shards slow its own side");
    want(act("the-heat", "burner-finger-five-deus")?.lingers?.until.phase === "end", "Burner Finger Five leaves no burning ground");
    want(act("antithesis", "seal-the-art"), "a Quincy has no Seal the Art");
    want(act("pantera", "descorrer", { 6: "descorrer" }), "Descorrer builds no action");
    // The Assimilator: what it goes through, what it is dealt as, and what White sheds.
    const A = await import("../sim/assimilator.mjs");
    const { fireAs, pierce } = await import("../sim/assimilator/growths.mjs");
    const aim = (o) => ({ ...who("aim", "enemy", 0, 5), spec: { ...who("aim", "enemy", 0, 5).spec, ...o } });
    want(fireAs({ bondsOn: new Set(["conduction"]) }, aim({ iwr: { resistances: { fire: 10 } } })) === "electricity", "Conduction does not deal the type resisted less");
    want(fireAs({ bondsOn: new Set(["blackfire"]) }, aim({ traits: ["undead"], iwr: { immunities: ["fire"] } })) === "fire", "Blackfire deals void to an undead");
    {
        const body = who("body", "party", 0, 0);
        const studied = aim({});
        body.memory.assim = { day: { plate: 99, used: {} }, enc: { studied: studied.id } };
        pierce({ round: 1, combatants: [body, studied] }, body, { depths: { sapphire: 3 }, cap: 4, unbreakable: true, bondsOn: new Set(), growth: { rot: [0, 0, 0, 0, 0] } }, studied);
        const rule = body.effects.find((e) => e.slug === "assim-pierce")?.ignoresResistance?.[0];
        want(rule?.amount === 6 && rule.only === studied.id, "Study does not lower its creature's resistances by twice the highest Depth");
    }
    // A feat that is only a rider on a Strike must be worth more to the policy than the Strike without it, or it is never played.
    {
        const { makeCombatant } = await import(url.pathToFileURL(path.join(AUTOMATION_ROOT, "sim/engine/state.mjs")).href);
        const { Fight } = await import(url.pathToFileURL(path.join(AUTOMATION_ROOT, "sim/engine/fight.mjs")).href);
        const { createRng } = await import(url.pathToFileURL(path.join(AUTOMATION_ROOT, "sim/lib/rng.mjs")).href);
        const spec = A.build(1, { subclass: "purple", seat: "seat4" });
        const foe = { id: "foe", side: "enemy", level: 1, hp: 60, ac: 15, speed: 25, perception: 5, saves: { fortitude: 5, reflex: 5, will: 5 }, actions: [] };
        const fight = new Fight({ party: [makeCombatant(spec)], enemies: [foe], rng: createRng(1), startDistance: 5 });
        const [body, target] = fight.combatants;
        const worth = (id) => spec.policy.score({ action: spec.actions.find((x) => x.id === id), targets: [target] }, { fight, actor: body, state: body });
        want(worth("corrosive-bite") > worth("carapace-strike"), "Corrosive Bite is worth no more than the Strike it rides on");
    }
    const ids = (subclass, picks = {}, level = 20) => new Set(A.build(level, { subclass, picks }).actions.map((a) => a.id));
    // At 18th, each in an Instinct that pays its Substrate deep: at 20th Perfect Organism's Build is breadth at Depth 2.
    for (const [id, own] of Object.entries({ purify: "white", "forked-channel": "blue", "frame-rush": "orange", "prism-counteract": "purple", "shadow-mantle": "black", "null-field": "black" })) want(ids(own, {}, 18).has(id), `assimilator: no ${id}`);
    want(ids("red", { 20: "the-thing-that-wears-you" }).has("the-thing-that-wears-you") && ids("red", { 4: "wall-of-me" }).has("wall-of-me"), "assimilator: a picked growth builds no action");
    {
        const purify = A.build(20, { subclass: "white" }).actions.find((a) => a.id === "purify");
        const ill = who("ill", "party", 0, 5);
        ill.conditions.set("slowed", { slug: "slowed", value: 1, source: "foe" });
        const healer = who("healer", "party", 0, 0);
        const f = { combatants: [healer, ill, who("foe", "enemy", 10, 0)], round: 1, memo: new Map() };
        want(purify.candidates(f, healer).some((c) => c.targets[0] === ill), "Purify does not see an ally's condition");
        // It goes first as a turn is chosen, and is worth only what it ends while a plan is priced: what a foe thinks the healer is worth.
        const greedy = await import(url.pathToFileURL(path.join(E.AUTOMATION_ROOT, "sim/policy/greedy.mjs")).href);
        if (greedy.isPricing) {
            healer.spec = { ...healer.spec, actions: [{ ...purify, frequency: undefined }] };
            ill.spec = { ...ill.spec, actions: [{ id: "blow", kind: "strike", cost: 1, attack: 30, damage: "4d8+10", type: "slashing", traits: ["attack"], reach: 5 }] };
            const now = { ...f, memo: new Map(), allows: () => true };
            want(purify.score(now, healer, { targets: [ill] }) > 1e4, "Purify does not go first");
            want(greedy.planValue(now, healer, 3) < 1e4, "Purify is priced as worth more than any turn");
        }
    }
}
// Removals (sim/removal/): the base is the Build itself, each version really lacks something, and every one plays a fight to its end.
let removed = 0;
{
    const at = (p) => url.pathToFileURL(path.join(AUTOMATION_ROOT, "sim", p)).href;
    const { stable } = await import(at("cache.mjs"));
    const setup = (await import(at("setup.mjs"))).default;
    const { simulateTrials } = await import(at("run.mjs"));
    const textOf = ({ cut, ...spec }) => stable(spec);
    // The released engine builds these specs but lacks doors some of them fight with: there, they are only built.
    const plays = !!(E.bestWall && E.isSpellAction);
    // A class's pairs (`<class>-pairs.mjs`) are held to the same.
    const files = specs.flatMap(([name, file]) => [name, `${name}-pairs`].map((own) => [own, file])).filter(([own]) => fs.existsSync(new URL(`../sim/removal/${own}.mjs`, import.meta.url)));
    for (const [name, file] of files) {
        const mod = await import(file);
        const there = new URL(`../sim/removal/${name}.mjs`, import.meta.url);
        const rem = await import(there);
        const texts = new Map();
        for (const version of rem.meta.subclasses) {
            const [subclass, what] = version.split("~");
            try {
                const own = [1, 5, 10, 15, 20].map((level) => textOf(rem.build(level, { subclass: version, seat: "seat4" })));
                if (what === "base") {
                    texts.set(subclass, own);
                    own.forEach((t, i) => { if (t !== textOf(mod.build([1, 5, 10, 15, 20][i], { subclass, seat: "seat4" }))) throw new Error(`its base is not the Build itself at ${[1, 5, 10, 15, 20][i]}`); });
                } else if (!rem.meta.without[subclass][what].cut && own.every((t, i) => t === texts.get(subclass)[i])) throw new Error("nothing is gone at any level");
                for (const cellId of plays ? ["boss-severe", "squad-severe", "swarm-severe"] : []) {
                    const raw = simulateTrials({ ...(await setup({ seatModule: String(there), subclass: version, level: 20, cellId, roster: "synthetic" })), trials: 1, seed: 3 });
                    if (!(raw.ttk[0] >= 1 && raw.ttk[0] <= 10)) throw new Error(`a fight of ${raw.ttk[0]} rounds`);
                }
                removed += 1;
            } catch (err) {
                failures.push(`${name} without ${what} (${subclass}): ${err.message}`);
            }
        }
        // A misspelled switch is an error, not a feature worth nothing.
        let refused = false;
        try { mod.build(5, { picks: { cut: ["no-such-thing"] } }); } catch { refused = true; }
        if (!refused) failures.push(`${name}: an unknown switch is taken without a word`);
    }
}
// The three layers of each class (sim/layers.mjs), where the engine has them: one plain attack on its own sheet, then its features, then the Build.
if (E.layerSpec) {
    const layers = await import("../sim/layers.mjs");
    const { stable } = await import(url.pathToFileURL(path.join(AUTOMATION_ROOT, "sim/cache.mjs")).href);
    for (const [name, file] of specs) {
        const mod = await import(file);
        const at = (layer, level) => { const { layer: label, ...spec } = layers.build(level, { subclass: `${name}:${mod.meta.defaultSubclass}~${layer}`, seat: "seat4" }); return spec; };
        for (const level of [1, 5, 10, 15, 20]) {
            try {
                const [bare, features, whole] = ["numbers", "features", "base"].map((layer) => at(layer, level));
                if (stable(whole) !== stable(mod.build(level, { subclass: mod.meta.defaultSubclass, seat: "seat4" }))) throw new Error("its whole layer is not the Build itself");
                if (bare.actions.length !== 1 || bare.plugins || bare.reactions || bare.resources) throw new Error("its numbers hold more than one attack");
                if (bare.hp !== features.hp || bare.ac !== features.ac) throw new Error("its numbers are not its own");
                if (stable(features) === stable(whole)) throw new Error("nothing is gone without its feats");
            } catch (err) {
                failures.push(`${name} in layers at ${level}: ${err.message}`);
            }
        }
    }
}
const { LOOKUPS } = await import("../sim/content.mjs");
if (failures.length) {
    console.error(`Simulator spec check failed (${failures.length}):\n  ${[...new Set(failures)].slice(0, 40).join("\n  ")}`);
    process.exit(1);
}
console.log(`Simulator spec check passed: ${built} Builds, ${picked} Builds with a Slot picked, ${removed} removals, ${LOOKUPS.size} content lookups.`);
