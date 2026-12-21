import { Engine, feedCheck } from "./engine.mjs";

/**
 * The Assimilator's test rig: build one character, bind Substrates, and read each clause off the sheet.
 *
 * Every check names the clause it proves, so a run is the tracker's evidence and a regression suite at once —
 * the Phase 3 drives were hand-typed and left nothing behind that could be run again. Checks are data: a
 * build (level, Substrates, choices), a reading, and the value the guide or the lexicon says it must be.
 *
 *   await game.modules.get("isaacs-hb-pf2e").api.assimilator.rig.run();            // everything
 *   await game.modules.get("isaacs-hb-pf2e").api.assimilator.rig.run({ only: /^SA-/ });
 *
 * The rig drives the engine directly (`bind`), not Feed: Feed's own rules are the class tracker's and are
 * checked there. It makes and deletes its own actors and tokens and touches nothing else.
 */

const NAME = "ZZ Rig — Assimilator";
const TARGET = "ZZ Rig — Target";
const BYSTANDER = "ZZ Rig — Bystander";

/**
 * A pause that a hidden tab cannot stretch. Chrome's intensive throttling holds a page's *chained* timers — a
 * timer set from a timer, five deep — to one wake-up a minute once the tab has been hidden five minutes, so a
 * polling loop of forty 250 ms waits took forty minutes and read as a hang (#100). Dedicated workers are exempt;
 * their timers keep time, and the page is woken by the worker's message rather than by a timer of its own.
 */
const clock = (() => {
    try {
        const source = "onmessage = (e) => setTimeout(() => postMessage(e.data.id), e.data.ms);";
        const worker = new Worker(URL.createObjectURL(new Blob([source], { type: "text/javascript" })));
        const pending = new Map();
        let next = 0;
        worker.onmessage = (e) => { pending.get(e.data)?.(); pending.delete(e.data); };
        return (ms) => new Promise((resolve) => { const id = next++; pending.set(id, resolve); worker.postMessage({ id, ms }); });
    } catch {
        return null;
    }
})();
const wait = (ms) => (clock ? clock(ms) : new Promise((r) => setTimeout(r, ms)));

/* -------------------------------------------------------------------------------------------- */
/*  Readings                                                                                     */
/* -------------------------------------------------------------------------------------------- */

const read = {
    resist: (a, type) => a.attributes.resistances.find((r) => r.type === type)?.value ?? 0,
    immune: (a, type) => a.attributes.immunities.some((i) => i.type === type),
    speed: (a, type = "land") => a.system.movement?.speeds?.[type]?.value ?? null,
    sense: (a, type) => {
        const s = a.perception.senses.find((x) => x.type === type);
        return s ? `${s.acuity}${s.range && s.range < 1000 ? ` ${s.range}` : ""}` : null;
    },
    mod: (statistic, slug) => statistic.modifiers.filter((m) => m.slug?.includes(slug)).map((m) => `${m.modifier} ${m.type}`),
    has: (a, slug) => a.items.some((i) => i.slug === slug),
    freq: (a, slug) => a.items.find((i) => i.slug === slug)?.system.frequency?.max ?? null,
    hardness: (a) => a.itemTypes.armor.find((i) => i.slug === "living-plate")?.hardness ?? null,
    strike: (a, label = "Carapace Strike") => a.system.actions.find((s) => s.label === label),
    // Sorted: the rules come in item order, which is not stable, and B-04 once read [5, 2] for [2, 5] (#101).
    fastHealing: (a) => a.rules.filter((r) => r.key === "FastHealing" && !r.ignored && r.test()).map((r) => r.resolveValue(r.value))
        .sort((x, y) => x - y),
    traits: (a, label) => read.strike(a, label)?.item.system.traits.value ?? [],
};

/**
 * The damage formula, from a roll actually made at the rig's target. `getFormula` builds the roll without the
 * target's options, so every rider that reads the target — Silver's dice against undead — was missing from it
 * and the first run failed three checks that were fine.
 */
async function formula(a, { crit = false, label } = {}) {
    const s = read.strike(a, label);
    if (!s) return null;
    await (crit ? s.critical({ skipDialog: true }) : s.damage({ skipDialog: true }));
    const found = game.messages.contents.at(-1)?.rolls[0]?.formula ?? null;
    // The damage roll's own hooks — spending what rode on the Strike — land a moment after it.
    await wait(900);
    return found;
}

/**
 * Put leather on over the plate the way the sheet does — `changeCarryType`, which unslots the plate — run `fn`, and
 * take it off again, re-slotting the plate as a player would. Returns what `fn` read before, while worn and after.
 */
async function overArmour(a, read) {
    const me = () => game.actors.get(a.id);
    const plateOf = () => me().itemTypes.armor.find((x) => x.slug === "living-plate");
    // Wait for the engine to say so, not for a fixed beat: under a full run's load 1.5 s was sometimes short.
    const dark = () => !!me().flags?.["isaacs-hb-pf2e"]?.assimilator?.derived?.suppressed;
    const settle = async (want) => { await until(() => dark() === want, 8000); await wait(500); };
    const before = await read();
    const pack = game.packs.get("pf2e.equipment-srd");
    const leather = (await pack.getDocuments({ type: "armor" })).find((d) => d.system.slug === "leather-armor");
    const [worn] = await me().createEmbeddedDocuments("Item", [leather.toObject()]);
    await me().changeCarryType(worn, { carryType: "worn", inSlot: true });
    await settle(true);
    const during = await read();
    await worn.delete();
    if (!plateOf().system.equipped.inSlot) await me().changeCarryType(plateOf(), { carryType: "worn", inSlot: true });
    await settle(false);
    const after = await read();
    return { before, during, after };
}

/* -------------------------------------------------------------------------------------------- */
/*  The checks                                                                                   */
/* -------------------------------------------------------------------------------------------- */

/** `b`: the Substrates bound for the check; `lv`: the level; `c`: daily choices. */
const CHECKS = [
    // The class.
    { id: "A-01", lv: 1, b: {}, get: (a) => a.class.system.keyAbility.value, want: ["str", "dex"] },
    { id: "A-07", lv: 1, b: {}, get: (a) => [a.class.system.trainedSkills.value, a.class.system.trainedSkills.additional], want: [["athletics"], 3] },
    { id: "A-07", lv: 1, b: {}, get: (a) => a.skills.athletics.rank, want: 1 },

    // Guide §4.2: other armour suppresses Living Plate, every Mutation and the Instinct until it comes off.
    { id: "A-26b", lv: 17, b: { ruby: 2, amber: 1 }, act: async (a) => {
        const me = () => game.actors.get(a.id);
        const r = await overArmour(a, async () => [me().getRollOptions().includes("assimilator:suppressed"),
            derived(a).instincts.primary, me().items.some((i) => i.slug === "draw-on-the-reservoir"),
            /fire/.test(await formula(a)), derived(a).highestDepth]);
        return [r.before, r.during, r.after];
    }, want: [[false, "red", true, true, 2], [true, null, false, false, 0], [false, "red", true, true, 2]],
    note: "Red: the Instinct, Amber's granted action and Ruby's fire all go dark, and all come back" },
    { id: "A-26b", lv: 17, b: { carnelian: 2 }, act: async (a) => {
        const me = () => game.actors.get(a.id);
        const r = await overArmour(a, async () => [derived(a).instincts.primary, read.speed(me())]);
        return [r.before[0], r.during[0], r.after[0], r.during[1] < r.before[1], r.after[1] === r.before[1]];
    }, want: ["orange", null, "orange", true, true], note: "Orange: the Instinct's Speed goes with it and returns" },
    { id: "A-26b", lv: 17, b: { pearl: 2 }, act: async (a) => {
        const me = () => game.actors.get(a.id);
        const r = await overArmour(a, async () => [derived(a).instincts.primary, derived(a).iv.whiteUses,
            me().items.some((i) => i.slug === "cleansing-tide")]);
        return [r.before, r.during, r.after];
    }, want: [["white", 2, true], [null, 2, false], ["white", 2, true]],
    note: "White: the Instinct and Pearl's action go dark; the uses a day do not move, so nothing looks spent" },
    { id: "A-26b", lv: 17, b: { diamond: 2 }, act: async (a, t, ctx) => {
        const me = () => game.actors.get(a.id);
        const plateOf = () => me().itemTypes.armor.find((x) => x.slug === "living-plate");
        const block = (await game.packs.get("isaacs-hb-pf2e.assimilator-effects").getDocuments())
            .find((d) => d.slug === "effect-carapace-block").toObject();
        const cost = async () => {
            await plateOf().update({ "system.hp.value": plateOf().hitPoints.max });
            await me().createEmbeddedDocuments("Item", [foundry.utils.deepClone(block)]);
            const hp = plateOf().hitPoints.value;
            const lost = await hitSelf(me(), t, ctx, "20[bludgeoning]");
            for (const e of me().itemTypes.effect.filter((x) => x.slug === "effect-carapace-block")) await e.delete();
            return [hp - plateOf().hitPoints.value, lost];
        };
        const r = await overArmour(a, cost);
        return [r.before[0] > 0, r.during[0], r.during[1], r.after[0] === r.before[0]];
    }, want: [true, 0, 20, true], note: "Carapace Block: the plate takes its Hardness; suppressed, it takes nothing and all 20 land; back on, it blocks again" },
    // Guide §4.7: Symbiotic Reflex asks which, and offers only what can happen.
    { id: "A-54b", lv: 17, b: { ruby: 2 }, act: async (a, t, ctx) => {
        const me = () => game.actors.get(a.id);
        const target = canvas.scene.tokens.get(ctx.targetTokenId).object;
        const offered = async (pick) => {
            untarget(); target.setTarget(true, { user: game.user, releaseOthers: true });
            const since = game.messages.size;
            game.pf2e.rollItemMacro(me().items.find((i) => i.slug === "symbiotic-reflex").uuid);
            await until(() => document.querySelector(".application button[data-action='strike'], .application button[data-action='resist']"), 5000);
            const labels = [...document.querySelectorAll(".application button[data-action='strike'], .application button[data-action='resist']")]
                .map((b) => b.dataset.action).sort();
            if (pick) await answerDialog(pick);
            else [...foundry.applications.instances.values()].filter((x) => x.options?.window?.title === "Symbiotic Reflex").forEach((x) => x.close());
            await wait(1200);
            const attack = game.messages.contents.slice(since).find((m) => m.flags?.pf2e?.context?.type === "attack-roll");
            return [labels, attack ? attack.flags.pf2e.context.target?.token?.endsWith(ctx.targetTokenId) ?? false : null];
        };
        await place(ctx, ctx.targetTokenId, 1);
        const near = await offered("Carapace Strike");
        await place(ctx, ctx.targetTokenId, 4);
        const far = await offered(null);
        await place(ctx, ctx.targetTokenId, 1);
        const dark = (await overArmour(a, () => offered(null))).during;
        untarget();
        return [near, far[0], dark[0]];
    }, want: [[["resist", "strike"], true], ["resist"], ["strike"]],
    note: "adjacent: both offered, and (b) Strikes the target; 20 feet off: only (a); suppressed: only (b)" },
    { id: "A-54a", lv: 17, b: { ruby: 2 }, act: async (a, t, ctx) => {
        const me = () => game.actors.get(a.id);
        const target = canvas.scene.tokens.get(ctx.targetTokenId).object;
        for (const e of me().itemTypes.effect.filter((x) => x.slug === "effect-symbiotic-reflex")) await e.delete();
        untarget(); target.setTarget(true, { user: game.user, releaseOthers: true });
        await place(ctx, ctx.targetTokenId, 1);
        game.pf2e.rollItemMacro(me().items.find((i) => i.slug === "symbiotic-reflex").uuid);
        await answerDialog("Resist 4");
        untarget();
        const armed = me().itemTypes.effect.some((x) => x.slug === "effect-symbiotic-reflex");
        const lost = await hitSelf(me(), t, ctx, "10[slashing]");
        return [armed, lost];
    }, want: [true, 6], note: "(a) at highest Depth 2 arms resistance 4, and the next 10 slashing from the creature takes 6" },
    // Guide §4.8: "immune … to critical specialization effects of the knife and pick groups." A real pf2e critical from
    // a character holding a dagger and a light pick, with critical specialization for everything; the control is the
    // same blow at 14th, before Alien Physiology.
    ...[["dagger", "knife"], ["light-pick", "pick"]].flatMap(([slug, group]) => [17, 14].map((lv) => ({
        id: "A-60", lv, b: { ruby: 1 }, act: async (a, t, ctx) => {
            const me = () => game.actors.get(a.id);
            const doc = (await game.packs.get("pf2e.equipment-srd").getDocuments({ type: "weapon" }))
                .find((d) => d.system.slug === slug);
            const foe = await Actor.create({ name: "ZZ Rig — Critical", type: "character",
                system: { details: { level: { value: 17 } } } });
            try {
                const [weapon] = await foe.createEmbeddedDocuments("Item", [doc.toObject()]);
                await weapon.update({ "system.equipped.carryType": "held", "system.equipped.handsHeld": 1 });
                await foe.createEmbeddedDocuments("Item", [{ name: "ZZ Critical Specialization", type: "effect",
                    system: { rules: [{ key: "CriticalSpecialization" }] } }]);
                await wait(400);
                const strike = foe.system.actions.find((s) => s.item.id === weapon.id);
                await strike.critical({ skipDialog: true });
                await wait(700);
                const roll = game.messages.contents.at(-1).rolls[0];
                const parts = roll.options.damage.damage;
                const spec = [...(parts.dice ?? []), ...(parts.modifiers ?? [])].some((p) => p.slug === "critical-specialization");
                for (const c of me().itemTypes.condition.filter((x) => x.slug === "persistent-damage")) await c.delete();
                await me().update({ "system.attributes.hp.value": me().hitPoints.max, "system.attributes.hp.temp": 0 });
                const before = me().hitPoints.value;
                await me().applyDamage({ damage: roll, item: weapon, outcome: "criticalSuccess",
                    token: canvas.scene.tokens.get(ctx.tokenId) });
                await wait(1200);
                const bleed = me().itemTypes.condition.some((c) => c.slug === "persistent-damage"
                    && c.system.persistent?.damageType === "bleed");
                const lost = before - me().hitPoints.value;
                const pickBonus = (parts.modifiers ?? []).find((p) => p.slug === "critical-specialization")?.modifier ?? 0;
                for (const c of me().itemTypes.condition.filter((x) => x.slug === "persistent-damage")) await c.delete();
                return group === "knife" ? [spec, bleed] : [spec, pickBonus > 0, lost === roll.total - (lv >= 15 ? pickBonus : 0)];
            } finally {
                await foe.delete();
            }
        },
        want: group === "knife" ? [true, lv < 15] : [true, true, true],
        note: `${group}: ${lv >= 15 ? "Alien Physiology refuses its critical specialization" : "control, 14th: it lands"}`,
    }))),
    // Guide §4.8: immune to polymorph "against your will" — a willing one is let in by the toggle.
    { id: "A-58", lv: 17, b: { ruby: 1 }, act: async (a, t) => {
        const me = () => game.actors.get(a.id);
        const feature = me().itemTypes.feat.find((f) => f.slug === "alien-physiology");
        // pf2e's own "polymorph" immunity type is unimplemented — its predicate is `unhandled:polymorph` — so the
        // feature carries a custom one, read here by what it matches.
        const immune = () => [me().attributes.immunities.some((i) => JSON.stringify(i.predicate).includes("trait:polymorph")),
            me().attributes.immunities.some((i) => i.type === "petrified")];
        // A real polymorph: Animal Form's effect as the spell's chat card applies it, carrying the spell's own roll
        // options — which is where "polymorph" is, since pf2e's spell effects have no traits of their own.
        const form = (await game.packs.get("pf2e.spell-effects").getDocuments()).find((d) => d.system.slug === "spell-effect-animal-form-ape");
        const lands = async () => {
            const source = form.toObject();
            source.system.context = { origin: { actor: t.uuid, token: null, item: null, spellcasting: null,
                rollOptions: ["origin:item:type:spell", "origin:item:trait:polymorph", "origin:item:trait:concentrate"] },
                target: null, roll: null };
            const [made] = await me().createEmbeddedDocuments("Item", [source]);
            const there = !!made && me().items.has(made.id);
            if (there) await made.delete();
            return there;
        };
        const unwilling = [...immune(), await lands()];
        await me().toggleRollOption("all", "assimilator:accept-transformation", feature.id, true);
        await wait(500);
        const willing = [...immune(), await lands()];
        await me().toggleRollOption("all", "assimilator:accept-transformation", feature.id, false);
        await wait(500);
        return [unwilling, willing, immune()];
    }, want: [[true, true, false], [false, true, true], [true, true]],
    note: "unwilling: immune and refused; the toggle on: petrified still immune, the polymorph lands; off again: immune" },
    // Guide §4.3: "While broken, you lose Living Plate's rune benefits" — the property runes too.
    { id: "A-33", lv: 17, b: { ruby: 1 }, act: async (a) => {
        const me = () => game.actors.get(a.id);
        const plateOf = () => me().itemTypes.armor.find((x) => x.slug === "living-plate");
        const slick = () => me().getRollOptions().includes("armor:rune:property:slick");
        await plateOf().update({ "system.runes": { potency: 2, resilient: 0, property: ["slick"] },
            "system.hp.value": plateOf().hitPoints.max });
        await wait(800);
        const whole = slick();
        await plateOf().update({ "system.hp.value": plateOf().hitPoints.brokenThreshold - 1 });
        await until(() => plateOf().isBroken && !slick(), 6000);
        const broken = [slick(), [...plateOf()._source.system.runes.property]];
        // A rune etched while it was broken stays, beside the one set aside.
        await plateOf().update({ "system.runes.property": ["shadow"] });
        await plateOf().update({ "system.hp.value": plateOf().hitPoints.max });
        await until(() => !plateOf().isBroken && slick(), 6000);
        const mended = [slick(), [...plateOf()._source.system.runes.property].sort()];
        await plateOf().update({ "system.runes": { potency: 0, resilient: 0, property: [] } });
        return [whole, ...broken, ...mended];
    }, want: [true, false, [], true, ["shadow", "slick"]],
    note: "slick's option is on whole, off broken with the list emptied, and back mended beside a rune added meanwhile" },
    { id: "A-26a", lv: 17, b: { ruby: 1 }, act: async (a) => {
        const said = () => game.messages.contents.slice(-8).map((m) => m.flags?.["isaacs-hb-pf2e"]?.assimilatorSuppressed)
            .filter((x) => x !== undefined);
        const r = await overArmour(a, async () => said().at(-1) ?? null);
        return [r.during, r.after];
    }, want: [true, false], note: "wearing it is allowed and says the symbiont does not share; taking it off says it wakes" },

    // Red, the numbers not yet read.
    { id: "RU-1b", lv: 17, b: { ruby: 1 }, token: true, get: (a, ctx) => ctx.token.light.dim, want: 10 },

    // Blue.
    { id: "SA-3a", lv: 17, b: { sapphire: 3 }, get: (a) => formula(a), want: (f) => /\+ 1d6 cold/.test(f) && !/1d4 cold/.test(f) },
    { id: "SA-3b", lv: 17, b: { sapphire: 3 }, crit: true, get: (a, ctx) => ctx.targetConditions, want: (c) => c.includes("slowed:1") },
    { id: "SA-3b", lv: 17, b: { sapphire: 2 }, crit: true, get: (a, ctx) => ctx.targetConditions, want: (c) => !c.includes("slowed:1"), note: "control: Depth 2" },
    { id: "SN-1a", lv: 17, b: { tin: 1 }, get: (a) => read.sense(a, "tremorsense"), want: "imprecise 30" },

    // Purple.
    { id: "AT-3a", lv: 17, b: { amethyst: 3 }, get: (a) => formula(a), want: (f) => /\+ 1d6 mental/.test(f) && !/1d4/.test(f) },
    { id: "AT-3b", lv: 17, b: { amethyst: 3 }, crit: true, get: (a, ctx) => ctx.targetConditions, want: (c) => c.includes("stupefied:1") },
    { id: "AT-4a", lv: 17, b: { amethyst: 4 }, get: (a) => formula(a), want: (f) => /\+ 1d6 mental/.test(f) },
    { id: "PT-1a", lv: 17, b: { platinum: 1 }, get: (a) => read.mod(a.saves.will, "platinum"), want: ["1 circumstance"] },
    { id: "PT-3a", lv: 17, b: { platinum: 3 }, get: (a) => read.has(a, "ascendant-flight") && read.freq(a, "ascendant-flight"), want: 1 },
    { id: "QZ-2a", lv: 17, b: { quartz: 2 }, get: (a) => read.freq(a, "prism-counteract"), want: 1 },
    { id: "NI-1h", lv: 17, b: { nickel: 1 }, c: { nickel: ["limb", "organ", "maw"] }, get: (a) => a.itemTypes.effect.filter((e) => /^aberration-/.test(e.slug)).length, want: 1 },
    { id: "NI-2a", lv: 17, b: { nickel: 2 }, c: { nickel: ["limb", "organ", "maw"] }, get: (a) => a.itemTypes.effect.filter((e) => /^aberration-/.test(e.slug)).length, want: 2 },
    { id: "NI-1c", lv: 17, b: { nickel: 1 }, c: { nickel: ["organ"] }, get: (a) => read.sense(a, "darkvision"), want: (v) => v !== null },

    // Green.
    { id: "EM-1a", lv: 17, b: { emerald: 1 }, get: (a) => read.fastHealing(a), want: [1] },
    { id: "EM-2a", lv: 17, b: { emerald: 2 }, get: (a) => read.fastHealing(a), want: [2] },
    { id: "EM-3a", lv: 17, b: { emerald: 3 }, get: (a) => read.fastHealing(a), want: [5] },
    { id: "EM-4a", lv: 17, b: { emerald: 4 }, get: (a) => read.fastHealing(a), want: [10] },
    { id: "ZN-1b", lv: 17, b: { zinc: 1 }, c: { zinc: "fire" }, get: (a) => read.resist(a, "fire"), want: 2 },
    { id: "ZN-3a", lv: 17, b: { zinc: 3 }, c: { zinc: "fire" }, get: (a) => read.resist(a, "fire"), want: 8 },
    { id: "CR-2a", lv: 17, b: { chromium: 2 }, get: (a) => [read.hardness(a), read.resist(a, "acid")], want: [7, 5] },
    { id: "CR-3a", lv: 17, b: { chromium: 3 }, get: (a) => [read.hardness(a), read.resist(a, "acid")], want: [10, 8] },

    // Black.
    { id: "JE-1b", lv: 17, b: { jet: 1 }, get: (a) => read.mod(a.saves.fortitude, "jet"), want: ["1 item"] },
    { id: "JE-2a", lv: 17, b: { jet: 2 }, get: (a) => formula(a), want: (f) => /\+ 1d4 void/.test(f) },
    { id: "JE-4a", lv: 17, b: { jet: 4 }, get: (a) => formula(a), want: (f) => /\+ 1d6 void/.test(f) },
    { id: "PB-1a", lv: 17, b: { lead: 1 }, get: (a) => read.mod(a.saves.reflex, "lead"), want: ["1 circumstance"] },

    // White.
    { id: "DI-1a", lv: 17, b: { diamond: 1 }, get: (a) => read.hardness(a), want: 4 },
    { id: "DI-2a", lv: 17, b: { diamond: 2 }, get: (a) => read.hardness(a), want: 7 },
    { id: "PE-1a", lv: 17, b: { pearl: 1 }, get: (a) => read.mod(a.saves.fortitude, "pearl"), want: ["1 item"] },
    { id: "AL-1a", lv: 17, b: { aluminium: 1 }, get: (a) => a.itemTypes.armor.find((i) => i.slug === "living-plate").bulk.value, want: 0 },
    { id: "AL-3b", lv: 17, b: { aluminium: 3 }, get: (a) => read.freq(a, "hollow-flight"), want: 1 },
    { id: "MG-1a", lv: 17, b: { magnesium: 1 }, token: true, get: (a, ctx) => ctx.token.light.bright, want: 20 },
    { id: "MG-1b", lv: 17, b: { magnesium: 1 }, get: (a) => read.mod(a.saves.fortitude, "magnesium"), want: ["1 item"] },

    // Gray.
    // Ruby holds the Instinct, so the Gray Instinct's own metal bonus does not muddy Steel's.
    { id: "ST-2a", lv: 17, b: { steel: 2, ruby: 3 }, get: (a) => read.hardness(a), want: 7 },
    { id: "ST-3a", lv: 17, b: { steel: 3, ruby: 4 }, get: (a) => read.hardness(a), want: 10 },
    { id: "MO-3a", lv: 17, b: { moonstone: 3 }, resolve: "fire", apply: "effect-reactive-evolution", get: (a) => read.resist(a, "fire"), want: 8 },
    { id: "MO-4a", lv: 17, b: { moonstone: 4 }, resolve: "fire", apply: "effect-reactive-evolution", get: (a) => read.resist(a, "fire"), want: 12 },
    { id: "AG-2a", lv: 17, b: { silver: 2 }, targetTraits: ["undead"], get: (a) => formula(a), want: (f) => /1d4/.test(f) },
    { id: "AG-2a", lv: 17, b: { silver: 2 }, targetTraits: ["humanoid"], get: (a) => formula(a), want: (f) => !/1d4/.test(f), note: "control: a humanoid" },
    { id: "AG-3a", lv: 17, b: { silver: 3 }, targetTraits: ["fiend"], get: (a) => formula(a), want: (f) => /1d6/.test(f) && !/1d4/.test(f) },
    { id: "AG-4a", lv: 17, b: { silver: 4 }, targetTraits: ["spirit"], get: (a) => formula(a), want: (f) => /1d6/.test(f) },
];

/* -------------------------------------------------------------------------------------------- */
/*  Scenarios: damage dealt and taken                                                            */
/* -------------------------------------------------------------------------------------------- */

const DamageRoll = () => CONFIG.Dice.rolls.find((c) => c.name === "DamageRoll");

/** Hit the target with `formula` as the Assimilator's Carapace Strike; return what the target lost. */
async function hitTarget(a, t, ctx, formula, { hp = 900 } = {}) {
    await t.update({ "system.attributes.hp.value": hp });
    const roll = await new (DamageRoll())(formula).evaluate();
    await t.applyDamage({ damage: roll, token: canvas.scene.tokens.get(ctx.targetTokenId), item: read.strike(a)?.item });
    await wait(700);
    return hp - game.actors.get(t.id).hitPoints.value;
}

/** Hit the Assimilator with `formula` from the target's claw (or nobody); return what it lost. */
async function hitSelf(a, t, ctx, formula, { from = true, outcome = null, hp = null } = {}) {
    const start = hp ?? a.hitPoints.max;
    await a.update({ "system.attributes.hp.value": start, "system.attributes.hp.temp": 0 });
    let claw = t.items.find((i) => i.name === "Claw");
    if (!claw && from) [claw] = await t.createEmbeddedDocuments("Item", [{ name: "Claw", type: "melee",
        system: { damageRolls: { a: { damage: "1d6", damageType: "slashing" } }, bonus: { value: 10 },
            traits: { value: ["unarmed"] } } }]);
    const roll = await new (DamageRoll())(formula).evaluate();
    await a.applyDamage({ damage: roll, token: canvas.scene.tokens.get(ctx.tokenId), item: from ? claw : null, outcome });
    await wait(900);
    return start - game.actors.get(a.id).hitPoints.value;
}

/** Roll the kind of check a Note sits on and say whether the Note came with it. */
async function noteShown(a, t, ctx, { roll, title }) {
    canvas.scene.tokens.get(ctx.targetTokenId).object?.setTarget(true, { user: game.user, releaseOthers: true });
    canvas.scene.tokens.get(ctx.tokenId).object?.control({ releaseOthers: true });
    const [kind, which] = roll.split(":");
    if (kind === "skill") await a.skills[which].roll({ skipDialog: true });
    else if (kind === "save") await a.saves[which].roll({ skipDialog: true });
    else if (kind === "perception") await a.perception.roll({ skipDialog: true });
    else if (kind === "attack") await read.strike(a).attack({ skipDialog: true });
    else if (kind === "damage") await read.strike(a).damage({ skipDialog: true });
    await wait(700);
    const m = game.messages.contents.at(-1);
    return `${m?.flavor ?? ""}${m?.content ?? ""}`.includes(title);
}

