/**
 * The class's items, read out of `content/` — never copied into a spec (ADR 0008). A spec names an item by its file
 * (`soulbound-techniques/getsuga-tensho`) or by its name; a name that matches nothing throws, so a spec naming an item
 * that is gone fails the build (`build/check-sim-spec.mjs`).
 *
 * Numbers that live in an item's rule elements are read from them (`dieSteps`, `flatModifier`, `damageDice`); a number
 * that lives only in an item's text is stated in the spec with `stated(item, value, pattern)`, which checks the text
 * still says it — a changed number in the guide fails the check instead of drifting silently.
 */
import fs from "node:fs";
import path from "node:path";
import url from "node:url";

const ROOT = path.resolve(url.fileURLToPath(new URL(".", import.meta.url)), "..");
const CONTENT = path.join(ROOT, "content");

const byFile = new Map();
const byName = new Map();
/** Every item, by its path under `content/` without `.json` (`soulbound-feats/twin-fang`), in folder order. */
const ALL = [];

function index(dir) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) index(full);
        else if (entry.name.endsWith(".json") && !entry.name.startsWith("_")) {
            const item = JSON.parse(fs.readFileSync(full, "utf8"));
            const rel = path.relative(CONTENT, full).replace(/\\/g, "/").replace(/\.json$/, "");
            // Indexed by its path with and without subfolders: "soulbound-kido/hado/shakkaho" and "soulbound-kido/shakkaho".
            const parts = rel.split("/");
            byFile.set(rel, item);
            ALL.push({ rel, item });
            byFile.set(`${parts[0]}/${parts.at(-1)}`, item);
            if (item.name && !byName.has(item.name)) byName.set(item.name, item);
        }
    }
}
for (const dir of fs.readdirSync(CONTENT)) if (dir.startsWith("soulbound-") || dir.startsWith("saint-") || dir.startsWith("stargazer-") || dir.startsWith("assimilator-")) index(path.join(CONTENT, dir));

/** Every lookup a spec made, so the drift check can list what a build rests on. */
export const LOOKUPS = new Set();

/** An item by file (`soulbound-techniques/getsuga-tensho`) or name (`Getsuga Tenshō`). Throws when there is none. */
export function item(ref) {
    const found = byFile.get(ref) ?? byName.get(ref);
    if (!found) throw new Error(`The Simulator spec names "${ref}", which is not in content/`);
    LOOKUPS.add(ref);
    return found;
}

export function exists(ref) {
    return byFile.has(ref) || byName.has(ref);
}

/**
 * Every item under a top folder of `content/` (`soulbound-feats`), as `{ rel, file, item }`: `file` is the file's
 * name without `.json`, a stable slug. Read for a Catalogue; not a lookup, so it is not counted in LOOKUPS.
 */
export function itemsIn(folder) {
    return ALL.filter((e) => e.rel.split("/")[0] === folder).map((e) => ({ ...e, file: e.rel.split("/").at(-1) }));
}

/** A feature item for a class's `system.items` entry: by the name its compendium uuid ends with. */
export function featureFor(entry) {
    const name = entry.uuid?.split(".").pop() ?? entry.name;
    return entry.uuid?.startsWith("Compendium.pf2e.") ? null : byName.get(name) ?? byName.get(entry.name) ?? null;
}

/** The item's description as plain text. */
export function textOf(it) {
    return String(it.system?.description?.value ?? "").replace(/<[^>]+>/g, " ").replace(/&[a-z]+;/g, " ").replace(/\s+/g, " ");
}

/**
 * A number the spec states because it lives only in the item's text: returns `value` when the text still matches
 * `pattern` (a RegExp, or a string that must appear), and throws when it does not.
 */
export function stated(ref, value, pattern) {
    const it = item(ref);
    const text = textOf(it);
    const ok = pattern instanceof RegExp ? pattern.test(text) : text.includes(pattern);
    if (!ok) throw new Error(`"${it.name}" no longer says ${pattern} — the spec's ${JSON.stringify(value)} has drifted from content/`);
    return value;
}

const rulesOf = (it) => it.system?.rules ?? [];

/**
 * Die steps a release effect grants the spirit weapon: its `ItemAlteration` upgrades of `damage-dice-faces`, read with
 * `options` deciding each predicate's plain terms (an upgrade under `{ not: "x" }` counts unless `x` is an option).
 */
