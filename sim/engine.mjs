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

export const { AREA_CAP, applyEffects, areaTargets, dealDamage, heal, offerReactiveStrikes, saveAction, strike, stride, traitsOf } = actions;
export const { distance, featureOf, foesOf, alliesOf, isUp } = state;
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
export const { spell, catalogueMarks } = paizo;
export const { castSpell, rounds, cond, stupefied, ONE_MINUTE } = wizard;
export { AUTOMATION_ROOT };
