# The Simulator, for this repo's classes

The Simulator is the automation's offline Monte Carlo combat engine (`../isaacs-pf2e-automation/sim/`, its
`Docs/simulator.md` and ADR 0011). It places a class's Builds against the Band that Paizo's own classes reach. This
repo holds each homebrew class's **spec** and **plugin**, beside the content they read
(`Docs/adr/0008-each-class-brings-a-simulator-spec-and-plugin.md`).

## Running it

```sh
npm run sim                                   # the Soulbound, every Spirit → Docs/sim/soulbound.md (+ .json)
npm run sim -- soulbound --trials 500 --levels 5,15 --subclasses zangetsu,pantera
npm run sim -- stargazer                      # every Path → Docs/sim/stargazer.md, with its Mispricing section
npm run check:sim                             # every Spirit built at every level against content/ (in npm test and CI)
```

The engine is the sibling checkout, or `AUTOMATION_PATH`. `check:sim` passes with a notice when that checkout has
no `sim/`. That is what happens in CI until the automation release carrying the Simulator is the one `module.json`
requires.

## How a spec is laid out

| File | What it is |
| --- | --- |
| `sim/engine.mjs` | The one door to the engine: everything a spec uses from the automation's `sim/` |
| `sim/content.mjs` | Items out of `content/`, by file or name. Throws on a missing one. Reads numbers from rule elements (`dieSteps`, `flatModifier`, `damageDice`, `weapon`), and from text through `stated` |
| `sim/soulbound.mjs` | The Soulbound spec: `meta` (one Subclass per Spirit), `build(level, { subclass, picks })` |
| `sim/soulbound/core.mjs` | The release ladder and its plugin: Reiatsu as the focus pool, Rising Pressure, Full Release's pressure, Severance and the Severing Art, Flash Step, the Default line's feats |
| `sim/soulbound/soul-reaper.mjs`, `hollow.mjs`, `quincy.mjs` | Each Lineage's kit and its five Spirits' kits. The contract is in `soul-reaper.mjs`'s header |
| `sim/stargazer.mjs` | The Stargazer spec: one Subclass per Path, its Catalogue and marks, the Default lines, the Augury Slots |
| `sim/stargazer/core.mjs` | Fortune's Thread armed in advance, Chart the Course, the Portent, The Last Thing You See, the Sky, the rerolls |
| `sim/stargazer/auguries.mjs` | Every Augury as an action or a hook, read from its flags and its effect's rule elements |
| `build/sim-mispricing.mjs` | The Stargazer's credited value per feature against the guide's points prices, appended to its report |

**Numbers come from `content/`, never typed into a spec.** A technique or kidō is read by the engine's extractor:
damage, heightening, area, save, and its authored riders, with Refined Release's predicates. A form's weapon is read
from its equipment item, and a form's die steps from its effect's rule elements. A number that lives only in an
item's text is stated with the pattern that says it, so a changed guide fails `check:sim` instead of drifting.

**What a spec cannot play is listed, not hidden.** Each Build reports `coverage`: the items it plays, and every part
it leaves out as `{ item, what }`. The report turns that into a Coverage share per Spirit and level, and an
Unmodelled list.

## The Soulbound's Default line

Sheathed Draw (1st), Pressure Flare (2nd), Reiatsu Barrier (4th), Reactive Strike (6th), Rising Tide (8th), Perfected
Technique (10th), Instant Full Release (14th), Reiatsu Flood (16th), Beyond the Blade (18th), Final Release (20th).
Each slot's alternatives are `meta.slots`, for the single-slot swap of phase 5.

Every Build is Strength-keyed, or Dexterity-keyed for a bow or finesse Spirit. Dexterity is high, for a light-armour
frontliner, and the armour is studded leather. Runes follow the standard wealth curve.

## The release ladder, as played

- A Build is released as initiative is rolled: Sheathed Draw is on the Default line, and Zangetsu is never sealed.
- A Release after re-sealing costs a Reiatsu Point.
- **Reiatsu is the engine's focus pool**, 1/2/3 at 1st/5th/11th, read from the features' focus caps. It refills one
  point per 10-minute rest (Steady the Breath).