const NOTES = [
    ["IR-4b", { iron: 4 }, "skill:athletics", "Iron (Depth 4)"],
    ["CI-3a", { citrine: 3 }, "perception", "Citrine (Depth 3)"],
    ["HG-1a", { mercury: 1 }, "skill:acrobatics", "Mercury (Depth 1)"],
    ["SA-1b", { sapphire: 1 }, "save:will", "Sapphire (Depth 1)"],
    ["SN-2a", { tin: 2 }, "perception", "Tin (Depth 2)"],
    ["AT-1a", { amethyst: 1 }, "perception", "Amethyst (Depth 1)"],
    ["QZ-3a", { quartz: 3 }, "perception", "Quartz (Depth 3)"],
    ["EM-2b", { emerald: 2 }, "perception", "Emerald (Depth 2)"],
    ["CR-2b", { chromium: 2 }, "perception", "Chromium (Depth 2)"],
    ["CR-3b", { chromium: 3 }, "save:reflex", "Chromium (Depth 3)"],
    ["CR-4b", { chromium: 4 }, "perception", "Chromium (Depth 4)"],
    ["JE-3b", { jet: 3 }, "damage", "Jet (Depth 3)"],
    ["PB-1b", { lead: 1 }, "save:will", "Lead (Depth 1)"],
    ["MN-3b", { manganese: 3 }, "damage", "Manganese (Depth 3)"],
    ["MN-4b", { manganese: 4 }, "damage", "Manganese (Depth 4)"],
    ["AL-2b", { aluminium: 2 }, "perception", "Aluminium (Depth 2)"],
    ["AL-3a", { aluminium: 3 }, "skill:athletics", "Aluminium (Depth 3)"],
    ["ZN-4b", { zinc: 4 }, "perception", "Zinc (Depth 4)"],
].map(([id, b, roll, title]) => ({ id, lv: 17, b, note: `Note: ${title}`, act: (a, t, ctx) => noteShown(a, t, ctx, { roll, title }), want: true }));

/** Run `fn` inside a started encounter holding the rig's creatures, and end it after — whatever happens. */
async function inCombat(ctx, fn) {
    const combat = await Combat.create({ scene: canvas.scene.id, active: true });
    await combat.createEmbeddedDocuments("Combatant", [ctx.tokenId, ctx.targetTokenId].map((tokenId) => ({
        tokenId, sceneId: canvas.scene.id, actorId: canvas.scene.tokens.get(tokenId).actorId })));
    // The Assimilator goes first, so a new round is a new turn for it.
    const mine = combat.combatants.find((c) => c.tokenId === ctx.tokenId);
    const theirs = combat.combatants.find((c) => c.tokenId === ctx.targetTokenId);
    await combat.setInitiative(mine.id, 30);
    await combat.setInitiative(theirs.id, 1);
    await combat.startCombat();
    await wait(600);
    try {
        return await fn(combat);
    } finally {
        await combat.delete();
    }
}

/** Move a rig token `dx` squares along the row from the Assimilator. */
async function place(ctx, tokenId, dx) {
    const me = canvas.scene.tokens.get(ctx.tokenId);
    await canvas.scene.tokens.get(tokenId).update({ x: me._source.x + dx * canvas.grid.size, y: me._source.y },
        { animate: false });
    await wait(300);
}

/* -------------------------------------------------------------------------------------------- */
/*  Phase 4: the Instincts                                                                      */
/* -------------------------------------------------------------------------------------------- */

/** Roll the Carapace Strike's damage at the target; return the message. */
async function strikeRoll(a, { crit = false } = {}) {
    const s = read.strike(a);
    const before = game.messages.size;
    await (crit ? s.critical({ skipDialog: true }) : s.damage({ skipDialog: true }));
    await wait(900);
    // The damage roll itself, not whatever was posted last: in a long run an Instinct card can land after it.
    return game.messages.contents.slice(before).find((m) => m.flags?.pf2e?.context?.type === "damage-roll")
        ?? game.messages.contents.at(-1);
}

/** Apply a Strike damage message to the target the way the card's button does; return what it lost. */
async function applyStrike(a, t, ctx, message, { hp = 900 } = {}) {
    await game.actors.get(t.id).update({ "system.attributes.hp.value": hp });
    await game.actors.get(t.id).applyDamage({ damage: message.rolls[0], token: canvas.scene.tokens.get(ctx.targetTokenId),
        item: read.strike(game.actors.get(a.id))?.item, outcome: message.flags.pf2e?.context?.outcome ?? "success" });
    await wait(1500);
    return hp - game.actors.get(t.id).hitPoints.value;
}

const AssimilatorDamageRef = () => game.modules.get("isaacs-hb-pf2e").api.assimilator.damage;
const InstinctsRef = () => game.modules.get("isaacs-hb-pf2e").api.assimilator.instincts;
const redOn = (m) => (m.flags.pf2e.modifiers ?? []).filter((x) => x.slug.startsWith("instinct-red") && x.enabled)
    .reduce((sum, x) => sum + x.modifier, 0);
const derived = (a) => game.actors.get(a.id).flags["isaacs-hb-pf2e"].assimilator.derived;
const instinctEffects = (a) => game.actors.get(a.id).itemTypes.effect
    .map((e) => e.flags?.["isaacs-hb-pf2e"]?.assimilator?.instinct).filter(Boolean).sort();

/** Click a button on a chat card, as the player would. */
async function clickCard(message, value) {
    await wait(400);
    const button = document.querySelector(`[data-message-id="${message.id}"] button[data-value="${value}"]`);
    if (!button) return false;
    button.click();
    await wait(1500);
    return true;
}

/** Answer the condition picker's dialog with the named condition. */
async function answerDialog(name) {
    for (let i = 0; i < 20; i++) {
        await wait(250);
        const button = [...document.querySelectorAll(".application button")].find((b) => b.textContent.trim() === name);
        if (button) { button.click(); await wait(1500); return true; }
    }
    return false;
}

const orangeSpeed = (a) => (game.actors.get(a.id).system.movement.speeds.land.modifiers ?? [])
    .find((m) => m.slug === "instinct-orange-speed" && m.enabled)?.modifier ?? 0;
const untarget = () => { for (const t of [...game.user.targets]) t.setTarget(false, { user: game.user, releaseOthers: false }); };
const lastCard = (kind) => game.messages.contents.slice(-6).reverse().find((m) => m.flags?.["isaacs-hb-pf2e"]?.assimilatorCard?.kind === kind);

