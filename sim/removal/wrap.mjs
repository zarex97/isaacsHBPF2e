/**
 * A removal spec (the automation's sim/removal.mjs): a class whose "Subclasses" are its own Builds with one thing taken away,
 * `<subclass>~<what is gone>`, each subclass's whole Build being `<subclass>~base`.
 *
 *   npm run sim (there) -- ../isaacsHBPF2e/sim/removal/saint.mjs --removal --out Docs/sim/saint-removal.md
 *
 * `without` is `{ [subclass]: { [what]: removal } }`, and a removal any of `{ slots, cut, actions }`: feat Slots left empty,
 * switches the spec knows (cuts.mjs), and a test that picks the actions to drop. It takes things away and never edits a number.
 * `credits` names the features it takes as the Ledger credits them (the starts of their names), for a report that sets the two side by side.
 */
export const BASE = "base";

export function removals(mod, without) {
    const subclasses = Object.entries(without).flatMap(([sub, list]) => [`${sub}~${BASE}`, ...Object.keys(list).map((what) => `${sub}~${what}`)]);
    return {
        meta: { id: mod.meta.id, name: mod.meta.name, subclasses, defaultSubclass: subclasses[0], slots: {}, handles: [], without },
        build(level, { subclass = subclasses[0], seat } = {}) {
            const [sub, what] = subclass.split("~");
            const gone = what === BASE ? {} : without[sub]?.[what];
            if (!gone) throw new Error(`Nothing called "${what}" to take from ${sub}`);
            const spec = mod.build(level, { subclass: sub, seat, picks: { ...Object.fromEntries((gone.slots ?? []).map((s) => [s, "none"])), ...(gone.cut ? { cut: gone.cut } : {}) } });
            // The label keeps two versions apart in the run cache: what a plugin was told is not in the spec's text.
            return { ...spec, ...(gone.actions ? { actions: spec.actions.filter((a) => !gone.actions(a)) } : {}), cut: what };
        },
    };
}

/**
 * Every two of these features gone together, as `{ [subclass]: { "a + b": removal } }`. What the two lose apart, less what they lose
 * together, is how far they overlap: what one was worth only because the other was there, or in its way.
 */
export function pairs(without, subclass, names) {
    const list = without[subclass];
    for (const n of names) if (!list?.[n]) throw new Error(`Nothing called "${n}" to take from ${subclass}`);
    const both = (a, b) => {
        const tests = [a.actions, b.actions].filter(Boolean);
        return {
            ...(a.slots || b.slots ? { slots: [...new Set([...(a.slots ?? []), ...(b.slots ?? [])])] } : {}),
            ...(a.cut || b.cut ? { cut: [...new Set([...(a.cut ?? []), ...(b.cut ?? [])])] } : {}),
            ...(tests.length ? { actions: (x) => tests.some((t) => t(x)) } : {}),
        };
    };
    return { [subclass]: Object.fromEntries(names.flatMap((a, i) => names.slice(i + 1).map((b) => [`${a} + ${b}`, both(list[a], list[b])]))) };
}

/** Every feat Slot of a line, one at a time, and all of them. */
export const feats = (line) => ({ ...Object.fromEntries(Object.entries(line).map(([slot, feat]) => [`${feat} (${slot})`, { slots: [slot] }])), "all feats": { slots: Object.keys(line) } });

/** The actions credited to any of these features, by the start of their names. */
export const act = (...names) => ({ actions: (a) => names.some((n) => String(a.feature ?? a.name).startsWith(n)), credits: names });
