# Clauses — Assimilator feats

*Feat tracker. Every class feat's independently-failable sentences, one row each. Source:
`Docs/assimilator-guide-v1.md` §8.*

**Tier:** feats · **Tracker issue:** #96

## How a row is marked

| Mark | Meaning |
| :-- | :-- |
| ☐ | Not yet driven |
| ✅ | Driven live; the clause happened by itself |
| ⚠️ | Driven live; partially happens — the gap is named in **Evidence** |
| ❌ | Driven live; does not happen |
| 🔧 | Was ❌ or ⚠️, a fix has landed, awaiting re-drive |
| — | Nothing to automate (pure roleplaying / GM ruling) |

**Clause** is a verbatim fragment of the guide (`Docs/assimilator-guide-v1.md`). `build/check-clauses.mjs` asserts it still is one, so a
paraphrase here or an edit to the source fails the build. **Static check** names the assertion that
guards it; **Evidence** names what proved it happened at the table.

*How a clause is driven — the rig, the traps it sets and what a ✅ owes — is
`Docs/tools/live-verification.md`. It is the one copy; this file records results, not method.*

*How they are built (Phase 6).* Feats that are a number or a rule carry it on their own item; the Mass feats and Additional Bond are `grants` the engine sums; the feats that move Depths, caps and Instinct clauses are read by the engine; the rest — pickers, prompts and reactions — are `scripts/assimilator/feats.mjs`.

*The feats' own shape.* Most are ordinary pf2e feat content. Three families are not: the **Mass**
feats (`AF-01`, `AF-02`, `AF-18`, `AF-26`, `AF-34`) must move the same pools the Gullet spends and
never write them on their own; the **non-stacking pairs** the guide declares — *Two Instincts* with
Electrum, *Apex Predator* with Gold — each owe a predicate that refuses the second; and *The Thing That
Wears You* is a summon, which the programme schedules as though it were three feats.

**IDs are `AF-<nn><letter>`**, numbered in the guide's order. A sentence of pure fiction — *"You had
forgotten."* — is not a clause and has no row.

---

## 1st level (guide §8.1)

| ID | Guide | Clause | Patterns | Static check | Status | Evidence |
| :-- | :-- | :-- | :-- | :-- | :-- | :-- |
| AF-01 | §8.1 Second Stomach | Your Gem Mass increases by **1**. | economy:charges | `rig` | ✅ | Rig, live: Gem Mass **11 → 12** at 17th; the Gullet spends the same pool |
| AF-02 | §8.1 Iron Gullet | Your Metal Mass increases by **1**. | economy:charges | `rig` | ✅ | Rig, live: Metal Mass **8 → 9** |
| AF-03a | §8.1 Grasping Plates | You grow a second Strike form. | effect:strikes-granted | `rig` | ✅ | Rig, live: *Talons* beside the Carapace Strike on the sheet |
| AF-03b | §8.1 Grasping Plates | **Talons** — unarmed, **1d6 slashing**, brawling group, traits `agile`, `finesse`, `unarmed`. | effect:strikes-granted | `rig` | ✅ | Rig, live: Talons — **1d6 slashing**, brawling, **agile, finesse, unarmed** (Ruby adds versatile fire to both, as it does every unarmed Strike) |
| AF-03c | §8.1 Grasping Plates | You may use either it or your Carapace Strike freely. | effect:strikes-granted | `rig` | ✅ | Rig, live: both Strikes are on the sheet at once, each rollable (AF-36 rolls both) |
| AF-04 | §8.1 Reach of the Thing | **Free action**, once per round, before a Strike: that Carapace Strike gains **reach 10 feet**. | economy:granted-action · economy:once-per-round · effect:trait-gained | `rig` | ✅ | Rig, live: the free action gave the Carapace Strike **reach** (10 feet for a Medium creature) and the Strike's attack roll spent it; once per round. **Fixed while driving:** pf2e has no `reach-10` trait |
| AF-05a | §8.1 Taste for It | You can identify any Substrate by touch. | | | — | Nothing to automate: identifying a Substrate by touch is the table's |
| AF-05b | §8.1 Taste for It | When you deal damage to a creature, you may **Recall Knowledge** about it as a free action once per encounter, with a **+2 circumstance bonus**. | when:damage-dealt · effect:bonus · economy:frequency · economy:action-cost | `rig` | ✅ | Rig, live, in an encounter: the first damage put *Taste for It* (+2 circumstance to Recall Knowledge) on the Assimilator with a whisper; the second that encounter did not |
| AF-46a | §8.1 Corrosive Bite | ◆ Once per round, make a Carapace Strike. | economy:granted-action · economy:once-per-round · effect:strikes-made | `rig` | ☐ | |
| AF-46b | §8.1 Corrosive Bite | On a hit, the target also takes **1d6 persistent acid damage**. | when:strike-made · effect:persistent | `rig`, `test-assimilator` | ☐ | |