const INSTINCTS = [
    { id: "I-0", lv: 17, b: { sapphire: 1 }, act: async (a) => {
        const types = [];
        for (const b of [{ ruby: 1 }, { sapphire: 1 }, { onyx: 1 }, { pearl: 1 }]) {
            const st = Engine.state(game.actors.get(a.id)); st.substrates = b; st.instinct = null; st.choices = {};
            await Engine.write(game.actors.get(a.id), st); await Engine.rebuild(game.actors.get(a.id)); await wait(300);
            types.push(derived(a).instinctType);
        }
        return types;
    }, want: ["fire", "cold", "void", "vitality"] },

    // Red, now one modifier per Substrate, gated as that Substrate's damage is.
    // Ruby Depth 4: "On a critical hit … the target's space burns — a creature ending its turn there takes 1d6 fire."
    ...[[{ ruby: 4 }, true, true, "a critical: the target's space burns, and the target ending its turn there takes 1d6"],
        [{ ruby: 4 }, false, false, "control: a plain hit leaves no fire on the ground"],
        [{ ruby: 3 }, true, false, "control: Ruby 3's critical leaves none"]].map(([b, crit, want, note]) => ({
        id: "RU-4b", lv: 17, b, note, act: async (a, t, ctx) => inCombat(ctx, async (combat) => {
            const burning = () => canvas.scene.regions.filter((r) => r.name === "Ruby — burning ground");
            const clear = async () => { const ids = burning().map((r) => r.id); if (ids.length) await canvas.scene.deleteEmbeddedDocuments("Region", ids); };
            await clear();
            await applyStrike(a, t, ctx, await strikeRoll(a, { crit }));
            await wait(800);
            const tok = canvas.scene.tokens.get(ctx.targetTokenId);
            const center = { x: tok._source.x + canvas.grid.size / 2, y: tok._source.y + canvas.grid.size / 2, elevation: 0 };
            const placed = burning().some((r) => r.testPoint(center));
            // Its own persistent fire would tick at the same turn end; only the ground's 1d6 is measured.
            for (const c of game.actors.get(t.id).itemTypes.condition.filter((x) => x.slug === "persistent-damage")) await c.delete();
            await game.actors.get(t.id).update({ "system.attributes.hp.value": 900 });
            await combat.nextTurn(); await wait(600);
            await combat.nextTurn(); await wait(2000);
            const lost = 900 - game.actors.get(t.id).hitPoints.value;
            await clear();
            return want ? [placed, lost >= 1 && lost <= 6] : [placed, lost === 0];
        }), want: want ? [true, true] : [false, true],
    })),
    // Garnet Depth 4: "+2 damage per weapon damage die" against creatures "taking persistent bleed **from you**".
    { id: "GA-4a", lv: 17, b: { garnet: 4 }, act: async (a, t, ctx) => {
        const target = () => game.actors.get(t.id);
        const sanguine = async () => ((await strikeRoll(a)).flags.pf2e.modifiers ?? [])
            .some((m) => m.slug === "substrate-garnet-sanguine" && m.enabled);
        const clear = async () => { for (const c of target().itemTypes.condition) await c.delete(); await wait(600); };
        await clear();
        const none = await sanguine();
        await hitWith(a, t, ctx, "1d6[persistent,bleed]");
        const mine = [await sanguine(), target().getRollOptions().some((o) => o.startsWith("self:assimilator:bleeding-from:"))];
        await clear();
        const cleared = target().getRollOptions().some((o) => o.startsWith("self:assimilator:bleeding-from:"));
        // The same bleed from nobody in particular — no Strike behind it, so no stamp.
        const roll = await new (DamageRoll())("1d6[persistent,bleed]").evaluate();
        await target().applyDamage({ damage: roll, token: canvas.scene.tokens.get(ctx.targetTokenId) });
        await wait(1200);
        const theirs = [target().itemTypes.condition.some((c) => c.slug === "persistent-damage"), await sanguine()];
        await clear();
        return [none, ...mine, cleared, ...theirs];
    }, want: [false, true, true, false, true, false],
    note: "no bleed: nothing; your bleed: +2 per die and the option; it ends: the option goes; someone else's bleed: nothing" },
    // The Shove push (#85): a real pf2e Shove, then the Push card's button, as the player would press it.
    ...[
        ["IR-3a", { iron: 3 }, [], 8, (r) => [r.feet, r.moved] , (c) => [c ? 15 : 10, c ? 15 : 10], "Iron 3: the push is 5 feet longer, and the creature travels it"],
        ["IR-3a", { iron: 2 }, [], 8, (r) => [r.feet, r.moved], (c) => [c ? 10 : 5, c ? 10 : 5], "control: Iron 2 pushes the Shove's own distance"],
        ["B-08", { iron: 2, steel: 2 }, ["siege-frame"], 8, (r) => [r.feet, r.moved], (c) => [c ? 20 : 15, c ? 20 : 15], "Siege Frame: 10 feet more, travelled"],
        ["IR-4b", { iron: 4 }, [], 3, (r) => [r.moved, r.hit, r.lost], () => [5, "creature", 17], "Iron 4: stopped by a creature after 5 feet, and 17 bludgeoning"],
        ["IR-4b", { iron: 3 }, [], 3, (r) => [r.moved, r.hit, r.lost], () => [5, "creature", 0], "control: Iron 3 stops the same way and deals nothing"],
        ["IR-4b", { iron: 4 }, [], "wall", (r) => [r.moved, r.hit, r.lost], () => [5, "wall", 17], "Iron 4: into a wall after 5 feet, and 17 bludgeoning"],
    ].map(([id, b, bonds, blocker, read2, expect, note]) => ({
        id, lv: 17, b, bonds, note, act: async (a, t, ctx) => {
            const me = () => game.actors.get(a.id);
            const walls = [];
            await place(ctx, ctx.targetTokenId, 1);
            if (blocker === "wall") {
                await place(ctx, ctx.bystanderTokenId, 8);
                const g = canvas.grid.size; const mine = canvas.scene.tokens.get(ctx.tokenId)._source;
                const x = mine.x + 3 * g;
                walls.push(...(await canvas.scene.createEmbeddedDocuments("Wall", [{ c: [x, mine.y - g, x, mine.y + 2 * g] }])).map((w) => w.id));
            } else await place(ctx, ctx.bystanderTokenId, blocker);
            try {
                await game.actors.get(t.id).update({ "system.attributes.hp.value": 900 });
                canvas.scene.tokens.get(ctx.targetTokenId).object.setTarget(true, { user: game.user, releaseOthers: true });
                canvas.scene.tokens.get(ctx.tokenId).object.control({ releaseOthers: true });
                await game.pf2e.actions.get("shove").use({ actors: [me()], skipDialog: true });
                const card = await until(() => game.messages.contents.findLast((m) => m.flags?.["isaacs-hb-pf2e"]?.assimilatorPush
                    && !m.flags["isaacs-hb-pf2e"].assimilatorPush.done), 6000);
                const shove = game.messages.get(card.flags["isaacs-hb-pf2e"].assimilatorPush.shove);
                const critical = shove.flags.pf2e.context.outcome === "criticalSuccess";
                const x0 = canvas.scene.tokens.get(ctx.targetTokenId)._source.x;
                document.querySelector(`li.chat-message[data-message-id="${card.id}"] button[data-action="isaacs-hb-push"]`)?.click();
                const said = await until(() => game.messages.contents.findLast((m) => m.flags?.["isaacs-hb-pf2e"]?.assimilatorPushed
                    && m.timestamp >= card.timestamp), 6000);
                await wait(800);
                const r = { feet: card.flags["isaacs-hb-pf2e"].assimilatorPush.feet,
                    moved: (canvas.scene.tokens.get(ctx.targetTokenId)._source.x - x0) / canvas.grid.size * 5,
                    hit: said?.flags["isaacs-hb-pf2e"].assimilatorPushed.hit ?? null,
                    lost: 900 - game.actors.get(t.id).hitPoints.value };
                const got = read2(r);
                return JSON.stringify(got) === JSON.stringify(expect(critical)) ? true : { critical, got };
            } finally {
                if (walls.length) await canvas.scene.deleteEmbeddedDocuments("Wall", walls);
                await place(ctx, ctx.targetTokenId, 1);
                await place(ctx, ctx.bystanderTokenId, 2);
            }
        }, want: true,
    })),
    // Bronze Depth 1: "trained in improvised weapons as martial weapons, and take no penalty for using them" (#87).
    ...[[{ bronze: 1 }, [true, false], "Bronze 1: an improvised chair leg is trained, and its −2 is gone"],
        [{ ruby: 1 }, [false, true], "control: without Bronze, untrained and −2"]].map(([b, want, note]) => ({
        id: "BR-1a", lv: 17, b, note, want, act: async (a) => {
            const me = () => game.actors.get(a.id);
            for (const w of me().itemTypes.weapon.filter((x) => x.name === "ZZ Chair Leg")) await w.delete();
            await me().createEmbeddedDocuments("Item", [{ name: "ZZ Chair Leg", type: "weapon", system: {
                category: "simple", group: "club", damage: { dice: 1, die: "d6", damageType: "bludgeoning" },
                traits: { value: [], otherTags: ["improvised"] }, equipped: { carryType: "held", handsHeld: 1 } } }]);
            await wait(800);
            const strike = me().system.actions.find((x) => x.label === "ZZ Chair Leg");
            const trained = (strike?.modifiers ?? []).some((m) => m.type === "proficiency" && m.modifier > 0);
            const penalty = (strike?.modifiers ?? []).some((m) => m.slug === "improvised" && m.enabled);
            for (const w of me().itemTypes.weapon.filter((x) => x.name === "ZZ Chair Leg")) await w.delete();
            return [trained, penalty];
        },
    })),
    // Bronze Depth 3: Frame Rush — "a Strike and then a Shove, Trip or Grapple as a single action" (#87).
    { id: "BR-3a", lv: 17, b: { bronze: 3 }, act: async (a, t, ctx) => {
        const me = () => game.actors.get(a.id);
        const target = canvas.scene.tokens.get(ctx.targetTokenId).object;
        untarget(); target.setTarget(true, { user: game.user, releaseOthers: true });
        canvas.scene.tokens.get(ctx.tokenId).object.control({ releaseOthers: true });
        const since = game.messages.size;
        await use(a, "frame-rush", 3500);
        const fresh = () => game.messages.contents.slice(since);
        const struck = fresh().some((m) => m.flags?.pf2e?.context?.type === "attack-roll" && m.item?.slug === "carapace-strike");
        const card = await until(() => fresh().find((m) => m.flags?.["isaacs-hb-pf2e"]?.assimilatorFrameRush), 6000);
        document.querySelector(`li.chat-message[data-message-id="${card?.id}"] button[data-value="trip"]`)?.click();
        const trip = await until(() => fresh().find((m) => (m.flags?.pf2e?.context?.options ?? []).includes("action:trip")), 6000);
        const map = (trip?.flags?.pf2e?.modifiers ?? []).find((m) => /MultipleAttackPenalty|multiple attack/i.test(m.label ?? m.slug ?? ""))?.modifier ?? null;
        untarget();
        return [!!me().items.find((i) => i.slug === "frame-rush"), struck, !!card, !!trip, map];
    }, want: [true, true, true, true, -5], note: "the Carapace Strike, then the card's Trip at −5" },
    { id: "BR-3a", lv: 17, b: { bronze: 2 }, act: async (a) => !!game.actors.get(a.id).items.find((i) => i.slug === "frame-rush"),
        want: false, note: "control: Bronze 2 has no Frame Rush" },
    // Tin Depth 3: "Invisible creatures within 30 feet are concealed to you rather than undetected" — see-invisibility.
    // pf2e gives see-invisibility an unlimited range; what Foundry's vision uses is the token's detection mode, which
    // the module holds to Tin's 30 feet.
    ...[[{ tin: 3 }, [true, 30], "Tin 3: see-invisibility, its detection held to 30 feet"],
        [{ tin: 2 }, [false, null], "control: Tin 2 has none"]].map(([b, want, note]) => ({ id: "SN-3b", lv: 17, b, want, note,
        act: async (a, t, ctx) => {
            // pf2e hands senses to Foundry's vision only on a scene with rules-based vision; switched on for the reading.
            const scene = canvas.scene;
            const was = { rbv: scene.flags?.pf2e?.rulesBasedVision, vision: scene.tokenVision };
            await scene.update({ "flags.pf2e.rulesBasedVision": true, tokenVision: true });
            try {
                const tok = scene.tokens.get(ctx.tokenId);
                tok.reset?.();
                return [!!game.actors.get(a.id).perception.senses.get("see-invisibility"), tok.detectionModes?.seeInvisibility?.range ?? null];
            } finally {
                await scene.update({ tokenVision: was.vision, ...(was.rbv === undefined
                    ? { "flags.pf2e.-=rulesBasedVision": null } : { "flags.pf2e.rulesBasedVision": was.rbv }) });
            }
        } })),
    // Cobalt Depth 3: "+1 circumstance bonus to counteract checks" — pf2e's and the module's (#88).
    ...[[{ cobalt: 3 }, [true, true, false], "Cobalt 3: +1 on the module's counteract roll and in pf2e's counteract domain; not on another roll"],
        [{ cobalt: 2 }, [false, false, false], "control: Cobalt 2"]].map(([b, want, note]) => ({ id: "CO-3a", lv: 17, b, want, note,
        act: async (a) => {
            const me = game.actors.get(a.id);
            const stat = me.getStatistic(me.class.slug) ?? me.classDC;
            const has = async (extra) => {
                await stat.roll({ dc: { value: 10 }, skipDialog: true, extraRollOptions: extra });
                await wait(600);
                return (game.messages.contents.at(-1).flags.pf2e.modifiers ?? []).some((m) => m.slug === "cobalt-counteract-module" && m.enabled);
            };
            const moduleRoll = await has(["isaacs-pf2e-automation:counteract"]);
            // pf2e's spell counteract rolls in the `counteract-check` domain: the modifier is there, and its predicate holds.
            const options = me.getRollOptions();
            const spellDomain = (me.synthetics.modifiers["counteract-check"] ?? []).map((f) => f({}))
                .some((m) => m?.slug === "cobalt-counteract" && (m.predicate?.test?.(options) ?? true));
            const plain = await has([]);
            return [moduleRoll, spellDomain, plain];
        } })),
    // Cobalt Depth 4: Forked Channel — "once per round it may target two creatures" (#88).
    ...[[2, 2, "two targets: an Arcane Channel at each"], [1, 1, "control: one target, one Strike"]].map(([n, want, note]) => ({
        id: "CO-4a", lv: 17, b: { cobalt: 4 }, want, note, act: async (a, t, ctx) => {
            const by = game.actors.get(ctx.bystanderId);
            await by.update({ "system.details.alliance": "opposition" });
            untarget();
            const tokens = [ctx.targetTokenId, ctx.bystanderTokenId].slice(0, n).map((id) => canvas.scene.tokens.get(id).object);
            tokens.forEach((tk) => tk.setTarget(true, { user: game.user, releaseOthers: false }));
            canvas.scene.tokens.get(ctx.tokenId).object.control({ releaseOthers: true });
            const since = game.messages.size;
            await AssimilatorRig.useWithArea(game.actors.get(a.id).items.find((i) => i.slug === "forked-channel"));
            await wait(1500);
            untarget();
            return game.messages.contents.slice(since)
                .filter((m) => m.flags?.pf2e?.context?.type === "attack-roll" && /Arcane Channel/.test(m.flavor ?? "")).length;
        } })),
    // Lapis Depth 2: a successful Recall Knowledge gives allies +1 circumstance to attacks against the creature (#88).
    ...[[1, true, "success: the ally gets Lapis Insight aimed at the creature, and the Assimilator does not"],
        [99, false, "control: a failed Recall Knowledge gives nothing"]].map(([dc, want, note]) => ({
        id: "LA-2a", lv: 17, b: { "lapis-lazuli": 2 }, note, want: want ? [true, true, false] : [false, false, false], act: async (a, t, ctx) => {
            const by = () => game.actors.get(ctx.bystanderId);
            await by().update({ "system.details.alliance": game.actors.get(a.id).system.details.alliance });
            for (const e of by().itemTypes.effect.filter((x) => x.slug === "effect-lapis-insight")) await e.delete();
            untarget(); canvas.scene.tokens.get(ctx.targetTokenId).object.setTarget(true, { user: game.user, releaseOthers: true });
            await game.pf2e.actions.get("recall-knowledge").use({ actors: [game.actors.get(a.id)], statistic: "arcana",
                difficultyClass: { value: dc }, skipDialog: true });
            // Every ally on the scene gets it — a fixture-heavy scene has dozens — so the Bystander's may be a while.
            await until(() => by().itemTypes.effect.some((x) => x.slug === "effect-lapis-insight"), dc > 50 ? 3000 : 30000);
            const insight = by().itemTypes.effect.find((x) => x.slug === "effect-lapis-insight");
            const aimed = insight?.flags?.["isaacs-hb-pf2e"]?.assimilator?.lapis === game.actors.get(t.id).signature;
            const self = game.actors.get(a.id).itemTypes.effect.some((x) => x.slug === "effect-lapis-insight");
            // And off every one of them again: the world's own creatures are not the rig's to leave marked.
            await wait(dc > 50 ? 0 : 8000);
            const marked = new Set();
            for (const tk of canvas.scene.tokens) {
                const who = tk.actor;
                if (!who || marked.has(who.uuid)) continue;
                marked.add(who.uuid);
                const ids = who.itemTypes.effect.filter((x) => x.slug === "effect-lapis-insight").map((x) => x.id);
                if (ids.length) await who.deleteEmbeddedDocuments("Item", ids);
            }
            await by().update({ "system.details.alliance": "opposition" });
            untarget();
            return [!!insight, !!aimed, self];
        } })),
    // Lapis Depth 4: Lay Bare — the Mutations' save that asks for the strongest rolls the weakest (#88).
    ...[[true, "will", "laid bare: Flare's Fortitude save is rolled as Will, the weakest"],
        [false, "fortitude", "control: not laid bare, Fortitude"]].map(([bare, want, note]) => ({
        id: "LA-4a", lv: 17, b: { "lapis-lazuli": 4, magnesium: 2 }, want, note, act: async (a, t, ctx) => {
            const creature = () => game.actors.get(t.id);
            await creature().update({ "system.saves.fortitude.value": 30, "system.saves.reflex.value": 10, "system.saves.will.value": 5,
                "system.details.alliance": "opposition" });
            for (const e of creature().itemTypes.effect.filter((x) => x.slug === "effect-laid-bare")) await e.delete();
            await game.actors.get(a.id).update({ "flags.isaacs-hb-pf2e.assimilator.-=encounterUses": null });
            untarget(); canvas.scene.tokens.get(ctx.targetTokenId).object.setTarget(true, { user: game.user, releaseOthers: true });
            canvas.scene.tokens.get(ctx.tokenId).object.control({ releaseOthers: true });
            if (bare) {
                await use(a, "lay-bare", 2500);
                await until(() => creature().itemTypes.effect.some((x) => x.slug === "effect-laid-bare"), 6000);
            }
            const since = game.messages.size;
            await AssimilatorRig.useWithArea(game.actors.get(a.id).items.find((i) => i.slug === "flare"));
            await wait(1500);
            const save = game.messages.contents.slice(since)
                .find((m) => m.flags?.pf2e?.context?.type === "saving-throw" && m.actor?.id === t.id);
            for (const e of creature().itemTypes.effect.filter((x) => x.slug === "effect-laid-bare")) await e.delete();
            await creature().update({ "system.saves.fortitude.value": 10, "system.saves.will.value": 10 });
            untarget();
            return ["fortitude", "reflex", "will"].find((s) => save?.flags?.pf2e?.context?.domains?.includes(s)) ?? null;
        } })),
    // #89 — Purple.
    // Quartz 1: +1 circumstance to saves against magic — a save whose origin is a spell.
    ...[[{ quartz: 1 }, ["origin:item:type:spell"], true, "Quartz 1: +1 on a save against a spell"],
        [{ quartz: 1 }, [], false, "control: a save against nothing magical"],
        [{ ruby: 1 }, ["origin:item:type:spell"], false, "control: no Quartz"]].map(([b, extra, want, note]) => ({ id: "QZ-1a", lv: 17, b, want, note,
        act: async (a) => {
            await game.actors.get(a.id).saves.will.roll({ dc: { value: 10 }, skipDialog: true, extraRollOptions: extra });
            await wait(600);
            return (game.messages.contents.at(-1).flags.pf2e.modifiers ?? []).some((m) => /quartz/.test(m.slug ?? "") && m.enabled);
        } })),
    // Quartz 1: "you know when a spell is cast within 30 feet".
    ...[[{ quartz: 1 }, 1, true, "a spell cast 5 feet away: the owner is told"],
        [{ quartz: 1 }, 8, false, "control: 40 feet away, nothing"],
        [{ ruby: 1 }, 1, false, "control: no Quartz"]].map(([b, dx, want, note]) => ({ id: "QZ-1b", lv: 17, b, want, note,
        act: async (a, t, ctx) => {
            await place(ctx, ctx.targetTokenId, dx);
            const caster = game.actors.get(t.id);
            const [spell] = await caster.createEmbeddedDocuments("Item", [{ name: "ZZ Spark", type: "spell",
                system: { level: { value: 1 }, traits: { value: ["cantrip", "concentrate", "manipulate"] }, time: { value: "2" } } }]);
            const since = game.messages.size;
            await spell.toMessage(null, { create: true });
            await wait(1500);
            const told = game.messages.contents.slice(since).some((m) => m.flags?.["isaacs-hb-pf2e"]?.quartzSensed);
            await spell.delete();
            await place(ctx, ctx.targetTokenId, 1);
            return told;
        } })),
    // Quartz 3: a spell fails against you — your next Strike deals +2d6 force.
    ...[[{ quartz: 3 }, 1, [true, true, false], "a save against a spell succeeds: Quartz Charge, +2d6 force on the next Strike, then spent"],
        [{ quartz: 3 }, 99, [false, false, false], "control: the save fails, no charge"],
        [{ quartz: 2 }, 1, [false, false, false], "control: Quartz 2"]].map(([b, dc, want, note]) => ({ id: "QZ-3a", lv: 17, b, want, note,
        act: async (a) => {
            const me = () => game.actors.get(a.id);
            for (const e of me().itemTypes.effect.filter((x) => x.slug === "effect-quartz-charge")) await e.delete();
            await me().saves.reflex.roll({ dc: { value: dc }, skipDialog: true, extraRollOptions: ["origin:item:type:spell"] });
            const charged = !!(await until(() => me().itemTypes.effect.some((x) => x.slug === "effect-quartz-charge"), dc > 50 ? 1500 : 6000));
            const force = charged && /2d6 force/.test((await strikeRoll(a)).rolls[0].formula);
            await wait(800);
            const left = me().itemTypes.effect.some((x) => x.slug === "effect-quartz-charge");
            return [charged, force, left];
        } })),
    // Quartz 4: Prism Reflection — the caster's Will against the class DC, once a day.
    { id: "QZ-4b", lv: 17, b: { quartz: 4 }, act: async (a, t, ctx) => {
        const me = () => game.actors.get(a.id);
        await me().update({ "flags.isaacs-hb-pf2e.assimilator.used.-=prismReflection": null });
        untarget(); canvas.scene.tokens.get(ctx.targetTokenId).object.setTarget(true, { user: game.user, releaseOthers: true });
        const since = game.messages.size;
        await use(a, "prism-reflection", 3000);
        const fresh = game.messages.contents.slice(since);
        const save = fresh.find((m) => m.flags?.pf2e?.context?.type === "saving-throw" && m.actor?.id === t.id);
        const dc = me().getStatistic(me().class.slug)?.dc?.value;
        const card = fresh.find((m) => m.flags?.["isaacs-hb-pf2e"]?.prismReflection);
        const before2 = game.messages.size;
        await use(a, "prism-reflection", 2500);
        const again = game.messages.contents.slice(before2).some((m) => m.flags?.pf2e?.context?.type === "saving-throw");
        untarget();
        return [!!me().items.find((i) => i.slug === "prism-reflection"), save?.flags?.pf2e?.context?.dc?.value === dc,
            ["reflected", "negated"].includes(card?.flags["isaacs-hb-pf2e"].prismReflection.outcome), again];
    }, want: [true, true, true, false], note: "the caster's Will against the class DC; reflected or negated; a second use that day, refused" },
    // Platinum 4: "You cannot be slowed by magical effects" — the GM is asked, and one click removes it.
    ...[[{ platinum: 4 }, [true, false], "Platinum 4: the GM's card, and its click removes the slowed"],
        [{ platinum: 3 }, [false, true], "control: Platinum 3, no card and the slowed stays"]].map(([b, want, note]) => ({ id: "PT-4b", lv: 17, b, want, note,
        act: async (a) => {
            const me = () => game.actors.get(a.id);
            for (const c of me().itemTypes.condition.filter((x) => x.slug === "slowed")) await c.delete();
            // The badge moves a beat after the rebuild: straight after a Platinum 4 check it still reads 4.
            await until(() => me().getRollOptions().includes(`self:effect:substrate-platinum:${b.platinum}`), 6000);
            const since = game.messages.size;
            await me().createEmbeddedDocuments("Item", [game.pf2e.ConditionManager.getCondition("slowed").toObject()]);
            const card = await until(() => game.messages.contents.slice(since)
                .find((m) => m.flags?.["isaacs-hb-pf2e"]?.platinumSlowed), b.platinum >= 4 ? 6000 : 2000);
            if (card) document.querySelector(`li.chat-message[data-message-id="${card.id}"] button[data-action="isaacs-hb-platinum"]`)?.click();
            await wait(1500);
            const slowed = me().itemTypes.condition.some((x) => x.slug === "slowed");
            for (const c of me().itemTypes.condition.filter((x) => x.slug === "slowed")) await c.delete();
            return [!!card, slowed];
        } })),
    // Nickel's Aberrations: the Limb's type, the Organ's and the Mode's choices, the Maw on the Carapace Strike.
    { id: "NI-1b", lv: 17, b: { nickel: 1 }, c: { nickel: ["limb"] }, get: (a) => read.traits(a, "Aberrant Limb").filter((x) => /versatile/.test(x)).sort(),
        want: ["versatile-p", "versatile-s"], note: "any physical type, chosen on each Strike" },
    ...[["darkvision", [true, false, false, false]], ["scent", [false, "imprecise 30", false, false]],
        ["low-light", [false, null, true, true]]].map(([organ, want]) => ({ id: "NI-1c", lv: 17, b: { nickel: 1 },
        c: { nickel: ["organ"], nickelOrgan: organ }, want, note: `the Organ chosen as ${organ}`, act: async (a) => {
            await wait(800);
            const me = game.actors.get(a.id);
            const plus = (me.perception.modifiers ?? []).some((m) => m.slug === "aberrant-organ" && m.enabled);
            return [read.sense(me, "darkvision") !== null, organ === "scent" ? read.sense(me, "scent") : (organ === "low-light" ? read.sense(me, "scent") : false),
                read.sense(me, "low-light-vision") !== null, plus];
        } })),
    ...[["climb", [12, null]], ["swim", [null, 12]]].map(([mode, want]) => ({ id: "NI-1d", lv: 17, b: { nickel: 1 },
        c: { nickel: ["mode"], nickelMode: mode }, want, note: `the Mode chosen as ${mode}`,
        act: async (a) => { await wait(800); const me = game.actors.get(a.id); return [read.speed(me, "climb"), read.speed(me, "swim")]; } })),
    { id: "NI-1g", lv: 17, b: { nickel: 1 }, c: { nickel: ["maw"] }, feats: ["grasping-plates"], act: async (a) =>
        [read.traits(a).includes("deadly-d8"), read.traits(a, "Talons").includes("deadly-d8")],
    want: [true, false], note: "the Carapace Strike gains deadly d8; the Talons do not" },
    // Nickel 4: a bound Purple Substrate counting as Depth 4, in place of the third Aberration.
    { id: "NI-4a", lv: 17, b: { nickel: 4, quartz: 1 }, c: { nickel: ["limb", "organ", "maw"], nickelPurple: "quartz" }, act: async (a) => {
        await wait(800);
        const held = game.actors.get(a.id).itemTypes.effect.filter((e) => e.flags?.["isaacs-hb-pf2e"]?.assimilator?.aberration).length;
        return [derived(a).effective.quartz, held];
    }, want: [4, 2], note: "Quartz 1 counts as 4, and two Aberrations are held, not three" },
    { id: "NI-4a", lv: 17, b: { nickel: 4, quartz: 1 }, c: { nickel: ["limb", "organ", "maw"] }, act: async (a) => {
        await wait(800);
        const held = game.actors.get(a.id).itemTypes.effect.filter((e) => e.flags?.["isaacs-hb-pf2e"]?.assimilator?.aberration).length;
        return [derived(a).effective.quartz, held];
    }, want: [1, 3], note: "control: nothing chosen, Quartz 1 and three Aberrations" },
    // Chromium 2: the plate mends 1 Hit Point per hour of the world's clock (#90). Driven with clock values rather than
    // by advancing the world's own time, which would expire effects on the world's fixtures.
    ...[[{ chromium: 2 }, 3 * 3600, 3, "three hours: 3 Hit Points"], [{ chromium: 2 }, 3540, 0, "control: 59 minutes, none"],
        [{ chromium: 1 }, 3 * 3600, 0, "control: Chromium 1, none"]].map(([b, seconds, want, note]) => ({ id: "CR-2b", lv: 17, b, want, note,
        act: async (a) => {
            const C = game.modules.get("isaacs-hb-pf2e").api.assimilator.carapace;
            const plateOf = () => game.actors.get(a.id).itemTypes.armor.find((x) => x.slug === "living-plate");
            const now = game.time.worldTime;
            await plateOf().update({ "system.hp.value": plateOf().hitPoints.max - 5, "flags.isaacs-hb-pf2e.assimilator.repairedAt": now });
            const hp = plateOf().hitPoints.value;
            await C.selfRepair(game.actors.get(a.id), now + seconds);
            const mended = plateOf().hitPoints.value - hp;
            await plateOf().update({ "system.hp.value": plateOf().hitPoints.max, "flags.isaacs-hb-pf2e.assimilator.repairedAt": now });
            return mended;
        } })),
    // #91 — Black.
    // Onyx 1: +1 Stealth in dim light or darkness — the scene darkened, then lit.
    { id: "ON-1b", lv: 17, b: { onyx: 1 }, act: async (a) => {
        const scene = canvas.scene; const was = scene.environment.darknessLevel;
        const stealth = () => (game.actors.get(a.id).skills.stealth.modifiers ?? []).some((m) => m.slug === "onyx-stealth-1" && m.enabled);
        try {
            await scene.update({ "environment.darknessLevel": 0.8 });
            const dark = !!(await until(() => stealth(), 6000));
            await scene.update({ "environment.darknessLevel": 0 });
            const lit = !(await until(() => !stealth(), 6000));
            return [dark, lit];
        } finally { await scene.update({ "environment.darknessLevel": was }); }
    }, want: [true, false], note: "darkened scene: +1 item to Stealth; lit: none" },
    // Onyx 2: Shadow Mantle's darkness rides the token.
    { id: "ON-2a", lv: 17, b: { onyx: 2 }, act: async (a, t, ctx) => {
        canvas.scene.tokens.get(ctx.tokenId).object?.control({ releaseOthers: true });
        await AssimilatorRig.useWithArea(game.actors.get(a.id).items.find((i) => i.slug === "shadow-mantle"));
        await wait(1500);
        const tok = canvas.scene.tokens.get(ctx.tokenId);
        const light = [tok.light.negative, tok.light.dim];
        for (const e of game.actors.get(a.id).itemTypes.effect.filter((x) => x.slug === "effect-shadow-mantle")) await e.delete();
        await wait(800);
        return [...light, canvas.scene.tokens.get(ctx.tokenId).light.negative];
    }, want: [true, 20, false], note: "Shadow Mantle: the token sheds 20 feet of darkness; gone with the effect" },
    // Onyx 4: Shadow Step between two darknesses within 60 feet.
    { id: "ON-4a", lv: 17, b: { onyx: 4 }, apply: "effect-shadow-mantle", act: async (a, t, ctx) => {
        const M = game.modules.get("isaacs-hb-pf2e").api.assimilator.mutations;
        const scene = canvas.scene; const was = scene.environment.darknessLevel; const g = canvas.grid.size;
        const tok = () => canvas.scene.tokens.get(ctx.tokenId);
        const home = { x: tok()._source.x, y: tok()._source.y };
        const at = (dx) => ({ x: home.x + dx * g + g / 2, y: home.y - 3 * g + g / 2 });
        await scene.update({ "environment.darknessLevel": 0 });
        const [shade] = await scene.createEmbeddedDocuments("AmbientLight", [{ x: at(4).x, y: at(4).y, config: { dim: 10, bright: 0, negative: true } }]);
        const [far] = await scene.createEmbeddedDocuments("AmbientLight", [{ x: home.x + g / 2, y: home.y - 14 * g, config: { dim: 10, bright: 0, negative: true } }]);
        await wait(1200);
        try {
            const lit = await M.shadowStep(game.actors.get(a.id), at(-4));
            const tooFar = await M.shadowStep(game.actors.get(a.id), { x: home.x + g / 2, y: home.y - 14 * g });
            const into = await M.shadowStep(game.actors.get(a.id), at(4));
            await wait(600);
            const moved = tok()._source.x !== home.x || tok()._source.y !== home.y;
            return [lit, tooFar, into, moved];
        } finally {
            await scene.deleteEmbeddedDocuments("AmbientLight", [shade.id, far.id]);
            await scene.update({ "environment.darknessLevel": was });
            await tok().update({ x: home.x, y: home.y }, { animate: false, teleport: true });
        }
    }, want: [false, false, true, true], note: "a lit square: refused; 70 feet: refused; a darkness 20 feet off: stepped into" },
    // Jet 3: the corpse is marked.
    ...[[{ jet: 3 }, true, "Jet 3: the creature killed carries Carrion-Marked"], [{ jet: 2 }, false, "control: Jet 2"]].map(([b, want, note]) => ({
        id: "JE-3b", lv: 17, b, want, note, act: async (a, t, ctx) => {
            for (const e of game.actors.get(t.id).itemTypes.effect.filter((x) => x.slug === "effect-carrion-marked")) await e.delete();
            await hitWith(a, t, ctx, "30[slashing]", { hp: 5 });
            const marked = !!(await until(() => game.actors.get(t.id).itemTypes.effect.some((x) => x.slug === "effect-carrion-marked"), b.jet >= 3 ? 6000 : 1500));
            for (const e of game.actors.get(t.id).itemTypes.effect.filter((x) => x.slug === "effect-carrion-marked")) await e.delete();
            return marked;
        } })),
    // Lead 3: creatures within 10 feet take −1 status to spell attacks and spell DCs.
    ...[[{ lead: 3 }, [true, false], "Lead 3: the adjacent creature has the aura; one 40 feet away does not"],
        [{ lead: 2 }, [false, false], "control: Lead 2, no aura"]].map(([b, want, note]) => ({ id: "PB-3a", lv: 17, b, want, note,
        act: async (a, t, ctx) => {
            await place(ctx, ctx.bystanderTokenId, 8);
            await place(ctx, ctx.targetTokenId, 1);
            const has = (id) => game.actors.get(id).itemTypes.effect.some((x) => x.slug === "effect-null-weight-aura");
            const near = !!(await until(() => has(t.id), b.lead >= 3 ? 8000 : 2000));
            const farOff = has(ctx.bystanderId);
            await place(ctx, ctx.bystanderTokenId, 2);
            return [near, farOff];
        } })),
    // Manganese 4: a creature that ends its turn adjacent takes 1d6 persistent acid.
    ...[[{ manganese: 4 }, true, "Manganese 4: the adjacent target ends its turn and takes persistent acid"],
        [{ manganese: 3 }, false, "control: Manganese 3"]].map(([b, want, note]) => ({ id: "MN-4b", lv: 17, b, want, note,
        act: async (a, t, ctx) => inCombat(ctx, async (combat) => {
            for (const c of game.actors.get(t.id).itemTypes.condition) await c.delete();
            await combat.nextTurn(); await wait(600);
            await combat.nextTurn(); await wait(1800);
            const acid = game.actors.get(t.id).itemTypes.condition.some((c) => c.slug === "persistent-damage" && c.system.persistent?.damageType === "acid");
            for (const c of game.actors.get(t.id).itemTypes.condition) await c.delete();
            return acid;
        }) })),
    // Guide §4.5: the Instinct clause applies to "every Mutation you have, including Mutations of other colours".
    { id: "A-44", lv: 17, b: { ruby: 3, sapphire: 2 }, act: async (a) => [derived(a).instincts.primary, redOn(await strikeRoll(a))],
        want: ["red", 5], note: "Red Instinct; Blue's Sapphire 2 takes Red's +2 beside Ruby's +3" },
    { id: "A-44", lv: 17, b: { ruby: 3 }, act: async (a) => [derived(a).instincts.primary, redOn(await strikeRoll(a))],
        want: ["red", 3], note: "control: Ruby alone, +3" },
    { id: "I-1a", lv: 17, b: { ruby: 3, iron: 2, garnet: 2 }, act: async (a) => redOn(await strikeRoll(a)),
        want: 5, note: "Ruby 3 + Iron 2; Garnet's die does not fire on a creature that is not dying, so it adds nothing" },
    { id: "I-1a", lv: 17, b: { ruby: 3, silver: 2 }, targetTraits: ["undead", "fiend"], act: async (a) => redOn(await strikeRoll(a)),
        want: 5, note: "Silver's two rules both fire on an undead fiend; it is still one Mutation (+2)" },
    { id: "I-1b", lv: 17, b: { ruby: 3, iron: 2 }, act: async (a, t, ctx) => inCombat(ctx, async () => {
        const rolled = await strikeRoll(a);
        const first = redOn(rolled);
        const lost = await applyStrike(a, t, ctx, rolled);
        await wait(600);
        const second = redOn(await strikeRoll(a));
        if (second === 2 * first) return [first, second];
        const live = game.actors.get(t.id);
        return [first, second, { lost, temp: live.attributes.hp.temp, marked: live.getRollOptions().includes("self:damaged-this-encounter"),
            inCombat: !!game.combats.find((c) => c.combatants.some((x) => x.actorId === t.id)), hp: [live.hitPoints.value, live.hitPoints.max] }];
    }), want: [5, 10] },

    // Gold.
    { id: "I-2a", lv: 17, b: { citrine: 2, ruby: 1 }, c: { goldInstinct: "ruby" }, act: async (a) => derived(a).effective.ruby,
        want: 2 },
    { id: "I-2a", lv: 17, b: { citrine: 4, gold: 1, ruby: 4 }, c: { goldInstinct: "ruby" }, act: async (a) => derived(a).effective.ruby,
        want: 4, note: "never above the Depth cap" },
    // #86: "that Substrate counts as Depth 4 for that Strike" — until the next attack is rolled.
    { id: "I-2b", lv: 17, b: { citrine: 2, sapphire: 1 }, c: { goldInstinct: "sapphire" }, crit: true, act: async (a, t) => {
        const raised = await until(() => derived(a).effective.sapphire === 4, 6000);
        const cold = /1d6 cold/.test((await strikeRoll(a)).rolls[0].formula);
        // The next attack a miss, so it spends the raise without making another.
        await game.actors.get(t.id).update({ "system.attributes.ac.value": 99 });
        await read.strike(game.actors.get(a.id)).attack({ skipDialog: true });
        const spent = await until(() => derived(a).effective.sapphire === 2, 6000);
        return [!!raised, cold, !!spent];
    }, want: [true, true, true], note: "a critical: Sapphire (1, Gold's +1 makes 2) counts as 4 — its 1d6 cold — for the Strike; the next attack ends it" },
    { id: "I-2b", lv: 17, b: { citrine: 2, sapphire: 1 }, c: { goldInstinct: "sapphire" }, act: async (a, t) => {
        await game.actors.get(t.id).update({ "system.attributes.ac.value": 99 });
        await read.strike(game.actors.get(a.id)).attack({ skipDialog: true });
        await wait(1500);
        return derived(a).effective.sapphire;
    }, want: 2, note: "control: a miss raises nothing — Sapphire stays at Gold's 2" },
    { id: "I-2b", lv: 17, b: { citrine: 2, sapphire: 1 }, c: { goldInstinct: "sapphire" }, apply: "effect-carapace-broken", crit: true, act: async (a) => {
        await wait(2000);
        return derived(a).effective.sapphire;
    }, want: 2, note: "control: on a broken plate there is no raise — §4.3 would switch it off" },
    { id: "TO-4a", lv: 17, b: { topaz: 4, ruby: 1 }, crit: true, act: async (a) => {
        const crit = game.messages.contents.findLast((m) => m.flags?.pf2e?.context?.type === "attack-roll");
        const card = await until(() => game.messages.contents.findLast((m) => m.flags?.["isaacs-hb-pf2e"]?.assimilatorTopaz
            && m.timestamp >= crit.timestamp), 6000);
        const offered = card?.flags["isaacs-hb-pf2e"].assimilatorTopaz.options ?? [];
        document.querySelector(`li.chat-message[data-message-id="${card?.id}"] button[data-value="ruby"]`)?.click();
        const raised = await until(() => derived(a).effective.ruby === 4, 6000);
        return [offered, !!raised];
    }, want: [["ruby"], true], note: "a critical: the card offers the other Substrate, and the pick counts as 4" },
    { id: "TO-4a", lv: 17, b: { topaz: 3, ruby: 1 }, crit: true, act: async () => {
        await wait(2000);
        const crit = game.messages.contents.findLast((m) => m.flags?.pf2e?.context?.type === "attack-roll");
        return game.messages.contents.some((m) => m.flags?.["isaacs-hb-pf2e"]?.assimilatorTopaz && m.timestamp >= crit.timestamp);
    }, want: false, note: "control: Topaz 3 offers nothing" },
    { id: "AU-1b", lv: 17, b: { gold: 1, ruby: 2 }, c: { gold: ["ruby"] }, act: async (a) => [derived(a).effective.ruby,
        /1d6 fire/.test((await strikeRoll(a)).rolls[0].formula)], want: [3, true], note: "Ruby 2 chosen manifests at 3 — the whole Depth, its 1d6 fire with it" },
    { id: "AU-1b", lv: 17, b: { gold: 1, ruby: 2 }, act: async (a) => derived(a).effective.ruby, want: 2, note: "control: nothing chosen, Ruby stays 2" },
    { id: "AU-2a", lv: 17, b: { gold: 2, ruby: 1, iron: 1 }, c: { gold: ["ruby"] }, act: async (a, t, ctx) => {
        const me = () => game.actors.get(a.id);
        const outside = (await Engine.choose(me(), "gold", ["iron"])).ok ?? false;
        return inCombat(ctx, async () => {
            const first = (await Engine.choose(me(), "gold", ["iron"])).ok ?? false;
            await wait(800);
            const iron = derived(a).effective.iron;
            const second = (await Engine.choose(me(), "gold", ["ruby"])).ok ?? false;
            return [outside, first, iron, second];
        });
    }, want: [false, true, 2, false], note: "outside an encounter: refused; in one: once, and Iron rises; a second time: refused" },
    { id: "AU-2a", lv: 17, b: { gold: 1, ruby: 1, iron: 1 }, c: { gold: ["ruby"] }, act: async (a, t, ctx) =>
        inCombat(ctx, async () => (await Engine.choose(game.actors.get(a.id), "gold", ["iron"])).ok ?? false),
    want: false, note: "control: Gold 1 may not choose again" },
    // Citrine 2: Gilded Chance rerolls the last failed check, +2.
    ...[[2, true], [1, false]].map(([d, plus]) => ({ id: "CI-2b", lv: 17, b: { citrine: d }, act: async (a) => {
        const me = () => game.actors.get(a.id);
        await me().skills.athletics.roll({ dc: { value: 99 }, skipDialog: true });
        await wait(800);
        await use(a, "gilded-chance", 3000);
        const reroll = game.messages.contents.slice(-6).findLast((m) => (m.rolls ?? []).some((r) => r.options?.isReroll));
        const roll = reroll?.rolls?.find((r) => r.options?.isReroll);
        const gilded = (roll?.terms ?? []).some((x) => x.number === 2 && x.options?.flavor === "Gilded Chance");
        return [!!roll, gilded];
    }, want: [true, plus], note: plus ? "Citrine 2: the reroll carries +2" : "control: Citrine 1 rerolls without it" })),
    // Citrine 3: an enemy's critical save against you, within 30 feet, is a success — once an encounter.
    { id: "CI-3a", lv: 17, b: { citrine: 3 }, act: async (a, t, ctx) => inCombat(ctx, async () => {
        // An earlier check leaves the target at Fortitude −40; this one needs a critical success.
        await game.actors.get(t.id).update({ "system.saves.fortitude.value": 10 });
        // Whether Citrine rewrote the card, not the bare outcome: a natural 1 turns a critical into a success by itself.
        const save = async (who) => {
            await who.saves.fortitude.roll({ dc: { value: -30 }, origin: game.actors.get(a.id), skipDialog: true });
            await wait(1200);
            return !!game.messages.contents.at(-1).flags?.["isaacs-hb-pf2e"]?.citrine;
        };
        const first = await save(game.actors.get(t.id));
        const second = await save(game.actors.get(t.id));
        return [first, second];
    }), want: [true, false], note: "adjacent: the first critical is turned to a success; the second that encounter stands" },
    { id: "CI-3a", lv: 17, b: { citrine: 3 }, act: async (a, t, ctx) => inCombat(ctx, async () => {
        await place(ctx, ctx.bystanderTokenId, 8);
        const by = game.actors.get(ctx.bystanderId);
        await by.update({ "system.details.alliance": "opposition", "system.saves.fortitude.value": 10 });
        await by.saves.fortitude.roll({ dc: { value: -30 }, origin: game.actors.get(a.id), skipDialog: true });
        await wait(1200);
        const rewritten = !!game.messages.contents.at(-1).flags?.["isaacs-hb-pf2e"]?.citrine;
        const outcome = rewritten ? "rewritten" : "stands";
        // The distance as measured, beside the outcome: a move that did not land would put it within 30 feet.
        const me = canvas.scene.tokens.get(ctx.tokenId).object;
        const it = canvas.scene.tokens.get(ctx.bystanderTokenId).object;
        const feet = Math.round(canvas.grid.measurePath([me.center, it.center]).distance);
        await place(ctx, ctx.bystanderTokenId, 2);
        return feet > 30 ? outcome : `moved only to ${feet} feet — ${outcome}`;
    }), want: "stands", note: "control: 40 feet away, the critical stands" },

    // Orange.
    { id: "I-3a", lv: 17, b: { carnelian: 3, ruby: 2 }, act: async (a, t, ctx) => inCombat(ctx, async () => {
        const tok = canvas.scene.tokens.get(ctx.tokenId);
        await tok.update({ y: tok._source.y + canvas.grid.size }, { animate: false });
        await wait(1200);
        const primed = effects(game.actors.get(a.id), /kinetic-surge/).length;
        await tok.update({ y: tok._source.y - canvas.grid.size }, { animate: false });
        await wait(1200);
        const once = game.messages.contents.slice(-4).filter((m) => m.content?.includes("Orange Instinct")).length;
        const m = await strikeRoll(a);
        // pf2e merges it with Ruby's d4 into "2d4 fire", so the die is read off the roll, not the formula.
        const die = (m.flags.pf2e.dice ?? []).find((d) => d.slug === "kinetic-surge" && d.enabled);
        return [primed, once, die ? `${die.diceNumber}${die.dieSize} ${die.damageType}` : null, effects(game.actors.get(a.id), /kinetic-surge/).length];
    }), want: [1, 1, "1d4 fire", 0], note: "primed by the first Stride, not the second; +1d4 of Ruby's fire; spent" },
    { id: "I-3b", lv: 17, b: { carnelian: 1, amber: 1, ruby: 1 }, act: async (a) => orangeSpeed(a), want: 10,
        note: "two bound Orange Substrates, beside Carnelian's own +5" },

    // Blue.
    { id: "I-4a", lv: 17, b: { sapphire: 3, ruby: 2 }, act: async (a, t, ctx) => {
        for (const e of t.itemTypes.effect.filter((x) => x.slug === "effect-studied")) await e.delete();
        canvas.scene.tokens.get(ctx.targetTokenId).object?.setTarget(true, { user: game.user, releaseOthers: true });
        canvas.scene.tokens.get(ctx.tokenId).object?.control({ releaseOthers: true });
        await game.pf2e.rollItemMacro(game.actors.get(a.id).items.find((i) => i.slug === "study").uuid);
        await wait(2000);
        return effects(game.actors.get(t.id), /effect-studied/).length;
    }, want: 1 },
    { id: "I-4b", lv: 17, b: { sapphire: 3, ruby: 2 }, act: async (a, t, ctx) => {
        await t.update({ "system.attributes.resistances": [{ type: "physical", value: 10 }] });
        for (const e of t.itemTypes.effect.filter((x) => x.slug === "effect-studied")) await e.delete();
        const m = await strikeRoll(a);
        const plain = await applyStrike(a, t, ctx, m);
        await AssimilatorDamageRef().mark(game.actors.get(t.id), "effect-studied");
        const studied = await applyStrike(a, t, ctx, m);
        await game.actors.get(t.id).update({ "system.attributes.resistances": [] });
        // Resistance takes no more than there is: what 10 → 4 should give back depends on the physical rolled.
        const physical = m.rolls[0].instances.filter((i) => ["bludgeoning", "piercing", "slashing"].includes(i.type))
            .reduce((sum, i) => sum + i.total, 0);
        return [studied - plain, Math.min(10, physical) - Math.min(4, physical)];
    }, want: (v) => v[0] === v[1] && v[1] > 0, note: "physical resistance 10 counts 6 lower (twice Sapphire 3) against the same Strike" },
    { id: "I-4b", lv: 17, b: { sapphire: 3, ruby: 2 }, act: async (a, t, ctx) => {
        await hitSelf(a, t, ctx, "1[slashing]");
        const claw = () => game.actors.get(t.id).system.actions.find((s) => s.label === "Claw");
        canvas.scene.tokens.get(ctx.tokenId).object?.setTarget(true, { user: game.user, releaseOthers: true });
        for (const e of t.itemTypes.effect.filter((x) => x.slug === "effect-studied")) await e.delete();
        await claw().attack({ skipDialog: true }); await wait(800);
        const before = game.messages.contents.at(-1).flags.pf2e.context.dc.value;
        await AssimilatorDamageRef().mark(game.actors.get(t.id), "effect-studied"); await wait(500);
        await claw().attack({ skipDialog: true }); await wait(800);
        const after = game.messages.contents.at(-1).flags.pf2e.context.dc.value;
        return after - before;
    }, want: 1, note: "+1 circumstance to AC against the Studied creature's attack" },
    { id: "I-4c", lv: 17, b: { sapphire: 3, ruby: 2 }, act: async (a, t, ctx) => {
        const study = async (tokenId) => {
            canvas.scene.tokens.get(tokenId).object?.setTarget(true, { user: game.user, releaseOthers: true });
            canvas.scene.tokens.get(ctx.tokenId).object?.control({ releaseOthers: true });
            await game.pf2e.rollItemMacro(game.actors.get(a.id).items.find((i) => i.slug === "study").uuid);
            await wait(2500);
        };
        await study(ctx.targetTokenId);
        await study(ctx.bystanderTokenId);
        return [effects(game.actors.get(ctx.bystanderId), /effect-studied/).length, effects(game.actors.get(t.id), /effect-studied/).length];
    }, want: [1, 0], note: "Studying the bystander ends the target's" },

    // Purple.
    { id: "I-5a", lv: 17, b: { amethyst: 2, ruby: 1 }, act: async (a) => read.strike(a).item.system.traits.value.includes("magical"),
        want: true },
    { id: "I-5b", lv: 17, b: { amethyst: 3, ruby: 1, iron: 1 }, c: { purpleUp: "ruby", purpleDown: "iron" },
        act: async (a) => [derived(a).effective.ruby, derived(a).effective.iron ?? 0, derived(a).effective.amethyst],
        want: [2, 0, 3], note: "Ruby one higher; Iron, rolled, one lower (Depth 1 → not today)" },
    { id: "I-5b", lv: 17, b: { amethyst: 3, ruby: 1, iron: 1 }, c: { purpleUp: "ruby" }, act: async (a) => {
        const rolled = new Set();
        for (let i = 0; i < 30; i++) rolled.add(Engine.rollPurpleDown(Engine.state(game.actors.get(a.id))));
        return [...rolled].sort();
    }, want: ["amethyst", "iron"], note: "the lowered one is rolled among the others, never the raised one" },

    // Green.
    { id: "I-6a", lv: 17, b: { emerald: 3, ruby: 2 }, act: async (a, t, ctx) => {
        await game.actors.get(a.id).update({ "system.attributes.hp.temp": 0 });
        await applyStrike(a, t, ctx, await strikeRoll(a));
        return game.actors.get(a.id).attributes.hp.temp;
    }, want: 2, note: "Ruby 2 dealt the damage; Emerald adds none" },
    { id: "I-6b", lv: 17, b: { jade: 3, chromium: 1, ruby: 2 }, act: async (a, t, ctx) => inCombat(ctx, async (combat) => {
        const before = game.messages.size;
        await combat.nextRound(); await wait(3000);
        // pf2e posts fast healing as a healing roll at the start of the turn, for the table to apply.
        const roll = game.messages.contents.slice(before).find((m) => m.speaker?.actor === a.id
            && /fast healing/i.test(m.flavor ?? "") && /Green/.test(m.flavor ?? ""));
        return roll?.rolls[0].total ?? null;
    }), want: 2, note: "two bound Green Substrates: pf2e's fast healing roll at the start of its turn" },
    { id: "I-6b", lv: 17, b: { emerald: 1, jade: 2, chromium: 1 }, get: (a) => read.fastHealing(a), want: [3],
        note: "only the higher of the Instinct's 3 and Emerald's 1 applies" },
    { id: "I-6b", lv: 17, b: { emerald: 3, jade: 1 }, get: (a) => read.fastHealing(a), want: [5],
        note: "…and Emerald's 5 over the Instinct's 2" },

    // Black.
    { id: "I-7a", lv: 17, b: { onyx: 3, ruby: 2 }, act: async (a, t, ctx) => {
        await applyStrike(a, t, ctx, await strikeRoll(a));
        const card = lastCard("siphon");
        if (!card || !(await clickCard(card, "will"))) return "no card";
        const mod = (x) => x.saves.will.modifiers.filter((m) => m.slug.startsWith("siphon") && m.enabled).reduce((s, m) => s + m.modifier, 0);
        return [mod(game.actors.get(t.id)), mod(game.actors.get(a.id))];
    }, want: [-1, 1] },
    { id: "I-7b", lv: 17, b: { onyx: 4, ruby: 3 }, act: async (a, t, ctx) => {
        await applyStrike(a, t, ctx, await strikeRoll(a));
        const card = lastCard("siphon");
        if (!card || !(await clickCard(card, "ac"))) return "no card";
        const mod = (x) => x.armorClass.modifiers.filter((m) => m.slug.startsWith("siphon") && m.enabled).reduce((s, m) => s + m.modifier, 0);
        return [mod(game.actors.get(t.id)), mod(game.actors.get(a.id))];
    }, want: [-2, 2], note: "Ruby 3 dealt it: −2 / +2, chosen as AC" },

    // White.
    { id: "I-8a", lv: 17, b: { pearl: 3, ruby: 2 }, act: async (a, t, ctx) => {
        const by = game.actors.get(ctx.bystanderId);
        await by.update({ "system.details.alliance": "party", "system.attributes.hp.temp": 0 });
        await applyStrike(a, t, ctx, await strikeRoll(a));
        const temp = game.actors.get(by.id).attributes.hp.temp;
        await by.update({ "system.details.alliance": "opposition" });
        return temp;
    }, want: 2, note: "the one ally within 30 feet" },
    { id: "I-8b", lv: 17, b: { pearl: 3, ruby: 2 }, act: async (a, t, ctx) => {
        const me = game.actors.get(a.id);
        await me.increaseCondition("frightened", { value: 2 });
        untarget();
        const purify = () => game.actors.get(a.id).items.find((i) => i.slug === "purify");
        const max = purify().system.frequency.max;
        game.pf2e.rollItemMacro(purify().uuid);
        const answered = await answerDialog("Frightened 2") || await answerDialog("Frightened");
        return [max, answered, game.actors.get(a.id).itemTypes.condition.some((c) => c.slug === "frightened"),
            purify().system.frequency.value];
    }, want: [3, true, false, 2], note: "three a day at highest Depth 3; one spent ending frightened on itself" },

    // Gray.
    { id: "I-9a", lv: 17, b: { steel: 3, iron: 2 }, act: async (a) => {
        const plate = game.actors.get(a.id).itemTypes.armor.find((x) => x.slug === "living-plate");
        return plate.system.hardness - (plate._source.system.hardness ?? 0) - derived(a).substrateHardness;
    }, want: 5, note: "Steel 3 + Iron 2, over the Substrates' own Hardness" },
    // The class's whole Hardness line at once: Hematite tips the Instinct from White to Gray.
    { id: "A-27a", lv: 17, b: { diamond: 3, steel: 2, hematite: 2 }, act: async (a) =>
        [derived(a).instincts.primary, game.actors.get(a.id).itemTypes.armor.find((x) => x.slug === "living-plate").system.hardness],
    want: ["gray", 12], note: "2 + Diamond's 8 (the highest, not 8 + 5) + Steel's metal Depth 2" },
    { id: "A-27a", lv: 17, b: { diamond: 3, steel: 2 }, act: async (a) =>
        [derived(a).instincts.primary, game.actors.get(a.id).itemTypes.armor.find((x) => x.slug === "living-plate").system.hardness],
    want: ["white", 10], note: "control: without Hematite the Instinct is White and the Gray term is gone" },
    { id: "I-9b", lv: 17, b: { steel: 3, ruby: 2 }, act: async (a, t, ctx) => {
        for (const e of game.actors.get(a.id).itemTypes.effect.filter((x) => x.slug === "effect-integrated-plating")) await e.delete();
        const m = await strikeRoll(a); await wait(600);
        const plating = game.actors.get(a.id).itemTypes.effect.find((x) => x.slug === "effect-integrated-plating");
        const inRoll = Math.max(0, ...Object.values(InstinctsRef().mutationsInRoll(m.rolls[0], game.actors.get(a.id))));
        const taken = await hitSelf(game.actors.get(a.id), t, ctx, "10[slashing]");
        return [plating?.system.badge?.value, inRoll, taken];
    }, want: (v) => v[0] === v[1] && v[0] >= 2 && v[2] === 10 - v[0], note: "resistance equal to the deepest Mutation in the Strike" },

    // Electrum.
    { id: "EL-1a", lv: 17, b: { electrum: 1, ruby: 2 }, act: async (a) => {
        const ok = (await Engine.choose(game.actors.get(a.id), "electrum", "green")).ok;
        return [ok, Engine.state(game.actors.get(a.id)).choices.electrum];
    }, want: [true, "green"] },
    { id: "EL-1b", lv: 17, b: { carnelian: 2, electrum: 1 }, c: { electrum: "orange" }, act: async (a) =>
        [derived(a).instincts.primary, derived(a).colourCount.orange, orangeSpeed(a)], want: ["orange", 2, 10],
    note: "Electrum counts as Orange for the Speed; its Mass stays Gold's" },
    { id: "EL-3a", lv: 17, b: { ruby: 4, electrum: 3 }, c: { electrum: "green" }, act: async (a, t, ctx) => {
        await game.actors.get(a.id).update({ "system.attributes.hp.temp": 0 });
        const m = await strikeRoll(a);
        await applyStrike(a, t, ctx, m);
        return [instinctEffects(a), redOn(m), game.actors.get(a.id).attributes.hp.temp];
    }, want: [["green", "red"], 2, 2], note: "Red and Green both, at half: Ruby 4 gives +2 and 2 temporary Hit Points" },
    { id: "EL-4a", lv: 17, b: { ruby: 4, iron: 1, electrum: 4 }, c: { electrum: "green" }, act: async (a, t, ctx) => {
        await game.actors.get(a.id).update({ "system.attributes.hp.temp": 0 });
        const m = await strikeRoll(a);
        await applyStrike(a, t, ctx, m);
        return [instinctEffects(a), redOn(m), game.actors.get(a.id).attributes.hp.temp];
    }, want: [["green", "red"], 5, 4], note: "both at full: Ruby 4 + Iron 1, and 4 temporary Hit Points" },

    // Pearl's Cleansing Tide, through the same picker.
    { id: "PE-2a", lv: 17, b: { pearl: 2 }, act: async (a) => {
        const me = game.actors.get(a.id);
        await me.increaseCondition("frightened", { value: 1 });
        await me.increaseCondition("clumsy", { value: 2 });
        untarget();
        game.pf2e.rollItemMacro(me.items.find((i) => i.slug === "cleansing-tide").uuid);
        await wait(800);
        const offered = [...document.querySelectorAll(".application button")].map((b) => b.textContent.trim());
        const answered = await answerDialog("Frightened 1") || await answerDialog("Frightened");
        return [offered.some((x) => /Clumsy/.test(x)), answered,
            game.actors.get(a.id).itemTypes.condition.map((c) => c.slug).sort()];
    }, want: [false, true, ["clumsy"]], note: "only value-1 conditions are offered; frightened 1 ends" },
    // Pearl 3: Cleansing Tide reaches 30 feet, and may lower an affliction's stage by 1 (#92).
    ...[[{ pearl: 3 }, [false, true, true, 2], "Pearl 3: 40 feet refused; at 30 feet the poison is offered and eases from stage 3 to 2"],
        [{ pearl: 2 }, [false, false, false, 3], "control: Pearl 2 — 30 feet refused; adjacent, no affliction is offered"]].map(([b, want, note]) => ({
        id: "PE-3a", lv: 17, b, want, note, act: async (a, t, ctx) => {
            const target = () => game.actors.get(t.id);
            for (const e of target().itemTypes.effect.filter((x) => x.name === "ZZ Rig Poison")) await e.delete();
            const [poison] = await target().createEmbeddedDocuments("Item", [{ name: "ZZ Rig Poison", type: "effect",
                system: { badge: { type: "counter", value: 3 }, traits: { value: ["poison"] } } }]);
            try {
                const far = await tide(a, ctx, 8);
                const thirty = await tide(a, ctx, 6);
                if (!thirty) await tide(a, ctx, 1);
                const offered = await answerDialog("ZZ Rig Poison (stage 3)");
                await wait(800);
                return [far, thirty, offered, target().items.get(poison.id)?.system.badge?.value ?? 0];
            } finally {
                closeTide(); untarget();
                for (const e of target().itemTypes.effect.filter((x) => x.name === "ZZ Rig Poison")) await e.delete();
                await place(ctx, ctx.targetTokenId, 1);
            }
        } })),
    // Pearl 4: Cleansing Tide may counteract a spell effect of 4th rank or lower (#92).
    ...[[{ pearl: 4 }, [true, false, true], "Pearl 4: the rank-2 spell effect is offered and counteracted; the rank-5 one is not offered"],
        [{ pearl: 3 }, [false, false, false], "control: Pearl 3 offers no spell effect"]].map(([b, want, note]) => ({
        id: "PE-4a", lv: 17, b, want, note, act: async (a, t, ctx) => {
            const target = () => game.actors.get(t.id);
            const spells = () => target().itemTypes.effect.filter((x) => /ZZ (Ward|Aegis)/.test(x.name));
            for (const e of spells()) await e.delete();
            const [ward] = await target().createEmbeddedDocuments("Item", [2, 5].map((rank) => ({
                name: `Spell Effect: ZZ ${rank === 2 ? "Ward" : "Aegis"}`, type: "effect",
                system: { level: { value: rank }, fromSpell: true, duration: { value: 10, unit: "minutes" } } })));
            try {
                await tide(a, ctx, 1);
                await wait(400);
                const offered = [...document.querySelectorAll(".application button")].map((x) => x.textContent.trim());
                const aegis = offered.some((x) => /ZZ Aegis/.test(x));
                const picked = await answerDialog("Counteract Spell Effect: ZZ Ward (rank 2)");
                const gone = picked && !!(await until(() => !target().items.get(ward.id), 10000));
                return [picked, aegis, gone];
            } finally {
                closeTide(); untarget();
                for (const e of spells()) await e.delete();
            }
        } })),
];

