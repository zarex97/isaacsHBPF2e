# Isaac's Homebrew (PF2e): The Saint, The Soulbound, The Assimilator and The Stargazer

A Foundry VTT module for the **Pathfinder Second Edition** system that adds two martial focus-users:
**The Saint**, whose power answers to the sky, and **The Soulbound**, whose pool refills by fighting.

> *A Gold Saint stands in the attack, wearing gold, and punches a god.*

Eleven days out of thirteen a Saint is an excellent-but-not-dominant martial. On the thirteenth — the day
their own constellation rises — the Cloth burns. On one day in 130 the sky exalts them, and for that day they
are very nearly unstoppable.

| | |
| :-- | :-- |
| **Foundry** | v14 (14.361 – 14.364) |
| **System** | `pf2e` 8.3.0+ |
| **Install** | `https://github.com/zarex97/isaacsHBPF2e/releases/latest/download/module.json` |

## What's in it

- **The Saint class** — 10 HP, unarmed-only, Class DC ("the Cosmo DC") keyed to Strength or Dexterity, no
  spell slots.
- **Twelve Gold Cloths** as selectable subclasses, each with a Cloth Passive, its own four-Technique ladder,
  an Ascendant Boon, and a Zenith Boon.
- **48 Techniques** — four per Cloth, gained at levels 1, 6, 11, and 16. Techniques have no rank; each
  heightens once per 2 character levels above the one it was gained at, and all four converge on 20d6 / 10d8
  by 20th level, so an early Technique never becomes dead weight.
- **28 class feats** from 1st to 20th, including *Athena Exclamation* and the legacy capstone
  *Constellation of One*.
- **A sky tracker** — a GM window that holds the day's constellation and aspect, applies the right boon to
  every Saint, announces the day in chat, and lets you schedule a Zenith for the arc climax. On an Ascendant
  day Techniques heighten as though you were **+4 levels**; on a Zenith, **+8**.
- **A handbook** journal covering the tuning curve, the heightening ladder, and the GM notes that make
  the class work.
- **Area targeting** — a Technique with an area puts that area on the board as a Scene Region, you aim it,
  and everything inside it that the Technique is allowed to hit becomes your target. No more clicking eight
  tokens before a 60-foot burst.
- **Riders applied automatically** — a target that fails its save gets the slowed, stunned, blinded or
  drained the Technique says it gets, on its own sheet, without anyone clicking a condition on.
- **Boons that reach past the rules** — free casts spent from their own frequency, Gemini's duplicate token,
  and resistance, immunity and Hardness bypassed through pf2e's own damage channel.
- **Libra's twelve Arms** — six matched pairs of weapons the Cloth carries, each with its own three-tier
  **Art**, growing along an **Arms Advance** that runs two to four levels ahead of the rune curve and ends
  with a fifth damage die. Summoning a pair is a free action; the sky decides how many pairs the hands can
  hold.

## Using the sky tracker

Open it from the star button beside the token tools, from module settings, or from the **Set Today's Sky**
macro in the module's macro pack.

- **Set sign and aspect** — the day's sky. Twelve constellations plus *Starless*, the thirteenth sky.
- **Advance Day** — takes the next pre-rolled day. The next seven days are rolled in advance and fixed, so
  the *Read the Constellation* feat has an answer that can't be re-rolled for a better one.
- **Schedule Day** — pin a sign, an aspect, or both, up to seven days ahead; either axis can be left as
  rolled. `Exalted` carries a roll weight of **10**, so an unscheduled Zenith lands roughly once every 130
  days of game time — scheduling is still how you put one on a *particular* day, and the arc climax should
  not wait on a die. Since the Sky is terrain, the same control pins a Malefic day when the story wants one.
- **Re-apply** — force a refresh if you edited a Cloth or added a Saint mid-session.

The tracker only ever touches effects it applied itself, so anything you dragged onto a sheet by hand is
safe. It never applies Malefic or Retrograde riders to a Saint at all — that's *Unfailing Cosmo*, enforced
rather than remembered.

Everything the window does is also on the module API, so the class stays playable if a Foundry update ever
breaks the UI:

```js
const api = game.modules.get("isaacs-hb-pf2e").api;
await api.sky.set({ sign: "leo", aspect: "none" });
await api.sky.scheduleZenith("leo", 3);
console.log(api.sky.forecast(3));
```

## Targeting an area

Cast a Technique that has an area and the area appears on the cursor as a Foundry Region. Move it, roll the
mouse wheel to rotate a cone or a line, left-click to set it down, or press Esc to call the whole thing off
— **a cast you back out of costs no Focus Point**, because the placement happens before the point is spent.

Once it lands, the Region catches every token whose space overlaps it, applies the Technique's own targeting
rule, and shows you the result:

- *Caught in the area* — checked and about to be targeted. Uncheck anyone you did not mean.
- *Inside, but not targeted* — with the reason: `not an ally`, `no line of effect`, `already dead`,
  `over the limit of 5`. A target going missing is never a mystery.

Confirm and the Region disappears, those tokens are your targets, and the Technique casts normally.

Areas that originate from you — *Tenpōrin'in*, *Freezing Shield*, and the Techniques whose target line reads
"creatures within 30 feet" — skip the placement step entirely; there is only one place they can go.

The rule each Technique uses is authored in its own file, in the same vocabulary as pf2e's Aura rule element:

```jsonc
"flags": { "isaacs-hb-pf2e": { "areaTargeting": {
    "affects": "allies",       // "all" | "allies" | "enemies"
    "includesSelf": true,      // the caster is in their own emanation
    "maxTargets": 5,           // "up to five allies" — the extras start unchecked
    "requireLineOfEffect": false,                         // for the ones that go through walls
    "predicate": [{ "not": "target:trait:construct" }],   // any pf2e predicate
    "area": { "type": "emanation", "value": 30 }          // only when system.area is absent
} } }
```

Whether the area is aimed or centred on you is not authored — it follows from the shape, because an
emanation has only one place it can be.

`npm run validate` checks every field of it, because a typo here has no runtime symptom other than the
Technique quietly going back to manual targeting.

