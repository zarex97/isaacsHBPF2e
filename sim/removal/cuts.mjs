/**
 * The switches a Build may be told to leave out (`picks.cut`), for a removal run: each names one thing the class does that is
 * neither a feat Slot nor an action of its own. A spec names the ones it knows, and an unknown one throws — a misspelled
 * switch would otherwise measure as a feature worth nothing. A name ending in ":" takes anything after it (`sub:cobalt`).
 */
export function cutsFrom(picks, known) {
    const cuts = new Set(picks?.cut ?? []);
    for (const c of cuts) if (!known.some((k) => (k.endsWith(":") ? c.startsWith(k) : c === k))) throw new Error(`No switch "${c}" to leave out; this class has ${known.join(", ")}`);
    return cuts;
}
