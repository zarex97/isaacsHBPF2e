/**
 * The Simulator's engine, from Isaac's PF2e Automation (its `sim/`, ADR 0011 there): the one door this repo's specs
 * use to reach it, as `scripts/automation.mjs` is for the module. The checkout is the sibling one, or
 * `AUTOMATION_PATH` (build/lib/automation.mjs).
 */
import path from "node:path";
import url from "node:url";
import { AUTOMATION_ROOT } from "../build/lib/automation.mjs";

const sim = (relative) => import(url.pathToFileURL(path.join(AUTOMATION_ROOT, "sim", relative)).href);

const actions = await sim("engine/actions.mjs");
const state = await sim("engine/state.mjs");
const conditions = await sim("rules/conditions.mjs");
const degree = await sim("rules/degree.mjs");
const dice = await sim("rules/dice.mjs");
const greedy = await sim("policy/greedy.mjs");
const chassis = await sim("chassis.mjs");
const extract = await sim("extract.mjs");
const paizo = await sim("classes/paizo.mjs");
const catalogue = await sim("catalogue.mjs");
const compile = await sim("compile.mjs");
const companions = await sim("engine/companions.mjs");
const ev = await sim("engine/ev.mjs");
const modifiers = await sim("rules/modifiers.mjs");
const wizard = await sim("classes/wizard.mjs");

export const { AREA_CAP, applyEffects, checkAction, areaTargets, dealDamage, heal, offerReactiveStrikes, saveAction, strike, stride, traitsOf } = actions;
export const { distance, featureOf, foesOf, alliesOf, isUp } = state;
/** Whether `b` is within `a`'s melee reach: never `distance(a, b) <= reach`, as 10 feet of it takes in two squares diagonally. Older engines only measured. */
export const withinReach = state.withinReach ?? ((a, b, feet) => state.distance(a, b) <= feet);
export const { addCondition, addEffect, has, removeCondition, valueOf } = conditions;
export const { CRITICAL_SUCCESS, SUCCESS, FAILURE, CRITICAL_FAILURE } = degree;
export const { parseFormula, rollFormula, averageOf } = dice;
export const { scoreOf, threatPerAction } = greedy;
export const { at, runes, weaponStrike } = chassis;
export const { addDice, heightened, predicateHolds, ridersToEffects, spellAction } = extract;
export const { chassisOf, classFromContent, saveAdjustmentsOf, skillModifier, primarySkill } = paizo;
export const { slimItem, catalogue: catalogueOf, catalogueCoverage, catalogueCounts } = catalogue;
export const { compileItem, applyCompiled, playable } = compile;
export const { commandAction, companionOf } = companions;
export const { strikeEV, strikeOutlook, saveEV, checkOdds } = ev;
export const { stack, touching, DOMAINS } = modifiers;
export const { modifiersOn } = conditions;
export const { judge, degreeDistribution, BASIC_SAVE, STRIKE } = degree;
export const { effectValue } = greedy;
/**
 * The score of a free action that must go before the turn's others (the turn ends when its actions do). Only as a turn is
 * chosen: while a plan is being priced it is what it is worth, or every foe would want this creature gone above all.
 */
export const goesFirst = (worth) => (greedy.isPricing?.() ? worth : 1e5 + worth);
export const { spell, catalogueMarks } = paizo;
export const { castSpell, rounds, cond, stupefied, ONE_MINUTE } = wizard;
export { AUTOMATION_ROOT };
export const { flankers } = actions;
export const { hasTrait, isRanged, isSpellAction } = state;

/** A module a released automation may not have yet: an empty one stands in, and only a fight (never a build) asks for what it lacks. */
const optional = async (relative) => {
    try {
        return await sim(relative);
    } catch {
        return {};
    }
};
/** Walls and fog placed where they are worth most (`classes/walls.mjs`), and lifting what a foe put on an ally (`classes/removal.mjs`). */
export const { bestWall } = await optional("classes/walls.mjs");
export const { patientsOf, counteractAilment, liftChance } = await optional("classes/removal.mjs");
/** Sweep, forceful, backswing and the like around a Strike, and ending a spell a creature keeps up. */
export const { weaponTraits } = await optional("classes/weapon-traits.mjs");
export const { counteractBest, counteractValue } = await optional("bestiary.mjs");
/** True on an engine that credits a changed die itself, shared with whoever else turned the roll: a spec then estimates nothing. */
export const { creditsRerolls = false } = await optional("engine/resolve.mjs");
/** A class in three layers: its numbers, its class features, its feats. */
export const { layerSpec } = await optional("layers.mjs");
/** Change the die of a roll not judged yet, saying whose `feature` did it. An engine that credits no dice passes the note by. */
export function changeDie(rolled, die, source, feature) {
    if (die !== rolled.die) (rolled.changes ??= []).push({ source: source?.id ?? null, feature, die });
    rolled.die = die;
}

/*
 * The grid (isaacs-pf2e-automation #154): positions became `{ x, y }` on 5-foot squares. An automation from before it
 * (v1.11.0, which CI tests against) still has the line, so these helpers fall back to it; once a release carries the
 * grid and module.json requires it, the fallbacks go.
 */
let grid = null;
try {
    grid = await sim("engine/grid.mjs");
} catch {
    grid = null;
}
const posOf = (o) => (o?.spec ? o.position : o);
/** A copy of where a creature stands, to measure from later. */
export const pointOf = (c) => (grid ? { ...c.position } : c.position);
/** Feet from a creature (or a point) to a creature or a point. */
export const distanceTo = (a, b) => (grid ? grid.distance(a, b) : Math.abs(posOf(a) - posOf(b)));
/** Whether two points are the same square. */
export const samePoint = (p, q) => (grid ? p?.x === q?.x && p?.y === q?.y : p === q);
/** Move `c` toward a creature or a point by up to `feet`, stopping within `stopAt` of it. */
export const moveToward = grid ? grid.moveToward : (fight, c, target, feet, stopAt = 5) => {
    const gap = posOf(target) - c.position;
    c.position += Math.sign(gap) * Math.max(0, Math.min(feet, Math.abs(gap) - stopAt));
};
/** Move `c` straight away from `from` by `feet`. */
export const retreat = grid ? grid.retreat : (fight, c, from, feet) => {
    c.position += Math.sign(c.position - posOf(from) || -1) * feet;
};
/** Obstacles on the grid, and whether a creature stands in an area (the line has neither). */
export const { addObstacle, removeObstacles, inArea, cornerAt, pathFeet, lineOfEffect, coverBetween } = grid ?? {};
/** The point `feet` from `a` toward `b`. */
export const pointToward = grid ? grid.pointToward : (a, b, feet) => {
    const gap = posOf(b) - posOf(a);
    return posOf(a) + Math.sign(gap) * Math.min(feet, Math.abs(gap));
};
