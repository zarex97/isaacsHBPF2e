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
npm run sim -- assimilator                    # every Instinct → Docs/sim/assimilator.md, then Docs/sim/assimilator-mispricing.md
node build/sim-assimilator-mispricing.mjs     # the mispricing table again, from the last run's Docs/sim/assimilator.json
node ../isaacs-pf2e-automation/sim/cli.mjs sim/removal/saint.mjs --removal --out Docs/sim/saint-removal.md   # what the Saint loses without each of its features
npm run sim -- saint                          # every Cloth, the sky rolled each day → Docs/sim/saint.md
npm run sim -- saint --sky ascendant          # the sky forced (neither | ascendant | zenith) → Docs/sim/saint-ascendant.md
npm run sim:sky -- --trials 500               # the three forced runs and the rolled one → Docs/sim/saint-sky.md, the split
npm run check:sim                             # every Spirit and Instinct built at every level against content/ (in npm test and CI)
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
| `sim/stargazer.mjs` | The Stargazer spec: one Subclass per Path, its Catalogue and marks, the Default lines, the Augury Slots |
| `sim/stargazer/core.mjs` | Fortune's Thread armed in advance, Chart the Course, the Portent, The Last Thing You See, the Sky, the rerolls |
| `sim/stargazer/auguries.mjs` | Every Augury as an action or a hook, read from its flags and its effect's rule elements |
| `build/sim-mispricing.mjs` | The Stargazer's credited value per feature against the guide's points prices, appended to its report |
| `sim/soulbound/feats.mjs` | The class feats beyond the Default line, the Kidō picks and the Zanjutsu technique: a Build's line from its picks (prerequisites read from the feats), and what each feat plays |
| `sim/saint.mjs` | The Saint spec: one Subclass per Cloth, its Catalogue and marks, the Default line per Cloth, the Slots |
| `sim/saint/core.mjs` | The Sky's roll and terrain, the tier each fight is fought at, the fist, the Technique ladder by sky tier, the gates |
| `sim/saint/plugin.mjs` | The plugin (the Sky applied to every creature, quick actions, the Cloth cracking) and the feats' reactions and daily uses |
| `sim/saint/cloths.mjs`, `libra.mjs` | Each Cloth's kit: its Techniques, Passive and boons. The contract is in `cloths.mjs`'s header |
| `build/sim-sky.mjs` | The Saint's runs with the sky forced, and the split by Ascendant, Zenith and neither beside the weighted average |
| `sim/soulbound/catalogue.mjs` | The Catalogue: every class feat and class feature, what the code plays, and a verdict with a reason for the rest |

**What each feature is worth is measured by taking it away** (`sim/removal/`, the automation's `Docs/simulator.md` ›
Removals). Each class's file there names what can go: every feat Slot, the actions of a feature, or a switch the spec
knows (`picks.cut`, `cuts.mjs`), for what lives in a plugin. A switch leaves something out and never edits a number, and an
unknown one throws. `check:sim` builds every version and, on an engine that can, plays each through three fights.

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
## The Assimilator

`sim/assimilator.mjs` is the spec; `sim/assimilator/` holds its content reader (`content.mjs`: Substrates, Bonds, the
`grants` flags, Red's rules, the plate's numbers), its rule-element reader (`rules.mjs`: a Substrate's Depth-gated
predicates decided against the Depths held), the Lattice (`lattice.mjs`), the plugin (`core.mjs`) and the Catalogue
(`catalogue.mjs`).

- **A Subclass is an Instinct**, and the Instinct is the colour with the most Mass (guide §4.5), so each of the nine
  Builds puts its Mass mostly into its colour: the colour's two gems and two metals first, filled to the Depth cap in
  turn (deep, §3.1), then a splash. The three §9 builds are the anchors (the Furnace, the Wall, the Thing in the
  Dark); a splash that would outweigh the colour is fed less.
- **Mass, the Depth cap and Bond slots** are the `grants` flags on the features and feats a Build holds. Perfect
  Organism (20th) holds every bound Substrate at Depth 2 at least, so the Build binds every one it has Mass for and puts
  what is left into its colour.
- **A Mutation's damage is dealt apart from the Strike**, Substrate by Substrate, so the report's feature credit says
  what each Substrate and each Instinct clause earned. The Strike carries the weapon; when it hits, each bound
  Substrate's `DamageDice` and `FlatModifier`s on unarmed damage are read under the facts of that Strike (Depth, the
  Carapace intact, the target already damaged, 10 feet moved, bleeding) and dealt under its own label. The policy
  scores a Strike as though they were on it.
- **The Instinct clauses**: Red from its effect's own rules; Gold's chosen Substrate one Depth higher and Depth 4 on
  a critical hit; Orange's Speed and +1d4 after the round's first Stride, Step or reaction; Blue's Study (+1 AC
  against the Studied creature); Purple's +1 and −1 (the −1 falls on the last-fed Substrate rather than a random one);
  Green's temporary Hit Points and fast healing; Black's −AC on the target and +AC on itself; White's temporary Hit
  Points to the most hurt ally; Gray's Hardness and its resistance after a Mutation. Two Instincts, Electrum at Depth
  3–4, Instinct Fusion and Omnivore add the second clause, at the scale `scripts/assimilator/engine.mjs` gives it.