### Aiming it

While the area is on the cursor:

| | |
| :-- | :-- |
| Move the mouse | position it |
| **Shift + scroll** | turn it |
| **Ctrl + scroll** | turn it in finer steps |
| Left-click | place it |
| Esc | back out — nothing is spent |

A plain scroll zooms the canvas, which is Foundry's own behaviour and why the rotation is easy to miss; the
notification that announces the placement names the keys for any shape where direction means something. A
cone or a line opens pointing from you toward wherever you were already hovering, rather than due east, so
the wheel is usually a correction rather than the whole job.

Once it is down you get the target list, and that dialog has a **Re-aim** button: it puts the area back on
the cursor and recomputes who it caught, as many times as you like, before anything is spent. Backing out of
a re-aim keeps the placement you had. An emanation is centred on your own space and so is never placed,
which is why it is the one shape with no Re-aim to offer.

Two settings and one key:

- **Place areas as Regions when casting** (world) — the master switch.
- **Area targeting applies to** (world) — the Saint's Techniques only, or every spell with an area.
- **Review targets before casting** (per player) — off targets everything caught and casts immediately.
  Re-aim needs the review, so this turns it off too.
- Hold **Control** while casting to target by hand this once, the same key `pf2e-toolbelt` uses to skip its
  own template popup.

*Lightning Crown*'s three 5-foot squares are aimed one after another, and it gains a fourth at 10th level,
a fifth at 14th and a sixth at 18th.

## Riders

The rider engine is Isaac's PF2e Automation's (its [`Docs/riders.md`](https://github.com/zarex97/isaacs-pf2e-automation/blob/main/Docs/riders.md)
is the generic reference). This section is the classes' view of it, including the apply types and DC words
this module registers.

A rider is what happens to a target *besides* damage. When a save is rolled, a Strike lands, damage is
applied, or a turn ends, the conditions the Technique or the Cloth inflicts are applied to the right
creature, on its own sheet, without anyone clicking a condition on. *Diamond Dust* slows what fails,
*Scarlet Needle* adds a needle to the counter, Virgo's Six Paths takes one sense per hit, and Pisces'
garden poisons whatever is still standing next to it at the end of the turn.

Riders are authored on whatever the rule belongs to — a Technique, a Cloth, a sky effect:

```jsonc
"riders": [
    { "event": "strike-resolved",
      "outcomes": ["success", "criticalSuccess"],
      "predicate": [{ "or": ["item:category:unarmed", "item:trait:unarmed"] }],
      "apply": { "type": "save", "statistic": "will", "dc": "cosmo", "riders": [
          { "outcomes": ["failure", "criticalFailure"],
            "predicate": [{ "not": "rider:target:condition:blinded" }],
            "apply": { "type": "condition", "slug": "blinded" } }
      ]}}
]
```

### Events

| `event` | Fires when | Whose riders are read |
| :-- | :-- | :-- |
| `save-rolled` *(default)* | A target rolls its save from a chat card | The Technique that forced the save |
| `strike-resolved` | This actor's Strike resolves | The attacker's items |
| `strike-received` | A Strike resolves against this actor | The defender's items |
| `action-used` | An action or spell is posted to chat | The item posted, against the targets you confirmed |
| `save-made` | This actor rolls a save against someone else's effect (*Schadenfreude*) | This actor's items, aimed at whoever forced the save |
| `creature-dying` | A creature within the rider's `range` would die, of anything but a death effect (*Breath of Life*) | This actor's items |
| `damage-applied` | Damage from this actor's item lands | The origin's items |
| `damage-received` | Damage from someone else's item lands on this actor | The defender's items |
| `ally-damaged` | Damage lands on an **ally**, within the rider's own `range` in feet | The watching ally's items |
| `turn-start`, `turn-end` | This actor's turn begins or ends | This actor's items |
| `aura-tick` | A creature enters this actor's aura, or ends its turn inside it | The aura effect itself |
| `holder-acts` | This actor used an action or Cast a Spell. `rider:used:<type>` (`spell`, `action`, `feat`…) and `rider:used:trait:<trait>` say what was used; *(1.9.0)* a check names its skill with `rider:used:statistic:<skill>` — *Frozen Lungs*' "whenever it performs an auditory action or Casts a Spell" | This actor's items, and what they carry |
| `holder-acted` | *(1.8.0)* The same as `holder-acts`, heard after the use's own riders rather than before — the unstable check, "immediately after applying its effects" | This actor's items, and what they carry |
| `holder-flies` | *(1.8.0)* This actor moved flying (a token movement whose action is `fly`), once per movement — *Blast Boots (Major)*'s "any time you Fly, you are Clumsy 1" | What it carries |
| `master-acts` | *(1.9.0)* This familiar's master used something — Cast a Spell, posted an action, used a Sustain action (`rider:used:sustain`, with the sustained spell's traits) — *Familiar of Balanced Luck*'s "When you Cast or Sustain a hex" (`rider:used:trait:hex`) | What the familiar carries |

`ally-damaged` is the only event that takes a **`range`**, in feet, beside the `event` itself — "an ally
within 30 feet" and "an ally within 60 feet" are different clauses, and the rider is the only thing that
knows which. A rider without one never fires and says so in the console, because an ability that reaches
the whole map is never what was meant.

A rider with no `event` means `save-rolled`, so every Technique written before events existed still means
what it meant. A rider with no `outcomes` fires on any outcome — which is what "needles land on any attack
you make, hit or miss" needs.

Two rules keep `action-used` honest, and both matter if you write one:

- **Only the item that produced the event is read** — for `action-used`, `save-rolled` and `aura-tick`
  alike (`ITEM_SCOPED_EVENTS`). The other five search the whole sheet, because a Strike rider lives on the
  Cloth rather than on the fist that threw it. "When this ability is used" names one
  ability, so a Saint holding two Zenith activities does not fire both from one.
- **A roll the rider itself causes is not another use.** pf2e stamps the originating item onto every check
  it rolls, so the save your rider forces produces a message that looks like the ability being used again.
  It is ignored, or an ability that forces a save would force one forever.

