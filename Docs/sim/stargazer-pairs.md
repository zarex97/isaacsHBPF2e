# The Stargazer — what it loses, two at a time

Each row is the same Build with one thing taken away, played over the same 600 days a cell, and the VORP it loses, averaged over
6 fights at levels 1, 5, 10, 15, 20. The margin holds the true value nineteen times in twenty. A loss under 0.5, or under its own
margin, is too small to measure: not zero, unknown. A minus sign is a gain: the Build does better without it. "—" is a level the Build
has nothing to lose at. The last column is what took its place, in Hit Points of credit a round.

## broken-thread: 14.5 whole

| Without | Loses | Margin | Level 1 | Level 5 | Level 10 | Level 15 | Level 20 | Instead |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| every Augury + Fortune's Thread | **10.9** | ±0.3 | 2.5 | 4.2 | 17.4 | 13.3 | 17.0 | Telekinetic Projectile +3.3, Unmake the Moment +1.6, Daze +1.6 |
| every Augury + both cantrips | **9.5** | ±0.3 | 7.9 | 8.1 | 12.6 | 9.5 | 9.4 | Prophecy's Weight +1.7, healing potion +1.6, Omen of Blades +1.2 |
| every Augury + Portent | **8.4** | ±0.3 | 4.6 | 5.4 | 12.0 | 10.3 | 9.8 | Telekinetic Projectile +1.6, Omen of Blades +1.2, Unmake the Moment +1.2 |
| Fortune's Thread + both cantrips | **7.4** | ±0.3 | 5.0 | 7.3 | 9.5 | 6.0 | 9.4 | healing potion +1.5, Unmake the Moment +0.9, temporary Hit Points +0.7 |
| every Augury + two-warnings (10) | **6.9** | ±0.3 | 1.7 | 1.6 | 12.2 | 8.8 | 10.2 | Telekinetic Projectile +1.7, Prophecy's Weight +1.4, Unmake the Moment +0.8 |
| Fortune's Thread + Portent | **6.8** | ±0.3 | 4.0 | 6.0 | 8.3 | 7.4 | 8.5 | Unmake the Moment +1.4, Telekinetic Projectile +0.8, The Last Thing You See +0.7 |
| Portent + both cantrips | **6.1** | ±0.3 | 7.8 | 8.6 | 6.3 | 5.1 | 2.7 | healing potion +1.1, Unmake the Moment +0.8, temporary Hit Points +0.2 |
| Portent + two-warnings (10) | **4.0** | ±0.3 | 2.9 | 3.5 | 5.2 | 4.2 | 4.1 | Unmake the Moment +0.7, Shell of Hours +0.6, temporary Hit Points +0.1 |
| Fortune's Thread + two-warnings (10) | **3.9** | ±0.3 | 1.0 | 2.4 | 5.2 | 3.5 | 7.5 | Telekinetic Projectile +0.9, Prophecy's Weight +0.7, Unmake the Moment +0.7 |
| both cantrips + two-warnings (10) | **3.8** | ±0.3 | 4.3 | 5.0 | 4.7 | 2.5 | 2.6 | healing potion +0.9, Unmake the Moment +0.3, temporary Hit Points +0.3 |

A single level's figure has a margin near ±0.7.

_Reference party: fighter, redemption champion (who Treats Wounds between fights) and battle magic wizard, each a whole Build (`--party full`). Roster: real creatures from Monster Core and the Bestiaries (`--roster bestiary`). Targeting: focus and protection by Priority (`--targeting priority`). Gear: runes, potions and the rest a character of that level is expected to own (`--gear standard`). Between fights: treated until healed, an hour at most (`--rest healed`)._

_Roster coverage: 72% of the abilities in these encounters' creatures are played (senses and utility spells left out); the most common left out: spell: Clear Mind (50), Camouflage (47), Reawaken! (41), Risen Commander (41), Siphon Life (41), Information Network (41)._

## Overlaps

The overlap of a pair is the two single losses added, less the loss with both gone, the single losses from `stargazer-removal.md`. A plus means each is worth more with the other; a minus, that they cover for each other. The margin is the three margins combined; a pair inside it is "within margin".

### broken-thread

| Pair | Apart | Together | Overlap | Margin | |
| --- | ---: | ---: | ---: | ---: | --- |
| every Augury + Fortune's Thread | 9.2 | 10.9 | −1.7 | ±0.5 |  |
| every Augury + both cantrips | 8.3 | 9.5 | −1.2 | ±0.5 |  |
| every Augury + Portent | 8.3 | 8.4 | −0.1 | ±0.5 | within margin |
| Fortune's Thread + both cantrips | 6.7 | 7.4 | −0.7 | ±0.5 |  |
| every Augury + two-warnings (10) | 6.5 | 6.9 | −0.4 | ±0.5 | within margin |
| Fortune's Thread + Portent | 6.7 | 6.8 | −0.1 | ±0.5 | within margin |
| Portent + both cantrips | 5.8 | 6.1 | −0.3 | ±0.4 | within margin |
| Portent + two-warnings (10) | 4.0 | 4.0 | +0.0 | ±0.4 | within margin |
| Fortune's Thread + two-warnings (10) | 4.9 | 3.9 | +1.0 | ±0.5 |  |
| both cantrips + two-warnings (10) | 4.0 | 3.8 | +0.2 | ±0.4 | within margin |

