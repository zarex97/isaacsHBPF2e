# The Ledger against the removals

*The four homebrew classes, on Band v5. The Ledger runs are 2,000 days a fight (`<class>-ledger.md`); the removals and pairs are 600
(`<class>-removal.md`, `<class>-pairs.md`). Where the two disagree, the removal is right: it is what the class actually loses.*

The Ledger estimates what each feature earned, through the exchange rates. A removal measures what the class loses without the
feature. A feature appears in both only when the Ledger credits it under its own name: between a quarter and a half of each class's removals.

## How well they agree

The agreement is Spearman's rank correlation over the removals that have a feature of their own in the Ledger: 1 is the same order,
0 is no relation.

| Class | Subclass | Removals compared | Agreement |
| --- | --- | ---: | ---: |
| Assimilator | Purple (typical) | 6 of 24 | 0.83 |
| Saint | Libra | 4 of 5 | 0.80 |
| Saint | Aries (typical) | 9 of 19 | 0.58 |
| Soulbound | Zangetsu (typical) | 9 of 21 | 0.33 |
| Stargazer | Broken Thread (typical) | 15 of 30 | 0.28 |
| Soulbound | Antithesis | 3 of 3 | 0.00 |

Leo (2 of 6) and Red (1 of 4) have too few to compare.

