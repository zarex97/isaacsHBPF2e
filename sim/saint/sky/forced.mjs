/**
 * The Saint with the day's Sky forced (`neither`, `ascendant` or `zenith`), as a spec of its own: what `--sky` does on this
 * machine through `SAINT_SKY`, for a Spread run, whose command carries no environment. Each state's file beside this one is
 * the module to name, e.g. `isaacsHBPF2e/sim/saint/sky/zenith.mjs --family`; `npm run sim:sky -- --from-json` joins them.
 */
import * as saint from "../../saint.mjs";

export const { meta } = saint;
export const forced = (sky) => (level, o = {}) => saint.build(level, { ...o, picks: { ...o.picks, sky } });
