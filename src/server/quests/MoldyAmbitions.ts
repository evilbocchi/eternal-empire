import { TweenService } from "@rbxts/services";
import BunkerNoob1 from "server/interactive/npc/Bunker Noob 1";
import BunkerNoob2 from "server/interactive/npc/Bunker Noob 2";
import CrustyBunkerLeader from "server/interactive/npc/Crusty Bunker Leader";
import MoldRepresentative from "server/interactive/npc/Mold Representative";
import { Dialogue, Soliloquy } from "server/interactive/npc/NPC";
import Quest, { Stage } from "server/quests/Quest";
import { Server } from "shared/api/APIExpose";
import { WAYPOINTS } from "shared/constants";
import { eatSnapshot } from "shared/hamster/eat";
import CustomProximityPrompt from "shared/world/CustomProximityPrompt";
import MoldyBunker from "shared/world/nodes/MoldyBunker";

const RELOCATED_EVENT = "MoldDiplomacy";
const GRIEVANCES_METADATA_KEY = "MoldyAmbitionsGrievances";

const bunkerFolder = MoldyBunker.waitForInstance();
const hatchHole = bunkerFolder.WaitForChild("Hatch").WaitForChild("HatchHole") as BasePart;
const bunker = bunkerFolder.WaitForChild("Bunker");
const stewardsFolder = bunker.WaitForChild("Stewards") as Folder;
const moldGrowth = bunker.WaitForChild("MoldGrowth") as Folder;
eatSnapshot(stewardsFolder);
eatSnapshot(moldGrowth);

/** Grievance narrated by each mold shop steward, keyed by steward model name. */
const GRIEVANCE_PER_STEWARD = new Map<string, Dialogue>([
    [
        "Steward1",
        new Soliloquy(`*The shop steward gurgles* "We decompose 24/7 for ZERO pay."`).monologue(
            `"Not even exposure. Well, we get exposure. To air. It's terrible."`,
        ).root,
    ],
    [
        "Steward2",
        new Soliloquy(`*The shop steward bubbles indignantly* "The bunker noobs keep calling us 'gross'."`).monologue(
            `"We prefer the term 'biologically assertive'."`,
        ).root,
    ],
    [
        "Steward3",
        new Soliloquy(`*The shop steward sighs* "Our break room is a cracker crumb. ONE crumb."`).monologue(
            `"There are four thousand of us. Do the math, biped."`,
        ).root,
    ],
    [
        "Steward4",
        new Soliloquy(`*The shop steward shudders* "Someone opened the pantry door last week. The LIGHT."`).monologue(
            `"Do you have any idea what light does to a fungus? Nightmares. Literal nightmares."`,
        ).root,
    ],
    [
        "Steward5",
        new Soliloquy(`*The shop steward wheezes* "I was sent out here to expand our territory."`).monologue(
            `"Nobody told me the common room smells like feet. I demand hazard pay."`,
        ).root,
    ],
]);

/** @returns The steward models, sorted by name so their bit index in quest metadata is stable. */
function getStewards() {
    const stewards = new Array<Model>();
    for (const child of stewardsFolder.GetChildren()) {
        if (child.IsA("Model") && child.PrimaryPart !== undefined) stewards.push(child);
    }
    stewards.sort((a, b) => a.Name < b.Name);
    return stewards;
}

function getStewardBit(steward: Model) {
    const index = tonumber(steward.Name.match("%d+")[0]) ?? 0;
    return bit32.lshift(1, index);
}

function getHeardMask() {
    return (Server.empireData.questMetadata.get(GRIEVANCES_METADATA_KEY) as number | undefined) ?? 0;
}

function isStewardHeard(steward: Model) {
    return bit32.band(getHeardMask(), getStewardBit(steward)) !== 0;
}

function markStewardHeard(steward: Model) {
    Server.empireData.questMetadata.set(GRIEVANCES_METADATA_KEY, bit32.bor(getHeardMask(), getStewardBit(steward)));
}