/** Target the rig's target `dx` squares off and use Cleansing Tide; true when its card posted — the use was not refused. */
async function tide(a, ctx, dx) {
    closeTide();
    await place(ctx, ctx.targetTokenId, dx);
    untarget();
    canvas.scene.tokens.get(ctx.targetTokenId).object.setTarget(true, { user: game.user, releaseOthers: true });
    const since = game.messages.size;
    game.pf2e.rollItemMacro(game.actors.get(a.id).items.find((i) => i.slug === "cleansing-tide").uuid);
    await wait(1200);
    return game.messages.contents.slice(since).some((m) => m.item?.slug === "cleansing-tide");
}
const closeTide = () => [...foundry.applications.instances.values()]
    .filter((x) => x.options?.window?.title?.startsWith("Cleansing Tide")).forEach((x) => x.close());

/** Poll `fn` until it is truthy or `ms` has passed; return its last value. */
async function until(fn, ms = 8000) {
    const end = Date.now() + ms;
    let value = await fn();
    while (!value && Date.now() < end) {
        await wait(250);
        value = await fn();
    }
    return value;
}

/* -------------------------------------------------------------------------------------------- */
/*  Phase 5: the Bonds                                                                          */
/* -------------------------------------------------------------------------------------------- */

const bondOn = (a, slug) => game.actors.get(a.id).getRollOptions().includes(`assimilator:bond:${slug}`);
const strikeItem = (a, label) => read.strike(game.actors.get(a.id), label)?.item;

/** Apply `formula` to the target as the Assimilator's (named) Strike; return what it lost. */
async function hitWith(a, t, ctx, formula, { label, hp = 900, tokenId } = {}) {
    const victim = tokenId ? canvas.scene.tokens.get(tokenId).actor : game.actors.get(t.id);
    await victim.update({ "system.attributes.hp.value": hp });
    const roll = await new (DamageRoll())(formula).evaluate();
    await victim.applyDamage({ damage: roll, token: canvas.scene.tokens.get(tokenId ?? ctx.targetTokenId), item: strikeItem(a, label) });
    await wait(1200);
    return hp - (tokenId ? canvas.scene.tokens.get(tokenId).actor : game.actors.get(t.id)).hitPoints.value;
}

async function setResist(t, resistances = [], immunities = []) {
    await game.actors.get(t.id).update({ "system.attributes.resistances": resistances, "system.attributes.immunities": immunities });
}

const BOND_PAIRS = [
    ["molten-carapace", "ruby", "iron"], ["conduction", "ruby", "copper"], ["solar-core", "ruby", "gold"],
    ["living-flame", "ruby", "emerald"], ["blackfire", "ruby", "onyx"], ["exsanguinary", "garnet", "jet"],
    ["second-heart", "garnet", "emerald"], ["siege-frame", "iron", "steel"], ["lightning-lash", "copper", "cobalt"],
    ["crowned-fortune", "topaz", "citrine"], ["transmutation", "gold", "electrum"], ["chimera", "electrum", "nickel"],
    ["quicksilver-gait", "carnelian", "mercury"], ["storm-battery", "amber", "cobalt"], ["hammerform", "bronze", "iron"],
    ["cold-reading", "sapphire", "lapis-lazuli"], ["rime-flow", "sapphire", "mercury"], ["blind-hunter", "tin", "onyx"],
    ["mindstorm", "amethyst", "quartz"], ["ascension", "platinum", "aluminium"], ["runaway-growth", "nickel", "emerald"],
    ["chitin-bloom", "emerald", "chromium"], ["immune-system", "jade", "zinc"], ["null-shroud", "onyx", "lead"],
    ["rot", "jet", "manganese"], ["adamant-shell", "diamond", "steel"], ["cleansing-light", "pearl", "magnesium"],
    ["living-armour", "hematite", "moonstone"], ["reapers-edge", "silver", "jet"], ["impossible-body", "diamond", "mercury"],
];