## 2nd level (guide §8.2)

| ID | Guide | Clause | Patterns | Static check | Status | Evidence |
| :-- | :-- | :-- | :-- | :-- | :-- | :-- |
| AF-06a | §8.2 Devour | ◆ *(Interact)* Consume an object of light Bulk or less that you are holding. | economy:granted-action · reach:object · effect:destroy | `rig` | ✅ | Rig, live: the picker offered the held Chalk (light Bulk) and one was eaten |
| AF-06b | §8.2 Devour | Gain **temporary Hit Points equal to your level**, lasting 1 minute. | reach:self · effect:temp-hp · ending:duration · scaling:from-level | `rig` | ✅ | Rig, live: **17** temporary Hit Points (level 17), with *Effect: Devour* for the minute; they end with it |
| AF-06c | §8.2 Devour | Once per 10 minutes. | economy:frequency | `rig` | ✅ | Rig, live: the feat's Frequency is **once per 10 minutes**, and the use spent it (0 left) |
| AF-07a | §8.2 Plated Guard | ◆ You thicken. Gain a **+2 circumstance bonus to AC** until the start of your next turn. | economy:granted-action · effect:bonus · ending:next-turn | `rig` | ✅ | Rig, live: AC **+2** until the start of the next turn |
| AF-07b | §8.2 Plated Guard | You cannot use **Carapace Block** while it lasts — the plate is busy. | effect:forbid | `rig` | ✅ | Rig, live: Carapace Block's card was **refused** while Plated Guard lasted |
| AF-08a | §8.2 Spit | ◆ A **ranged unarmed Strike**, range 20 feet, **1d6** damage of your Instinct's type. | effect:strikes-granted · effect:damage-type | `rig` | ✅ | Rig, live: *Spit* — ranged, increment **20**, **1d6 cold** under the Blue Instinct |
| AF-08b | §8.2 Spit | It uses your Carapace Strike's attack bonus and counts toward your multiple attack penalty. | economy:attack-penalty | `rig` | ✅ | Rig, live: Spit's attack modifier equals the Carapace Strike's — a modifier swaps the ranged Strike's Dexterity for the Carapace's Strength. The multiple attack penalty is pf2e's own |
| AF-09 | §8.2 Sympathetic Growth | Once per day, ◆ *(touch)*: an ally gains **one resistance you have, at half value**, for 10 minutes. | reach:single · effect:resistance · ending:duration · economy:frequency | `rig` | ✅ | Rig, live: the targeted ally gained **fire 2** from the Assimilator's fire 5, for 10 minutes; once a day |

## 4th level (guide §8.3)