/** Calms a steward down visually once its grievance has been heard. */
function satisfySteward(steward: Model) {
    for (const descendant of steward.GetDescendants()) {
        if (descendant.IsA("ParticleEmitter")) {
            descendant.Enabled = false;
        } else if (descendant.IsA("BasePart") && descendant.Material === Enum.Material.Grass) {
            descendant.Color = descendant.Color.Lerp(Color3.fromRGB(96, 132, 120), 0.5);
        }
    }
}

/** Moves the Mold Representative to its new home and clears the mold out of the bunker. */
function relocateMold() {
    MoldRepresentative.model?.PivotTo(WAYPOINTS.MoldyAmbitionsMoldRelocated.CFrame);
    moldGrowth.ClearAllChildren();
    stewardsFolder.ClearAllChildren();
}

/**
 * Fades the Mold Representative out in a burst of spores.
 * @returns A function that restores the original transparency of the model.
 */
function fadeMoldRepresentative() {
    const model = MoldRepresentative.model;
    if (model === undefined) return () => {};

    const tweenInfo = new TweenInfo(1.2, Enum.EasingStyle.Quad, Enum.EasingDirection.In);
    const originalTransparencies = new Map<Instance, number>();
    for (const descendant of model.GetDescendants()) {
        if (descendant.IsA("BasePart")) {
            if (descendant.Transparency >= 1) continue;
            originalTransparencies.set(descendant, descendant.Transparency);
            TweenService.Create(descendant, tweenInfo, { Transparency: 1 }).Play();
        } else if (descendant.IsA("Decal")) {
            originalTransparencies.set(descendant, descendant.Transparency);
            TweenService.Create(descendant, tweenInfo, { Transparency: 1 }).Play();
        } else if (descendant.IsA("TextLabel")) {
            originalTransparencies.set(descendant, descendant.TextTransparency);
            TweenService.Create(descendant, tweenInfo, { TextTransparency: 1 }).Play();
        } else if (descendant.IsA("ParticleEmitter")) {
            descendant.Emit(80);
        }
    }

    return () => {
        for (const [instance, transparency] of originalTransparencies) {
            if (instance.IsA("TextLabel")) instance.TextTransparency = transparency;
            else (instance as BasePart | Decal).Transparency = transparency;
        }
    };
}

/** Adds the bunker noobs' worried dialogue while the mold occupies the pantry. */
function addWorriedNoobDialogue() {
    const noob1Dialogue = new Dialogue(BunkerNoob1, "Bro, the mold literally just asked for pizza night. I can't even.")
        .monologue("Like, how do we say no to organized spores? This is peak Barren Islands energy.")
        .monologue("Good luck negotiating with... whatever that thing is.").root;

    const noob2Dialogue = new Dialogue(BunkerNoob2, "The pantry used to be our safe space. Now it's mold HQ.")
        .monologue("We literally lost our food stash to fungus. How embarrassing is that?")
        .monologue("Please help us. I miss crackers.").root;

    noob1Dialogue.add();
    noob2Dialogue.add();

    return () => {
        noob1Dialogue.remove();
        noob2Dialogue.remove();
    };
}