const BOND_CHECKS = [
    // Every Bond: in force with both at 2 and slotted; suppressed with either at 1; back when fed again.
    { id: "B-all", lv: 17, b: { ruby: 1 }, act: async (a) => {
        const wrong = [];
        for (const [slug, x, y] of BOND_PAIRS) {
            for (const [depths, want] of [[{ [x]: 2, [y]: 2 }, true], [{ [x]: 1, [y]: 2 }, false], [{ [x]: 2, [y]: 2 }, true]]) {
                const st = Engine.state(game.actors.get(a.id));
                st.substrates = depths; st.bonds = [slug]; st.instinct = null; st.choices = {};
                await Engine.write(game.actors.get(a.id), st); await Engine.rebuild(game.actors.get(a.id));
                if (bondOn(a, slug) !== want) wrong.push(`${slug}:${JSON.stringify(depths)}`);
            }
        }
        return wrong;
    }, want: [], note: "all thirty: in force, suppressed below Depth 2, back when fed" },
    { id: "EL-2a", lv: 17, b: { ruby: 2, electrum: 2 }, bonds: ["molten-carapace"], c: { electrumBond: "molten-carapace" },
        act: async (a) => {
            const standing = bondOn(a, "molten-carapace");
            const st = Engine.state(game.actors.get(a.id)); st.choices = {};
            await Engine.write(game.actors.get(a.id), st); await Engine.rebuild(game.actors.get(a.id));
            return [standing, bondOn(a, "molten-carapace")];
        }, want: [true, false], note: "Electrum stands in for Iron when it names Molten Carapace; not otherwise" },

    { id: "B-02a", lv: 17, b: { ruby: 2, copper: 2 }, bonds: ["conduction"], act: async (a, t, ctx) => {
        await setResist(t, [{ type: "fire", value: 10 }]);
        const none = await hitWith(a, t, ctx, "10[fire]");
        await setResist(t, [{ type: "fire", value: 10 }, { type: "electricity", value: 5 }]);
        const lower = await hitWith(a, t, ctx, "10[fire]");
        await setResist(t);
        return [none, lower];
    }, want: [10, 5], note: "fire resistance 10 meets electricity's 0, then its 5" },
    { id: "B-02b", lv: 17, b: { ruby: 2, copper: 2 }, bonds: ["conduction"], act: async (a, t, ctx) => {
        const bare = await hitWith(a, t, ctx, "1d1[fire]");
        const pack = game.packs.get("pf2e.equipment-srd");
        const src = (await pack.getDocument((await pack.getIndex()).find((e) => e.name === "Chain Mail")._id)).toObject();
        src.system.equipped = { carryType: "worn", invested: null, inSlot: true };
        const [mail] = await game.actors.get(t.id).createEmbeddedDocuments("Item", [src]);
        const armoured = await hitWith(a, t, ctx, "1d1[fire]");
        await mail.delete();
        return [bare, armoured];
    }, want: [1, 3], note: "one fire die: +2 against chain mail" },
    { id: "B-03a", lv: 17, b: { ruby: 2, gold: 2 }, bonds: ["solar-core"], act: async (a, t, ctx) => inCombat(ctx, async () => {
        canvas.scene.tokens.get(ctx.tokenId).object?.control({ releaseOthers: true });
        const ignite = () => game.actors.get(a.id).items.find((i) => i.slug === "ignite-the-solar-core");
        await game.pf2e.rollItemMacro(ignite().uuid); await wait(2000);
        const lit = effects(game.actors.get(a.id), /effect-solar-core/).length;
        const light = canvas.scene.tokens.get(ctx.tokenId).light.bright;
        const f = (await strikeRoll(a)).rolls[0].formula;
        await game.pf2e.rollItemMacro(ignite().uuid); await wait(1500);
        return [lit, light, /1d6 fire/.test(f), effects(game.actors.get(a.id), /effect-solar-core/).length];
    }), want: [1, 60, true, 1], note: "Ruby's d4 is a d6; bright 60; a second ignition this encounter is refused" },
    { id: "B-03b", lv: 17, b: { ruby: 2, gold: 2 }, bonds: ["solar-core"], act: async (a, t, ctx) => inCombat(ctx, async (combat) => {
        await AssimilatorDamageRef().mark(game.actors.get(a.id), "effect-solar-core");
        await game.actors.get(a.id).update({ "system.attributes.hp.value": 100 });
        await combat.nextRound(); await wait(2500);
        const lost = 100 - game.actors.get(a.id).hitPoints.value;
        return lost >= 1 && lost <= 6;
    }), want: true, note: "1d6 fire at the start of its turn" },
    { id: "B-04", lv: 17, b: { ruby: 2, emerald: 2 }, bonds: ["living-flame"], act: async (a, t, ctx) => {
        const before = read.fastHealing(game.actors.get(a.id));
        await hitWith(a, t, ctx, "1d6[persistent,fire]");
        await wait(1000);
        const dealing = read.fastHealing(game.actors.get(a.id));
        for (const c of game.actors.get(t.id).itemTypes.condition) await c.delete();
        await wait(800);
        return [before, dealing, read.fastHealing(game.actors.get(a.id))];
    }, want: [[2], [2, 5], [2]], note: "+5 while its persistent fire burns someone; gone when it ends" },
    { id: "B-05a", lv: 17, b: { ruby: 2, onyx: 2 }, bonds: ["blackfire"], act: async (a, t, ctx) => {
        await setResist(t, [{ type: "fire", value: 10 }]);
        const taken = await hitWith(a, t, ctx, "10[fire]");
        await setResist(t);
        const light = canvas.scene.tokens.get(ctx.tokenId).light;
        return [taken, !!light.negative];
    }, want: [10, true], note: "fire meets void's resistance; the light is darkness" },
    { id: "B-05b", lv: 17, b: { ruby: 2, onyx: 2 }, bonds: ["blackfire"], act: async (a, t, ctx) => {
        await game.actors.get(a.id).update({ "system.attributes.hp.value": 50 });
        await hitWith(a, t, ctx, "10[fire]", { hp: 5 });
        return game.actors.get(a.id).hitPoints.value - 50;
    }, want: 17, note: "a kill by fire heals the level" },
    { id: "B-06", lv: 17, b: { garnet: 2, jet: 2 }, bonds: ["exsanguinary"], act: async (a, t, ctx) => {
        await hitWith(a, t, ctx, "1d6[persistent,bleed]");
        const bleed = game.actors.get(t.id).itemTypes.condition.find((c) => c.slug === "persistent-damage");
        await game.actors.get(a.id).update({ "system.attributes.hp.value": 50 });
        // The tick is the condition's own persistent roll: bleed outside persistent damage deals nothing in pf2e.
        const roll = await bleed.system.persistent.damage.clone().evaluate();
        await game.actors.get(t.id).applyDamage({ damage: roll, token: canvas.scene.tokens.get(ctx.targetTokenId), item: bleed });
        await wait(1200);
        return [game.actors.get(a.id).hitPoints.value - 50 === roll.total, roll.total > 0];
    }, want: [true, true], note: "a bleed tick heals exactly what it dealt" },
    { id: "B-07", lv: 17, b: { garnet: 2, emerald: 2 }, bonds: ["second-heart"], act: async (a) => {
        await game.actors.get(a.id).update({ "system.attributes.hp.value": 0, "flags.isaacs-hb-pf2e.assimilator.-=used": null });
        await game.actors.get(a.id).increaseCondition("dying", { value: 4 });
        await until(() => game.actors.get(a.id).itemTypes.condition.some((c) => c.slug === "stunned")
            && !game.actors.get(a.id).itemTypes.condition.some((c) => c.slug === "dying"), 10000);
        const me = game.actors.get(a.id);
        return [me.hitPoints.value, me.itemTypes.condition.some((c) => c.slug === "stunned"), me.itemTypes.condition.some((c) => c.slug === "dying")];
    }, want: [1, true, false] },
    { id: "B-08", lv: 17, b: { iron: 2, steel: 2 }, bonds: ["siege-frame"], act: async (a, t, ctx) => {
        const [wall] = await Actor.create([{ name: "ZZ Rig — Wall", type: "hazard",
            system: { attributes: { hp: { value: 100, max: 100 }, hardness: 15 } } }]);
        const me = canvas.scene.tokens.get(ctx.tokenId);
        const [tok] = await canvas.scene.createEmbeddedDocuments("Token", [(await wall.getTokenDocument({ x: me.x, y: me.y + canvas.grid.size })).toObject()]);
        const roll = await new (DamageRoll())("20[bludgeoning]").evaluate();
        await wall.applyDamage({ damage: roll, token: tok, item: strikeItem(a) });
        await wait(1200);
        const lost = 100 - game.actors.get(wall.id).hitPoints.value;
        await canvas.scene.deleteEmbeddedDocuments("Token", [tok.id]); await wall.delete();
        return lost;
    }, want: 15, note: "Hardness 15 counts as 5 against 20" },
    { id: "B-09", lv: 17, b: { copper: 2, cobalt: 2 }, bonds: ["lightning-lash"], act: async (a, t, ctx) => {
        const by = game.actors.get(ctx.bystanderId);
        await by.update({ "system.attributes.hp.value": 100 });
        await hitWith(a, t, ctx, "10[cold]", { label: "Arcane Channel" });
        await wait(800);
        return 100 - game.actors.get(by.id).hitPoints.value;
    }, want: 5, note: "the creature beside the target takes half" },
    { id: "B-10a", lv: 17, b: { topaz: 2, citrine: 2 }, bonds: ["crowned-fortune"], act: async (a, t, ctx) => inCombat(ctx, async () => {
        canvas.scene.tokens.get(ctx.tokenId).object?.control({ releaseOthers: true });
        const imperial = () => game.actors.get(a.id).items.find((i) => i.slug === "imperial-strike");
        await game.pf2e.rollItemMacro(imperial().uuid); await wait(1500);
        const declared = effects(game.actors.get(a.id), /imperial/).length;
        for (const e of game.actors.get(a.id).itemTypes.effect.filter((x) => x.slug === "effect-imperial")) await e.delete();
        await game.pf2e.rollItemMacro(imperial().uuid); await wait(1500);
        return [declared, effects(game.actors.get(a.id), /imperial/).length];
    }), want: [1, 0], note: "declared once; a second declaration this encounter is refused" },
    { id: "B-10b", lv: 17, b: { topaz: 2, citrine: 2 }, bonds: ["crowned-fortune"], act: async (a, t, ctx) => {
        canvas.scene.tokens.get(ctx.targetTokenId).object?.setTarget(true, { user: game.user, releaseOthers: true });
        canvas.scene.tokens.get(ctx.tokenId).object?.control({ releaseOthers: true });
        const mod = read.strike(game.actors.get(a.id)).totalModifier;
        await game.actors.get(t.id).update({ "system.attributes.ac.value": mod + 11 });
        for (let i = 0; i < 15; i++) {
            await AssimilatorDamageRef().mark(game.actors.get(a.id), "effect-imperial");
            await read.strike(game.actors.get(a.id)).attack({ skipDialog: true });
            const c = await until(() => game.messages.contents.at(-1)?.flags?.pf2e?.context?.type === "attack-roll" && game.messages.contents.at(-1).flags.pf2e.context);
            if (c?.unadjustedOutcome === "success") {
                await wait(800);
                return [c.outcome, effects(game.actors.get(a.id), /imperial/).length];
            }
        }
        return "no success rolled";
    }, want: ["criticalSuccess", 0], note: "a success counts as a critical; the declaration is spent" },
    { id: "B-11", lv: 17, b: { gold: 2, electrum: 3, ruby: 4 }, bonds: ["transmutation"], c: { electrum: "red" },
        act: async (a) => [derived(a).instincts.primary, derived(a).instincts.secondary, derived(a).iv.scale, derived(a).iv.red.ruby],
        want: ["gold", "red", 0.75, 3], note: "Red as the second clause at three-quarters: Ruby 4 gives 3" },
    { id: "B-12", lv: 17, b: { electrum: 2, nickel: 2 }, bonds: ["chimera"], c: { nickel: ["limb", "organ", "mode"] },
        act: async (a) => game.actors.get(a.id).itemTypes.effect.filter((e) => e.flags?.["isaacs-hb-pf2e"]?.assimilator?.aberration).length,
        want: 3, note: "Nickel 2 holds two; Chimera a third" },
    // Chimera's extra Aberration may instead be a Substrate of either Instinct's colour at Depth 4 (#95, lexicon v3.4).
    ...[[{ nickel: ["limb", "organ", "mode"], chimeraDeep: "ruby" }, ["red", 4, 2], "Ruby (the Red Instinct's colour) counts as Depth 4; two Aberrations held"],
        [{ nickel: ["limb", "organ", "mode"], chimeraDeep: "electrum" }, ["red", 2, 3], "control: Electrum is Gold, not an Instinct's colour — nothing raised, three held"]]
        .map(([c, want, note]) => ({ id: "B-12", lv: 17, b: { electrum: 2, nickel: 2, ruby: 3 }, bonds: ["chimera"], c, want, note,
            act: async (a) => {
                await wait(800);
                const held = game.actors.get(a.id).itemTypes.effect.filter((e) => e.flags?.["isaacs-hb-pf2e"]?.assimilator?.aberration).length;
                return [derived(a).instincts.primary, derived(a).effective[c.chimeraDeep], held];
            } })),
    { id: "B-14", lv: 17, b: { amber: 2, cobalt: 2 }, bonds: ["storm-battery"], act: async (a, t, ctx) => {
        await AssimilatorDamageRef().setReservoir(game.actors.get(a.id), 0, null);
        await hitWith(a, t, ctx, "6[cold]", { label: "Arcane Channel" });
        await wait(800);
        const stored = game.actors.get(a.id).flags["isaacs-hb-pf2e"].assimilator.reservoir;
        return [stored.charges, stored.type, !!game.actors.get(a.id).items.find((i) => i.slug === "storm-channel")];
    }, want: [1, "cold", true], note: "its own ranged Strike charged the Reservoir; Storm Channel granted" },
    { id: "B-15", lv: 17, b: { bronze: 2, iron: 2 }, bonds: ["hammerform"], act: async (a) => {
        const traits = () => read.traits(game.actors.get(a.id), "Carapace Strike");
        await game.actors.get(a.id).update({ "flags.pf2e.rollOptions.all.self:moved-10-feet-this-turn": true }); await wait(300);
        const moved = traits().includes("fatal-d10");
        await game.actors.get(a.id).update({ "flags.pf2e.rollOptions.all.-=self:moved-10-feet-this-turn": null }); await wait(300);
        return [moved, traits().includes("fatal-d10")];
    }, want: [true, false] },
    { id: "B-16", lv: 17, b: { sapphire: 2, "lapis-lazuli": 2 }, bonds: ["cold-reading"], act: async (a, t, ctx) => {
        await game.actors.get(a.id).update({ "flags.isaacs-hb-pf2e.assimilator.used.-=coldReading": null });
        await AssimilatorDamageRef().mark(game.actors.get(t.id), "effect-studied");
        await hitWith(a, t, ctx, "5[slashing]");
        const slowed = game.actors.get(t.id).itemTypes.condition.some((c) => c.slug === "slowed");
        for (const e of game.actors.get(t.id).itemTypes.effect.filter((x) => x.slug === "effect-cold-reading")) await e.delete();
        await hitWith(a, t, ctx, "5[slashing]");
        return [slowed, game.actors.get(t.id).itemTypes.condition.some((c) => c.slug === "slowed")];
    }, want: [true, false], note: "slowed the first time; not again the same round" },
    { id: "B-17", lv: 17, b: { sapphire: 2, mercury: 3 }, bonds: ["rime-flow"], apply: "effect-pass-through", act: async (a, t, ctx) => {
        await game.actors.get(t.id).update({ "system.attributes.hp.value": 900 });
        await hitSelf(game.actors.get(a.id), t, ctx, "20[slashing]");
        await wait(1500);
        return 900 - game.actors.get(t.id).hitPoints.value;
    }, want: 15, note: "Mercury's resistance 5 took the first 5; Pass Through turned the other 15; the attacker took 15 cold" },
    { id: "B-18", lv: 17, b: { tin: 2, onyx: 2 }, bonds: ["blind-hunter"], act: async (a, t, ctx) => {
        canvas.scene.tokens.get(ctx.targetTokenId).object?.setTarget(true, { user: game.user, releaseOthers: true });
        canvas.scene.tokens.get(ctx.tokenId).object?.control({ releaseOthers: true });
        const dc = async () => {
            await read.strike(game.actors.get(a.id)).attack({ skipDialog: true });
            return (await until(() => game.messages.contents.at(-1)?.flags?.pf2e?.context?.type === "attack-roll"
                && game.messages.contents.at(-1).flags.pf2e.context)).dc?.value;
        };
        const plain = await dc();
        await AssimilatorDamageRef().mark(game.actors.get(a.id), "effect-shadow-mantle");
        // The darkness is an Aura: pf2e marks the enemies inside it.
        const marked = await until(() => effects(game.actors.get(t.id), /hunted-in-darkness/).length, 6000);
        const sense = game.actors.get(a.id).system.perception.senses.find((s) => s.type === "tremorsense");
        const dark = await dc();
        return [sense?.acuity, sense?.range, marked, dark - plain];
    }, want: ["precise", 30, 1, -2], note: "precise tremorsense; the target 5 feet away is inside the darkness and off-guard" },
    { id: "B-19", lv: 17, b: { amethyst: 4, quartz: 2 }, bonds: ["mindstorm"], act: async (a, t, ctx) => {
        await game.actors.get(t.id).update({ "system.saves.will.value": -40 });
        canvas.scene.tokens.get(ctx.targetTokenId).object?.setTarget(true, { user: game.user, releaseOthers: true });
        canvas.scene.tokens.get(ctx.tokenId).object?.control({ releaseOthers: true });
        await read.strike(game.actors.get(a.id)).attack({ skipDialog: true });
        return until(() => {
            const tt = game.actors.get(t.id);
            const s = tt.itemTypes.condition.find((c) => c.slug === "stupefied");
            return effects(tt, /mindstorm/).length && s ? [1, s.value] : null;
        }, 10000);
    }, want: [1, 1], note: "failed Amethyst's save: Mindstorm, stupefied 1" },
    // Mindstorm's next spell rolls its DC 5 flat check, once; stupefied stays (#95).
    { id: "B-19", lv: 17, b: { amethyst: 4, quartz: 2 }, bonds: ["mindstorm"], act: async (a, t) => {
        const target = () => game.actors.get(t.id);
        await AssimilatorDamageRef().mark(target(), "effect-mindstorm");
        await until(() => target().itemTypes.condition.some((c) => c.slug === "stupefied"), 4000);
        const [spell] = await target().createEmbeddedDocuments("Item", [{ name: "ZZ Spark", type: "spell",
            system: { level: { value: 1 }, traits: { value: ["concentrate", "manipulate"] }, time: { value: "2" } } }]);
        const cast = async () => {
            const since = game.messages.size;
            await target().items.get(spell.id).toMessage(null, { create: true });
            await wait(1500);
            return game.messages.contents.slice(since).find((m) => m.flags?.["isaacs-hb-pf2e"]?.mindstormCheck) ?? null;
        };
        try {
            const first = await cast();
            const second = await cast();
            const storm = target().itemTypes.effect.find((e) => e.slug === "effect-mindstorm");
            return [!!first, typeof first?.flags["isaacs-hb-pf2e"].mindstormCheck.passed, !!second,
                target().itemTypes.condition.some((c) => c.slug === "stupefied"), (storm?.system.rules ?? []).some((r) => r.key === "Note")];
        } finally {
            await target().items.get(spell.id)?.delete();
            for (const e of target().itemTypes.effect.filter((x) => x.slug === "effect-mindstorm")) await e.delete();
        }
    }, want: [true, "boolean", false, true, false], note: "the first spell rolls the DC 5 flat check; the second does not; stupefied 1 stays; the Note is spent" },
    { id: "B-20", lv: 17, b: { platinum: 4, aluminium: 2 }, bonds: ["ascension"], act: async (a) =>
        (game.actors.get(a.id).system.movement.speeds.fly?.modifiers ?? []).find((m) => m.slug === "ascension" && m.enabled)?.modifier ?? 0,
    want: 20 },
    { id: "B-21", lv: 17, b: { nickel: 2, emerald: 2 }, bonds: ["runaway-growth"], c: { nickel: ["limb", "organ"] }, act: async (a, t, ctx) => {
        const max = game.actors.get(a.id).hitPoints.max;
        const before = game.messages.size;
        const blow = Math.ceil(max / 2) + 10;
        const lost = await hitSelf(game.actors.get(a.id), t, ctx, `${blow}[slashing]`);
        await wait(1500);
        const said = game.messages.contents.slice(before).some((m) => m.content?.includes("Runaway Growth"));
        // Mercury is not bound, so nothing else turns the blow; what it did not cost came back.
        return [said, blow - lost];
    }, want: [true, 34], note: "below half: re-rolled, and 34 (twice level 17) back" },
    { id: "B-22", lv: 17, b: { emerald: 2, chromium: 2 }, bonds: ["chitin-bloom"], act: async (a, t, ctx) => inCombat(ctx, async (combat) => {
        const plate = () => game.actors.get(a.id).itemTypes.armor.find((x) => x.slug === "living-plate");
        const hardness = plate().system.hardness - (plate()._source.system.hardness ?? 0) - derived(a).substrateHardness;
        await plate().update({ "system.hp.value": 10 });
        await combat.nextRound(); await wait(2500);
        return [derived(a).fastHealing, hardness, plate().hitPoints.value - 10];
    }), want: [2, 2, 2], note: "fast healing 2: +2 Hardness, and the plate knits 2" },
    { id: "B-23", lv: 17, b: { jade: 2, zinc: 2 }, bonds: ["immune-system"], c: { zinc: "poison" }, act: async (a) => {
        const app = await game.modules.get("isaacs-hb-pf2e").api.assimilator.openGullet(game.actors.get(a.id)); await wait(800);
        const offered = [...app.element.querySelectorAll(".gullet-choice option")].some((o) => o.value === "poison");
        await app.close();
        return [offered, read.resist(game.actors.get(a.id), "poison")];
    }, want: [true, 5], note: "poison offered and resisted at Zinc 2" },
    // Immune System's disease and spell school, as ruled (#95): a save bonus, and a tradition.
    { id: "B-23", lv: 17, b: { jade: 2, zinc: 2 }, bonds: ["immune-system"], c: { zinc: "disease" }, act: async (a) => {
        const app = await game.modules.get("isaacs-hb-pf2e").api.assimilator.openGullet(game.actors.get(a.id)); await wait(800);
        const values = [...app.element.querySelectorAll(".gullet-choice option")].map((o) => o.value);
        await app.close();
        const bonus = async (extra) => {
            await game.actors.get(a.id).saves.fortitude.roll({ dc: { value: 10 }, skipDialog: true, extraRollOptions: extra });
            await wait(600);
            return (game.messages.contents.at(-1).flags.pf2e.modifiers ?? []).find((m) => m.slug === "immune-system-disease" && m.enabled)?.modifier ?? 0;
        };
        return [["disease", "arcane", "primal"].every((v) => values.includes(v)), await bonus(["item:trait:disease"]), await bonus([]),
            game.actors.get(a.id).attributes.resistances.map((r) => r.type).sort()];
    }, want: [true, 2, 0, ["poison"]], note: "disease and the traditions offered; disease: +2 circumstance on a save against disease, none otherwise; no resistance from Zinc (Jade 2's poison only)" },
    { id: "B-23", lv: 17, b: { jade: 2, zinc: 2 }, bonds: ["immune-system"], c: { zinc: "arcane" }, get: (a) => read.resist(a, "arcane"),
        want: 5, note: "a tradition named: resistance 5 to arcane" },
    { id: "B-24", lv: 17, b: { onyx: 2, lead: 2 }, bonds: ["null-shroud"], act: async (a, t, ctx) => {
        canvas.scene.tokens.get(ctx.tokenId).object?.control({ releaseOthers: true });
        await AssimilatorRig.useWithArea(game.actors.get(a.id).items.find((i) => i.slug === "shadow-mantle"));
        return [effects(game.actors.get(a.id), /shadow-mantle/).length,
            game.messages.contents.slice(-5).some((m) => /counteract/i.test(m.content ?? ""))];
    }, want: [1, true], note: "the darkness settles, and suppresses the magic inside it" },
    // Null Shroud: the darkness cannot be counteracted below 6th rank (#95).
    ...[[{ onyx: 2, lead: 2 }, ["null-shroud"], [6, true, true], "Null Shroud: floor 6; a rank-5 counteract is refused without a roll; a rank-9 one rolls"],
        [{ onyx: 2, lead: 1 }, [], [0, false, true], "control: no Null Shroud — no floor, the rank-5 counteract rolls"]].map(([b, bonds, want, note]) => ({
        id: "B-24", lv: 17, b, bonds, want, note, act: async (a, t) => {
            const { resolveCounteract } = await import("../automation.mjs");
            const me = () => game.actors.get(a.id);
            for (const e of me().itemTypes.effect.filter((x) => x.slug === "effect-shadow-mantle")) await e.delete();
            await AssimilatorDamageRef().mark(me(), "effect-shadow-mantle");
            const mantle = await until(() => me().itemTypes.effect.find((x) => x.slug === "effect-shadow-mantle"), 4000);
            await wait(800);
            const floor = me().items.get(mantle.id)?.flags?.["isaacs-hb-pf2e"]?.counteractFloor ?? 0;
            const level = () => game.actors.get(t.id).system.details.level.value;
            const was = level();
            const rolled = async (lvl) => {
                await game.actors.get(t.id).update({ "system.details.level.value": lvl });
                const since = game.messages.size;
                const effect = me().itemTypes.effect.find((x) => x.slug === "effect-shadow-mantle");
                if (!effect) return null;
                // An NPC has no class statistic: it counteracts with Perception, which is all this reading needs.
                await resolveCounteract({ originUuid: game.actors.get(t.id).uuid, effectUuid: effect.uuid, itemUuid: null, statistic: "perception" });
                await wait(800);
                return game.messages.contents.slice(since).some((m) => (m.flags?.pf2e?.context?.options ?? []).includes("isaacs-pf2e-automation:counteract"));
            };
            try {
                const low = await rolled(9);
                const lowRefused = low === false;
                if (!me().itemTypes.effect.some((x) => x.slug === "effect-shadow-mantle")) await AssimilatorDamageRef().mark(me(), "effect-shadow-mantle");
                await wait(600);
                const high = await rolled(17);
                return [floor, lowRefused, !!high];
            } finally {
                await game.actors.get(t.id).update({ "system.details.level.value": was });
                for (const e of me().itemTypes.effect.filter((x) => x.slug === "effect-shadow-mantle")) await e.delete();
            }
        } })),
    { id: "B-25", lv: 17, b: { jet: 2, manganese: 2 }, bonds: ["rot"], act: async (a, t, ctx) => {
        await hitWith(a, t, ctx, "1d6[persistent,acid]");
        for (const e of game.actors.get(t.id).itemTypes.effect.filter((x) => x.slug === "effect-corroded")) await e.delete();
        await setResist(t, [{ type: "fire", value: 10 }]);
        const roll = await new (DamageRoll())("10[fire]").evaluate();
        await game.actors.get(t.id).update({ "system.attributes.hp.value": 900 });
        await game.actors.get(t.id).applyDamage({ damage: roll, token: canvas.scene.tokens.get(ctx.targetTokenId) });
        await wait(1000);
        await setResist(t);
        return 900 - game.actors.get(t.id).hitPoints.value;
    }, want: 5, note: "anyone's 10 fire against resistance 10 while its acid burns: 5" },
    { id: "B-26", lv: 17, b: { diamond: 2, steel: 2 }, bonds: ["adamant-shell"], act: async (a) =>
        [game.actors.get(a.id).system.attributes.flanking.offGuardable, derived(a).substrateHardness],
    want: [false, 10], note: "not off-guard from flanking; Diamond's +5 and Steel's +5 stack (5 alone)" },
    { id: "B-27", lv: 17, b: { pearl: 2, magnesium: 2 }, bonds: ["cleansing-light"], act: async (a, t, ctx) => {
        const by = game.actors.get(ctx.bystanderId);
        await by.update({ "system.details.alliance": "party" });
        await by.increaseCondition("frightened", { value: 1 });
        canvas.scene.tokens.get(ctx.tokenId).object?.control({ releaseOthers: true });
        await AssimilatorRig.useWithArea(game.actors.get(a.id).items.find((i) => i.slug === "flare"));
        const still = game.actors.get(by.id).itemTypes.condition.some((c) => c.slug === "frightened");
        await by.update({ "system.details.alliance": "opposition" });
        return still;
    }, want: false, note: "the ally in the Flare is no longer frightened 1" },
    { id: "B-28", lv: 17, b: { hematite: 2, moonstone: 2 }, bonds: ["living-armour"], act: async (a, t, ctx) => {
        const by = game.actors.get(ctx.bystanderId);
        await by.update({ "system.details.alliance": "party" });
        await place(ctx, ctx.bystanderTokenId, 2);
        const before = game.messages.size;
        const roll = await new (DamageRoll())("5[fire]").evaluate();
        await by.applyDamage({ damage: roll, token: canvas.scene.tokens.get(ctx.bystanderTokenId) });
        await wait(1200);
        await by.update({ "system.details.alliance": "opposition" });
        return game.messages.contents.slice(before).some((m) => m.content?.includes("Living Armour"));
    }, want: true, note: "an ally 10 feet away took fire: Reactive Evolution is offered" },
    { id: "B-29", lv: 17, b: { silver: 2, jet: 2 }, bonds: ["reapers-edge"], targetTraits: ["undead", "incorporeal"], act: async (a, t, ctx) => {
        await setResist(t, [{ type: "void", value: 10 }], [{ type: "void" }]);
        const taken = await hitWith(a, t, ctx, "10[void]");
        await setResist(t);
        return taken;
    }, want: 10, note: "void through an incorporeal undead's immunity and resistance" },
    { id: "B-30", lv: 17, b: { diamond: 2, mercury: 3 }, bonds: ["impossible-body"], act: async (a) =>
        until(() => game.actors.get(a.id).items.find((i) => i.slug === "pass-through")?.system.frequency?.max), want: 99,
    note: "Liquid Form's reaction has no per-round limit" },
    { id: "B-08", lv: 17, b: { iron: 2, steel: 2 }, bonds: ["siege-frame"], act: (a, t, ctx) => noteShown(a, t, ctx,
        { roll: "skill:athletics", title: "Siege Frame" }), want: true, note: "Note: Siege Frame on the Athletics roll" },
];

/* -------------------------------------------------------------------------------------------- */
/*  Phase 6: the feats                                                                          */
/* -------------------------------------------------------------------------------------------- */

const featItem = (a, slug) => game.actors.get(a.id).items.find((i) => i.slug === slug);
const use = async (a, slug, ms = 1500) => { game.pf2e.rollItemMacro(featItem(a, slug).uuid); await wait(ms); };
const lastWhisper = (text) => game.messages.contents.slice(-6).reverse().find((m) => m.content?.includes(text));
const plate = (a) => game.actors.get(a.id).itemTypes.armor.find((x) => x.slug === "living-plate");
const bind = async (a, patch) => {
    const st = Engine.state(game.actors.get(a.id)); Object.assign(st, patch);
    await Engine.write(game.actors.get(a.id), st); await Engine.rebuild(game.actors.get(a.id)); await wait(400);
};
async function giveItem(a, pack, name, patch = {}) {
    const p = game.packs.get(pack);
    const src = (await p.getDocument((await p.getIndex()).find((e) => e.name === name)._id)).toObject();
    foundry.utils.mergeObject(src, patch);
    const [item] = await game.actors.get(a.id).createEmbeddedDocuments("Item", [src]);
    return item;
}
async function clickFeatCard(text) {
    const card = await until(() => lastWhisper(text));
    await wait(400);
    const button = card && document.querySelector(`[data-message-id="${card.id}"] button[data-action="isaacs-hb-feat"]`);
    if (!button) return false;
    button.click();
    await wait(1200);
    return true;
}