| ID | Guide | Clause | Patterns | Static check | Status | Evidence |
| :-- | :-- | :-- | :-- | :-- | :-- | :-- |
| AF-10 | §8.3 Deep Feeding | Once per day you may **Feed** as a 1-minute activity instead of 10 minutes. | economy:action-cost | | — | Nothing to automate: Feed's duration is exploration time, which the module does not track (Feed is refused in an encounter either way) |
| AF-11a | §8.3 Additional Bond | *Prerequisite: at least one Bond.* | economy:requires | `validate` | ✅ | The feat carries the prerequisite "at least one Bond"; pf2e shows prerequisites and leaves them to the table, as for every feat |
| AF-11b | §8.3 Additional Bond | You gain **one additional Bond slot**. | reach:self | `rig` | ✅ | Rig, live: Bond slots **4 → 5** at 17th |
| AF-12a | §8.3 Wall of Me | ◆◆, once per encounter. Extrude a 10-foot line of Carapace in your space or adjacent to it. | economy:granted-action · area:wall · economy:frequency | `rig` | ✅ | Rig, live, in an encounter: the wall was raised, and a second use that encounter was **refused**. Placement (#96): the wall belongs to the Assimilator's owners, who drag or turn it; turned on end along the Assimilator's west side it was **allowed**, moved four squares away it was **refused** |
| AF-12b | §8.3 Wall of Me | It provides **standard cover**, has **Hardness equal to your level** and **Hit Points equal to five times your level**, and lasts 1 minute or until destroyed. | effect:barrier · effect:cover · ending:duration · scaling:from-level | `rig` | — | Rig, live: the wall has **Hardness 17** and **85** Hit Points, and was removed when its minute ended. Standard cover: nothing to enforce, since pf2e computes cover from nothing and the table applies its Cover effect (#96, Q2) |
| AF-12c | §8.3 Wall of Me | While it stands, your own Carapace's Hardness is reduced by 2. | ending:with-area · effect:hardness | `rig` | ✅ | Rig, live: the Living Plate's Hardness was **2 lower** while the wall stood |
| AF-13 | §8.3 Barbed Growth | A creature that **critically fails** a melee Strike against you takes damage equal to **twice your highest Depth**, of your Instinct's damage type. | when:strike-received · reach:attacker · effect:damage | `rig` | ✅ | Rig, live: the Claw critically failed against the Assimilator and its bearer took **6** fire (twice Ruby 3, the Red Instinct's type) |

## 6th level (guide §8.4)

| ID | Guide | Clause | Patterns | Static check | Status | Evidence |
| :-- | :-- | :-- | :-- | :-- | :-- | :-- |
| AF-14a | §8.4 Deep Vein | *Prerequisite: a Substrate at your Depth cap.* | economy:requires | `validate` | ✅ | The feat carries the prerequisite "a Substrate at your Depth cap" |
| AF-14b | §8.4 Deep Vein | One Substrate of your choice may exceed your **Depth cap by 1**, to a maximum of Depth 4. | check:caster-choice · reach:self | `rig`, `test-assimilator` | ✅ | Rig, live: at 5th (Depth cap 2) Ruby chosen reaches **3**; unchosen, **2**. Feed allows the step |
| AF-14c | §8.4 Deep Vein | You still pay its Mass. | economy:charges | `rig`, `test-assimilator` | ✅ | Rig, live: its **3** Gem Mass is still spent |
| AF-15a | §8.4 Twin Maw | ◆◆ Make two Carapace Strikes against the same creature. | economy:granted-action · reach:single · check:attack · effect:strikes-made | `rig` | ✅ | Rig, live: *Twin Maw* made **two** Carapace Strikes against the **one** targeted creature |
| AF-15b | §8.4 Twin Maw | Both count toward your multiple attack penalty as normal, and if both hit, **combine their damage before applying resistance**. | economy:attack-penalty · effect:damage | `rig` | ✅ | Both Strikes count toward the multiple attack penalty (pf2e's own). Combined before resistance (#96): the strikes rider tags the bites, and a damage-bus stage puts back what a resistance took twice. Rig, live: two 10-slashing bites against resistance 5 took **15** (20 − 5 once); control, two plain hits, **10** |
| AF-16 | §8.4 Digest | Once per day, ◆◆◆ *(1 minute)*: reduce the stage of one affliction affecting you by **2**. | effect:cleanse · economy:frequency | `rig` | ✅ | Rig, live: the picker offered a poison at stage 3 and left it at **1**; once a day. **Ruled (#96):** Digest reads afflictions as Cleansing Tide does, pf2e's affliction items where the system has them and otherwise a poison, disease or curse effect whose counter badge is its stage. Driven live, production pf2e refuses affliction items (*not available in production builds*), so the effect is the affliction there |
| AF-17 | §8.4 Instinctive Surge | **Free action**, once per encounter: until the end of your turn, your **Instinct clause treats every Substrate as one Depth higher**. | economy:granted-action · ending:next-turn · economy:frequency · scaling:counts-higher | `rig`, `test-assimilator` | ✅ | Rig, live, in an encounter: Ruby 3 counted as **4** for the Red clause until the end of the turn; a second use that encounter was refused |

## 8th level (guide §8.5)

| ID | Guide | Clause | Patterns | Static check | Status | Evidence |
| :-- | :-- | :-- | :-- | :-- | :-- | :-- |
| AF-18 | §8.5 Mass Growth | Your Gem Mass and Metal Mass each increase by **1**. | economy:charges | `rig` | ✅ | Rig, live: Gem **12**, Metal **9** |
| AF-19a | §8.5 Shed Skin | 🜲 **Reaction** — *Trigger:* you gain a condition of value 2 or lower. *Effect:* end it. | economy:reaction · effect:condition-removed | `rig` | ✅ | Rig, live: frightened 2 arrived and the owner was offered *Shed Skin*; the button ended it |
| AF-19b | §8.5 Shed Skin | Your Carapace takes damage equal to **five times the condition's value**. | reach:self · effect:damage | `rig` | ✅ | Rig, live: the Carapace took **10** (five times 2) |
| AF-20a | §8.5 Burrower | *Prerequisite: a metal Substrate at Depth 2 or higher.* | economy:requires | `rig` | ✅ | Rig, live: with Iron at 1 there is **no** burrow Speed — the prerequisite is the rule's predicate |
| AF-20b | §8.5 Burrower | You gain a **burrow Speed of 15 feet** through earth, sand and loose stone. | effect:speed | `rig` | ✅ | Rig, live: Iron at 2 — burrow **15** |
| AF-21 | §8.5 Bonded Deep | One Bond you know functions with its Substrates at **Depth 1** instead of Depth 2. | economy:requires | `rig`, `test-assimilator` | ✅ | Rig, live: Molten Carapace in force with **Ruby 1 + Iron 1** when Bonded Deep names it |

## 10th level (guide §8.6)

| ID | Guide | Clause | Patterns | Static check | Status | Evidence |
| :-- | :-- | :-- | :-- | :-- | :-- | :-- |
| AF-22a | §8.6 Two Instincts | You gain a **second Instinct clause** of your choice. | check:caster-choice | `rig`, `test-assimilator` | ✅ | Rig, live: *Instinct: Green* beside *Instinct: Red*, chosen in the Gullet |
| AF-22b | §8.6 Two Instincts | Both operate at **half value** (round down, minimum 1). | reach:self | `rig`, `test-assimilator` | ✅ | Rig, live: scale **0.5** |
| AF-22c | §8.6 Two Instincts | *This does not stack with Electrum's Alloyed Instinct — take the better.* | reach:self | `rig`, `test-assimilator` | ✅ | Rig, live: with Electrum 4 as Blue too, **Blue at full** and not Green — one second clause, the better. The validator requires the feat to declare the pair; `test-assimilator` pins the choice |
| AF-23 | §8.6 Rampart | Once per round, when an adjacent ally takes physical damage, they gain **resistance equal to half your Carapace's Hardness** (maximum 5) against it. | economy:once-per-round · when:damage-taken · reach:allies · effect:resistance | `rig` | ✅ | Rig, live, in an encounter: the adjacent ally's 10 slashing took **5** (half the plate's Hardness, max 5); the second blow that round took 10. Applied after resistances |
| AF-24a | §8.6 Consume the Fallen | ◆◆◆ *(1 minute, over a corpse)*: gain **temporary Hit Points equal to twice your level**, and until your next daily preparations one bound Substrate counts as **one Depth higher** (never above your cap). | economy:granted-action · effect:temp-hp · ending:preparations · scaling:from-level · scaling:counts-higher | `rig` | ✅ | Rig, live: **34** temporary Hit Points and Ruby **2 → 3** until the next preparations ("over a corpse" is the table's) |
| AF-24b | §8.6 Consume the Fallen | Once per day. | economy:frequency | `validate` | ✅ | The feat's Frequency is once a day; pf2e spends a Frequency on use (driven for Devour, AF-06c) |
| AF-25a | §8.6 Greater Bond | Choose one Bond you know. | check:caster-choice | `rig` | ✅ | Rig, live: chosen in the Gullet among the Bonds you know |
| AF-25b | §8.6 Greater Bond | Its numeric values increase by **half again**, rounded up. | reach:self | `rig` | ✅ | Rig, live: Molten Carapace's +5 Hardness became **8** and its 8 fire **12**. Scaled likewise: Conduction's +2 per die, Living Flame's +5, Blackfire's heal, Siege Frame's 10, Lightning Lash's half, Ascension's +20, Runaway Growth's 2× level, Chitin Bloom's Hardness, Rot's 5. **Ruled (#96):** every number a Bond grants grows, rounded up, and a cost does not. Rig, live: Storm Battery's cone **25 feet** (control 15), Mindstorm's flat check **DC 8**, Cold Reading's **slowed 2** (control 1); Storm Battery's 3 charges unchanged |

## 12th level (guide §8.7)

| ID | Guide | Clause | Patterns | Static check | Status | Evidence |
| :-- | :-- | :-- | :-- | :-- | :-- | :-- |
| AF-26 | §8.7 Greater Mass Growth | Your Gem Mass and Metal Mass each increase by **2**. | economy:charges | `rig` | ✅ | Rig, live: Gem **13**, Metal **10** |
| AF-27 | §8.7 Living Fortress | If you did not move on your last turn, your Carapace's **Hardness doubles** until you do. | effect:hardness · when:self-moves | `rig` | ✅ | Rig, live, in an encounter: a turn without moving **doubled** the plate's Hardness; moving ended it. **Fixed while driving:** the doubling applied before the Substrates' additions; it applies last |
| AF-28a | §8.7 Assimilate | Once per day, ◆◆◆ *(10 minutes, over the remains of a creature of your level or lower)*: gain **one of its resistances, senses, or movement modes** until your next daily preparations. | check:caster-choice · effect:resistance · effect:sense · effect:speed · ending:preparations · economy:frequency | `rig` | ✅ | Rig, live: over the level-10 target, the picker offered its resistances, senses and movement modes; **cold 5** was taken until the next preparations |
| AF-28b | §8.7 Assimilate | Not its spells and not its Strikes. | check:caster-choice | `rig` | ✅ | Rig, live: no Strike and no spell was offered |
| AF-29a | §8.7 Perfect Adaptation | You gain **Moonstone's Reactive Evolution at Depth 2** without binding Moonstone. | economy:reaction · effect:resistance · effect:feature-granted | `rig` | ✅ | Rig, live: *Reactive Evolution* granted without Moonstone, at Depth 2's limits, and it resists at Depth 2: **fire 5**. **Fixed while driving (#96):** its resistances read Moonstone's badge, so without Moonstone the action came with **no resistance at all**; they now read Reactive Evolution's working Depth, which the engine publishes |
| AF-29b | §8.7 Perfect Adaptation | If you already hold Moonstone, treat it as **one Depth higher** for this Mutation only. | scaling:counts-higher | | ✅ | Rig, live: Moonstone 1 with the feat resists as Depth 2, **fire 5**; control, without the feat, **fire 2**. The +1 is for Reactive Evolution alone: its uses and held types follow the same working Depth (#96) |

## 14th level (guide §8.8)

| ID | Guide | Clause | Patterns | Static check | Status | Evidence |
| :-- | :-- | :-- | :-- | :-- | :-- | :-- |
| AF-30a | §8.8 Apex Predator | When you critically hit with a Mutation, that Substrate counts as **Depth 4 for that Strike**, whether or not it is at Depth 4. | when:strike-made · check:attack · scaling:counts-higher | `rig` | ✅ | Rig, live: a critical hit with Ruby 2 and Sapphire 2 on the Strike makes **both count as Depth 4**. Control: no critical, both stay 2. Was a card quoting the rows; the #86 ruling makes it the raise (guide §8.8) |
| AF-30b | §8.8 Apex Predator | *Does not stack with Gold's Instinct clause — take the better.* | reach:self | `rig` | ✅ | Rig, live: with Gold's Instinct too, **one** raise — Apex Predator's, which covers every Mutation on the Strike; Gold's makes none |
| AF-31 | §8.8 Regurgitate | **Free action**, once per day: **Shed** one Substrate and immediately **Feed** a Substrate you are carrying, at Depth 1. | economy:granted-action · economy:frequency | `rig` | ✅ | Rig, live: Ruby shed and a carried Copper Ingot fed in at **Depth 1**, at once |
| AF-32 | §8.8 Unbreakable Shell | Once per day, when your Carapace would be reduced below its **Broken Threshold**, it is instead reduced to exactly that threshold. | reach:self · economy:frequency | `rig` | ✅ | Rig, live: a Block that would break the plate left it at **exactly its Broken Threshold**; once a day |
| AF-33 | §8.8 Chimeric Frame | You gain **two of Nickel's Aberrations** without binding Nickel, re-rolled or re-chosen at each daily preparations. | check:caster-choice · ending:preparations · check:random-table · effect:feature-granted · when:preparations | `rig` | ✅ | Rig, live: **two** Aberrations with no Nickel bound, chosen or rolled in the Gullet |

## 16th level (guide §8.9)

| ID | Guide | Clause | Patterns | Static check | Status | Evidence |
| :-- | :-- | :-- | :-- | :-- | :-- | :-- |
| AF-34 | §8.9 Legendary Mass | Your Gem Mass and Metal Mass each increase by **3**. | economy:charges | `rig` | ✅ | Rig, live: Gem **14**, Metal **11** |
| AF-35a | §8.9 Instinct Fusion | *Prerequisite: Two Instincts, or Electrum at Depth 3.* | economy:requires | `validate` | ✅ | The feat carries the prerequisite "Two Instincts, or Electrum at Depth 3" |
| AF-35b | §8.9 Instinct Fusion | Both of your Instinct clauses operate at **full value**. | reach:self | `rig`, `test-assimilator` | ✅ | Rig, live: with Two Instincts, scale **1** |
| AF-36 | §8.9 Apex Growth | Your Carapace Strike and Talons each gain **one additional damage die**. | effect:strike-damage | `rig` | ✅ | Rig, live: the Carapace Strike rolls **2d8**, Talons **2d6**; control, the same build without the feat, rolls one die each. **Renamed (#82 item 6):** the feat was *Living Weapon*, the name of the 7th-level feature; it is *Apex Growth*, slug `apex-growth`, and keeps its pack `_id` (`FgFrDU1AXwSdLTw2`, confirmed live) so copies already on sheets stay linked |
| AF-37a | §8.9 Second Hunger | **Free action**, once per encounter: gain **2 Mass** in one track for 1 minute, which you must spend immediately to deepen a bound Substrate. | economy:granted-action · economy:charges · ending:duration · economy:frequency | `rig` | ✅ | Rig, live: Ruby **2 → 4** for the minute; once per encounter |
| AF-37b | §8.9 Second Hunger | When it ends, that Substrate returns to its real Depth. | reach:self · ending:duration | `rig` | ✅ | Rig, live: when it ended, **2** again. **Fixed while driving:** its choice was stored under the key that marks a Substrate effect, and the rebuild deleted it as a stray |

## 18th level (guide §8.10)

| ID | Guide | Clause | Patterns | Static check | Status | Evidence |
| :-- | :-- | :-- | :-- | :-- | :-- | :-- |
| AF-38a | §8.10 Fifth Depth | One Substrate may reach **Depth 5**, costing 5 Mass. | economy:charges | `rig` | ✅ | Rig, live: Ruby at **Depth 5**, **5** Mass |
| AF-38b | §8.10 Fifth Depth | Its Depth 4 rider applies **twice** where that is meaningful, and all of its numeric values increase by **half again**. | reach:self | | ✅ | **Ruled (#96):** a Depth 5 Substrate's rules grant their numbers by half again, rounded up (bonuses, resistances, fast healing, Speeds, damage dice), and its Hardness step likewise; a penalty is not a grant. "Applies twice where that is meaningful" is a judgement the clause leaves to the table, so a *Fifth Depth* Note says so. Rig, live: Ruby at Depth 5 carries scaled rules and the Note (its Depth 4 fire **2d10 → 3d10**); control, Ruby 4 without the feat, the compendium's. Numbers computed in scripts rather than rules are not scaled |
| AF-39a | §8.10 Total Assimilation | *Prerequisite: Assimilate.* | economy:requires | `validate` | ✅ | The feat carries the prerequisite "Assimilate" |
| AF-39b | §8.10 Total Assimilation | One ability taken with **Assimilate** becomes **permanent**. | ending:permanent | `rig` | ✅ | Rig, live: acid 5 made permanent **survived** Rest for the Night |
| AF-39c | §8.10 Total Assimilation | You may replace it by using Assimilate on something better. | ending:replaces-previous | `rig` | ✅ | Rig, live (#96): acid made permanent; then cold made permanent **replaced** it, and after the night only cold survived (acid **0**, cold **5**) |
| AF-40 | §8.10 Devouring Plate | When you reduce a creature to 0 Hit Points with a Carapace Strike, you may **Feed** on it as a free action: gain a **temporary Substrate of any kind at Depth 2** until your next daily preparations, costing no Mass. | when:damage-dealt · economy:granted-action · ending:preparations · when:kill · economy:action-cost | `rig` | ✅ | Rig, live: a kill with the Carapace Strike offered *Feed on it*; Jade came in at **Depth 2** for the day, costing **no Mass** |
| AF-41 | §8.10 Shared Symbiosis | Once per day, ◆◆ *(touch)*: a willing ally gains one of your **Mutations at Depth 1** for 10 minutes. | reach:single · ending:duration · economy:frequency | `rig` | ✅ | Rig, live: the targeted ally gained *Substrate: Ruby* at **Depth 1** for **10 minutes** |

## 20th level (guide §8.11)

| ID | Guide | Clause | Patterns | Static check | Status | Evidence |
| :-- | :-- | :-- | :-- | :-- | :-- | :-- |
| AF-42 | §8.11 Perfect Organism | **Every bound Substrate counts as being at least at Depth 2**, regardless of the Mass you actually paid for it. One you paid more for keeps its own Depth. | scaling:counts-higher | `rig`, `test-assimilator` | 🔧 | Rule changed 2026-12-21 (it was "at your Depth cap", driven live). The new reading is held by `test-assimilator` and awaits a live drive |
| AF-43a | §8.11 Omnivore | You have **two Instincts at full value**, and your Gem Mass and Metal Mass **merge into a single pool** of their combined size. | economy:charges | `rig`, `test-assimilator` | ✅ | Rig, live: one pool (a 12th Gem Mass spent from the Metal side), and two Instincts at **full** |
| AF-43b | §8.11 Omnivore | Gems and metals no longer compete for separate space — the distinction stops meaning anything to you. | economy:charges | `rig`, `test-assimilator` | ✅ | Covered by the same drive |
| AF-44a | §8.11 The Thing That Wears You | Once per day, ◆◆◆: the Carapace separates for 1 minute. | effect:summon · ending:duration · economy:frequency | `rig` | ✅ | Rig, live, in an encounter: the Thing separated for 1 minute and was removed when it ended |
| AF-44b | §8.11 The Thing That Wears You | It acts on your initiative − 5 with your Strikes, your Mutations and your Assimilator DC, and it has your Hit Points as its own. | effect:summon · check:class-dc | `rig` | ✅ | Rig, live: its Hit Points are the Assimilator's, it acts at **initiative −5**, with the Carapace Strike. **Your Mutations and your Assimilator DC (#96):** at separation the Thing receives copies of the engine's effects (Substrates, Instincts, Bonds, Aberrations), the record and its options, so its own sheet grants the same Mutations at the same Depths; it borrows the Assimilator's class, so every rider DC, save and counteract resolves to the Assimilator DC; and the scripts that answer a Mutation see it as the Assimilator. Rig, live: the Thing has *Flare* while you are suppressed, its Flare's save was against your Assimilator DC (**33**), and its Strike carries Ruby's fire. **Fixed while driving:** the Thing was an unlinked token, so its Mutations had no token to originate from; it is linked now |
| AF-44c | §8.11 The Thing That Wears You | While it is away you are unarmoured, unmutated, and a person again. | effect:suppress | `rig` | ✅ | Rig, live: the Assimilator was **suppressed** (every Mutation off) and the plate's AC and Hardness **0** |
| AF-45a | §8.11 Eat the World | Once per day, ◆◆◆ *(1 minute)*: consume a magic item of level equal to or lower than your own. | reach:object · effect:destroy · economy:frequency | `rig` | ✅ | Rig, live: the picker offered magic items of level 17 or lower; the potion was consumed |
| AF-45b | §8.11 Eat the World | Until your next daily preparations you gain **one of its abilities** and **4 temporary Mass** in either track. | economy:charges · ending:preparations · effect:feature-granted | `rig` | ✅ | Rig, live: **+4 Gem Mass** until the next preparations (and no Vein grant for it). **Ruled (#96):** one of its abilities is one of the item's rules, picked and kept working until preparations; an item whose abilities are text only has that text carried on the effect. Rig, live: a charm with +1 Perception was eaten, its **+1 Perception** kept, and gone after the night |
| AF-45c | §8.11 Eat the World | The item is destroyed and nobody is getting it back. | effect:destroy | `rig` | ✅ | Rig, live: the item is **deleted** |

---

## Counts

| Status | Count |
| :-- | --: |
| ☐ | 2 |
| ✅ | 73 |
| ⚠️ | 0 |
| ❌ | 0 |
| 🔧 | 1 |
| — | 3 |
| **Total** | **79** |