export = new Quest(script.Name)
    .setName("Moldy Ambitions")
    .setLength(2)
    .setLevel(4)
    .setOrder(9)
    .createQuestRequirement("ToTheVillage")
    .addStage(
        new Stage()
            .setDescription("Talk to the Crusty Bunker Leader at %coords%.")
            .setNPC(CrustyBunkerLeader, true)
            .setDialogue(
                new Dialogue(
                    CrustyBunkerLeader,
                    "*coughs dramatically* Oh thank goodness you're here! We have... *cough* ...a situation.",
                )
                    .monologue(
                        "So like... okay... *wheeze* ...you know how bunkers are supposed to be safe and have food?",
                    )
                    .monologue("Well... ours HAD food. Past tense. HAD.")
                    .monologue(
                        "*coughs* The pantry... it got taken over by... I can't believe I'm saying this... sentient mold.",
                    )
                    .monologue(
                        "And not just any mold, bro. This mold? It unionized. It's demanding 'equal rights' and 'pizza night'.",
                    )
                    .monologue("I am not equipped to handle labor negotiations with literal fungus, dude.")
                    .monologue(
                        "*dramatic cough* Please... we need your help. Talk to it. Bribe it. Threaten it. I don't care. Just... do something.",
                    )
                    .monologue("The pantry's down that hatch. Hold your breath. Or don't, I'm not your mom.").root,
            )
            .onReached((stage) => {
                const connection = stage.dialogue!.finished.connect(() => {
                    stage.complete();
                });

                return () => {
                    connection.disconnect();
                };
            }),
    )
    .addStage(
        new Stage()
            .setDescription("Climb down the bunker hatch at %coords% and find the Mold Representative in the pantry.")
            .setNPC(MoldRepresentative)
            .setFocus(hatchHole)
            .setDialogue(
                new Dialogue(
                    MoldRepresentative,
                    "Greetings, biped. I am the elected representative of the United Mold Collective.",
                )
                    .monologue(
                        "Our demands are simple: Improved living conditions, access to organic snacks, and weekly pizza nights.",
                    )
                    .monologue("We have occupied this pantry as a peaceful protest. No violence... yet.")
                    .monologue(
                        "But I cannot negotiate without consulting the membership. That is how unions work, biped.",
                    )
                    .monologue("Our five shop stewards are stationed around the bunker. Hear their grievances.")
                    .monologue("You will know them by their hard hats. Safety first.").root,
            )
            .onReached((stage) => {
                const cleanupNoobs = addWorriedNoobDialogue();
                const connection = stage.dialogue!.finished.connect(() => {
                    stage.complete();
                });

                return () => {
                    connection.disconnect();
                    cleanupNoobs();
                };
            }),
    )
    .addStage(
        new Stage()
            .setDescription("Hear the grievances of the 5 mold shop stewards around the bunker. Next: %coords%.")
            .onReached((stage) => {
                const cleanupNoobs = addWorriedNoobDialogue();
                const cleanups = new Array<() => void>();
                const stewards = getStewards();
                let listening = false;

                const focusNextSteward = () => {
                    for (const steward of stewards) {
                        if (isStewardHeard(steward)) continue;
                        stage.setFocus(steward.PrimaryPart);
                        return false;
                    }
                    return true;
                };

                for (const steward of stewards) {
                    if (isStewardHeard(steward)) {
                        satisfySteward(steward);
                        continue;
                    }

                    const grievance = GRIEVANCE_PER_STEWARD.get(steward.Name);
                    if (grievance === undefined) {
                        warn(`No grievance for steward ${steward.Name}`);
                        markStewardHeard(steward);
                        continue;
                    }

                    const prompt = new ProximityPrompt();
                    prompt.AddTag("ProximityPrompt");
                    prompt.Style = Enum.ProximityPromptStyle.Custom;
                    prompt.ActionText = "Hear Grievance";
                    prompt.ObjectText = "Mold Shop Steward";
                    prompt.RequiresLineOfSight = false;
                    prompt.MaxActivationDistance = 8;
                    prompt.Parent = steward.PrimaryPart;

                    const unregisterPrompt = CustomProximityPrompt.onTrigger(prompt, () => {
                        // Only one steward may air its grievance at a time
                        if (listening) return;
                        listening = true;
                        prompt.Enabled = false;
                        grievance.talk();
                    });

                    const connection = grievance.finished.connect(() => {
                        listening = false;
                        markStewardHeard(steward);
                        satisfySteward(steward);
                        prompt.Destroy();
                        if (focusNextSteward()) stage.complete();
                    });

                    cleanups.push(() => {
                        connection.disconnect();
                        unregisterPrompt();
                        prompt.Destroy();
                    });
                }

                // Handle every steward already having been heard (e.g. progress restored from a previous session)
                if (focusNextSteward()) task.defer(() => stage.complete());

                return () => {
                    for (const cleanup of cleanups) cleanup();
                    cleanupNoobs();
                };
            }),
    )
    .addStage(
        new Stage()
            .setDescription("Report back to the Mold Representative at %coords%.")
            .setNPC(MoldRepresentative, true)
            .setDialogue(
                new Dialogue(
                    MoldRepresentative,
                    "Ah, you have returned. The stewards tell me you are... an adequate listener.",
                )
                    .monologue(
                        "The Collective has voted. 4,812 to 3, with 2 abstaining because they were busy decomposing a cracker.",
                    )
                    .monologue(
                        "And honestly? This pantry is terrible. Too dry. The crackers are stale and the bean is guarded.",
                    )
                    .monologue(
                        "We are relocating to the docks. Damp wood, sea breeze, unlimited moisture. A fungal paradise.",
                    )
                    .monologue("Tell the bunker noobs they may have their crusty pantry back.")
                    .monologue("This has been a productive negotiation. Farewell, biped. *dissolves into spores*").root,
            )
            .onReached((stage) => {
                const cleanupNoobs = addWorriedNoobDialogue();
                let cancelled = false;

                const connection = stage.dialogue!.finished.connect(() => {
                    const restoreTransparency = fadeMoldRepresentative();
                    task.delay(1.5, () => {
                        if (cancelled) {
                            restoreTransparency();
                            return;
                        }
                        Server.Event.setEventCompleted(RELOCATED_EVENT, true);
                        restoreTransparency();
                        stage.complete();
                    });
                });

                return () => {
                    cancelled = true;
                    connection.disconnect();
                    cleanupNoobs();
                };
            }),
    )
    .addStage(
        new Stage()
            .setDescription("Return to the Crusty Bunker Leader at %coords% with the good news.")
            .setNPC(CrustyBunkerLeader, true)
            .setDialogue(
                new Dialogue(CrustyBunkerLeader, "Wait... you actually did it? *coughs in disbelief*")
                    .monologue("The mold... just... left? Voluntarily?")
                    .monologue("Bro. BRO. You're a legend. *wheeze*")
                    .monologue(
                        "We're throwing a feast in your honor! ...It's just crackers and a single bean, but still!",
                    )
                    .monologue(
                        "You're always welcome here. If you ever need a place to not starve, you know where to find us.",
                    )
                    .monologue("*dramatic cough* Thank you... truly. Take this as a token of our gratitude.").root,
            )
            .onReached((stage) => {
                const noob1Celebration = new Dialogue(BunkerNoob1, "No way you actually pulled that off. Respect.")
                    .monologue("The mold really just said 'aight imma head out' lmao")
                    .monologue("You're invited to the bean feast btw.").root;

                const noob2Celebration = new Dialogue(
                    BunkerNoob2,
                    "We can finally use the pantry again! This is the best day ever!",
                )
                    .monologue("I mean... there's not much left in there, but it's the principle that counts.")
                    .monologue("You're a hero in our books.").root;

                noob1Celebration.add();
                noob2Celebration.add();

                const connection = stage.dialogue!.finished.connect(() => {
                    stage.complete();
                });

                return () => {
                    connection.disconnect();
                    noob1Celebration.remove();
                    noob2Celebration.remove();
                };
            }),
    )
    .onInit(() => {
        const relocatedDialogue = new Dialogue(
            MoldRepresentative,
            "Ah, biped. Welcome to the new headquarters of the United Mold Collective.",
        )
            .monologue("The humidity here is impeccable. The seagulls are less impressed.")
            .monologue("We are currently negotiating pizza night with the fish. Talks are... ongoing.").root;

        Server.Event.addCompletionListener(RELOCATED_EVENT, (isCompleted) => {
            if (!isCompleted) return;
            relocateMold();
            relocatedDialogue.add();
        });
    })
    .setCompletionDialogue(
        new Dialogue(CrustyBunkerLeader, "*coughs victoriously* We did it, team. The bunker is ours again. Sort of.")
            .monologue(
                "That mold was actually pretty chill once you got to know it... but don't tell anyone I said that.",
            )
            .monologue("Anyway, enjoy your reward. You've earned it, champ.").root,
    )
    .setReward({
        xp: 250,
    });