- **The Carapace**: its Hit Points carry through the day, a 10-minute rest Repairs 10 (a trained Crafter's Repair),
  and a broken plate switches off every Mutation at Depth 3 or more. The one reaction a round is the largest of
  Carapace Block (credited to what made the Hardness, share by share), Symbiotic Reflex (resistance, or a Strike back),
  Pass Through and Reactive Evolution; the plate is never broken on purpose unless the blow would drop the Assimilator.
- **Slots** beyond the class feats (`meta.featLevels` keeps them apart), each measured by Swaps: 3 the Mass split
  (`deep`, `wide`), 7 and 11 the splash gem and metal (every gem or metal an alternative), 5, 9, 13, 17 and 19 the five
  Bond slots (`auto`: the best Bond the Lattice meets).
- **The Default line** comes from the written rules alone — there are no community guides for a homebrew class:
  Corrosive Bite at 1st (Second Stomach adds nothing measurable there), every later Mass feat (§8: "a feat that raises
  Mass is the most valuable thing on most of these lists"), the Depth feats
  (Deep Vein, Fifth Depth, Perfect Organism; §1.4), Spit at 2nd (the only ranged Strike), Barbed Growth, Two Instincts
  and Apex Predator. White takes Plated Guard at 2nd (its Spit deals vitality, §4.5); Gold takes Unbreakable Shell at
  14th (Apex Predator does not stack with its clause, §8.8).
- **The Catalogue** holds every class feature, Mutation action, feat, Substrate and Bond (171), each with a hand
  verdict; `check:sim` fails on one without.
- **Mispricing** (`build/sim-assimilator-mispricing.mjs`): each §2 priced line against its feature credit. Credit is
  mapped to lines (a Substrate's split equally over the Depth steps it stands on: Depth 1 Assimilation's, 2–4 the
  Skins'); the going rate is separable credit over separable points at the level; a line earning more than twice its
  price's share is underpriced, less than half overpriced. Substrates are compared per Mass paid, against the median.

## The Saint

- **Subclass = Cloth** (twelve). Strength key for every Cloth (the fist is finesse, but the Gold Cloth caps Dexterity
  at +1), Constitution high, Wisdom mid. The Gold Cloth's item bonus and cap come from the armour item; the fist
  (Cosmo Strike) is its rule's d6 with +1 a die, on the standard handwraps' runes, with the brawling critical
  specialization from 5th.
- **Cosmo is the engine's focus pool**, sized from the features' `focus.max` adds (1/2/3 at 1st/7th/13th) and refilled a
  point a rest. A Technique is read by the extractor at rank ⌈level/2⌉, one more from Cloth Attunement (17th) and Cosmo
  Legend, and `SKY_STEPS` more on a lit day (`scripts/sky/steps.mjs`); riders the extractor leaves out but a fight can
  play are patched (a push, a death as a kill once its Hit Point fraction holds, a banishment or entombing as out of the
  fight, a choice of senses as blinded, a Scarlet Needle). Free casts are twins: Attuned Casting, Cosmo Overflow,
  Gemini's and Taurus's boons.
- **The Sky** is rolled once per simulated day, as `scripts/sky/tracker.mjs` rolls it (a sign uniform over the thirteen,
  an aspect by `ASPECTS`' weights), and applied to **every creature** in the fight from the four `Sky: <aspect>` effects'
  rules: the sign's Fortitude, Will or ranged-attack modifier, Aries' first Strike, Libra's die. Unfailing Cosmo spares
  the Saint the Retrograde and Malefic days and Shelter softens them for its allies. Not played: Aries' initiative
  (the engine reads it from the spec), and the terrain in the baseline's fights (it is symmetric on average).
- **The tier** a fight is fought at is the day's — Ascendant on the Cloth's sign, Zenith when it rises Exalted — raised
  by Constellation of One, The Thirteenth and Two Skies, and for a fight by Burn Your Cosmo (15th, spent on the day's
  last fights) and Second Ascension. The boon's flat modifiers and fist dice are read from its `Sky:` effect.
- **The split.** `picks.sky` or `--sky` forces the world's sky — `neither`, `ascendant`, `zenith` — each the natural
  sky conditioned on that relation (the Cloth's feats still move the tier). `npm run sim:sky` runs the three and the
  rolled sky and writes `Docs/sim/saint-sky.md`: VORP per Cloth and level under each, and the three weighted by the
  sky's own odds (12/13, 1/13 × 9/10, 1/130), which the rolled run should match within its noise.
- **The Default line** comes from the written rules alone (there are no community guides for this homebrew class); it
  and its per-Cloth departures are in `sim/saint.mjs`'s header. Libra fights with the Twin Swords, and the Tonfa on a
  lit day; Virgo closes its eyes only from 7th, when the Sixth Sense lets it fight blind.
- **The Catalogue** holds every class feat, class feature, granted action and Libra Art (93), each with a verdict;
  `check:sim` builds every Cloth at every level under each forced sky.