export function dieSteps(ref, options = new Set()) {
    let steps = 0;
    for (const r of rulesOf(item(ref))) {
        if (r.key !== "ItemAlteration" || r.property !== "damage-dice-faces" || r.mode !== "upgrade") continue;
        if (predicateOk(r.predicate, options)) steps += 1;
    }
    return steps;
}

/** A `damage-dice-faces` override's value (Refined Release's claws: 10), under the options, or null. */
export function dieOverride(ref, options = new Set()) {
    for (const r of rulesOf(item(ref))) {
        if (r.key === "ItemAlteration" && r.property === "damage-dice-faces" && r.mode === "override" && predicateOk(r.predicate, options)) return Number(r.value);
    }
    return null;
}

/** The sum of an item's `FlatModifier`s on a selector (and type, if given), under the options. */
export function flatModifier(ref, selector, { type = null, options = new Set() } = {}) {
    let total = 0;
    for (const r of rulesOf(item(ref))) {
        if (r.key !== "FlatModifier") continue;
        const sel = Array.isArray(r.selector) ? r.selector : [r.selector];
        if (!sel.includes(selector) || (type && r.type !== type) || !predicateOk(r.predicate, options)) continue;
        total += Number(r.value) || 0;
    }
    return total;
}

/** An item's `DamageDice` rules as formulas: `[{ formula: "4d6", type: "spirit" }]`. */
export function damageDice(ref, options = new Set()) {
    return rulesOf(item(ref))
        .filter((r) => r.key === "DamageDice" && predicateOk(r.predicate, options))
        .map((r) => ({ formula: `${r.diceNumber ?? 1}${r.dieSize ?? "d6"}`, type: r.damageType ?? "untyped" }));
}

/** A weapon item's Strike numbers: `{ name, die, type, traits, range?, reach? }`. */
export function weapon(ref) {
    const it = item(ref);
    const s = it.system;
    const traits = s.traits?.value ?? [];
    const reachTrait = traits.find((t) => /^reach-\d+$/.test(t));
    const out = { name: it.name, die: s.damage?.die ?? "d4", type: s.damage?.damageType ?? "slashing", traits };
    if (s.range) out.range = Number(s.range);
    else out.reach = reachTrait ? Number(reachTrait.split("-")[1]) : 5;
    return out;
}

/**
 * Whether a rule's predicate holds: plain terms are decided by `options` (and the item-scope terms a spirit weapon's
 * own rules carry — `item:tag:soulbound-spirit-weapon` and the like — are taken to hold); `{ not: term }` holds unless
 * the term does; anything richer holds.
 */
function predicateOk(predicate, options) {
    const list = Array.isArray(predicate) ? predicate : predicate ? [predicate] : [];
    const term = (t) => (t.startsWith("item:") ? !/^item:trait:two-hand/.test(t) : options.has(t));
    return list.every((p) => (typeof p === "string" ? term(p) : p?.not !== undefined && typeof p.not === "string" ? !term(p.not) : true));
}

/**
 * Every item under a folder of `content/` (`stargazer-feats`, `assimilator-substrates`), subfolders included, as
 * `[{ ref, file, item }]` sorted by file: `ref` its path under `content/`, `file` its file name. What a spec iterates
 * when a class's options are a whole folder; each is recorded as a lookup, so the drift check lists what a build rests on.
 */
export function itemsUnder(dir) {
    const out = [];
    const walk = (d) => {
        for (const entry of fs.readdirSync(d, { withFileTypes: true })) {
            const full = path.join(d, entry.name);
            if (entry.isDirectory()) walk(full);
            else if (entry.name.endsWith(".json") && !entry.name.startsWith("_")) {
                const ref = path.relative(CONTENT, full).replace(/\\/g, "/").replace(/\.json$/, "");
                LOOKUPS.add(ref);
                out.push({ ref, file: entry.name.replace(/\.json$/, ""), item: JSON.parse(fs.readFileSync(full, "utf8")) });
            }
        }
    };
    walk(path.join(CONTENT, dir));
    return out.sort((a, b) => a.file.localeCompare(b.file) || a.ref.localeCompare(b.ref));
}