### What a rider can do

The `apply.type` field. Every one is dispatched by the automation's rider engine, and `npm run test:riders` fails the
build if this table and that switch disagree — the previous version of this section documented seven.

| `type` | What it does |
| :-- | :-- |
| `condition` | Applies a pf2e condition. With a `duration` it becomes a generated effect that expires on its own; without one it is a plain condition for the table to clear. `max` caps a cumulative one. `escapeDc` grants the captive an Escape action against that DC, and `escapeStatistic` names the one skill it is rolled with instead of the better of Acrobatics and Athletics. |
| `effect` | Applies an authored effect item from the packs. `stack: true` walks a counter badge up instead of adding a second icon. |
| `damage` | Rolls real damage, so immunities and resistances apply, and posts it to chat. |
| `persistent-damage` | Applies a bleed or a burn. `perCounter` scales it by a counter the target already carries. |
| `heal` | Heals. Lands on the origin when the rider is `self`. |
| `save` | The target rolls a save against a class DC and the rider carries its own riders, chosen by the result. |
| `flat-check` | Rolls a flat check and branches on it. |
| `counteract` | Rolls a counteract check against an effect. |
| `pool` | Spends Reiatsu Points, with an optional `oncePerEncounter`. Every other price in the class is charged by pf2e when a Technique is **cast**; *The Miracle*'s Release Technique is a reaction, and reactions are never cast. |
| `death` | Applies dying, or kills outright. |
| `banish` | Removes a creature from the scene, and brings it back. |
| `teleport` | Moves along the caster→target line, grid-snapped and clamped to the scene. `measure: "from-origin"` makes it a destination rather than a delta. |
| `encasement` | Traps a creature in a hazard with its own escape DC. |
| `escape` | Offers an escape attempt against something holding the target. |
| `expire` | Takes a named effect back off before its own timer would — what "the doll shatters" needs. |
| `sustain` | The *Sustain* action an effect rider with `sustain: { step }` grants its holder — one more on the effect's badge, once per round and not in the round it was cast. Granted by the engine, not written by hand. |
| `shorten` | Takes `rounds` off the effect that carries this rider, or ends it with `rounds: "all"` — *Paralyze*'s save at the end of each turn. |
| `climb` | Moves a valued condition by `by` within `[0, max]`; reaching `max` runs `onMax`, reaching 0 runs `onZero` — *Petrify*'s slowed that turns to stone. |
| `decoy` | A carried `strike-received` rider on an effect with images (*Mirror Image*): a failure destroys one; a hit rolls the spell's table for whether it lands on an image. |
| `transfer` | Moves Hit Points from the caster to the creature, no more than it is missing (*Spirit Link*); carried by a linked effect, it reaches the linked creature. |
| `temp-hp` | Temporary Hit Points as an effect holding pf2e's TempHP rule — the higher amount is kept and they end with the effect; the amount may be a share of the damage just dealt (*Vampiric Feast*). |
| `affliction` | An affliction on the creature — an effect whose badge is the stage and whose rules grant the stage's conditions — at the stage the result gives; each stage's damage is applied as it begins, and a save at the end of each of its turns moves the stage until it is cured or its maximum duration passes (*Spider Sting*). |
| `elevation` | Sets or moves a token's elevation, never below the ground (*Levitate*). |
| `fall` | The creature drops up to a distance, safely; landing, it may be kept on the ground for a while (*Earthbind*). |
| `cleanse` | A card of the target's afflictions; the one chosen goes a stage down once per case, and is counteracted at the ranks that allow it (*Cleanse Affliction*). |
| `unobserve` | One creature cannot observe another: its attacks on that creature need a DC 11 flat check first, and that creature's attacks find it off-guard (*Blinding Fury*). |
| `detect-magic` | The magic within range of the caster, whispered to them: whether there is any, from 3rd rank how strong, from 4th where (*Detect Magic*). |
| `cast` | Casts the rider's own spell at its creature — a reaction that is a spell (*Schadenfreude*). |
| `aftermath` | A tally of the creatures a cast reached; once every one that must answer has its result, and nobody died, the backlash lands on them and on the caster (*Massacre*). |
| `aftermath-mark` | One creature's result is in, for its cast's `aftermath`. |
| `spend-charge` | The action an effect with `originAction` gives its caster spends one of the effect's counter; the last ends the effect and takes the action (*Blister*). |
| `dismiss` | The *Dismiss* action an area or an effect that can be dismissed gives its caster (or its holder); using it removes the area or the effect (*Toxic Cloud*, *Animal Form*, *Vapor Form*). |
| `area-damage` | Damage rolled once for the whole cast and saved against once per creature; a part may reach only a named zone of the area (*Falling Stars*), or roll dice of a weapon the caster holds, with its critical specialization on a critical failure (*Weapon Storm*). |
| `pull` | Every creature the cast reached saves, then each is pulled toward the area's centre by its result, nearest first, stopping at other creatures and the centre (*Gravity Well*). |
| `contest` | The caster rolls a statistic — the spell attack, by default — against the target's named DC, and the riders inside are chosen by the caster's result; one marked `toOrigin` lands on the caster (*Telekinetic Maneuver*). |
| `disarm` | The target's held weapon: pf2e's *Effect: Disarm (Success)* on it, or dropped. |
| `rays` | One spell attack at each creature targeted, every one at the penalty the cast chose; a hit deals the spell's own damage, doubled on a critical hit (*Blazing Bolt*); a miss may still deal some of its damage types, and each ray's result may do more to the creature it reached (*Live Wire*); a hit may instead call for a basic save, one degree worse after a critical hit, and destroy an object it hits (*Disintegrate*). |
| `strikes` | Rolls a volley, dealt round-robin across the confirmed targets — more Strikes than creatures is normal. `mapIndex` picks the variant, so a rider can deliberately strike at current MAP. Follows through to damage. |
| `charge` | Spends from a charge pool. Always the **origin's**, never the target's. |
| `toggle` | Flips a roll option on the **target**, unless the rider is `self`. |
| `equip` | Equips an item. Always the origin's, `self` or not. |
| `reaction` | Offers the actor a reaction, as buttons on a card. |
| `prompt` | Whispers the GM. Forced movement and outright death live here: automating half of a rider and being honest about the other half beats guessing which 15 feet. |
| `pick` | Whispers the caster a card of **creatures** — everything within `range` feet matching `affects` — and applies the rider's nested `riders` to the one they click. *"Choose one enemy within 60 feet"* is a target, not a menu, and `choice` cannot express it. |
| `choice` | Whispers the caster a card of buttons and applies the one they pick. Which sense *Tenbu Hōrin* takes is a decision, and it belongs to the caster — who is often not whoever rolled. |
| `readout` | Posts an informational card and touches no sheet. |
| `adjust` | On the action an effect's `originAction` grants: asks what changes now and writes it on the effect's name (*Glamorize*'s Sustain). |
| `age` | On the action an effect's `originAction` grants: asks which of `options` — the natural one switching the effect's `option` roll option off — and renames the effect for it (*Threefold Aspect*'s Sustain). |
| `allfood` | The targeted pile's item the cast's `flag` names — non-magical, within 1 Bulk doubled per rank past 2nd — is allfood for a day, then back if uneaten (*Allfood*). |
| `approximate` | Counts the targeted pile's items whose name holds the words in the cast's `flag`, by quantity, and says it rounded to its largest digit (*Approximate*). |
| `augury` | A DC `dc` flat check rolled for the GMs alone — or the first one again, for a question already asked — and the question whispered to them with good, bad, mixed and nothing, only nothing on a failure; the answer goes to the caster's players (*Augury*). |
| `blink` | *(1.8.0)* The holder teleports to a space it places, up to `distance` feet away; a space farther, occupied or out of sight is aimed again. `line: { formula, damageType }` deals that damage, with no save, to the holder and every creature the line between the two spaces crosses (*Quartz-Coil Rail Transport*). |
| `claim-curse` | The curse the cast's `flag` names, on the target, moves to the caster as it is — its stage fixed, its clock running — for `minutes` or what it has left; then it goes back, unless it ran out (*Claim Curse*). |
| `connections` | The nearest creature magically connected to the target — the caster of a sustained effect on it, others carrying an effect of the same caster's same spell, its familiar or master — less those named in the cast's `exclude` field: its distance and compass direction from the caster, never its name; off this scene, "on a different plane" when its scene's `plane` flag differs, else "beyond this map" (*Web of Influence*). |
| `cooldown` | Since 1.8.0. A **Cooldown**: an effect on the creature naming what it refuses — `refuses` (slugs; default the item the rider rode in on) — for `duration` (`{ value, unit }`) or `rounds` (a formula, rolled and said: *Overdrive*'s "1d4 rounds"). The use pipeline refuses those items' use while it runs (`economy/cooldown.mjs`). |
| `counteract-area` | Rolls a counteract check against each lingering area of the kind `areas` names (`"darkness"`) that the line from the caster to a target crosses, the target's own square included: the area's cast rank, its caster's spell DC. A counteracted area is deleted, its light with it (*Holy Light*). *(1.9.0)* `areas: "light"` counteracts the module's orbs of light instead (`lightOrb` areas): an ambient orb whose glow the line crosses, or one hung on a target, at its spell's rank — a cantrip's, half its caster's level rounded up — ending it on a success (*Chilling Darkness*). `statistic` as for `counteract`. Give it `self: true`, so it rolls once. |
| `cradle` | The held item the cast's `flag` names (2 Bulk or less) floats: off the caster's hands, an effect for the minute with a free action to take it back, and a card for a creature in reach with a free hand to snatch it — Athletics against the spell DC, theirs on a success and the spell over. Ending afloat, it drops (*Cradle Aloft*). |
| `creator` | The targeted remains of a destroyed undead: where its creator is — its `creator` flag, or who summoned it — within 100 feet, by compass on this scene, or by the scenes' `at` flags within `miles` (*Detect Creator*). |
| `detect-poison` | Whispers the caster whether the target holds poison: a creature's own poison-trait actions and attacks, and attacks that deal poison damage; an object's (a loot pile) every poison-trait item in it, since pf2e records no poison put into a thing. From 2nd rank, how many and their names and kinds (*Detect Poison*). |
| `disguise` | The item or effect the cast names — or, from 2nd rank, everything on a creature — registers to *Detect Magic* as hidden or as something lesser, while the caster's effect lasts (until preparations, with a Dismiss). A detector of a higher rank rolls its tradition's skill against the spell DC once, and keeps that result (*Disguise Magic*). |
| `extract` | Counteracts the targeted pile's first poison at the cast's rank; on a success it is gone and the caster's held weapon carries pf2e's *Extract Poison* at that poison's level until the end of their next turn, spent by the next damage it deals or lost on a critically failed attack (*Extract Poison*). |
| `fall-off` | Moves the creature out from the area's centre (`areaTargeting.markCentre`) until it is clear of `feet` (*Shape Stone*). |
| `fates-travels` | The target corpse's route over its last 10 minutes (an hour from 6th rank) — this module logs each token's moves for the last hour — drawn for the caster's players and whispered, with, from 6th rank, the creatures that stood along it and the last damage it took (*Fate's Travels*). |
| `fetch` | The target is moved straight toward the caster, to the last square on the line nobody stands on — forced movement (*Friendfetch*). |
| `fetch-familiar` | The caster's familiar (`system.master`) comes to a free square beside the caster: moved on this scene, or taken off another and set down here (*Familiar's Call*). Give it `self: true`. |
| `fish` | Rolls a d8 and puts that fish in the caster's pack, one use; eaten within the hour, its eater gets pf2e's *Fishing Spot* effect for that fish, for an hour; uneaten, it goes (*Fishing Spot*). |
| `journey` | Whispers the caster the group's pace: pf2e's 8 miles a day per 10 feet of the slowest traveller's Speed, `days` of it each hour, over `hours`. Give it `self: true` (*Umbral Journey*). |
| `jump` | *(1.8.0)* A High Jump or a Long Jump at once, with no Stride first (*Blast Boots*): the jumper picks which, rolls Athletics against pf2e's DC (30 or 15), and lands as a `leap` within what the degree allows — a High Jump 8 feet up and 10 across on a critical success, 5 and 5 on a success; a Long Jump the result rounded down to 5 feet, no farther than its Speed; a Leap on a failure; on a critical failure no jump and prone (High) or a Leap and prone (Long). `highExtra` and `longExtra` add feet to a High Jump's height and a Long Jump's length. A `leap` may take `horizontal` and `vertical` in place of `distance`, capping the two apart. |
| `know-way` | Whispers where north is (up the map, or the scene's `north` flag) and a button for each place the caster stood within the rank's `window` of days — every creature's moves are kept as places, 30 feet apart, named for the nearest map note — saying which way the one clicked lies (*Know the Way*). |
| `leap` | *(1.8.0)* The holder jumps to a square it places, up to `distance` feet away measured in three dimensions, then says how high it lands and whether there is a surface there; a square too far is aimed again. Landed in the air with no surface, it takes `aloft` (riders; by default an effect that drops it, hurting, after its next action or at the end of its turn) — *Explosive Leap*.  *(1.9.0)* `needsSurface` refuses a Leap from the air and a landing with no surface (*Jet*). |
| `liberate` | A target grabbed, immobilized or restrained (`conditions`) is whispered a card: each Escape this module granted it, and pf2e's own against the creature it targets. One click spends its reaction and closes the card (*Liberating Command*). |
| `map` | Uses up a parchment the caster carries and makes a journal entry they own of the scene's picture; from 6th rank, its map notes by name and where the caster stood (*Spontaneous Cartography*). |
| `mark` | Keeps the caster's sigil on the targeted object — a loot pile, which holds no effects — as a flag, for good (*Sigil*). |
| `message` | Whispers what the cast's `flag` holds to the target's players and the GM, cut to `words`; `to` names a cast field holding the recipient's actor name instead (a creature off this scene). `reply` puts a button on the card to answer once, in as many words (*Mindlink*, *Sending*). `toGm: true` asks the GMs alone, and their answer goes back to the caster's players (*Read Omens*). |
| `note` | *(1.8.0)* Posts `text` (a lang key, given `{ actor, name }`) with the rider's other notes: a limit pf2e cannot enforce, said when it matters — on an effect's `turn-start`, *Electromuscular Stimulator*'s "the extra action each round only to Stride or Strike". |
| `pathway` | The caster, on or beside a fire or tree on the board (a Region, Tile or Drawing named with `feature`), is whispered every other one in reach — on this scene by feet and compass, on another by the miles between the scenes' `at` flags — and steps out at the one they click, or back where they went in. `miles` gives the reach by rank (`"planet"`: any scene on the same `plane`); an extradimensional item carried fails it (*Fire's Pathway*, *Nature's Pathway*). |
| `pocket` | A room off the map, `feet` across (*Liminal Doorway*): a Scene of its own and a doorway Region beside the caster, joined both ways by Foundry's *Teleport Token*, lasting the rider's `duration`. When the door goes, or one creature too many steps in, the room collapses: one creature at random back beside the door each round, the room deleted once empty. Give it `self: true`. `capacity` sets its hold, counted by size with `weighted` (a Large two, a Huge four, a Gargantuan eight); `collapse: "all"` sets everyone down by the door after `delay` rounds (`"1d4"`) instead of one a round; `detach: true` posts a card whose Athletics check, a critical success against the spell's DC, starts the collapse; `door` names the square (*Rope Trick*). |
| `recall` | Whispers the caster a card of `count` Recall Knowledge checks at no action: a skill to pick (the Recall Knowledge skills and every Lore) and a button that rolls it secretly. Those checks drop every roll note that answers a Recall Knowledge (*Hypercognition*). |
| `recover-persistent` | *(1.8.0)* A flat check at `dc` for each persistent damage of `damageType` on the target, ended on a success (*Cauterizing Torch*'s assisted DC 10 for bleed); `limit` rolls for that many only (*Searing Restoration*'s "a single source"). |
| `repair` | *(1.8.0)* A Repair that happens at once: Crafting against the standard DC of the thing's level; 5 + 5 per rank restored on a success, 10 + 10 per rank on a critical success, 2d6 less Hardness lost on a critical failure. `itemAt`: the path on the user to the repaired item's id; `dependent: true` repairs the user's construct when that is not a physical item — *Haphazard Repair*. |
| `reshape` | Renames the caster's item named in the cast's `item` field after its `shape`, its price untouched (*Shape Wood*). |
| `restyle` | The worn item the cast's `item` field names — on the caster or a creature the cast reached — gets the cast's `look` written into its description; nothing else on it changes (*Restyle*). |
| `secret-page` | Changes the journal page the cast's `page` names to show its `text` — a known spell's description when `text` names one of low enough rank — keeping the old text, and posts a button that swaps the two for whoever gives the cast's `password` (*Secret Page*). |
| `send-off` | On the caster's action: asks a direction, stops the area following them, sets it `feet` that way, and ends it a round later (*Instant Parade*). |
| `share-lore` | *(1.9.0)* The Lores a cast's `castChoice` fields chose (`fields`, their keys) trained on the target while an effect lasts — `durations: { <from rank>: { value, unit } }` — and put back as they were when it goes (*Share Lore*). |
| `sort-items` | Sorts the target's items by kind and look, or by name, as the cast's `flag` chose: the first `limit`, more at a rank (`limitAtRank`) (*Quick Sort*). |
| `spend-badge` | Carried by an effect with a counter: one off it, the last one ends it; with `group`, only for a Strike with a weapon of that group (*Magic Stone*'s sling). |
| `stash` | The container the cast's `flag` names, with what is in it (`bulk` or less), goes to a hidden loot actor, the Ethereal; the caster's effect lasts until preparations with a Dismiss that brings it back to their pack — ended any other way, it stays there, lost (*Secret Chest*). |
| `swap` | The caster and the target trade places, blinking. It fails, saying why, beyond `range` feet, or when either footprint would overlap a third creature or leave the scene; a planar tether on either holds both (*King's Castle*). |
| `tell-spellcasting` | *(1.8.0)* Whispers the origin's owners the target's spellcasting entries — kind, tradition, highest rank of spell — or that it has none; who learns it is the rider's predicate (*Krasovnatype*, *Moritype*). |
| `throw-view` | After a placement that marks its square: the caster's held item of light Bulk or less lands there as a loot token that sees as the caster does, and the caster gets an effect sharing its senses, with the switch and a Dismiss (*Shift Perspective*). |
| `victuals` | The food or drink the cast's `flag` names on the target — a loot pile, or the caster's own pack — or all its food: each poison in a pile is counteracted at the cast's rank against its level's DC, gone on a success; the food is renamed a fine version of itself, and back after an hour if it is still there. The card states how much the rank takes (*Enhance Victuals*). `cleanse: "<flag>"` removes the pile's poisons outright on the cast's yes, and `lasting` keeps the food fine (*Cleanse Cuisine*). |

**The DC is not always the Saint's.** A `save` rider's `dc` accepts `"cosmo"` (the Saint's), `"reiatsu"`
(the Soulbound's), `"class"` (whichever class the origin actually has), or a flat number. `"cosmo"` predates the second class and is the
spelling the shipped Saint content already uses — mostly on class-feature actions and sky effects rather
than on the Techniques themselves, only two of which carry a `dc` at all. `"class"` is what a rider on a
shared item wants.

**A rider is not only a thing done to a target.** `equip` and `charge` always act on the origin; `heal`,
`toggle` and `strikes` do when the rider is `self`; and four (`prompt`, `choice`, `pick`, `readout`) produce chat
output without touching a sheet at all.

### Areas

A `turn-start` or `turn-end` rider can carry an `area`, and then it fans out from the Saint's own token
instead of landing on one creature. Pisces' rose garden is a 10-foot emanation that catches up to four
enemies; it reuses the same containment and alliance filtering as cast-time area targeting, so "enemies
within 10 feet" means the same thing in both places.

### Asking about the target

Predicates can use the system's own `target:*` options, plus a `rider:*` vocabulary generated by this
module for the questions an escalating rider needs to ask:

| Option | True when |
| :-- | :-- |
| `rider:target:condition:<slug>` | The target has that condition |
| `rider:target:condition:<slug>:<n>` / `:<n>+` | …at exactly, or at least, that value |
| `rider:target:effect:<slug>` | The target carries that effect |
| `rider:target:effect:<slug>:<n>` / `:<n>+` | …with a counter badge at exactly, or at least, that |
| `rider:target:hp-zero`, `rider:target:hp-half-or-less` | Health, after the damage landed |
| `rider:damage:type:<type>` | The damage that fired this rider included that type |

Every predicate is tested against a snapshot taken **before** anything is applied. That is what makes an
escalation ladder advance exactly one step: Virgo's four sense-loss riders each require the step before it,
and only one of them can match a given hit. `npm run test:riders` drives those ladders against the shipped
content, so an edit that breaks the ordering fails the build.

Rerolls are handled: changing the degree of success removes the riders applied for the old one and applies
the new set, and only ever removes what this module created — including winding a counter badge back down.

This needs a **GM online**, because a player cannot write to a monster's sheet. If none is, the caster is
told what would have been applied. Turn the whole thing off with **Apply riders automatically**, a setting of Isaac's PF2e Automation.

### With pf2e-toolbelt

Both halves pair with [`pf2e-toolbelt`](https://github.com/reonZ/pf2e-toolbelt)'s **Target Helper**, which
is listed as a recommended module. Targets selected here arrive on the chat card as its per-target rows, so
each one rolls its own save from the card — and each of those rolls is what the riders key off. The Region
is flagged `pf2e-toolbelt.targetHelper.skip` on the way past, so the toolbelt's own template popup does not
ask the same question a second time.

## Development

```bash
npm install
npm run build      # content/**.json -> LevelDB packs in packs/
npm run validate   # traits, rule-element keys, and the guide's invariants
npm test           # validate + build + round-trip check
```

`content/**.json` is the source of truth — one document per file, readable and diffable. `packs/` holds the
built LevelDB and is gitignored.

### Running the working tree in Foundry

The repo root is already the module layout, so Foundry can serve it directly and a change is live on the
next reload rather than on the next release. With Foundry closed:

```bash
npm run build
npm run link:foundry -- --force
```

That links the repo into your Foundry `Data/modules/` — a junction on Windows, which needs neither an
elevated shell nor Developer Mode. It finds the data directory itself; override with `FOUNDRY_DATA` or
`-- --data <dir>`. `--force` is only needed the first time, to replace an installed copy of the module.

What each kind of change then costs:

| Changed | To see it |
|---|---|
| `scripts/**`, `styles/**`, `templates/**` | **F5** in the world (`Ctrl+Shift+R` if a file looks stale) |
| `content/**.json` | Return to Setup, rebuild, relaunch the world |
| `module.json` | Restart the Foundry server |

`npm run watch` rebuilds the packs on every save under `content/`, which turns the middle row into just
"return to Setup, relaunch". It has to be that way round: Foundry holds a LOCK on each pack of the active
world and the build deletes `packs/` before recompiling, so a rebuild fails while a world is open. Going
back to Setup releases the locks without quitting.

Two things about that loop that are easy to lose an evening to:

- **Rebuilding updates the compendium, not the actors.** An item already dragged onto a sheet is an
  independent copy. Re-drag it to pick up the change.
- **`module.json` carries `"version": "99.0.0"` on purpose.** A linked repo whose version is below the
  latest release makes Foundry offer an update, and taking it would write the release *through the link,
  over your working tree*. The release workflow pins the real version from the git tag, so the committed
  value never reaches anyone.

A few things the build does that are worth knowing about:

- **IDs are derived, not random.** Each document's ID is a hash of its pack and slug, so rebuilding unchanged
  content produces an identical pack and existing worlds keep their links.
- **UUIDs are authored by name and resolved to IDs at build time.** The pf2e system does not resolve
  `Compendium.<pack>.Item.<Name>` at runtime — its own build does the same conversion. An unresolvable
  reference fails the build rather than shipping a grant that silently does nothing.
- **`npm run validate` checks traits and rule-element keys** against a snapshot of pf2e 8.3.0
  (`build/lib/pf2e-traits.json`), which catches typos that would otherwise only show up as a rule quietly not
  firing. It also enforces the class guide's invariants: every Technique's base rank matches its slot, every
  damaging Technique carries its Ascendant and Zenith heightening dice, and the removal/death Techniques
  carry `incapacitation`.
- **`npm run check:roundtrip`** reads the built LevelDB back and compares it to the source, so a lossy write
  fails CI instead of shipping.

To author in Foundry's UI instead and pull changes back:

```bash
npm run extract -- --overwrite
```

## Automation backlog

Built from **class guide v4**. Almost everything is automated; what follows is every remaining gap, grouped
by *why* it resists automation, because the workaround for each group is likely to be the same. Treat these
as objectives.

### 1. Cross-actor effects — solved, except where it should not be

**This was the largest group, and it is now automated.** A rule element still cannot reach another actor's
sheet — that has not changed and will not. What changed is that the rider no longer comes from a rule
element: `scripts/riders/` watches saves, Strikes, damage and turn boundaries, works out what each event
earns, and has a GM apply it to the right creature.

| Where | Now |
| :-- | :-- |
| Every damaging Technique | 26 Techniques carry riders keyed to the degree of success |
| Taurus — boon and *Great Horn* | Prone is applied; the push is whispered |
| Virgo — Six Paths (Ascendant) | A Will save per unarmed hit, and one sense lost per failure, in order |
| Scorpio — needles | Needles land on any attack; enfeebled at 5, blinded at 10, stunned 2 at 14 |
| Scorpio — Ascendant | 1d6 persistent bleed per needle, capped at 10; the death save fires at 8 |
| Aquarius — Ascendant | Cold damage forces a Fortitude save, stacking slowed, petrified at slowed 4 |
| Pisces — passive and aura | The roses answer melee hits; the garden ticks at the end of your turn |
| Capricorn — *The Sharpest Sword* | A critical hit asks you which limb, sense or natural attack is severed |
| Cancer — Ascendant | Reducing a creature to 0 HP is detected and whispered |

What is still manual is manual on purpose:

| Where | Why |
| :-- | :-- |
| Forced movement — pushed, dragged, launched, teleported | *Which* 15 feet depends on walls, allies and facing. Whispered to the GM rather than guessed |
| Outright death — Antares, *Royal Funeral*, Cancer's Ascendant | A campaign decision, not a condition. The module tells you the moment has arrived and stops there |
| Virgo — Zenith, Cancer — Zenith, Aquarius — Zenith | These are activities you choose to use, not riders on something else. They belong in §2 |

The design behind it, and what it deliberately does not do, is in
[`docs/trigger-system.md`](docs/trigger-system.md).

Three caveats worth knowing before trusting it:

- **A GM must be online.** A player cannot write to a monster's sheet. With no GM, the caster is told what
  would have been applied instead of it silently not happening.
- **Area riders need the origin's scene to be the one the GM is viewing.** Pisces' garden is resolved on
  the GM's client against the canvas; if they are looking at another scene, the tick is skipped with a
  console warning rather than resolved against the wrong map.
- **Reach is invisible to the roses.** Pisces' passive says "unarmed or non-reach melee attack"; the rider
  fires on any melee hit. Reach is not in the attack message.

### 2. Action economy — solved, except the one thing pf2e does not model

| Where | Now |
| :-- | :-- |
| Gemini — boon, Taurus — Zenith | The free cast is spent from the boon's own `system.frequency`, which pf2e recharges each round |
| Cloth Attunement, *Attuned Casting* | Same mechanism, once per day |
| Gemini — Zenith | A duplicate token appears adjacent at the start of your turn and is swept at the start of the next; it has no Focus Points and cannot cast |
| Libra — *The Twelve Arms* | Each ally is whispered a card of the six Arms; picking one puts that matched pair in their hands with the Saint's proficiency, the Saint's Arms Advance and the Arm's Art, and takes it back when the rounds run out |
| Libra — the Arms | Twelve weapons, six matched pairs, summoned as a pair by a free action that reads the sky — one Arm normally, one weapon from each of two under *The Balance*, all six on a Zenith |
| Virgo, Cancer, Aquarius, Libra — Zenith activities | Real activities with a frequency, an area they aim, and riders on the result |

**Leo — Zenith stays a reminder, and always will.** pf2e models no action economy at all: there is no
per-turn pool anywhere in the system, `system.actions.value` is the cost glyph rather than a budget, and
`quickened` is a condition with a note. The second extra action is not under-automated — *the first one is
not tracked either, nor the base three*. A tracker built from chat messages was considered and rejected: it
would miss every Stride, reaction and Interact, and a tracker that is wrong half the time is worse than
none, because people believe it. What ships instead is a turn-start whisper, because the real gap is
remembering rather than counting. This has moved to §6.

### 3. IWR bypass — solved

The backlog said this needed a hook that recomputes IWR. It did not: `DamageAlteration` has no property for
it, but the damage **roll** does. `roll.options.bypass` carries `resistance.ignore`, `immunity.ignore` and
`immunity.downgrade`, and `applyIWR` reads it on every application. Merging into pf2e's own channel keeps
weaknesses, redirects and the chat breakdown working.

| Where | Now |
| :-- | :-- |
| Seventh Sense | Ignores resistance and all material immunities on unarmed Strikes |
| Capricorn boon, Capricorn Techniques | Ignores resistance, physical immunity and Hardness |
| Aquarius — Ascendant | Cold ignores cold resistance; cold immunity becomes resistance 10 |
| *Atomic Dissolution* | Resistance treated as 5 lower, and an object's Hardness ignored |

Two things `bypass` cannot express, handled by shadowing the target for the length of one application:

- **Hardness**, which `applyDamage` reads straight off the actor.
- **Partial reduction.** `IgnoredResistance` has a `max` whose doc comment promises "ignore up to a
  maximum", but `applyIWR` only reads it as a display value — an ignored resistance is dropped whole. So
  *Atomic Dissolution*'s "5 lower" lowers the target's resistances instead, and `npm run test:riders`
  pins the distinction, because the two look identical in the JSON.

**Capricorn's "force effects as Hardness 0" stays manual.** *Wall of force* and *forcecage* are not
damageable entities in Foundry — walls have no hit points and no actor, so there is nothing whose Hardness
could be set. Representing a force effect as a hazard actor works and needs no code at all, since the
bypass above then applies to it unchanged; that is written into the Cloth as how to run it. This has moved
to §6.

### 4. Things that must see the die — solved

| Where | Now |
| :-- | :-- |
| Libra — *The Balance* | A natural 1 is rewritten to a 10 after the roll, the degree of success recomputed, and the hourly allowance spent |
| Virgo — Om | The first damage roll that benefits spends the stacks; anything unspent lapses at the end of your turn |
| Per-hour frequencies | Recharged off Foundry's core `updateWorldTime` hook |
| Per-Zenith-day frequencies | Recharged when the sky tracker turns the day over |

**No calendar module is required.** `updateWorldTime` is a core Foundry hook that fires whenever world time
moves, whoever moved it, and pf2e ships its own **World Clock** — so advancing an hour works out of the box.
[Seasons & Stars](https://foundryvtt.com/packages/seasons-and-stars) is a much nicer way to advance time and
worth having, but it is a convenience, never a dependency.

*The Balance* is the one place this module re-implements a piece of pf2e rather than calling it:
`DegreeOfSuccess` is not exposed to modules, so the band comparison lives in `scripts/lib/degree.mjs`,
pinned by a table of cases in `npm run test:riders`. If a check has no DC the rewrite is skipped, because
without one there is no degree to get wrong.

### 5. Non-damage heightening — solved

`system.heightening` carries damage and area and nothing else, and no `ItemAlteration` reaches a spell's
range or a target count, because pf2e models neither. All four rows are therefore expressed in this
module's own targeting rule, which grows two ways because the Techniques are written two ways:

```jsonc
"areaTargeting": {
    "maxTargets": 3, "range": 30, "areas": 1, "length": 15,
    "heightening": {
        "range": 10,                                   // per heightening step
        "at": { "12": { "maxTargets": 1 } }             // at a named character level
    }
}
```

"The range increases by 10 feet" is per step; "at 12th and 16th level, you may target one additional
creature" is every *four* levels and cannot be a step increment at all. Both are checked by
`npm run validate`, and the arithmetic is driven by the shipped content in `npm run test:riders`.

| Row | Now |
| :-- | :-- |
| Extra targets | The cap the review dialog enforces grows with level |
| Longer range | Enforced during placement, with a GM override and a world setting to turn it off |
| Additional pillars | *Lightning Crown* places three areas in sequence, and more from 10th |
| Wall length | *Crystal Wall* raises real Foundry walls at the heightened length |

***Lightning Crown* is no longer excluded.** It was left out of area targeting because one Region cannot be
three areas; `canvas.regions.placeRegions` aims a list of them in turn, so it can.

***Crystal Wall* is a real barrier.** Foundry `Wall` segments block movement and sight, and a hazard actor
at the midpoint carries the AC, Hardness and Hit Points, so attacking it is ordinary pf2e — and Capricorn's
Hardness bypass works on it with no extra code. Both are torn down together when it drops to 0 HP.

A Technique with no area can still say something: *Another Dimension* is one creature and two from 12th
level, so its count and range are checked against the targets you picked rather than making you aim an
emanation at your own feet.

### 6. Deliberately not automated

Not gaps — these are judgement calls that should stay with the table.

- **The Gold Cloth cracking** at 0 HP and its 24-hour repair
- **Pandora Box** couriering an object across a plane
- **Gemini's two identities**, and what *true seeing* reveals
- **Cancer's** speaking with spirits; **Sagittarius'** naming a target he cannot see
- **Constellation of One**, which is a legacy feat about the campaign ending
- **Leo's extra actions.** pf2e models no action economy, so there is no pool to add to. A turn-start
  whisper says how many extra actions you have; counting them is the table's job, as it is for every other
  character in the system
- **Force effects as Hardness 0.** Foundry has no damageable force effect to apply it to. Place a hazard
  actor for the *wall of force* and Capricorn's Hardness bypass will work on it with no further help
- **Libra's second Shield Block each round, and blocking for somebody else.** Same argument as Leo's extra
  actions: pf2e models no reaction budget, for *The Twin Bulwark* or for any Bastion feat
- **How many Strikes you actually make.** *Pleiades Nova* is five and seven at 18th; the card says so and
  the target cap enforces it, but nothing counts the rolls. pf2e tracks this for no activity — Flurry of
  Blows and Double Slice are the same — and a counter built from chat messages would miss every Strike made
  from the sheet, which is worse than no counter at all

## Compromises already made

- **Techniques have no rank in v4**, but pf2e spells must. Each is a focus spell whose base rank is half its
  gain level rounded up (1, 3, 6, 8). Exact for the 1st and 3rd slots, and all four converge correctly at
  20th; the **2nd and 4th run one heightening step ahead** between odd levels, because pf2e anchors focus
  rank to odd levels while the guide anchors to the gain level.
- **Double Excalibur** scales from a base of zero in the guide, and a pf2e spell needs a base formula to
  scale from — so its base is `1d1`, a flat 1 point, constant at every level and sky state.
- **Om's save penalty** is applied as an equal bonus to your Technique DC. Same number, and the DC is the
  side Foundry actually rolls.

## Credits

The Saint is homebrew by Isaac. Icons are existing Foundry VTT and PF2e system art. Licensed MIT.