const FEAT_CHECKS = [
    // Mass and slots move the pools the Gullet spends.
    { id: "AF-01", lv: 17, b: { ruby: 1 }, feats: ["second-stomach"], act: async (a) => derived(a).mass.gem, want: 12,
        note: "11 at 17th, +1" },
    { id: "AF-02", lv: 17, b: { ruby: 1 }, feats: ["iron-gullet"], act: async (a) => derived(a).mass.metal, want: 9 },
    { id: "AF-18", lv: 17, b: { ruby: 1 }, feats: ["mass-growth"], act: async (a) => [derived(a).mass.gem, derived(a).mass.metal], want: [12, 9] },
    { id: "AF-26", lv: 17, b: { ruby: 1 }, feats: ["greater-mass-growth"], act: async (a) => [derived(a).mass.gem, derived(a).mass.metal], want: [13, 10] },
    { id: "AF-34", lv: 17, b: { ruby: 1 }, feats: ["legendary-mass"], act: async (a) => [derived(a).mass.gem, derived(a).mass.metal], want: [14, 11] },
    { id: "AF-11b", lv: 17, b: { ruby: 1 }, feats: ["additional-bond"], act: async (a) => derived(a).bondSlots, want: 5 },

    // Strikes.
    { id: "AF-03b", lv: 17, b: { ruby: 1 }, feats: ["grasping-plates"], act: async (a) => {
        const t = read.strike(game.actors.get(a.id), "Talons");
        const d = t?.item?.system?.damage;
        const traits = t?.item?.system?.traits?.value ?? [];
        return [!!read.strike(game.actors.get(a.id)), ["agile", "finesse", "unarmed"].every((x) => traits.includes(x)), `${d?.dice}${d?.die} ${d?.damageType}`, t?.item?.system?.group];
    }, want: [true, true, "1d6 slashing", "brawling"], note: "Talons beside the Carapace Strike (Ruby adds versatile fire to both)" },
    { id: "AF-04", lv: 17, b: { ruby: 1 }, feats: ["reach-of-the-thing"], act: async (a, t, ctx) => {
        canvas.scene.tokens.get(ctx.targetTokenId).object?.setTarget(true, { user: game.user, releaseOthers: true });
        canvas.scene.tokens.get(ctx.tokenId).object?.control({ releaseOthers: true });
        await use(a, "reach-of-the-thing");
        const reach = read.traits(game.actors.get(a.id), "Carapace Strike").includes("reach");
        await read.strike(game.actors.get(a.id)).attack({ skipDialog: true }); await wait(1500);
        return [reach, read.traits(game.actors.get(a.id), "Carapace Strike").includes("reach")];
    }, want: [true, false], note: "reach 10 for the next Strike, spent by it" },
    { id: "AF-08a", lv: 17, b: { sapphire: 2 }, feats: ["spit"], act: async (a) => {
        const s = read.strike(game.actors.get(a.id), "Spit");
        return [s?.item?.system?.range?.increment ?? s?.item?.range?.increment, `${s?.item?.system?.damage?.dice}${s?.item?.system?.damage?.die} ${s?.item?.system?.damage?.damageType}`];
    }, want: [20, "1d6 cold"], note: "20 feet, 1d6 of the Blue Instinct's cold" },
    { id: "AF-08b", lv: 17, b: { sapphire: 2 }, feats: ["spit"], act: async (a) =>
        read.strike(game.actors.get(a.id), "Spit")?.totalModifier === read.strike(game.actors.get(a.id))?.totalModifier, want: true,
    note: "the Carapace Strike's attack bonus" },
    { id: "AF-36", lv: 17, b: { ruby: 1 }, feats: ["grasping-plates", "apex-growth"], act: async (a) => {
        const f = async (label) => { await read.strike(game.actors.get(a.id), label).damage({ skipDialog: true }); await wait(900); return game.messages.contents.at(-1).rolls[0].formula; };
        return [/2d8/.test(await f("Carapace Strike")), /2d6/.test(await f("Talons"))];
    }, want: [true, true], note: "one more die on each" },
    { id: "AF-36", lv: 17, b: { ruby: 1 }, feats: ["grasping-plates"], act: async (a) => {
        const f = async (label) => { await read.strike(game.actors.get(a.id), label).damage({ skipDialog: true }); await wait(900); return game.messages.contents.at(-1).rolls[0].formula; };
        return [/2d8/.test(await f("Carapace Strike")), /2d6/.test(await f("Talons"))];
    }, want: [false, false], note: "control: without Apex Growth, one die each" },

    // Actions that place an effect.
    { id: "AF-07a", lv: 17, b: { ruby: 1 }, feats: ["plated-guard"], act: async (a) => {
        const before = game.actors.get(a.id).armorClass.value;
        await use(a, "plated-guard");
        return game.actors.get(a.id).armorClass.value - before;
    }, want: 2 },
    { id: "AF-07b", lv: 17, b: { ruby: 1 }, feats: ["plated-guard"], act: async (a) => {
        await use(a, "plated-guard");
        const before = game.messages.size;
        await use(a, "carapace-block");
        return game.messages.size - before;
    }, want: 0, note: "Carapace Block's card is refused while it lasts" },
    { id: "AF-17", lv: 17, b: { ruby: 3 }, feats: ["instinctive-surge"], act: async (a, t, ctx) => inCombat(ctx, async () => {
        const base = derived(a).iv.red.ruby;
        await use(a, "instinctive-surge"); await wait(800);
        const surged = derived(a).iv.red.ruby;
        for (const e of game.actors.get(a.id).itemTypes.effect.filter((x) => x.slug === "effect-instinctive-surge")) await e.delete();
        const before = game.messages.size;
        await use(a, "instinctive-surge");
        return [base, surged, game.messages.size - before];
    }), want: [3, 4, 0], note: "Ruby 3 counts as 4 for the Red clause; once per encounter" },

    // Damage.
    { id: "AF-05b", lv: 17, b: { ruby: 2 }, feats: ["taste-for-it"], act: async (a, t, ctx) => inCombat(ctx, async () => {
        await hitWith(a, t, ctx, "5[slashing]");
        const first = [effects(game.actors.get(a.id), /taste-for-it/).length, !!lastWhisper("Taste for It")];
        for (const e of game.actors.get(a.id).itemTypes.effect.filter((x) => x.slug === "effect-taste-for-it")) await e.delete();
        await hitWith(a, t, ctx, "5[slashing]");
        return [...first, effects(game.actors.get(a.id), /taste-for-it/).length];
    }), want: [1, true, 0], note: "a +2 circumstance Recall Knowledge, once per encounter" },
    { id: "AF-13", lv: 17, b: { ruby: 3 }, feats: ["barbed-growth"], act: async (a, t, ctx) => {
        await hitSelf(a, t, ctx, "1[slashing]");
        const [wall] = await game.actors.get(a.id).createEmbeddedDocuments("Item", [{ name: "ZZ Rig AC", type: "effect",
            system: { rules: [{ key: "FlatModifier", selector: "ac", value: 200 }] } }]);
        await game.actors.get(t.id).update({ "system.attributes.hp.value": 900 });
        canvas.scene.tokens.get(ctx.tokenId).object?.setTarget(true, { user: game.user, releaseOthers: true });
        const claw = () => game.actors.get(t.id).system.actions.find((s) => s.label === "Claw");
        for (let i = 0; i < 6; i++) {
            await claw().attack({ skipDialog: true });
            const c = await until(() => game.messages.contents.at(-1)?.flags?.pf2e?.context?.type === "attack-roll" && game.messages.contents.at(-1).flags.pf2e.context);
            if (c.outcome === "criticalFailure") break;
        }
        await wait(1500);
        await wall.delete();
        return 900 - game.actors.get(t.id).hitPoints.value;
    }, want: 6, note: "twice Ruby 3, in the Red Instinct's fire" },
    { id: "AF-23", lv: 17, b: { steel: 3 }, feats: ["rampart"], act: async (a, t, ctx) => inCombat(ctx, async () => {
        const by = game.actors.get(ctx.bystanderId);
        await by.update({ "system.details.alliance": "party" });
        await place(ctx, ctx.bystanderTokenId, -1);
        const resist = Math.min(5, Math.floor(plate(a).hardness / 2));
        const hit = async () => { await by.update({ "system.attributes.hp.value": 100 });
            const roll = await new (DamageRoll())("10[slashing]").evaluate();
            await by.applyDamage({ damage: roll, token: canvas.scene.tokens.get(ctx.bystanderTokenId) }); await wait(1000);
            return 100 - game.actors.get(by.id).hitPoints.value; };
        const first = await hit();
        const second = await hit();
        await by.update({ "system.details.alliance": "opposition" });
        await place(ctx, ctx.bystanderTokenId, 2);
        return [resist, first, second];
    }), want: (v) => v[0] > 0 && v[1] === 10 - v[0] && v[2] === 10, note: "the adjacent ally resists half the plate's Hardness (max 5), once a round" },
    { id: "AF-40", lv: 17, b: { ruby: 2 }, feats: ["devouring-plate"], act: async (a, t, ctx) => {
        await hitWith(a, t, ctx, "20[slashing]", { hp: 5 });
        const clicked = await clickFeatCard("Devouring Plate");
        const answered = await answerDialog("Substrate: Jade");
        await wait(1000);
        return [clicked, answered, derived(a).effective.jade, derived(a).spent.gem];
    }, want: [true, true, 2, 2], note: "a kill: Jade at Depth 2 for the day, costing no Mass (Ruby's 2 only)" },

    // Pickers.
    { id: "AF-06b", lv: 17, b: { ruby: 1 }, feats: ["devour"], act: async (a) => {
        await game.actors.get(a.id).update({ "system.attributes.hp.temp": 0 });
        const chalk = await giveItem(a, "pf2e.equipment-srd", "Chalk", { system: { equipped: { carryType: "held", handsHeld: 1 } } });
        const had = chalk.quantity;
        use(a, "devour", 0);
        const answered = await answerDialog("Chalk");
        await wait(1000);
        const me = game.actors.get(a.id);
        return [answered, had - (me.items.get(chalk.id)?.quantity ?? 0) === 1, me.attributes.hp.temp, effects(me, /effect-devour/).length,
            featItem(a, "devour").system.frequency.value];
    }, want: [true, true, 17, 1, 0], note: "one chalk eaten; 17 temporary Hit Points for a minute; once per 10 minutes" },
    { id: "AF-09", lv: 17, b: { zinc: 2 }, c: { zinc: "fire" }, feats: ["sympathetic-growth"], act: async (a, t, ctx) => {
        const by = game.actors.get(ctx.bystanderId);
        canvas.scene.tokens.get(ctx.bystanderTokenId).object?.setTarget(true, { user: game.user, releaseOthers: true });
        use(a, "sympathetic-growth", 0);
        const answered = await answerDialog("fire 5");
        await wait(1500);
        return [answered, read.resist(game.actors.get(by.id), "fire")];
    }, want: [true, 2], note: "fire 5, at half, for the ally" },
    { id: "AF-12b", lv: 17, b: { ruby: 1 }, feats: ["wall-of-me"], act: async (a, t, ctx) => inCombat(ctx, async () => {
        const hard = plate(a).hardness;
        await use(a, "wall-of-me", 3000);
        const wall = game.actors.find((x) => x.name.startsWith("Wall of Me"));
        const hardAfter = plate(a).hardness;
        const before = game.messages.size;
        await use(a, "wall-of-me");
        const refused = game.messages.size === before;
        for (const e of game.actors.get(a.id).itemTypes.effect.filter((x) => x.slug === "effect-wall-of-me")) await e.delete();
        await wait(1500);
        return [wall?.system.attributes.hardness.value ?? wall?.hardness, wall?.hitPoints?.max, hard - hardAfter, refused,
            !game.actors.some((x) => x.name.startsWith("Wall of Me"))];
    }), want: [17, 85, 2, true, true], note: "Hardness 17, 85 Hit Points; the plate −2; once per encounter; gone when it ends" },
    // Wall of Me: its owners place it, in the Assimilator's space or adjacent to it (#96).
    { id: "AF-12a", lv: 17, b: { ruby: 1 }, feats: ["wall-of-me"], act: async (a, t, ctx) => inCombat(ctx, async () => {
        await use(a, "wall-of-me", 3000);
        const effect = game.actors.get(a.id).itemTypes.effect.find((x) => x.slug === "effect-wall-of-me");
        const wall = () => canvas.scene.tokens.get(effect?.flags?.["isaacs-hb-pf2e"]?.assimilator?.wall?.token);
        const me = canvas.scene.tokens.get(ctx.tokenId);
        const g = canvas.grid.size;
        try {
            // Turned on end, along the Assimilator's west side: adjacent.
            await wall().update({ x: me.x - g, y: me.y - g, width: 1, height: 2 }, { animate: false });
            await wait(400);
            const near = wall().x === me.x - g && wall().height === 2;
            // Four squares off: refused.
            await wall().update({ x: me.x + 5 * g, y: me.y }, { animate: false });
            await wait(400);
            const far = wall().x === me.x + 5 * g;
            return [near, far];
        } finally {
            for (const e of game.actors.get(a.id).itemTypes.effect.filter((x) => x.slug === "effect-wall-of-me")) await e.delete();
            await wait(1200);
        }
    }), want: [true, false], note: "turned on end beside the Assimilator: allowed; moved four squares away: refused" },
    { id: "AF-16", lv: 17, b: { ruby: 1 }, feats: ["digest"], act: async (a) => {
        const [aff] = await game.actors.get(a.id).createEmbeddedDocuments("Item", [{ name: "ZZ Rig Poison", type: "effect",
            system: { badge: { type: "counter", value: 3 }, traits: { value: ["poison"] } } }]);
        use(a, "digest", 0);
        const answered = await answerDialog("ZZ Rig Poison (stage 3)");
        await wait(1000);
        return [answered, game.actors.get(a.id).items.get(aff.id)?.system.badge?.value];
    }, want: [true, 1] },
    // Total Assimilation: a new permanent pick replaces the old one (#96).
    { id: "AF-39c", lv: 17, b: { ruby: 1 }, feats: ["assimilate", "total-assimilation"], act: async (a, t, ctx) => {
        const take = async (type) => {
            await game.actors.get(t.id).update({ "system.attributes.resistances": [{ type, value: 5 }], "system.details.level.value": 10 });
            canvas.scene.tokens.get(ctx.targetTokenId).object?.setTarget(true, { user: game.user, releaseOthers: true });
            use(a, "assimilate", 0);
            await answerDialog(`Resistance ${type} 5`);
            await answerDialog("Permanent");
            await wait(1500);
        };
        await take("acid");
        const first = read.resist(game.actors.get(a.id), "acid");
        await game.actors.get(a.id).update({ "flags.isaacs-hb-pf2e.assimilator.-=used": null });
        await take("cold");
        Hooks.callAll("pf2e.restForTheNight", game.actors.get(a.id));
        await wait(1500);
        await game.actors.get(t.id).update({ "system.attributes.resistances": [] });
        return [first, read.resist(game.actors.get(a.id), "acid"), read.resist(game.actors.get(a.id), "cold")];
    }, want: [5, 0, 5], note: "acid made permanent; then cold made permanent replaces it, and only cold survives the night" },
    { id: "AF-24a", lv: 17, b: { ruby: 2 }, feats: ["consume-the-fallen"], act: async (a) => {
        await game.actors.get(a.id).update({ "system.attributes.hp.temp": 0 });
        use(a, "consume-the-fallen", 0);
        const answered = await answerDialog("Substrate: Ruby");
        await wait(1500);
        return [answered, game.actors.get(a.id).attributes.hp.temp, derived(a).effective.ruby];
    }, want: [true, 34, 3], note: "34 temporary Hit Points; Ruby one Depth higher until preparations" },
    { id: "AF-28a", lv: 17, b: { ruby: 1 }, feats: ["assimilate"], act: async (a, t, ctx) => {
        await game.actors.get(t.id).update({ "system.attributes.resistances": [{ type: "cold", value: 5 }], "system.details.level.value": 10 });
        canvas.scene.tokens.get(ctx.targetTokenId).object?.setTarget(true, { user: game.user, releaseOthers: true });
        use(a, "assimilate", 0);
        const offered = await until(() => [...document.querySelectorAll(".application button")].map((b) => b.textContent.trim()).filter((x) => x), 4000);
        const answered = await answerDialog("Resistance cold 5");
        await wait(1200);
        await game.actors.get(t.id).update({ "system.attributes.resistances": [] });
        return [answered, read.resist(game.actors.get(a.id), "cold"), offered.some((x) => /Strike|spell/i.test(x))];
    }, want: [true, 5, false], note: "cold 5 taken; no Strike and no spell was offered" },
    { id: "AF-39b", lv: 17, b: { ruby: 1 }, feats: ["assimilate", "total-assimilation"], act: async (a, t, ctx) => {
        await game.actors.get(t.id).update({ "system.attributes.resistances": [{ type: "acid", value: 5 }], "system.details.level.value": 10 });
        canvas.scene.tokens.get(ctx.targetTokenId).object?.setTarget(true, { user: game.user, releaseOthers: true });
        use(a, "assimilate", 0);
        await answerDialog("Resistance acid 5");
        await answerDialog("Permanent");
        await wait(1200);
        Hooks.callAll("pf2e.restForTheNight", game.actors.get(a.id));
        await wait(1500);
        await game.actors.get(t.id).update({ "system.attributes.resistances": [] });
        return read.resist(game.actors.get(a.id), "acid");
    }, want: 5, note: "made permanent: it survives the night" },
    { id: "AF-31", lv: 17, b: { ruby: 2 }, feats: ["regurgitate"], act: async (a) => {
        await game.actors.get(a.id).createEmbeddedDocuments("Item", [{ name: "Copper Ingot", type: "treasure" }]);
        use(a, "regurgitate", 0);
        const out = await answerDialog("Substrate: Ruby");
        const inn = await answerDialog("Substrate: Copper — Copper Ingot");
        await wait(1500);
        const st = Engine.state(game.actors.get(a.id));
        return [out, inn, st.substrates.ruby ?? 0, st.substrates.copper];
    }, want: [true, true, 0, 1] },
    { id: "AF-37a", lv: 17, b: { ruby: 2 }, feats: ["second-hunger"], act: async (a) => {
        use(a, "second-hunger", 0);
        const answered = await answerDialog("Substrate: Ruby");
        await wait(1500);
        const deep = derived(a).effective.ruby;
        for (const e of game.actors.get(a.id).itemTypes.effect.filter((x) => x.slug === "effect-second-hunger")) await e.delete();
        await wait(1500);
        return [answered, deep, derived(a).effective.ruby];
    }, want: [true, 4, 2], note: "Ruby 2 → 4 for the minute, then back" },
    { id: "AF-41", lv: 17, b: { ruby: 2 }, feats: ["shared-symbiosis"], act: async (a, t, ctx) => {
        canvas.scene.tokens.get(ctx.bystanderTokenId).object?.setTarget(true, { user: game.user, releaseOthers: true });
        use(a, "shared-symbiosis", 0);
        const answered = await answerDialog("Substrate: Ruby");
        await wait(1500);
        const got = game.actors.get(ctx.bystanderId).itemTypes.effect.find((e) => e.name === "Substrate: Ruby");
        return [answered, got?.system.badge?.value, got?.system.duration?.value, got?.system.duration?.unit];
    }, want: [true, 1, 10, "minutes"] },
    { id: "AF-45b", lv: 17, b: { ruby: 1 }, feats: ["eat-the-world"], act: async (a) => {
        const potion = await giveItem(a, "pf2e.equipment-srd", "Healing Potion (Minor)");
        const gem = derived(a).mass.gem;
        use(a, "eat-the-world", 0);
        const first = await answerDialog(`${potion.name} (level ${potion.level})`);
        const second = await answerDialog("Gem");
        await wait(1500);
        return [first, second, !game.actors.get(a.id).items.get(potion.id), derived(a).mass.gem - gem, derived(a).vein];
    }, want: (v) => v[0] && v[1] && v[2] && v[3] === 4, note: "the potion is gone; +4 Gem Mass (and no Vein grant for it)" },
    // Eat the World keeps one of the item's abilities — a rule it carries — until preparations (#96).
    { id: "AF-45b", lv: 17, b: { ruby: 1 }, feats: ["eat-the-world"], act: async (a) => {
        const [charm] = await game.actors.get(a.id).createEmbeddedDocuments("Item", [{ name: "ZZ Charm", type: "equipment",
            system: { level: { value: 1 }, traits: { value: ["magical"] },
                rules: [{ key: "FlatModifier", selector: "perception", type: "item", value: 1, label: "ZZ Charm" }] } }]);
        use(a, "eat-the-world", 0);
        const first = await answerDialog("ZZ Charm (level 1)");
        const kept = await answerDialog("ZZ Charm · perception · 1");
        const second = await answerDialog("Gem");
        await wait(1500);
        const bonus = (game.actors.get(a.id).perception.modifiers ?? []).some((m) => m.label === "ZZ Charm" && m.enabled);
        Hooks.callAll("pf2e.restForTheNight", game.actors.get(a.id));
        await wait(1500);
        const after = (game.actors.get(a.id).perception.modifiers ?? []).some((m) => m.label === "ZZ Charm" && m.enabled);
        return [first, kept, second, !game.actors.get(a.id).items.get(charm.id), bonus, after];
    }, want: [true, true, true, true, true, false], note: "the charm eaten, its +1 Perception kept; gone at preparations" },

    // Reactions and prompts.
    { id: "AF-19a", lv: 17, b: { ruby: 1 }, feats: ["shed-skin"], act: async (a) => {
        await plate(a).update({ "system.hp.value": plate(a).hitPoints.max });
        const hp = plate(a).hitPoints.value;
        await game.actors.get(a.id).increaseCondition("frightened", { value: 2 });
        const clicked = await clickFeatCard("Shed Skin");
        await wait(1000);
        return [clicked, game.actors.get(a.id).itemTypes.condition.some((c) => c.slug === "frightened"), hp - plate(a).hitPoints.value];
    }, want: [true, false, 10], note: "frightened 2 ends; the Carapace takes 10" },
    { id: "AF-29a", lv: 17, b: { ruby: 1 }, feats: ["perfect-adaptation"], act: async (a) => {
        const granted = await until(() => !!featItem(a, "reactive-evolution"));
        return granted;
    }, want: true, note: "Reactive Evolution without Moonstone" },
    // Its resistance, as the Depth it works at (#96): Depth 2 without Moonstone; one higher with it.
    { id: "AF-29a", lv: 17, b: { ruby: 1 }, feats: ["perfect-adaptation"], apply: "effect-reactive-evolution", resolve: "fire",
        get: (a) => read.resist(a, "fire"), want: 5, note: "without Moonstone, at Depth 2: fire 5" },
    { id: "AF-29b", lv: 17, b: { moonstone: 1 }, feats: ["perfect-adaptation"], apply: "effect-reactive-evolution", resolve: "fire",
        get: (a) => read.resist(a, "fire"), want: 5, note: "Moonstone 1 treated as 2 for Reactive Evolution: fire 5" },
    { id: "AF-29b", lv: 17, b: { moonstone: 1 }, apply: "effect-reactive-evolution", resolve: "fire",
        get: (a) => read.resist(a, "fire"), want: 2, note: "control: Moonstone 1 without the feat, fire 2" },
    { id: "AF-30a", lv: 17, b: { ruby: 2, sapphire: 2 }, feats: ["apex-predator"], crit: true, act: async (a) =>
        !!(await until(() => derived(a).effective.ruby === 4 && derived(a).effective.sapphire === 4, 6000)),
    want: true, note: "a critical: every Mutation on the Strike counts as Depth 4" },
    { id: "AF-30a", lv: 17, b: { ruby: 2, sapphire: 2 }, feats: ["apex-predator"], act: async (a) => {
        await strikeRoll(a); await wait(1000);
        return [derived(a).effective.ruby, derived(a).effective.sapphire];
    }, want: [2, 2], note: "control: no critical, no raise" },
    { id: "AF-30b", lv: 17, b: { citrine: 3, ruby: 2 }, c: { goldInstinct: "ruby" }, feats: ["apex-predator"], crit: true, act: async (a) => {
        await wait(2000);
        return game.actors.get(a.id).itemTypes.effect.map((e) => e.flags?.["isaacs-hb-pf2e"]?.assimilator?.why).filter(Boolean);
    }, want: ["apex-predator"], note: "with Gold's Instinct too, one raise: Apex Predator's, the better" },

    // Twin Maw: both bites combined before resistance — resistance 5 comes off once (#96).
    { id: "AF-15b", lv: 17, b: { ruby: 1 }, feats: ["twin-maw"], act: async (a, t, ctx) => {
        await setResist(t, [{ type: "slashing", value: 5 }]);
        const target = () => game.actors.get(t.id);
        const bite = async (n) => {
            const roll = await new (DamageRoll())("10[slashing]").evaluate();
            await target().applyDamage({ damage: roll, token: canvas.scene.tokens.get(ctx.targetTokenId),
                item: read.strike(game.actors.get(a.id))?.item, rollOptions: new Set(n ? [`twin-maw:strike:${n}`] : []) });
            await wait(700);
        };
        try {
            await target().update({ "system.attributes.hp.value": 900 });
            await bite(1); await bite(2);
            const twin = 900 - target().hitPoints.value;
            await target().update({ "system.attributes.hp.value": 900 });
            await bite(0); await bite(0);
            return [twin, 900 - target().hitPoints.value];
        } finally { await setResist(t); }
    }, want: [15, 10], note: "two 10-slashing bites against resistance 5: 15 as Twin Maw (20 − 5); control, two plain hits: 10" },
    { id: "AF-15a", lv: 17, b: { ruby: 1 }, feats: ["twin-maw"], act: async (a, t, ctx) => {
        canvas.scene.tokens.get(ctx.targetTokenId).object?.setTarget(true, { user: game.user, releaseOthers: true });
        canvas.scene.tokens.get(ctx.tokenId).object?.control({ releaseOthers: true });
        const before = game.messages.size;
        await use(a, "twin-maw", 4000);
        const rolls = game.messages.contents.slice(before)
            .filter((m) => m.flags?.pf2e?.context?.type === "attack-roll");
        return [rolls.length, new Set(rolls.map((m) => m.flags.pf2e.context.target?.token)).size];
    }, want: [2, 1], note: "two Carapace Strikes, one creature" },
    // Corrosive Bite: one Carapace Strike with 1d6 persistent acid; control, the same Strike rolled by itself carries none.
    { id: "AF-46", lv: 17, b: { ruby: 1 }, feats: ["corrosive-bite"], act: async (a, t, ctx) => {
        const token = canvas.scene.tokens.get(ctx.targetTokenId).object;
        token?.setTarget(true, { user: game.user, releaseOthers: true });
        canvas.scene.tokens.get(ctx.tokenId).object?.control({ releaseOthers: true });
        const acid = (list) => list.filter((m) => m.flags?.pf2e?.context?.type === "damage-roll")
            .flatMap((m) => m.rolls.flatMap((r) => r.instances ?? [])).filter((i) => i.persistent && i.type === "acid").length;
        const orig = CONFIG.Dice.randomUniform;
        CONFIG.Dice.randomUniform = () => 0.3;
        try {
            let before = game.messages.size;
            await use(a, "corrosive-bite", 4000);
            const mine = game.messages.contents.slice(before);
            const strikes = mine.filter((m) => m.flags?.pf2e?.context?.type === "attack-roll").length;
            const left = featItem(game.actors.get(a.id), "corrosive-bite").system.frequency.value;
            before = game.messages.size;
            await read.strike(game.actors.get(a.id)).damage({ target: token, createMessage: true });
            await wait(800);
            return [strikes, acid(mine), left, acid(game.messages.contents.slice(before))];
        } finally { CONFIG.Dice.randomUniform = orig; }
    }, want: [1, 1, 0, 0], note: "one Strike, one persistent acid instance, the round's use spent; control: a plain Carapace Strike's damage has no acid" },

    // Engine feats.
    { id: "AF-14b", lv: 5, b: { ruby: 3 }, c: { deepVein: "ruby" }, feats: ["deep-vein"], act: async (a) => {
        const vein = derived(a).effective.ruby;
        await bind(a, { choices: {} });
        return [vein, derived(a).effective.ruby, derived(a).spent.gem];
    }, want: [3, 2, 3], note: "Depth cap 2 at 5th: Ruby to 3; without the choice, 2; its 3 Mass still paid" },
    { id: "AF-21", lv: 17, b: { ruby: 1, iron: 1 }, bonds: ["molten-carapace"], c: { bondedDeep: "molten-carapace" }, feats: ["bonded-deep"],
        act: async (a) => bondOn(a, "molten-carapace"), want: true, note: "Ruby 1 + Iron 1 are enough" },
    { id: "AF-22b", lv: 17, b: { ruby: 3 }, c: { twoInstincts: "green" }, feats: ["two-instincts"], act: async (a) =>
        [instinctEffects(a), derived(a).iv.scale], want: [["green", "red"], 0.5] },
    { id: "AF-22c", lv: 17, b: { ruby: 4, iron: 1, electrum: 4 }, c: { twoInstincts: "green", electrum: "blue" }, feats: ["two-instincts"],
        act: async (a) => [instinctEffects(a), derived(a).iv.scale], want: [["blue", "red"], 1],
        note: "Electrum 4's full clause beats Two Instincts' half; never both" },
    { id: "AF-35b", lv: 17, b: { ruby: 3 }, c: { twoInstincts: "green" }, feats: ["two-instincts", "instinct-fusion"],
        act: async (a) => derived(a).iv.scale, want: 1 },
    { id: "AF-20b", lv: 17, b: { iron: 2 }, feats: ["burrower"], act: async (a) => {
        const dug = read.speed(game.actors.get(a.id), "burrow");
        await bind(a, { substrates: { iron: 1 } });
        return [dug, read.speed(game.actors.get(a.id), "burrow")];
    }, want: [15, null], note: "a metal at 2: burrow 15; at 1, none" },
    { id: "AF-25b", lv: 17, b: { ruby: 2, iron: 2 }, bonds: ["molten-carapace"], c: { greaterBond: "molten-carapace" }, feats: ["greater-bond"],
        act: async (a, t, ctx) => {
            const hard = plate(a).hardness - (plate(a)._source.system.hardness ?? 0) - derived(a).substrateHardness;
            await game.actors.get(t.id).update({ "system.attributes.hp.value": 900 });
            await hitSelf(game.actors.get(a.id), t, ctx, "5[slashing]");
            return [hard, 900 - game.actors.get(t.id).hitPoints.value];
        }, want: [8, 12], note: "Molten Carapace's +5 Hardness is 8, its 8 fire is 12" },
    // Greater Bond's other numbers, as ruled (#96): the cone, the DC, the condition value — not the cost.
    ...[[["greater-bond"], 25, "Storm Battery under Greater Bond: a 25-foot cone"], [[], 15, "control: no Greater Bond, 15 feet"]].map(([feats, want, note]) => ({
        id: "AF-25b", lv: 17, b: { amber: 2, cobalt: 2 }, bonds: ["storm-battery"], c: { greaterBond: "storm-battery" }, feats, want, note,
        act: async (a) => {
            const { configFor } = await import("../automation.mjs");
            await wait(600);
            return configFor(game.actors.get(a.id).items.find((i) => i.slug === "storm-channel"))?.area?.value ?? null;
        } })),
    { id: "AF-25b", lv: 17, b: { amethyst: 4, quartz: 2 }, bonds: ["mindstorm"], c: { greaterBond: "mindstorm" }, feats: ["greater-bond"],
        act: async (a, t, ctx) => {
            await game.actors.get(t.id).update({ "system.saves.will.value": -40 });
            canvas.scene.tokens.get(ctx.targetTokenId).object?.setTarget(true, { user: game.user, releaseOthers: true });
            canvas.scene.tokens.get(ctx.tokenId).object?.control({ releaseOthers: true });
            await read.strike(game.actors.get(a.id)).attack({ skipDialog: true });
            const storm = await until(() => game.actors.get(t.id).itemTypes.effect.find((e) => e.slug === "effect-mindstorm"), 10000);
            const dc = storm?.flags?.["isaacs-hb-pf2e"]?.assimilator?.mindstormDc ?? null;
            for (const e of game.actors.get(t.id).itemTypes.effect.filter((x) => x.slug === "effect-mindstorm")) await e.delete();
            return dc;
        }, want: 8, note: "Mindstorm under Greater Bond: the flat check is DC 8" },
    ...[[["greater-bond"], 2, "Cold Reading under Greater Bond: slowed 2"], [[], 1, "control: no Greater Bond, slowed 1"]].map(([feats, want, note]) => ({
        id: "AF-25b", lv: 17, b: { sapphire: 2, "lapis-lazuli": 2 }, bonds: ["cold-reading"], c: { greaterBond: "cold-reading" }, feats, want, note,
        act: async (a, t, ctx) => {
            await game.actors.get(a.id).update({ "flags.isaacs-hb-pf2e.assimilator.used.-=coldReading": null });
            await AssimilatorDamageRef().mark(game.actors.get(t.id), "effect-studied");
            await hitWith(a, t, ctx, "5[slashing]");
            const slowed = await until(() => game.actors.get(t.id).itemTypes.condition.find((c) => c.slug === "slowed")?.value, 4000);
            for (const e of game.actors.get(t.id).itemTypes.effect.filter((x) => ["effect-cold-reading", "effect-studied"].includes(x.slug))) await e.delete();
            return slowed ?? 0;
        } })),
    { id: "AF-27", lv: 17, b: { steel: 2 }, feats: ["living-fortress"], act: async (a, t, ctx) => inCombat(ctx, async (combat) => {
        const hard = plate(a).hardness;
        await combat.nextTurn(); await wait(1500);
        const still = plate(a).hardness;
        const tok = canvas.scene.tokens.get(ctx.tokenId);
        await tok.update({ y: tok._source.y + canvas.grid.size }, { animate: false }); await wait(1200);
        return [still / hard, plate(a).hardness / hard];
    }), want: [2, 1], note: "a turn without moving doubles it; moving ends it" },
    { id: "AF-32", lv: 17, b: { ruby: 1 }, feats: ["unbreakable-shell"], apply: "effect-carapace-block", act: async (a, t, ctx) => {
        await game.actors.get(a.id).update({ "flags.isaacs-hb-pf2e.assimilator.-=used": null });
        const bt = plate(a).hitPoints.brokenThreshold;
        await plate(a).update({ "system.hp.value": bt + 1 });
        await hitSelf(game.actors.get(a.id), t, ctx, "200[bludgeoning]");
        return plate(a).hitPoints.value - bt;
    }, want: 0, note: "a Block that would break it stops at the Broken Threshold" },
    { id: "AF-33", lv: 17, b: { ruby: 1 }, c: { nickel: ["limb", "organ"] }, feats: ["chimeric-frame"], act: async (a) =>
        game.actors.get(a.id).itemTypes.effect.filter((e) => e.flags?.["isaacs-hb-pf2e"]?.assimilator?.aberration).length, want: 2 },
    { id: "AF-38a", lv: 17, b: { ruby: 5 }, c: { fifthDepth: "ruby" }, feats: ["fifth-depth"], act: async (a) => [derived(a).effective.ruby, derived(a).spent.gem],
        want: [5, 5], note: "Ruby at Depth 5, 5 Mass" },
    // Fifth Depth's numbers: half again, rounded up, and a Note for the rider applying twice (#96).
    ...[[{ ruby: 5 }, { fifthDepth: "ruby" }, ["fifth-depth"], [true, true, true], "Ruby at Depth 5: its rules' numbers half again, and the Note"],
        [{ ruby: 4 }, {}, [], [false, false, false], "control: Ruby 4 without the feat, the compendium's numbers"]].map(([b, c, feats, want, note]) => ({
        id: "AF-38b", lv: 17, b, c, feats, want, note, act: async (a) => {
            await wait(800);
            const effect = game.actors.get(a.id).itemTypes.effect.find((e) => ["ruby"].includes(e.flags?.["isaacs-hb-pf2e"]?.assimilator?.substrate?.slug));
            const pristine = (await Engine.catalogue()).ruby.doc.system.rules;
            // Numbers only: a TokenLight's value is an object, never equal by reference.
            const scaled = effect.system.rules.some((r, i) => pristine[i] && ((typeof r.value === "number" && r.value !== pristine[i].value)
                || (typeof r.diceNumber === "number" && r.diceNumber !== pristine[i].diceNumber)));
            return [!!effect.flags["isaacs-hb-pf2e"].assimilator.fifth, scaled, effect.system.rules.some((r) => r.key === "Note" && r.title === "Fifth Depth")];
        } })),
    { id: "AF-42", lv: 17, b: { ruby: 1, iron: 3 }, feats: ["perfect-organism"], act: async (a) => [derived(a).effective.ruby, derived(a).effective.iron, derived(a).spent.gem],
        want: [2, 3, 1], note: "Depth 2 at least, a deeper one keeps its own; Mass paid is still 1" },
    { id: "AF-43a", lv: 17, b: { ruby: 3 }, c: { twoInstincts: "green" }, feats: ["omnivore"], act: async (a) => {
        const merged = Engine.grants(game.actors.get(a.id)).merged;
        const catalogue = await Engine.catalogue();
        const gemsFull = { ruby: 4, garnet: 4, carnelian: 3 };
        const ok = feedCheck({ slug: "amber", paid: gemsFull, catalogue, grants: Engine.grants(game.actors.get(a.id)), specimen: "ordinary" }).ok;
        return [merged, derived(a).iv.scale, ok];
    }, want: [true, 1, true], note: "one pool: a 12th Gem Mass spent from the Metal side; two Instincts at full" },

    // The Thing That Wears You.
    { id: "AF-44b", lv: 17, b: { ruby: 2 }, feats: ["the-thing-that-wears-you"], act: async (a, t, ctx) => inCombat(ctx, async (combat) => {
        await use(a, "the-thing-that-wears-you", 1000);
        await until(() => game.actors.get(a.id).getRollOptions().includes("assimilator:suppressed")
            && game.actors.find((x) => x.name.startsWith("The Thing That Wears")), 12000);
        const thing = game.actors.find((x) => x.name.startsWith("The Thing That Wears"));
        const me = game.actors.get(a.id);
        const mine = combat.combatants.find((c) => c.actorId === a.id);
        const its = combat.combatants.find((c) => c.actorId === thing?.id);
        const out = [thing?.hitPoints.value === me.hitPoints.value, its ? mine.initiative - its.initiative : null,
            me.getRollOptions().includes("assimilator:suppressed"), plate(a).hardness];
        for (const e of me.itemTypes.effect.filter((x) => x.slug === "effect-worn-no-longer")) await e.delete();
        const gone = await until(() => !game.actors.some((x) => x.name.startsWith("The Thing That Wears")), 10000);
        return [...out, gone];
    }), want: [true, 5, true, 0, true], note: "its Hit Points, initiative −5; you unmutated and unplated; it returns" },
    // The Thing has your Mutations and your Assimilator DC (#96, Q7).
    { id: "AF-44b", lv: 17, b: { ruby: 2, magnesium: 2 }, feats: ["the-thing-that-wears-you"], act: async (a, t, ctx) => inCombat(ctx, async () => {
        await use(a, "the-thing-that-wears-you", 1000);
        const thing = await until(() => game.actors.find((x) => x.name.startsWith("The Thing That Wears")), 12000);
        // The Thing gets the Mutations before the Assimilator's suppression lands: wait for both.
        await until(() => thing?.items.some((i) => i.slug === "flare")
            && game.actors.get(a.id).getRollOptions().includes("assimilator:suppressed"), 10000);
        const me = game.actors.get(a.id);
        const dc = me.getStatistic("assimilator")?.dc?.value;
        // The Assimilator's own Mutation items stay on its sheet by design, dark behind the suppression.
        const out = [!!thing?.items.some((i) => i.slug === "flare"), me.getRollOptions().includes("assimilator:suppressed")];
        try {
            // Flare, used by the Thing: the save is against the Assimilator DC.
            canvas.scene.tokens.find((x) => x.actorId === thing.id)?.object?.control({ releaseOthers: true });
            const since = game.messages.size;
            await AssimilatorRig.useWithArea(thing.items.find((i) => i.slug === "flare"));
            const save = await until(() => game.messages.contents.slice(since).find((m) => m.flags?.pf2e?.context?.type === "saving-throw"), 6000);
            out.push(save?.flags.pf2e.context.dc?.value === dc);
            // Its Carapace Strike carries Ruby's fire.
            const strike = thing.system.actions?.find((x) => x.label === "Carapace Strike");
            out.push(/fire/.test(String(strike ? await strike.damage({ getFormula: true }) : "")));
        } finally {
            for (const e of me.itemTypes.effect.filter((x) => x.slug === "effect-worn-no-longer")) await e.delete();
            await until(() => !game.actors.some((x) => x.name.startsWith("The Thing That Wears")), 10000);
        }
        return out;
    }), want: [true, true, true, true], note: "the Thing has Flare while you are suppressed; its Flare's save is against your Assimilator DC; its Strike carries Ruby's fire" },
];

