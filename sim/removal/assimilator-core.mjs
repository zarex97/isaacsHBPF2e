/** How to spend Mass under Perfect Organism (Depth 2 at least): the first 1, 2 or 3 of each track deep and the rest spread, against all spread. */
import * as mod from "../assimilator.mjs";
import { removals } from "./wrap.mjs";

const cores = { ...Object.fromEntries([1, 2, 3].map((n) => [`${n} deep of each`, { cut: [`core:${n}`] }])), "no Perfect Organism": { slots: [20] } };
export const { meta, build } = removals(mod, { purple: cores, red: cores });
