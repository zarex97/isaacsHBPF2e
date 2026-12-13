# Each class brings a Simulator spec and plugin; the engine is the automation's

The Simulator measures every homebrew class, each Subclass and, later, each feat choice against the Band
Paizo's own classes reach. Its engine lives in `isaacs-pf2e-automation` (its ADR 0011). This repo holds, for
each class, a spec — the items it uses, its default line, each slot's alternatives and its action policy — and
a plugin for the mechanics no Paizo class has: the release ladder, Mass and Substrates, a Cloth's abilities,
the Sky's Ascendant. Numbers are read out of `content/`, never copied into the spec, so a changed die reaches
the Simulator without anyone remembering to tell it.

Each class follows the automation's ADR 0012: its Catalogue names every class feat and feature as modelled, Inert or
Unmodelled; feats whose rule elements fit a common pattern are compiled by the engine, and the rest are written in
the class's plugin.