const effects = (actor, re) => actor.itemTypes.effect.filter((e) => re.test(e.slug)).map((e) => e.slug);

const SCENARIOS = [
    // The Instinct.
    { id: "A-45", lv: 17, b: { ruby: 1, sapphire: 1 }, act: async (a) => [a.flags["isaacs-hb-pf2e"].assimilator.instinct,
        (await Engine.breakTie(a, "blue")).ok && game.actors.get(a.id).flags["isaacs-hb-pf2e"].assimilator.instinct], want: [null, "blue"] },
    { id: "A-46", lv: 17, b: { ruby: 2 }, act: async (a) => {
        const first = a.flags["isaacs-hb-pf2e"].assimilator.instinct;
        const st = Engine.state(a); st.substrates = { sapphire: 2 }; await Engine.write(a, st); await Engine.rebuild(a);
        const midday = game.actors.get(a.id).flags["isaacs-hb-pf2e"].assimilator.instinct;
        await Engine.beginPreparations(game.actors.get(a.id));
        const prepared = game.actors.get(a.id).flags["isaacs-hb-pf2e"].assimilator.instinct;
        await Engine.endPreparations(game.actors.get(a.id));
        return [first, midday, prepared];
    }, want: ["red", "red", "blue"] },
    { id: "A-35", lv: 17, b: { ruby: 1 }, act: async (a) => {
        const plate = a.itemTypes.armor.find((i) => i.slug === "living-plate");
        await plate.update({ "system.hp.value": 5 });
        const [spec] = await a.createEmbeddedDocuments("Item", [{ name: "Copper Ingot", type: "treasure", system: { quantity: 1 } }]);
        const bound = await Engine.mend(a, (await a.createEmbeddedDocuments("Item", [{ name: "Ruby", type: "treasure" }]))[0].id);
        const r = await Engine.mend(game.actors.get(a.id), spec.id);
        const p = game.actors.get(a.id).itemTypes.armor.find((i) => i.slug === "living-plate");
        return [bound.ok, r.ok, p.hitPoints.value === p.hitPoints.max];
    }, want: [false, true, true], note: "a bound Substrate refused; an unbound one mends" },

    // Red, Black: what damage dealt does.
    { id: "JE-2b", lv: 17, b: { jet: 2 }, act: async (a, t, ctx) => {
        await a.update({ "system.attributes.hp.temp": 0 });
        await hitTarget(a, t, ctx, "10[bludgeoning]", { hp: 5 });
        return game.actors.get(a.id).attributes.hp.temp;
    }, want: 2 },
    { id: "MN-2a", lv: 17, b: { manganese: 2 }, act: async (a, t, ctx) => {
        await t.update({ "system.attributes.resistances": [{ type: "fire", value: 10 }] });
        for (const e of t.itemTypes.effect.filter((x) => x.slug === "effect-corroded")) await e.delete();
        const plain = await hitTarget(a, t, ctx, "20[fire]");
        const corroded = effects(game.actors.get(t.id), /corroded/).length;
        const roll = await new (DamageRoll())("20[fire]").evaluate();
        await game.actors.get(t.id).update({ "system.attributes.hp.value": 900 });
        await game.actors.get(t.id).applyDamage({ damage: roll, token: canvas.scene.tokens.get(ctx.targetTokenId) });
        await wait(700);
        const fromNobody = 900 - game.actors.get(t.id).hitPoints.value;
        await game.actors.get(t.id).update({ "system.attributes.resistances": [] });
        return [plain, corroded, fromNobody];
    }, want: [10, 1, 12], note: "the second 20 fire is nobody's — corrosion lowers resistance for every source" },
    { id: "MN-4a", lv: 17, b: { manganese: 4 }, act: async (a, t, ctx) => {
        await t.update({ "system.attributes.resistances": [{ type: "fire", value: 10 }] });
        for (const e of t.itemTypes.effect.filter((x) => x.slug === "effect-corroded")) await e.delete();
        await hitTarget(a, t, ctx, "20[fire]");
        const roll = await new (DamageRoll())("20[fire]").evaluate();
        await game.actors.get(t.id).update({ "system.attributes.hp.value": 900 });
        await game.actors.get(t.id).applyDamage({ damage: roll, token: canvas.scene.tokens.get(ctx.targetTokenId) });
        await wait(700);
        await game.actors.get(t.id).update({ "system.attributes.resistances": [] });
        return 900 - game.actors.get(t.id).hitPoints.value;
    }, want: 20, note: "resistance 10 reduced by 10" },
    { id: "PB-2a", lv: 17, b: { lead: 2 }, act: async (a, t, ctx) => {
        for (const e of t.itemTypes.effect.filter((x) => x.slug === "effect-null-weight")) await e.delete();
        await hitTarget(a, t, ctx, "5[bludgeoning]");
        const tt = game.actors.get(t.id);
        return [effects(tt, /null-weight/).length, tt.saves.will.modifiers.some((m) => m.slug === "null-weight" && m.modifier === -1)];
    }, want: [1, true] },
    { id: "CU-1a", lv: 17, b: { copper: 1 }, act: async (a, t, ctx) => {
        await t.update({ "flags.isaacs-hb-pf2e.assimilator.-=conducted": null });
        await hitTarget(a, t, ctx, "5[fire]");
        return game.actors.get(t.id).flags["isaacs-hb-pf2e"]?.assimilator?.conducted?.type ?? null;
    }, want: "fire", note: "the point is queued for the target's next turn start" },
    { id: "CU-3a", lv: 17, b: { copper: 3 }, act: async (a, t, ctx) => {
        const by = game.actors.get(ctx.bystanderId);
        await by.update({ "system.attributes.hp.value": 100 });
        await hitTarget(a, t, ctx, "5[electricity]");
        await wait(600);
        return 100 - game.actors.get(by.id).hitPoints.value;
    }, want: 2 },
    { id: "LA-3a", lv: 17, b: { "lapis-lazuli": 3 }, act: async (a, t, ctx) => {
        await t.update({ "system.attributes.resistances": [{ type: "cold", value: 5 }] });
        await a.update({ "flags.isaacs-hb-pf2e.assimilator.-=learned": null });
        await hitTarget(a, t, ctx, "5[bludgeoning]");
        await game.actors.get(t.id).update({ "system.attributes.resistances": [] });
        return game.messages.contents.at(-1)?.content?.includes("resistance cold 5") ?? false;
    }, want: true },

    // Orange, Red, Green, Gray, White: what damage taken does.
    { id: "AM-1a", lv: 17, b: { amber: 1 }, act: async (a, t, ctx) => {
        await Engine.write(a, Engine.state(a));
        await game.modules.get("isaacs-hb-pf2e").api.assimilator.damage.setReservoir(a, 0, null);
        await hitSelf(game.actors.get(a.id), t, ctx, "5[cold]");
        return game.actors.get(a.id).flags["isaacs-hb-pf2e"].assimilator.reservoir;
    }, want: { charges: 1, type: "cold" } },
    { id: "AM-1b", lv: 17, b: { amber: 1 }, act: async (a, t, ctx) => {
        await game.modules.get("isaacs-hb-pf2e").api.assimilator.damage.setReservoir(a, 3, "cold");
        await game.modules.get("isaacs-hb-pf2e").api.assimilator.damage.draw(game.actors.get(a.id));
        const f = await formula(game.actors.get(a.id));
        return [game.actors.get(a.id).flags["isaacs-hb-pf2e"].assimilator.reservoir.charges, /1d4 cold/.test(f),
            effects(game.actors.get(a.id), /reservoir-primed/).length];
    }, want: [2, true, 0], note: "the damage roll spends the primed effect" },
    { id: "AM-2b", lv: 17, b: { amber: 2 }, act: async (a) => {
        await game.modules.get("isaacs-hb-pf2e").api.assimilator.damage.setReservoir(a, 2, "fire");
        await game.modules.get("isaacs-hb-pf2e").api.assimilator.damage.draw(game.actors.get(a.id));
        return [game.actors.get(a.id).flags["isaacs-hb-pf2e"].assimilator.reservoir.charges, await formula(game.actors.get(a.id))];
    }, want: (v) => v[0] === 0 && /1d6 \+ 2 fire|\(1d6 \+ 2\) fire/.test(v[1]) },
    { id: "AM-2a", lv: 17, b: { amber: 2 }, act: async (a, t, ctx) => {
        await game.modules.get("isaacs-hb-pf2e").api.assimilator.damage.setReservoir(a, 5, "fire");
        await hitSelf(game.actors.get(a.id), t, ctx, "5[fire]");
        return game.actors.get(a.id).flags["isaacs-hb-pf2e"].assimilator.reservoir.charges;
    }, want: 5 },
    { id: "AM-3a", lv: 17, b: { amber: 3 }, act: async (a, t, ctx) => {
        await game.modules.get("isaacs-hb-pf2e").api.assimilator.damage.setReservoir(a, 0, null);
        await hitTarget(a, t, ctx, "5[fire]");
        return game.actors.get(a.id).flags["isaacs-hb-pf2e"].assimilator.reservoir.charges;
    }, want: 1 },
    { id: "CU-2a", lv: 17, b: { copper: 2 }, act: async (a, t, ctx) => {
        await hitSelf(a, t, ctx, "5[fire]");
        const f = await formula(game.actors.get(a.id));
        return [/1d4 fire/.test(f), effects(game.actors.get(a.id), /conductive-charge/).length];
    }, want: [true, 0] },
    { id: "DI-2b", lv: 17, b: { diamond: 2 }, act: async (a, t, ctx) => {
        // A persistent tick: pf2e applies the condition's roll with the condition as the item.
        const src = game.pf2e.ConditionManager.getCondition("persistent-damage").toObject();
        src.system.persistent = { formula: "10", damageType: "fire", dc: 15 };
        const [cond] = await a.createEmbeddedDocuments("Item", [src]);
        await a.update({ "system.attributes.hp.value": a.hitPoints.max });
        const start = game.actors.get(a.id).hitPoints.value;
        const roll = await new (DamageRoll())("10[fire]").evaluate();
        await game.actors.get(a.id).applyDamage({ damage: roll, token: canvas.scene.tokens.get(ctx.tokenId), item: game.actors.get(a.id).items.get(cond.id) });
        await wait(800);
        const tick = start - game.actors.get(a.id).hitPoints.value;
        await game.actors.get(a.id).items.get(cond.id)?.delete();
        return [tick, await hitSelf(game.actors.get(a.id), t, ctx, "10[fire]", { from: false })];
    }, want: [8, 10] },
    { id: "DI-3b", lv: 17, b: { diamond: 3 }, act: async (a, t, ctx) => {
        await a.update({ "flags.isaacs-hb-pf2e.assimilator.-=used": null });
        return [await hitSelf(a, t, ctx, "40[bludgeoning]", { outcome: "criticalSuccess" }),
            await hitSelf(game.actors.get(a.id), t, ctx, "40[bludgeoning]", { outcome: "criticalSuccess" })];
    }, want: [20, 40], note: "halved once, then spent for the encounter" },
    { id: "EM-3b", lv: 17, b: { emerald: 3 }, act: async (a) => {
        await a.increaseCondition("dying", { value: 1 });
        await wait(800);
        return game.actors.get(a.id).itemTypes.condition.some((c) => c.slug === "dying");
    }, want: false },
    { id: "HE-4a", lv: 17, b: { hematite: 4 }, act: async (a, t, ctx) => {
        await a.update({ "flags.isaacs-hb-pf2e.assimilator.-=used": null });
        await hitSelf(a, t, ctx, "500[bludgeoning]", { hp: 30 });
        return game.actors.get(a.id).hitPoints.value;
    }, want: 17 },
    { id: "EM-4b", lv: 17, b: { emerald: 4 }, act: async (a, t, ctx) => {
        await a.update({ "flags.isaacs-hb-pf2e.assimilator.-=used": null });
        for (const e of a.itemTypes.effect.filter((x) => x.slug === "effect-knitting-surge")) await e.delete();
        await hitSelf(a, t, ctx, "500[bludgeoning]", { hp: 30 });
        const b = game.actors.get(a.id);
        return [b.hitPoints.value, effects(b, /knitting-surge/).length];
    }, want: [1, 1] },
    { id: "MO-4b", lv: 17, b: { moonstone: 4 }, apply: "effect-reactive-evolution", resolve: "fire", act: async (a, t, ctx) => {
        await a.update({ "flags.isaacs-hb-pf2e.assimilator.-=used": null });
        return [await hitSelf(a, t, ctx, "30[fire]"), await hitSelf(game.actors.get(a.id), t, ctx, "30[fire]")];
    }, want: [0, 18], note: "none the first time; resistance 12 after" },
    // Moonstone 1: Reactive Evolution answers damage just taken — its card offers that damage's types (#93).
    ...[[{ moonstone: 1 }, [true, 2, true, true, false], "Moonstone 1: fire offered and taken, fire 2; outside an encounter cold is offered again; in one, the first use spends it"],
        [{ ruby: 1 }, [false, 0, false, false, false], "control: no Moonstone, no card"]].map(([b, want, note]) => ({ id: "MO-1a", lv: 17, b, want, note,
        act: async (a, t, ctx) => {
            const me = () => game.actors.get(a.id);
            const clear = async () => {
                const ids = me().itemTypes.effect.filter((x) => x.slug === "effect-reactive-evolution").map((x) => x.id);
                if (ids.length) await me().deleteEmbeddedDocuments("Item", ids);
            };
            await clear();
            await me().update({ "flags.isaacs-hb-pf2e.assimilator.-=moonstoneUses": null });
            const offer = async (formula, type) => {
                const since = game.messages.size;
                await hitSelf(me(), game.actors.get(t.id), ctx, formula);
                const card = await until(() => game.messages.contents.slice(since)
                    .find((m) => m.flags?.["isaacs-hb-pf2e"]?.assimilatorCard?.kind === "moonstone"), 2500);
                return card?.flags["isaacs-hb-pf2e"].assimilatorCard.options.includes(type) ? card : null;
            };
            // The owner's click, on the card in the chat log.
            const take = async (card, type) => {
                await wait(300);
                document.querySelector(`[data-message-id="${card.id}"] [data-value="${type}"]`)?.click();
                await until(() => me().itemTypes.effect.some((x) => x.slug === "effect-reactive-evolution"
                    && x.flags?.pf2e?.rulesSelections?.type === type), 4000);
            };
            const fire = await offer("10[fire]", "fire");
            if (fire) await take(fire, "fire");
            const resist = read.resist(me(), "fire") ?? 0;
            const again = !!(await offer("10[cold]", "cold"));
            await clear();
            const fought = await inCombat(ctx, async () => {
                const first = await offer("10[acid]", "acid");
                if (first) await take(first, "acid");
                return [!!first, !!(await offer("10[sonic]", "sonic"))];
            });
            await clear();
            return [!!fire, resist, again, ...fought];
        } })),
    // Silver 4: a critical Strike binds a supernatural creature — its reaction and innate spell cards are refused (#93).
    ...[[{ silver: 4 }, ["undead"], [true, false, false, true], "Silver 4, an undead critically hit: bound; its reaction and innate spell refused; a prepared spell still posts"],
        [{ silver: 4 }, ["humanoid"], [false, true, true, true], "control: a humanoid critically hit is not bound"],
        [{ silver: 3 }, ["undead"], [false, true, true, true], "control: Silver 3"]].map(([b, targetTraits, want, note]) => ({
        id: "AG-4b", lv: 17, b, targetTraits, crit: true, want, note, act: async (a, t) => {
            const target = () => game.actors.get(t.id);
            const expected = b.silver >= 4 && targetTraits.includes("undead");
            const bound = !!(await until(() => target().itemTypes.effect.some((x) => x.slug === "effect-argent-bound"), expected ? 5000 : 1500));
            const made = await target().createEmbeddedDocuments("Item", [
                { name: "ZZ Riposte", type: "action", system: { actionType: { value: "reaction" } } },
                { name: "ZZ Innate", type: "spellcastingEntry", system: { prepared: { value: "innate" }, tradition: { value: "arcane" }, ability: { value: "cha" } } },
                { name: "ZZ Prepared", type: "spellcastingEntry", system: { prepared: { value: "prepared" }, tradition: { value: "arcane" }, ability: { value: "int" } } }]);
            const entries = made.filter((x) => x.type === "spellcastingEntry").sort((x, y) => (x.name === "ZZ Innate" ? -1 : 1));
            const spells = await target().createEmbeddedDocuments("Item", entries.map((e) => ({ name: `ZZ Spark (${e.name})`, type: "spell",
                system: { level: { value: 1 }, traits: { value: ["concentrate", "manipulate"] }, time: { value: "2" }, location: { value: e.id } } })));
            const posted = async (id) => {
                const item = target().items.get(id);
                const since = game.messages.size;
                await item.toMessage(null, { create: true });
                await wait(600);
                return game.messages.contents.slice(since).some((m) => m.flags?.pf2e?.origin?.uuid === item.uuid);
            };
            try {
                const byName = (name) => target().items.getName(name).id;
                return [bound, await posted(byName("ZZ Riposte")), await posted(byName("ZZ Spark (ZZ Innate)")), await posted(byName("ZZ Spark (ZZ Prepared)"))];
            } finally {
                await target().deleteEmbeddedDocuments("Item", [...made, ...spells].map((x) => x.id).filter((id) => target().items.has(id)));
                for (const e of target().itemTypes.effect.filter((x) => x.slug === "effect-argent-bound")) await e.delete();
            }
        } })),
    { id: "ZN-3b", lv: 17, b: { zinc: 3 }, c: { zinc: "fire" }, act: async (a, t, ctx) => {
        await a.update({ "flags.isaacs-hb-pf2e.assimilator.-=used": null });
        const took = await hitSelf(a, t, ctx, "20[cold]");
        return [took, game.actors.get(a.id).flags["isaacs-hb-pf2e"].assimilator.choices.zinc];
    }, want: [12, "cold"] },
    { id: "ZN-4b", lv: 17, b: { zinc: 4 }, c: { zinc: "fire" }, act: async (a, t, ctx) => {
        await hitSelf(a, t, ctx, "20[cold]");
        const b = game.actors.get(a.id);
        return [read.resist(b, "cold"), b.flags["isaacs-hb-pf2e"].assimilator.choices.zincPrevious];
    }, want: [12, "fire"] },

    // Senses, skills and the dark.
    { id: "SN-4c", lv: 17, b: { tin: 4 }, act: async (a) => read.mod(a.skills.survival, "tin"), want: ["2 circumstance"] },
    { id: "ON-3a", lv: 17, b: { onyx: 3 }, act: async (a) => {
        await a.update({ "flags.pf2e.rollOptions.all.self:in-dim-light-or-darkness": true });
        const lit = game.actors.get(a.id).armorClass.modifiers.find((m) => m.slug?.includes("onyx"))?.enabled ?? false;
        await game.actors.get(a.id).update({ "flags.pf2e.rollOptions.all.-=self:in-dim-light-or-darkness": null });
        const bright = game.actors.get(a.id).armorClass.modifiers.find((m) => m.slug?.includes("onyx"))?.enabled ?? false;
        return [lit, bright];
    }, want: [true, false] },

    // Area actions: an emanation is centred on the user, so it needs no aiming — only the review accepted.
    { id: "MG-2a", lv: 17, b: { magnesium: 2 }, act: async (a, t, ctx) => {
        await t.update({ "system.saves.fortitude.value": -40, "system.details.alliance": "opposition" });
        canvas.scene.tokens.get(ctx.tokenId).object?.control({ releaseOthers: true });
        await AssimilatorRig.useWithArea(a.items.find((i) => i.slug === "flare"));
        const got = game.actors.get(t.id).itemTypes.condition.map((c) => c.slug);
        return [got.includes("dazzled"), got.includes("blinded")];
    }, want: [true, false] },
    { id: "MG-3a", lv: 17, b: { magnesium: 3 }, act: async (a, t, ctx) => {
        await t.update({ "system.saves.fortitude.value": -40, "system.details.alliance": "opposition" });
        canvas.scene.tokens.get(ctx.tokenId).object?.control({ releaseOthers: true });
        await AssimilatorRig.useWithArea(a.items.find((i) => i.slug === "flare"));
        const got = game.actors.get(t.id).itemTypes.condition.map((c) => c.slug);
        return [got.includes("dazzled"), got.includes("blinded")];
    }, want: [false, true] },

    // Choices a card offers at the moment they arise.
    { id: "CA-4a", lv: 17, b: { carnelian: 4 }, act: async (a, t, ctx) => {
        canvas.scene.tokens.get(ctx.targetTokenId).object?.setTarget(true, { user: game.user, releaseOthers: true });
        canvas.scene.tokens.get(ctx.tokenId).object?.control({ releaseOthers: true });
        await read.strike(a)?.attack({ skipDialog: true });
        return until(() => game.messages.contents.slice(-8).some((m) => m.content?.includes("Kinetic Spurs")));
    }, want: true },
    { id: "BR-4a", lv: 17, b: { bronze: 4 }, act: async (a, t, ctx) => {
        canvas.scene.tokens.get(ctx.targetTokenId).object?.setTarget(true, { user: game.user, releaseOthers: true });
        canvas.scene.tokens.get(ctx.tokenId).object?.control({ releaseOthers: true });
        await read.strike(a)?.attack({ skipDialog: true });
        return until(() => game.messages.contents.slice(-8).some((m) => m.content?.includes("Battle Frame")));
    }, want: true, note: "AC 1: every Strike is a critical" },

    // Jet's harvest: a creature at or below half its Hit Points.
    { id: "JE-4b", lv: 17, b: { jet: 4 }, act: async (a, t, ctx) => {
        await t.update({ "system.attributes.hp.value": 400, "system.saves.fortitude.value": -40 });
        canvas.scene.tokens.get(ctx.targetTokenId).object?.setTarget(true, { user: game.user, releaseOthers: true });
        canvas.scene.tokens.get(ctx.tokenId).object?.control({ releaseOthers: true });
        await a.items.find((i) => i.slug === "carrion-harvest")?.toMessage();
        await wait(3000);
        return 400 - game.actors.get(t.id).hitPoints.value;
    }, want: 34, note: "twice level 17, on a failed save" },

    // Save riders on a hit.
    { id: "SA-4b", lv: 17, b: { sapphire: 4 }, act: async (a, t, ctx) => {
        await t.update({ "system.saves.fortitude.value": -40 });
        for (const c of t.itemTypes.condition) await c.delete();
        canvas.scene.tokens.get(ctx.targetTokenId).object?.setTarget(true, { user: game.user, releaseOthers: true });
        canvas.scene.tokens.get(ctx.tokenId).object?.control({ releaseOthers: true });
        await read.strike(a).attack({ skipDialog: true });
        return until(() => game.actors.get(t.id).itemTypes.condition.map((c) => c.slug).includes("slowed"));
    }, want: true },
    { id: "AT-4b", lv: 17, b: { amethyst: 4 }, act: async (a, t, ctx) => {
        await t.update({ "system.saves.will.value": -40 });
        for (const c of t.itemTypes.condition) await c.delete();
        canvas.scene.tokens.get(ctx.targetTokenId).object?.setTarget(true, { user: game.user, releaseOthers: true });
        canvas.scene.tokens.get(ctx.tokenId).object?.control({ releaseOthers: true });
        await read.strike(a).attack({ skipDialog: true });
        return until(() => game.actors.get(t.id).itemTypes.condition.map((c) => c.slug).includes("confused"));
    }, want: true },
    { id: "SA-2b", lv: 17, b: { sapphire: 2 }, act: async (a, t, ctx) => {
        for (const e of t.itemTypes.effect) await e.delete();
        canvas.scene.tokens.get(ctx.targetTokenId).object?.setTarget(true, { user: game.user, releaseOthers: true });
        canvas.scene.tokens.get(ctx.tokenId).object?.control({ releaseOthers: true });
        await read.strike(a).attack({ skipDialog: true });
        await wait(2500);
        return effects(game.actors.get(t.id), /glacial-chill/).length;
    }, want: 1 },
    { id: "CU-4a", lv: 17, b: { copper: 4 }, act: async (a, t, ctx) => {
        const by = game.actors.get(ctx.bystanderId);
        await by.update({ "system.attributes.hp.value": 100 });
        await hitTarget(a, t, ctx, "10[electricity]");
        await wait(600);
        return 100 - game.actors.get(by.id).hitPoints.value;
    }, want: 5, note: "half the energy damage, to the creature beside the target" },
    { id: "NI-1d", lv: 17, b: { nickel: 1 }, c: { nickel: ["mode"] }, act: async (a) => read.speed(a, "climb"), want: 12 },
    { id: "NI-3a", lv: 17, b: { nickel: 2 }, c: { nickel: ["limb", "organ"] }, act: async (a) => {
        const refused = (await Engine.rollAberrations(a, { reroll: true })).ok;
        const st = Engine.state(a); st.substrates = { nickel: 3 }; await Engine.write(a, st); await Engine.rebuild(a);
        const r = await Engine.rollAberrations(game.actors.get(a.id), { reroll: true });
        return [refused, r.ok, r.picked?.length];
    }, want: [false, true, 2] },
    { id: "ZN-2b", lv: 17, b: { zinc: 2 }, c: { zinc: "fire" }, act: async (a) => {
        const before = (await Engine.choose(a, "zinc", "cold")).ok;
        await a.items.find((i) => i.slug === "shift-tissue")?.toMessage();
        await wait(1500);
        const after = (await Engine.choose(game.actors.get(a.id), "zinc", "cold")).ok;
        for (const app of foundry.applications.instances.values()) if (app.id?.startsWith("isaacs-hb-gullet")) await app.close();
        return [before, after, read.resist(game.actors.get(a.id), "cold")];
    }, want: [false, true, 5] },
    { id: "JA-3a", lv: 17, b: { jade: 3 }, act: async (a) => {
        await a.update({ "flags.pf2e.rollOptions.all.-=self:jade-spent": null });
        // Roll until an unadjusted success turns up; its degree and the spend are the reading.
        for (let i = 0; i < 12; i++) {
            const mod = game.actors.get(a.id).saves.fortitude.mod;
            await game.actors.get(a.id).saves.fortitude.roll({ skipDialog: true, dc: { value: mod + 11 } });
            await wait(600);
            const ctxt = game.messages.contents.at(-1)?.flags?.pf2e?.context;
            if (ctxt?.unadjustedOutcome === "success") {
                return [ctxt.outcome, !!game.actors.get(a.id).flags.pf2e?.rollOptions?.all?.["self:jade-spent"]];
            }
        }
        return "no success rolled";
    }, want: ["criticalSuccess", true] },
    // Lead 4: Null Field counteracts each magical effect caught — at once — and suppresses what it beats (#91).
    { id: "PB-4a", lv: 17, b: { lead: 4 }, act: async (a, t, ctx) => {
        const target = () => game.actors.get(t.id);
        for (const e of target().itemTypes.effect.filter((x) => x.name === "ZZ Ward")) await e.delete();
        await target().createEmbeddedDocuments("Item", [{ name: "ZZ Ward", type: "effect",
            system: { level: { value: 1 }, traits: { value: ["arcane", "magical"] }, duration: { value: 10, unit: "minutes" },
                rules: [{ key: "FlatModifier", selector: "ac", value: 1, type: "status" }] } }]);
        await game.actors.get(a.id).update({ "flags.isaacs-hb-pf2e.assimilator.-=encounterUses": null });
        canvas.scene.tokens.get(ctx.tokenId).object?.control({ releaseOthers: true });
        const since = game.messages.size;
        await AssimilatorRig.useWithArea(game.actors.get(a.id).items.find((i) => i.slug === "null-field"));
        await wait(2000);
        const ward = target().itemTypes.effect.find((x) => x.name === "ZZ Ward");
        const suppressed = !!ward?.flags?.["isaacs-hb-pf2e"]?.suppression;
        const card = game.messages.contents.slice(since).some((m) => m.flags?.["isaacs-hb-pf2e"]?.counteract);
        const rolled = game.messages.contents.slice(since).some((m) => (m.flags?.pf2e?.context?.options ?? []).includes("isaacs-pf2e-automation:counteract"));
        for (const e of target().itemTypes.effect.filter((x) => x.name === "ZZ Ward")) await e.delete();
        return [!!ward, rolled, card, suppressed || !ward];
    }, want: (v) => v[1] === true && v[2] === false && (v[0] === false || v[3] === true),
    note: "the counteract is rolled at once, no card; a beaten ward is parked, not deleted (or survives a failed roll)" },
    { id: "B-01", lv: 17, b: { ruby: 2, iron: 2 }, bonds: ["molten-carapace"], act: async (a, t, ctx) => {
        await t.update({ "system.attributes.hp.value": 900 });
        await hitSelf(a, t, ctx, "5[slashing]");
        return 900 - game.actors.get(t.id).hitPoints.value;
    }, want: 8, note: "the Claw is a melee attack; half of level 17" },

    // Once per round: two in one round, then a new round.
    { id: "DI-4b", lv: 17, b: { diamond: 4 }, act: async (a, t, ctx) => {
        await a.update({ "flags.isaacs-hb-pf2e.assimilator.-=used": null });
        return inCombat(ctx, async (combat) => {
            const first = await hitSelf(game.actors.get(a.id), t, ctx, "40[bludgeoning]", { outcome: "criticalSuccess" });
            const second = await hitSelf(game.actors.get(a.id), t, ctx, "40[bludgeoning]", { outcome: "criticalSuccess" });
            await combat.nextRound();
            await wait(600);
            const third = await hitSelf(game.actors.get(a.id), t, ctx, "40[bludgeoning]", { outcome: "criticalSuccess" });
            return [first, second, third];
        });
    }, want: [20, 40, 20], note: "halved, spent for the round, halved again in the next" },
    { id: "JA-4a", lv: 17, b: { jade: 4 }, act: async (a, t, ctx) => {
        await a.update({ "flags.pf2e.rollOptions.all.-=self:jade-spent": null });
        return inCombat(ctx, async (combat) => {
            let outcome = "no success rolled";
            for (let i = 0; i < 12; i++) {
                const mod = game.actors.get(a.id).saves.fortitude.mod;
                await game.actors.get(a.id).saves.fortitude.roll({ skipDialog: true, dc: { value: mod + 11 } });
                await wait(600);
                const c = game.messages.contents.at(-1)?.flags?.pf2e?.context;
                if (c?.unadjustedOutcome === "success") { outcome = c.outcome; break; }
            }
            const spentNow = !!game.actors.get(a.id).flags.pf2e?.rollOptions?.all?.["self:jade-spent"];
            await combat.nextRound();
            await wait(1200);
            const spentNext = !!game.actors.get(a.id).flags.pf2e?.rollOptions?.all?.["self:jade-spent"];
            return [outcome, spentNow, spentNext];
        });
    }, want: ["criticalSuccess", true, false], note: "spent on the upgrade, back at the start of its next turn" },

    // Magnesium's harder light.
    { id: "MG-3b", lv: 17, b: { magnesium: 3 }, act: async (a, t, ctx) => {
        await t.update({ "system.saves.fortitude.value": -40, "system.details.alliance": "opposition",
            "system.attributes.hp.value": 900 });
        await t.createEmbeddedDocuments("Item", [{ name: "Light Blindness", type: "action",
            system: { actionType: { value: "passive" }, category: "defensive" } }]);
        canvas.scene.tokens.get(ctx.tokenId).object?.control({ releaseOthers: true });
        await AssimilatorRig.useWithArea(a.items.find((i) => i.slug === "flare"));
        const hurt = 900 - game.actors.get(t.id).hitPoints.value;
        await t.deleteEmbeddedDocuments("Item", t.items.filter((i) => i.name === "Light Blindness").map((i) => i.id));
        return hurt;
    }, want: 17, note: "a creature with Light Blindness takes fire equal to the level" },
    { id: "MG-4a", lv: 17, b: { magnesium: 4 }, act: async (a, t, ctx) => {
        const by = game.actors.get(ctx.bystanderId);
        await by.update({ "system.saves.fortitude.value": -40, "system.details.alliance": "opposition" });
        for (const c of by.itemTypes.condition) await c.delete();
        await place(ctx, ctx.bystanderTokenId, 5);
        // Straight after a Depth 3 check the badge is still moving; the area is read from it.
        for (let i = 0; i < 20 && !game.actors.get(a.id).getRollOptions().includes("self:effect:substrate-magnesium:4"); i++) await wait(150);
        canvas.scene.tokens.get(ctx.tokenId).object?.control({ releaseOthers: true });
        await AssimilatorRig.useWithArea(game.actors.get(a.id).items.find((i) => i.slug === "flare"));
        const blinded = game.actors.get(by.id).itemTypes.condition.some((c) => c.slug === "blinded");
        const counteract = game.messages.contents.slice(-4).some((m) => /counteract/i.test(m.content ?? ""));
        await place(ctx, ctx.bystanderTokenId, 2);
        return [blinded, counteract];
    }, want: [true, true], note: "a creature 25 feet away is caught, and the darkness counteract is offered" },
    { id: "MG-4b", lv: 17, b: { magnesium: 4 }, act: async (a, t, ctx) => {
        const by = game.actors.get(ctx.bystanderId);
        await by.update({ "system.details.alliance": "party", "system.attributes.hp.value": 50 });
        await place(ctx, ctx.bystanderTokenId, 5);
        canvas.scene.tokens.get(ctx.tokenId).object?.control({ releaseOthers: true });
        const item = a.items.find((i) => i.slug === "healing-flare");
        await AssimilatorRig.useWithArea(item);
        const healed = game.actors.get(by.id).hitPoints.value - 50;
        const left = a.items.get(item?.id)?.system?.frequency?.value;
        await by.update({ "system.details.alliance": "opposition" });
        await place(ctx, ctx.bystanderTokenId, 2);
        return [healed, left];
    }, want: [17, 0], note: "an ally 25 feet away heals for the level; the day's use is spent" },
    { id: "ON-4a", lv: 17, b: { onyx: 4 }, act: async (a) => {
        const step = a.items.find((i) => i.slug === "shadow-step");
        return [!!step, step?.system?.frequency?.max, step?.system?.frequency?.per, step?.system?.actions?.value];
    }, want: [true, 1, "round", 1] },

    // "Once per encounter": the card is refused once the encounter's uses are spent; outside one, never.
    ...[["MG-2a", { magnesium: 2 }, "flare", 1], ["PB-4a", { lead: 4 }, "null-field", 1],
        ["PE-2a", { pearl: 2 }, "cleansing-tide", 1], ["PE-4a", { pearl: 4 }, "cleansing-tide", 2]]
        .map(([id, b, slug, max]) => ({ id, lv: 17, b, note: `${slug}: ${max} per encounter`, act: async (a, t, ctx) => {
            await a.update({ [`flags.isaacs-hb-pf2e.assimilator.-=encounterUses`]: null });
            const cards = () => game.messages.filter((m) => m.flags?.pf2e?.origin?.uuid?.endsWith?.(a.items.find((i) => i.slug === slug)?.id ?? "-")
                && !m.flags?.pf2e?.context).length;
            const before = cards();
            await inCombat(ctx, async () => {
                canvas.scene.tokens.get(ctx.tokenId).object?.control({ releaseOthers: true });
                for (let i = 0; i <= max; i++) await AssimilatorRig.useWithArea(game.actors.get(a.id).items.find((x) => x.slug === slug));
            });
            return cards() - before;
        }, want: max })),

    // Garnet's drain: a dying creature.
    { id: "GA-4b", lv: 17, b: { garnet: 4 }, act: async (a, t, ctx) => {
        await t.update({ "system.attributes.hp.value": 0 });
        await t.increaseCondition("dying", { value: 1 });
        await a.update({ "system.attributes.hp.value": 50 });
        canvas.scene.tokens.get(ctx.targetTokenId).object?.setTarget(true, { user: game.user, releaseOthers: true });
        await a.items.find((i) => i.slug === "exsanguinate")?.toMessage();
        await wait(2500);
        const tt = game.actors.get(t.id);
        const dead = tt.itemTypes.condition.some((c) => c.slug === "dying" && c.value >= 4) || tt.isDead;
        for (const c of tt.itemTypes.condition) await c.delete();
        return [dead, game.actors.get(a.id).hitPoints.value];
    }, want: [true, 67] },
];

