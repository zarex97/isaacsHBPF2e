/**
 * Reading a Substrate's rule elements in a fight (ADR 0008: numbers from `content/`). A Substrate's ladder is written as
 * pf2e predicates on its badge — `{ gte: ["self:effect:substrate-ruby", 3] }` — so the Simulator decides them the same
 * way, against the Depths the Assimilator holds now and the facts of the Strike: whether the Carapace is intact, the
 * target already lost Hit Points this encounter, the Assimilator moved 10 feet this turn, the target bleeds.
 *
 * `damageParts` is what a Strike carries from one Substrate: its `DamageDice` and `FlatModifier`s on unarmed damage,
 * each `{ formula, type, critOnly, persistent }`. A Substrate at Depth 5 (Fifth Depth) reads its Depth 4 rules with
 * every number half again, rounded up (`fifthDepthRules` in scripts/assimilator/engine.mjs).
 */

/** Whether a predicate holds in `env` (`{ depth(slug), term(string), charges }`). Unknown terms are false. */
export function holds(predicate, env) {
    const list = Array.isArray(predicate) ? predicate : predicate ? [predicate] : [];
    return list.every((p) => term(p, env));
}

function value(x, env) {
    if (typeof x === "number") return x;
    const m = /^self:effect:substrate-(.+)$/.exec(String(x));
    if (m) return env.depth(m[1]);
    if (x === "self:reservoir-charges") return env.charges ?? 0;
    return Number(x);
}

function term(p, env) {
    if (typeof p === "string") return env.term(p);
    if (p?.not !== undefined) return !term(p.not, env);
    if (Array.isArray(p?.or)) return p.or.some((q) => term(q, env));
    if (Array.isArray(p?.and)) return p.and.every((q) => term(q, env));
    if (Array.isArray(p?.nor)) return !p.nor.some((q) => term(q, env));
    for (const op of ["gte", "gt", "lte", "lt"]) {
        if (!p?.[op]) continue;
        const [a, b] = p[op].map((x) => value(x, env));
        if (!Number.isFinite(a) || !Number.isFinite(b)) return false;
        // pf2e: a badge comparison on an effect the actor does not carry is false, whichever way it points.
        if (typeof p[op][0] === "string" && p[op][0].startsWith("self:effect:") && a === 0) return false;
        return op === "gte" ? a >= b : op === "gt" ? a > b : op === "lte" ? a <= b : a < b;
    }
    return false;
}

/** A Strike's terms: what the rules ask about the Strike, the target and the Assimilator. */
export function strikeEnv({ depth, intact = true, targetDamaged = false, moved = false, targetBleeding = false, bleedingFromMe = false, slug = "carapace-strike", bonds = new Set(), charges = 0, extra = new Set() }) {
    return {
        depth, charges,
        term: (s) => {
            if (s === "item:category:unarmed" || s === "item:trait:unarmed" || s === "item:group:brawling") return true;
            if (s === "carapace:intact") return intact;
            if (s === "assimilator:suppressed" || s === "self:assimilator:suppressed") return false;
            if (s === "target:damaged-this-encounter") return targetDamaged;
            if (s === "self:moved-10-feet-this-turn") return moved;
            if (s === "target:condition:persistent-damage:bleed") return targetBleeding;
            if (s.startsWith("target:assimilator:bleeding-from:")) return bleedingFromMe;
            if (s.startsWith("item:slug:")) return s.slice("item:slug:".length) === slug;
            if (s.startsWith("assimilator:bond:")) return bonds.has(s.slice("assimilator:bond:".length));
            return extra.has(s);
        },
    };
}

const DAMAGE_SELECTORS = new Set(["unarmed-damage", "strike-damage"]);

/** A rule's number: a plain one, or a small formula over the Strike's weapon dice ("2 * @weapon.system.damage.dice"). */
export function numberOf(v, { dice = 1 } = {}) {
    if (typeof v === "number") return v;
    const expr = String(v ?? "").replace(/@weapon\.system\.damage\.dice/g, String(dice));
    if (!/^[\d\s+\-*/().]+$/.test(expr)) return null;
    try {
        const n = Function(`"use strict"; return (${expr});`)();
        return Number.isFinite(n) ? n : null;
    } catch {
        return null;
    }
}

