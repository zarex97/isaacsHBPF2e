# The Simulator, for this repo's classes

The Simulator is the automation's offline Monte Carlo combat engine (`../isaacs-pf2e-automation/sim/`, its
`Docs/simulator.md` and ADR 0011). It places a class's Builds against the Band that Paizo's own classes reach. This
repo holds each homebrew class's **spec** and **plugin**, beside the content they read
(`Docs/adr/0008-each-class-brings-a-simulator-spec-and-plugin.md`).

## Running it

```sh
npm run sim                                   # the Soulbound, every Spirit → Docs/sim/soulbound.md (+ .json)
npm run sim -- soulbound --trials 500 --levels 5,15 --subclasses zangetsu,pantera
npm run check:sim                             # every Spirit built at every level against content/ (in npm test and CI)
```

The engine is the sibling checkout, or `AUTOMATION_PATH`. `check:sim` passes with a notice when that checkout has
no `sim/`. That is what happens in CI until the automation release carrying the Simulator is the one `module.json`
requires.

## How a spec is laid out

| File | What it is |
| --- | --- |
| `sim/engine.mjs` | The one door to the engine: everything a spec uses from the automation's `sim/` |
| `sim/content.mjs` | Items out of `content/`, by file or name. Throws on a missing one. Reads numbers from rule elements (`dieSteps`, `flatModifier`, `damageDice`, `weapon`), and from text through `stated`. `itemsIn(folder)` lists a folder, for a Catalogue |
| `sim/soulbound.mjs` | The Soulbound spec: `meta` (one Subclass per Spirit), `build(level, { subclass, picks })` |
| `sim/soulbound/core.mjs` | The release ladder and its plugin: Reiatsu as the focus pool, Rising Pressure, Full Release's pressure, Severance and the Severing Art, Flash Step, the Default line's feats |
| `sim/soulbound/soul-reaper.mjs`, `hollow.mjs`, `quincy.mjs` | Each Lineage's kit and its five Spirits' kits. The contract is in `soul-reaper.mjs`'s header |
| `sim/soulbound/feats.mjs` | The class feats beyond the Default line, the Kidō picks and the Zanjutsu technique: a Build's line from its picks (prerequisites read from the feats), and what each feat plays |
| `sim/soulbound/catalogue.mjs` | The Catalogue: every class feat and class feature, what the code plays, and a verdict with a reason for the rest |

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
Slot 12 has no default.

## The Catalogue and the Slots

The automation's ADR 0012. `meta.catalogue` lists every Soulbound class feat (47) and class feature (91, the Spirits'
included), slugged by file name. 36 feats are played by the spec's code (`PLAYED_FEATS`). The rest, and every feature
no Build plays, is marked modelled (by the chassis or a reader), Inert or Unmodelled, each with its reason. No feat is
left to the feat compiler: the Soulbound's rule elements are predicated on things only a fight decides.
`check:sim` holds the Catalogue to the Builds: each handled item must be named by some Build's coverage, and each
entry must have a verdict.

`meta.slots` holds the Slots a Swap changes (`npm run sim -- …` from the automation with `--swaps`):

- **Class feat levels** (1st and every even level, `meta.featLevels`): every played feat of that level or lower, and
  "none". A feat another Lineage's Build cannot take is a no-op for it, and its coverage says so.
- **The Kidō picks** (Soul Reaper): Slots 0.8 and 0.9 (the 1st-level pair, since 1 is the feat Slot), then 5, 9, 13 and
  17. Each takes `kido:<file>`: its default, or a kidō learnable then that no other Kidō Slot takes (Sōkatsui,
  Hainawa, Kaidō, Rikujōkōrō from 9th), or "none". Additional Kidō takes the next of those.
- **The Zanjutsu technique** (Soul Reaper, 5th): Slot 4.9, `zanjutsu:sokotsu` or `zanjutsu:hitotsume-nadegiri`.

A feat whose prerequisite is another feat (Deeper Crossing, Second Nature) is taken only on a line that holds it, so a
single Swap cannot measure it; `picks` with the whole chain can.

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