*Measured before Perfect Organism was brought down to Depth 2 and Corrosive Bite was added (#241): the Assimilator's figures on this page are the old ones. Its current ones are in `assimilator.md`, `assimilator-ledger.md` and `assimilator-removal.md`.*

The Ledger is good at ranking features that act directly, such as a gem's damage or a Technique's area. It is poor where a
feature's work is done through another one, and those are the classes where it agrees least.

## The five widest misses

| Build | Feature | Ledger net | Removal loss | Apart |
| --- | --- | ---: | ---: | ---: |
| Antithesis | any release | 0.3 | 12.1 ±0.3 | −11.9 |
| Zangetsu | any release | 0.5 | 5.3 ±0.3 | −4.9 |
| Libra | its Arms | 1.7 | 5.5 ±0.3 | −3.9 |
| Aries | a favourable Sky | 1.6 | 5.0 ±0.2 | −3.5 |
| Aries | Star Guard | 5.3 | 2.0 ±0.1 | +3.4 |

1. **Antithesis' release.** The Ledger nets each Strike against the Build's own plain Strike, and with the release on, that plain
   Strike is the released bow. The bigger die raises the baseline as much as the Strike, so the release never shows. The reaction it
   unlocks is credited to Antithesis itself (5.7 at level 10). This is a blind spot of the Ledger, filed as
   zarex97/isaacs-pf2e-automation#382.
2. **Zangetsu's release**, the same way. At level 10, Zangetsu (released) earns 8.7 Hit Points a round against basics of 5.6, the
   same Strike, and nets 0.0.
3. **Libra's Arms**, the same way: each Arm's Strike is measured against the best plain Strike, which is itself an Arm.
4. **Aries' favourable Sky** does its work through other features. Star Guard exists only on a favourable day, and the Techniques
   are heightened by it. The Ledger credits those features, not the Sky. The pairs agree: Sky with Star Guard overlaps by +2.0, and
   Sky with the Techniques by +1.9.
5. **Star Guard** is the mirror of the Sky. The Ledger credits the whole of the damage it keeps off. Without it, the reaction goes to
   Not by the Same Attack (+1.2 in the removal's *Instead* column), so the class loses only 2.0. A reaction has no basic to net
   against, so its replacement isn't subtracted.

One more is a matter of definition: the Stargazer's **cantrips** net 0.0 against a loss of 2.9, because the Ledger counts cantrips
among the basics it nets everything against.

## The overlaps, split

Every overlap larger than its margin, from the pairs runs. Each is split three ways:

- **bonuses that don't stack**, from the Ledger, converted at Band v5's damage rate;
- **competition**, from one spare action a turn that only one of the two may use, with and without the other. Competition applies
  only to pairs that spend the same thing;
- **synergy**: what is left. A minus means the two do the same job, so each is worth less with the other there.

| Build | Pair | Overlap | Don't stack | Competition | Synergy |
| --- | --- | ---: | ---: | ---: | ---: |
| Purple | every gem + every metal | −2.6 ±0.4 | −0.4 | none: separate Mass, not reassigned | −2.2 |
| Purple | every gem + Depth feats | +2.4 ±0.3 | 0 | none: a passive | +2.4 |
| Purple | every gem + Mass feats | +1.7 ±0.3 | 0 | none: a passive | +1.7 |
| Purple | every gem + Instinct clauses | +1.6 ±0.3 | 0 | none: a passive | +1.6 |
| Purple | Depth feats + every metal | +1.4 ±0.3 | 0 | none: a passive | +1.4 |
| Purple | Depth feats + Mass feats | +1.3 ±0.3 | 0 | none: passives | +1.3 |
| Purple | Mass feats + Instinct clauses | +1.1 ±0.3 | 0 | none: passives | +1.1 |
| Purple | Depth feats + Instinct clauses | +0.6 ±0.3 | 0 | none: passives | +0.6 |
| Aries | a favourable Sky + Star Guard | +2.0 ±0.3 | 0 | none: a passive | +2.0 |
| Aries | a favourable Sky + every Technique | +1.9 ±0.5 | 0 | none: a passive | +1.9 |
| Aries | every Technique + Rise | +0.7 ±0.4 | 0 | none: actions and a reaction | +0.7 |
| Aries | every Technique + Saint's Vow | −0.7 ±0.4 | 0 | none: actions and a reaction | −0.7 |
| Zangetsu | any release + every Kidō and Sōkotsu | +2.2 ±0.5 | 0 | −0.4 ±0.5, measured | +2.2 |
| Zangetsu | Reiatsu Barrier + Rising Pressure | +0.9 ±0.3 | 0 | none: a reaction and a passive | +0.9 |
| Zangetsu | every Kidō and Sōkotsu + Flash Step | +0.8 ±0.5 | 0 | −0.4 ±0.5, measured | +0.8 |
| Zangetsu | any release + Rising Pressure | +0.7 ±0.4 | 0 | none: a passive | +0.7 |
| Zangetsu | Reiatsu Barrier + Flash Step | +0.7 ±0.5 | 0 | none: a reaction and an action | +0.7 |
| Zangetsu | every Kidō and Sōkotsu + Rising Pressure | +0.6 ±0.3 | 0 | none: a passive | +0.6 |
| Broken Thread | every Augury + Fortune's Thread | −1.7 ±0.5 | 0 | +0.3 ±0.4, measured | −1.7 |
| Broken Thread | every Augury + both cantrips | −1.2 ±0.5 | 0 | +0.1 ±0.5, measured | −1.2 |
| Broken Thread | Fortune's Thread + both cantrips | −0.7 ±0.5 | 0 | −0.2 ±0.5, measured | −0.7 |
| Broken Thread | Fortune's Thread + Two Warnings | +1.0 ±0.5 | 0 | none: Two Warnings is a second reaction a round, which only the Thread uses | +1.0 |

**No pair competes measurably.** Competition was measured where the two spend the same thing (actions): a spare action a turn for
the Soulbound's Kidō and Sōkotsu (`soulbound-competition.md`), and two for the Stargazer's cantrips, which cost two
(`stargazer-competition.md`). The spare adds the same with the other feature there or gone, within the margin. A spare for the
Stargazer's Auguries gave +0.3 ±0.4, though a spare Augury also spends a Focus Point, which muddies it. A spare for the Saint's
Techniques couldn't be measured: they cost two actions and a Focus Point, and the run gave only one action, so it isn't reported. The
Techniques' partners, Rise and Saint's Vow, are reactions in any case. The other pairs share nothing a turn: one of the two is passive,
or they spend a reaction and actions.

**Bonuses that don't stack are small.** The only measurable case is gems and metals: Lead, Iron and Platinum lose 0.9 to 3.1 Hit Points
a round under Amethyst, Hematite and Quartz from level 10, about 0.4 VORP over the five levels. The Assimilator's removal of a family
takes its Substrates away after the Mass is paid, so the other family doesn't get the freed Mass, and the two don't compete for it here.

**So the overlaps are synergy.** The positive ones are features that make each other better, or that need each other:

- Star Guard exists only on a favourable Sky.
- Two Warnings is a second reaction that only the Thread uses.
- Depth, Mass and the Instinct clause each multiply the gems.
- The release arms the blade that Sōkotsu Strikes with.

The negative ones, the Stargazer's three and the gems with the metals, are features that do the same job: each wins some fights the
other would have won anyway.