/** Damage a rule set adds to an unarmed Strike under `env`: `[{ formula, type, critOnly, persistent }]`. */
export function damageParts(rules, env, { strikeType = "bludgeoning", dice = 1, fifth = false } = {}) {
    const up = (n) => (fifth ? Math.ceil(n * 1.5) : n);
    const out = [];
    for (const r of rules) {
        if (r.key !== "DamageDice" && r.key !== "FlatModifier") continue;
        if (![].concat(r.selector ?? []).some((s) => DAMAGE_SELECTORS.has(s))) continue;
        if (!holds(r.predicate, env)) continue;
        const type = r.damageType && !String(r.damageType).startsWith("{") ? r.damageType : strikeType;
        if (r.key === "DamageDice") {
            out.push({ formula: `${up(r.diceNumber ?? 1)}${r.dieSize ?? "d6"}`, type, critOnly: !!r.critical, persistent: r.category === "persistent" });
        } else {
            const n = numberOf(r.value, { dice });
            if (n) out.push({ formula: String(up(n)), type, critOnly: !!r.critical, persistent: r.damageCategory === "persistent" });
        }
    }
    return out;
}

/** The sum of a rule set's `FlatModifier`s on a selector under `env` (Speed, a save, AC). */
export function flatOn(rules, selector, env, { fifth = false } = {}) {
    let total = 0;
    for (const r of rules) {
        if (r.key !== "FlatModifier" || ![].concat(r.selector ?? []).includes(selector) || !holds(r.predicate, env)) continue;
        const n = numberOf(r.value);
        if (n) total += fifth && n > 0 ? Math.ceil(n * 1.5) : n;
    }
    return total;
}

/** The highest value of a keyed rule (`FastHealing`, `Resistance` of a type) under `env`. */
export function highestOf(rules, key, env, { type = null, fifth = false } = {}) {
    let best = 0;
    for (const r of rules) {
        if (r.key !== key || !holds(r.predicate, env)) continue;
        if (type && r.type !== type) continue;
        const n = numberOf(r.value);
        if (n) best = Math.max(best, fifth ? Math.ceil(n * 1.5) : n);
    }
    return best;
}

/** `ItemAlteration` steps on the unarmed die (Steel's "the damage die increases one step") under `env`. */
export function dieSteps(rules, env) {
    return rules.filter((r) => r.key === "ItemAlteration" && r.property === "damage-dice-faces" && r.mode === "upgrade" && r.itemType === "weapon" && holds(r.predicate, env)).length;
}

/** `ItemAlteration`s adding weapon damage dice (Steel and Iron at Depth 4) under `env`. */
export function extraDice(rules, env) {
    return rules.filter((r) => r.key === "ItemAlteration" && r.property === "damage-dice-number" && r.itemType === "weapon" && holds(r.predicate, env))
        .reduce((s, r) => s + (Number(r.value) || 0), 0);
}

/** A Substrate's `Strike` rule active under `env` (Cobalt's Arcane Channel), or null. */
export function strikeRule(rules, env) {
    return rules.find((r) => r.key === "Strike" && holds(r.predicate, env)) ?? null;
}

/** The Depth a `GrantItem` of `name` needs on a rule set, or null. */
export function grantDepth(rules, name) {
    for (const r of rules) {
        if (r.key !== "GrantItem" || !String(r.uuid ?? "").endsWith(`.${name}`)) continue;
        const gte = [].concat(r.predicate ?? []).find((p) => p?.gte);
        return gte ? Number(gte.gte[1]) : 1;
    }
    return null;
}

const DIES = ["d4", "d6", "d8", "d10", "d12"];
export function stepDie(die, n) {
    const i = DIES.indexOf(die);
    return i < 0 ? die : DIES[Math.min(DIES.length - 1, i + Math.max(0, n))];
}