/* -------------------------------------------------------------------------------------------- */

export const AssimilatorRig = {
    SCENARIOS,
    INSTINCTS,
    BOND_CHECKS,
    FEAT_CHECKS,
    NOTES,
    CHECKS,

    async run({ only = null } = {}) {
        const results = [];
        const ctx = await AssimilatorRig.setup();
        try {
            for (const check of [...CHECKS, ...SCENARIOS, ...NOTES, ...INSTINCTS, ...BOND_CHECKS, ...FEAT_CHECKS].filter((c) => !only || only.test(c.id))) {
                // A check that throws outside its own reading — in the reset before it — is that check's failure,
                // not the run's: recorded against its id, and the run goes on (#101).
                try {
                    results.push(await AssimilatorRig.one(check, ctx));
                } catch (error) {
                    console.error(`Isaac's Homebrew | rig: ${check.id} threw`, error);
                    results.push({ id: check.id, note: check.note ?? "", pass: false, actual: `threw: ${error.message}`,
                        want: typeof check.want === "function" ? check.want.toString().slice(0, 60) : JSON.stringify(check.want) });
                }
            }
        } finally {
            await AssimilatorRig.teardown(ctx);
        }
        const failed = results.filter((r) => !r.pass);
        console.table(results);
        return { total: results.length, failed, results };
    },

    async setup() {
        for (const a of game.actors.filter((x) => [NAME, TARGET, BYSTANDER].includes(x.name))) await a.delete();
        // A run that never reached its teardown — a reload mid-run — leaves its tokens behind, and deleting the
        // actors does not take them. They stood on the rig's own squares: a push stopped against a stale Bystander.
        const stale = canvas.scene.tokens.filter((t) => [NAME, TARGET, BYSTANDER].includes(t.name)).map((t) => t.id);
        if (stale.length) await canvas.scene.deleteEmbeddedDocuments("Token", stale);
        const cls = (await game.packs.get("isaacs-hb-pf2e.assimilator-class").getDocuments())[0];
        const actor = await Actor.create({ name: NAME, type: "character", prototypeToken: { actorLink: true },
            system: { details: { level: { value: 1 }, alliance: "party" } } });
        await actor.createEmbeddedDocuments("Item", [cls.toObject()]);
        const target = await Actor.create({ name: TARGET, type: "npc", prototypeToken: { actorLink: true },
            system: { attributes: { hp: { value: 900, max: 900 }, ac: { value: 1 } }, traits: { value: ["humanoid"] } } });
        const size = canvas.grid.size;
        const [ox, oy] = AssimilatorRig.emptySpot();
        const [token] = await canvas.scene.createEmbeddedDocuments("Token", [(await actor.getTokenDocument({ x: size * ox, y: size * oy })).toObject()]);
        const [targetToken] = await canvas.scene.createEmbeddedDocuments("Token", [(await target.getTokenDocument({ x: size * (ox + 1), y: size * oy })).toObject()]);
        // A bystander beside the target, for what arcs or spreads from it.
        const bystander = await Actor.create({ name: BYSTANDER, type: "npc", prototypeToken: { actorLink: true },
            system: { attributes: { hp: { value: 100, max: 100 }, ac: { value: 10 } } } });
        const [byToken] = await canvas.scene.createEmbeddedDocuments("Token", [(await bystander.getTokenDocument({ x: size * (ox + 2), y: size * oy })).toObject()]);
        return { actorId: actor.id, targetId: target.id, tokenId: token.id, targetTokenId: targetToken.id,
            bystanderId: bystander.id, bystanderTokenId: byToken.id };
    },

    /**
     * A block of the scene with no token within six squares, so an emanation catches only the rig's own
     * creatures. The first rig put its tokens on a fixed square beside the world's own fixtures, and a Flare
     * caught a Soulbound NPC that answered with a reaction.
     */
    emptySpot() {
        const g = canvas.grid.size;
        const taken = canvas.scene.tokens.filter((t) => !t.name.startsWith("ZZ Rig"))
            .map((t) => [Math.round(t.x / g), Math.round(t.y / g)]);
        const W = Math.floor(canvas.scene.width / g);
        const H = Math.floor(canvas.scene.height / g);
        for (let y = H - 8; y > 2; y--) {
            for (let x = W - 14; x > 2; x--) {
                if (!taken.some(([tx, ty]) => tx >= x - 6 && tx <= x + 9 && ty >= y - 6 && ty <= y + 6)) return [x, y];
            }
        }
        return [W - 6, H - 4];
    },

    /** Use an action and accept its area's "Confirm targets" review, which blocks the use until answered. */
    async useWithArea(item) {
        // The sheet's use button, not `toMessage`: only this path spends the action's Frequency.
        const use = game.pf2e.rollItemMacro(item.uuid);
        for (let i = 0; i < 40; i++) {
            await wait(250);
            const button = document.querySelector('button[data-action="confirm"]');
            if (button) { button.click(); break; }
        }
        await use;
        await wait(2500);
    },

    async teardown(ctx) {
        const names = [NAME, TARGET, BYSTANDER];
        await canvas.scene.deleteEmbeddedDocuments("Token", [ctx.tokenId, ctx.targetTokenId, ctx.bystanderTokenId]
            .filter((id) => id && canvas.scene.tokens.get(id)));
        const messages = game.messages.filter((m) => names.includes(m.speaker?.alias) || names.some((n) => m.content?.includes(n)));
        await ChatMessage.deleteDocuments(messages.map((m) => m.id));
        for (const a of game.actors.filter((x) => names.includes(x.name))) await a.delete();
        // What the feats spawn: the Wall of Me and the Thing That Wears You, with their tokens.
        const spawned = game.actors.filter((x) => /^(Wall of Me|The Thing That Wears) .*ZZ Rig/.test(x.name));
        await canvas.scene.deleteEmbeddedDocuments("Token", canvas.scene.tokens.filter((t) => spawned.some((x) => x.id === t.actorId)).map((t) => t.id));
        for (const a of spawned) await a.delete();
    },

    async one(check, ctx) {
        const actor = () => game.actors.get(ctx.actorId);
        const target = () => game.actors.get(ctx.targetId);
        if (actor().level !== check.lv) {
            await actor().update({ "system.details.level.value": check.lv });
            await wait(400);
        }
        const wanted = check.feats ?? [];
        const extra = actor().itemTypes.feat.filter((f) => f.system.traits.otherTags?.includes("assimilator-feat") && !wanted.includes(f.slug));
        if (extra.length) await actor().deleteEmbeddedDocuments("Item", extra.map((f) => f.id));
        const missing = wanted.filter((slug) => !actor().itemTypes.feat.some((f) => f.slug === slug));
        if (missing.length) {
            const docs = await game.packs.get("isaacs-hb-pf2e.assimilator-feats").getDocuments();
            await actor().createEmbeddedDocuments("Item", missing.map((slug) => docs.find((d) => d.system.slug === slug).toObject()));
            await wait(500);
        }
        const state = Engine.state(actor());
        state.substrates = check.b;
        state.temporary = {};
        state.choices = check.c ?? {};
        state.instinct = null;
        state.bonds = check.bonds ?? [];
        await Engine.write(actor(), state);
        await Engine.rebuild(actor());
        // Roll options are re-derived on the next preparation; give the badge a beat to reach them.
        await wait(300);
        for (const e of actor().itemTypes.effect.filter((x) => x.slug === check.apply)) await e.delete();
        if (check.apply) {
            const src = (await game.packs.get("isaacs-hb-pf2e.assimilator-effects").getDocuments())
                .find((d) => d.slug === check.apply).toObject();
            if (check.resolve) src.system.rules.find((r) => r.key === "ChoiceSet").selection = check.resolve;
            await actor().createEmbeddedDocuments("Item", [src]);
        }
        // Every check starts from the setup's creatures: a long run otherwise leaks one check's state into the next.
        await target().update({ "system.traits.value": check.targetTraits ?? ["humanoid"], "system.attributes.hp.temp": 0,
            "system.attributes.ac.value": 1, "system.attributes.resistances": [], "system.attributes.immunities": [] });
        const bystander = game.actors.get(ctx.bystanderId);
        if (bystander) {
            await bystander.update({ "system.attributes.hp.value": 100, "system.attributes.hp.temp": 0,
                "system.details.alliance": "opposition" });
            const stray = bystander.items.filter((i) => i.type === "effect" || i.type === "condition");
            if (stray.length) await bystander.deleteEmbeddedDocuments("Item", stray.map((i) => i.id));
        }
        await actor().update({ "system.attributes.hp.temp": 0 });
        const livingPlate = actor().itemTypes.armor.find((x) => x.slug === "living-plate");
        if (livingPlate && livingPlate.hitPoints.value < livingPlate.hitPoints.max) {
            await livingPlate.update({ "system.hp.value": livingPlate.hitPoints.max });
            await wait(300);
        }
        // Garnet's drain kills the target, and pf2e ignores damage to the dead: every later check would hit a corpse.
        if (target().statuses?.has("dead")) await target().toggleStatusEffect("dead", { active: false });
        for (const e of target().itemTypes.effect.filter((x) => /studied|siphon/.test(x.slug))) await e.delete();
        // Anchored: the Bond effects are slugged `solar-core` too, and an unanchored match deleted the Bond itself.
        for (const e of actor().itemTypes.effect.filter((x) => /^effect-(siphon|kinetic-surge|integrated-plating|knitting-surge|solar-core|imperial|shadow-mantle|plated-guard|instinctive-surge|taste-for-it|devour|second-hunger|reach-of-the-thing|wall-of-me|worn-no-longer|depth-4-for-this-strike|carapace-broken)/.test(x.slug)
            || /^(Assimilated|Eat the World|ZZ Rig)/.test(x.name)).filter((x) => x.slug !== check.apply)) await e.delete();
        for (const e of target().itemTypes.effect.filter((x) => /cold-reading|mindstorm|corroded|hunted-in-darkness/.test(x.slug))) await e.delete();
        for (const x of target().itemTypes.armor) await x.delete();
        await actor().update({ "flags.pf2e.rollOptions.all.-=assimilator:living-flame": null });
        for (const c of actor().itemTypes.condition) await c.delete();
        for (const c of target().itemTypes.condition) await c.delete();
        const targetToken = canvas.scene.tokens.get(ctx.targetTokenId);
        targetToken.object?.setTarget(true, { user: game.user, releaseOthers: true });

        const local = { token: canvas.scene.tokens.get(ctx.tokenId), targetConditions: [] };
        if (check.crit) {
            canvas.scene.tokens.get(ctx.tokenId).object?.control({ releaseOthers: true });
            // Against AC 1 every attack is a critical — but a natural 1 is not, pf2e dropping it a step. Up to three tries,
            // so a check that needs a critical does not fail one run in twenty on the die.
            for (let tries = 0; tries < 3; tries++) {
                await read.strike(actor())?.attack({ skipDialog: true });
                await wait(300);
                const last = game.messages.contents.findLast((m) => m.flags?.pf2e?.context?.type === "attack-roll");
                if (last?.flags?.pf2e?.context?.outcome === "criticalSuccess") break;
            }
            // A condition rider goes through the relay; in a full run 1.2 s was sometimes not enough.
            await wait(2500);
            local.targetConditions = target().itemTypes.condition.map((c) => `${c.slug}:${c.value ?? ""}`.replace(/:$/, ""));
        }

        let actual;
        try {
            actual = check.act ? await check.act(actor(), target(), ctx) : await check.get(actor(), local);
        } catch (error) {
            actual = `threw: ${error.message}`;
        }
        const pass = typeof check.want === "function" ? !!check.want(actual) : JSON.stringify(actual) === JSON.stringify(check.want);
        return { id: check.id, note: check.note ?? "", pass, actual: JSON.stringify(actual),
            want: typeof check.want === "function" ? check.want.toString().slice(0, 60) : JSON.stringify(check.want) };
    },
};