- **Rising Pressure** gives a point the first time each round the Soulbound damages an enemy with its spirit weapon,
  or an enemy damages it. That is capped per encounter at the pool's size, one more with Reiatsu Flood.
- **Full Release** (13th): 2 actions (1 with Instant Full Release), once a day (twice at 19th), needs a point but
  does not spend it.
  - It lasts its minute, two at 17th.
  - The die step comes from the effect, unless the form says otherwise.
  - The Release Technique is free once a round.
  - The pressure aura frightens enemies that end their turn in it.
- **Severance** (20th, Final Release, from a Full Release):
  - Strikes get the effect's +4d6 spirit, and techniques and kidō cost nothing.
  - The Severing Art's Waning dice are 22 − 2 × the round.
  - The Art, or the tenth round, Severs the soul for the rest of the day: no release and no pool.

## The Stargazer

**Subclasses** are the four Paths. **Slots** are the class feat levels and the nine Augury picks, keyed half a level
below the feature (`0.5`, `4.5` … `18.5`) so they never share a key with a feat Slot. The engine offers its playable
class feats at every Slot, an Augury Slot included; a feat picked there is read as that feat instead of the Augury.

**The Catalogue** is every class feature and class feat in `content/stargazer-class-features` and
`content/stargazer-feats`, each marked: modelled, Inert with its reason, or Unmodelled with its reason. Nothing is left
to the compiler (none of them carries a rule element it reads). The rewinds (Unmake the Moment, Rewrite the Ending
and the five items built on them) and Thread of Warning are the Unmodelled ones.

**Default lines come from the written rules alone.** There are no community guides for a homebrew class; each pick
cites the guide or the Path's theme in `sim/stargazer.mjs`, and the Swaps are what should overturn a bad one.

**As played** (the headers of `core.mjs` and `auguries.mjs` say the rest):

- **Fortune's Thread is armed, not prompted (ADR 0004).** At the end of its turn the Stargazer puts a Guide on an
  ally's next attack or a Snarl on an enemy's, as many creatures as one reaction reaches. The circumstance modifier
  carries the Stargazer as its source, so the engine's Counterfactual credit measures it. The first armed roll spends
  the reaction. A reaction still free after Chart the Course named everyone waits for the next roll. Twin Fates and
  Tapestry are spent on the first arming of a fight.
- **Chart the Course** is a 1-action custom action arming free Threads; Unspent Thread makes it free.
- **A die rewritten** (a Portent spoken, Twin Fates, Coiling Doubt, Two Roads, Deja Vu, Second Chance at Fate, Fate's
  Favourite, Inevitable, Sentence Passed) is changed at the engine's `rollRolled`. That event says whose DC the roll is
  against and what degree any face would give. Pre-roll features decide on the expected gain over a fair die, never on
  the die itself. The spec credits the change: the worth of the new degree less the old one, read from the action
  being resolved.
- **The Sky** is rolled once per simulated adventuring day, as `scripts/sky/` rolls it: thirteen signs equally likely,
  the aspect by `signs.mjs`'s weights. The day's sign gives the Augury of the Day (the table in
  `scripts/stargazer/auguries.mjs`), and a Starless sky lets the Portent be rolled twice. The replacement's party sees
  no Sky, so only what the class changes about it is played: on a hostile day, Forewarned (Foreordained from 13th)
  spares the party the penalty in the sign's combat domains, as an untyped bonus of the steps removed.

**Mispricing** (`build/sim-mispricing.mjs`, run after `npm run sim -- stargazer`) compares each feature's credited
value with the points price in `Docs/stargazer-guide-v3.md`:

1. Prices come from §2.3's ledger, §6's Path abilities and §5.1's 30 points an Augury.
2. Over the features both priced and credited, each one's implied price is its share of the credit times their summed
   price. A feature earning twice its share or more is flagged under-priced, and half or less over-priced.
3. Credit counts only what a fight measures. A down avoided shows in the Safety KPI, not in The Hour Is Not Come's
   credit.
