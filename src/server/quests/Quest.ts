/**
 * @fileoverview Implements the Quest and Stage classes for managing multi-stage quests and quest progression on the server.
 * Handles quest initialization, stage management, NPC/dialogue integration, and quest rewards for the Roblox game.
 *
 * @since 1.0.0
 */

import Signal from "@antivivi/lemon-signal";
import { AnalyticsService, Players, ReplicatedStorage } from "@rbxts/services";
import NPC, { Dialogue } from "server/interactive/npc/NPC";
import { Server } from "shared/api/APIExpose";
import eat from "shared/hamster/eat";
import { Identifiable, ModuleRegistry } from "shared/hamster/ModuleRegistry";
import Items from "shared/items/Items";
import Packets from "shared/Packets";

/**
 * Represents a single stage within a quest, including its description, position, focus, dialogue, and NPCs.
 * Provides methods for configuring stage properties and handling stage events.
 */
export class Stage {
    /** The description of the stage. */
    description: string | undefined;

    /** The position players are guided to when focusing on this stage. */
    position: Vector3 | undefined;

    /** The part players are guided to when focusing on this stage. */
    focus: BasePart | undefined;

    /** The dialogue added when this stage is reached. */
    dialogue: Dialogue | undefined;

    /** The NPC model associated with this stage. */
    npcModel: Model | undefined;

    /** The humanoid associated with the NPC model. */
    npcHumanoid: Humanoid | undefined;

    private positionChangedCallback?: (position: Vector3 | undefined) => void;
    private reachedCallback?: (stage: this) => () => void;
    private completedCallback?: (stage: this) => void;

    private cleanup?: () => void;
    private completed = false;
    private cframeChangedConnection: RBXScriptConnection | undefined;

    constructor(readonly requiredQuestId?: string) {}

    /**
     * Sets the description for this stage.
     * @param description The stage description.
     * @returns This stage instance.
     */
    setDescription(description: string) {
        this.description = description;
        return this;
    }

    /**
     * Sets the focus instance for this stage, optionally tracking its position.
     * @param instance The instance to focus on.
     * @returns This stage instance.
     */
    setFocus(instance?: Instance) {
        if (instance !== undefined && instance.IsA("BasePart")) {
            this.focus = instance;
            this.setPosition(instance.Position);
            this.cframeChangedConnection?.Disconnect();
            this.cframeChangedConnection = instance
                .GetPropertyChangedSignal("CFrame")
                .Connect(() => this.setPosition(instance.Position));
        }
        return this;
    }

    /**
     * Sets the NPC for this stage by name, optionally setting it as the focus.
     * @param npcName The name of the NPC.
     * @param setAsFocus Whether to set the NPC as the focus.
     * @returns This stage instance.
     */
    setNPC(npc: NPC, setAsFocus?: boolean) {
        this.npcModel = npc.model;
        this.npcHumanoid = npc.humanoid;
        if (setAsFocus === true) return this.setFocus(this.npcHumanoid?.RootPart);
        return this;
    }

    /**
     * Sets the position for this stage and fires the positionChanged signal if changed.
     * @param position The new position.
     * @returns This stage instance.
     */
    setPosition(position?: Vector3) {
        if (this.position !== position) {
            this.position = position;
            this.positionChangedCallback?.(position);
        }
        return this;
    }

    /**
     * Sets the dialogue for this stage.
     * @param dialogue The dialogue object.
     * @returns This stage instance.
     */
    setDialogue(dialogue: Dialogue) {
        this.dialogue = dialogue;
        return this;
    }

    /**
     * Registers a callback to run when the stage is reached.
     *
     * @param reached The reached callback, returning an optional cleanup function.
     * @returns This stage instance.
     */
    onReached(reached: (stage: this) => () => void) {
        this.reachedCallback = reached;
        return this;
    }

    /**
     * Registers a callback to run when the stage is completed.
     *
     * @param complete The complete callback.
     * @returns This stage instance.
     */
    onComplete(complete: (stage: this) => void) {
        this.completedCallback = complete;
        return this;
    }

    /**
     * Registers a callback to run when the stage position changes.
     *
     * @param callback The position changed callback.
     * @returns This stage instance.
     */
    onPositionChanged(callback: (position: Vector3 | undefined) => void) {
        this.positionChangedCallback = callback;
        return this;
    }

    /**
     * Triggers the stage reached event.
     *
     * @returns A cleanup function to call when the stage is no longer needed.
     */
    reach() {
        if (this.cleanup !== undefined) return this.cleanup;

        const dialogue = this.dialogue;
        let onLeave: (() => void) | undefined;
        const leave = () => {
            if (this.cleanup !== leave) return;
            this.cleanup = undefined;
            dialogue?.remove();
            onLeave?.();
        };
        this.cleanup = leave;
        this.completed = false;
        dialogue?.add();
        onLeave = this.reachedCallback?.(this);
        // The callback may complete the stage (or yield while it is removed) before returning.
        if (this.cleanup !== leave) onLeave?.();
        return leave;
    }

    leave() {
        this.cleanup?.();
    }

    /**
     * Completes the stage, firing the completed signal.
     */
    complete() {
        if (this.cleanup === undefined || this.completed) {
            return;
        }
        this.completed = true;
        this.completedCallback?.(this);
    }

    /**
     * Unloads the stage and its resources.
     */
    unload() {
        this.leave();
        this.cframeChangedConnection?.Disconnect();
        table.clear(this);
    }
}

/**
 * Represents a multi-stage quest, including its metadata, stages, rewards, and completion dialogue.
 * Provides methods for configuring quest properties, managing stages, and handling quest initialization.
 */
export default class Quest extends Identifiable {
    static readonly REGISTRY = new ModuleRegistry<Quest>(script.Parent!, new Set([script])).setLoadCallback(
        (questPerId) => {
            print(`Loaded ${questPerId.size()} quests`);

            const questInfos = new Map<string, QuestInfo>();

            for (const [questId, quest] of questPerId) {
                // Prepare quest info for clients
                const questInfo: QuestInfo = {
                    name: quest.name ?? questId,
                    colorR: quest.color.R * 255,
                    colorG: quest.color.G * 255,
                    colorB: quest.color.B * 255,
                    level: quest.level,
                    length: quest.length,
                    reward: quest.reward,
                    order: quest.order,
                    stages: [],
                };
                for (const stage of quest.stages) {
                    questInfo.stages.push({ description: stage.description! });
                }

                questInfos.set(questId, questInfo);
            }

            // Send quest info to clients
            Packets.questInfo.set(questInfos);
            this.reachStages();
        },
    );

    static readonly COLORS = [
        Color3.fromRGB(253, 41, 67),
        Color3.fromRGB(1, 162, 255),
        Color3.fromRGB(2, 184, 87),
        Color3.fromRGB(255, 43, 245),
        Color3.fromRGB(255, 125, 0),
        Color3.fromRGB(240, 255, 26),
        Color3.fromRGB(255, 74, 166),
        Color3.fromRGB(255, 237, 61),
        Color3.fromRGB(112, 255, 84),
        Color3.fromRGB(36, 255, 209),
    ];

    name: string | undefined = undefined;
    description: string | undefined = undefined;
    readonly stages = new Array<Stage>();
    color: Color3;
    length = 0;
    level = 0;
    order = 0;
    reward: Reward = {};
    readonly initialized = new Signal<() => void>();
    completionDialogue: Dialogue | undefined;

    /** Whether the quest is completed. */
    completed = false;

    /**
     * Constructs a new Quest instance.
     * @param id The unique quest identifier.
     */
    constructor(public readonly id: string) {
        super(id);
        this.color = Quest.COLORS[string.byte(id)[0] % Quest.COLORS.size()];
    }

    override init() {
        this.initialized.fire();

        // Set up stage completion handling
        this.stages.forEach((stage, index) => {
            const onPositionChanged = (position?: Vector3) => {
                return ReplicatedStorage.SetAttribute(`${this.id}${index}`, position);
            };
            onPositionChanged(stage.position);
            stage.onPositionChanged(onPositionChanged);

            stage.onComplete((stage) => {
                const newStage = this.advance(index);
                if (newStage === undefined) {
                    return;
                }
                stage.leave();
                print(`Completed stage ${index} in ${this.id}, now in stage ${newStage}`);

                if (newStage !== -1) Quest.reachStages();

                // Log analytics for quest progression
                const player = Players.GetPlayers()[0];
                if (player !== undefined)
                    AnalyticsService.LogOnboardingFunnelStepEvent(player, index + 1, `Quest ${this.name}`);
            });
        });

        return () => {
            this.completionDialogue?.remove();
            this.stages.forEach((stage) => {
                stage.unload();
            });
            table.clear(this);
        };
    }

    /**
     * Sets the name of the quest.
     * @param name The quest name.
     * @returns This quest instance.
     */
    setName(name: string) {
        this.name = name;
        return this;
    }

    /**
     * Sets the length (number of stages) of the quest.
     * @param length The quest length.
     * @returns This quest instance.
     */
    setLength(length: number) {
        this.length = length;
        return this;
    }

    /**
     * Sets the level requirement for the quest.
     * @param level The required level.
     * @returns This quest instance.
     */
    setLevel(level: number) {
        this.level = level;
        return this;
    }

    /**
     * Sets the order of the quest (for sorting).
     * @param order The quest order.
     * @returns This quest instance.
     */
    setOrder(order: number) {
        this.order = order;
        return this;
    }

    /**
     * Sets the reward for completing the quest.
     * @param reward The reward object.
     * @returns This quest instance.
     */
    setReward(reward: Reward) {
        this.reward = reward;
        return this;
    }

    /**
     * Creates a quest requirement that must be completed before this quest can be started.
     * @param questId The ID of the required quest.
     * @returns This quest instance.
     */
    createQuestRequirement(questId: string) {
        const depModule = Quest.REGISTRY.MODULES.get(questId);
        if (!depModule) {
            throw `Quest module not found for ID: ${questId}`;
        }
        const depQuest = require(depModule) as Quest;
        if (!depQuest) {
            throw `Quest not found for ID: ${questId}`;
        }
        const stage = new Stage(questId).setDescription(`Complete the quest "${depQuest.name}" before starting this.`);
        return this.setStage(1, stage);
    }

    /**
     * Sets a stage at the specified position in the quest.
     * @param number The stage number (1-based).
     * @param stage The Stage instance.
     * @returns This quest instance.
     */
    setStage(number: number, stage: Stage) {
        this.stages.insert(number - 1, stage);
        return this;
    }

    /**
     * Adds a stage to the end of the quest.
     * @param stage The Stage instance.
     * @returns This quest instance.
     */
    addStage(stage: Stage) {
        this.stages.push(stage);
        return this;
    }

    /**
     * Sets the dialogue to be shown upon quest completion.
     * @param dialogue The completion Dialogue.
     * @returns This quest instance.
     */
    setCompletionDialogue(dialogue: Dialogue) {
        this.completionDialogue = dialogue;
        return this;
    }

    /**
     * Registers a callback to run when the quest is initialized.
     * @param callback The callback function.
     * @returns This quest instance.
     */
    onInit(callback: (quest: this) => void) {
        const connection = this.initialized.connect(() => callback(this));
        eat(connection, "Disconnect");
        return this;
    }

    /**
     * Advances a quest to the next stage with validation.
     * Ensures stages are completed in order and handles quest completion.
     * Fires {@link complete} if the quest is finished.
     * @param current The current stage number that should be completed.
     * @param stagePerQuest The map of quest IDs to their current stage numbers.
     * @returns The new stage number, or undefined if advancement failed.
     *          Returns -1 if the quest is now completed.
     */
    advance(current: number, stagePerQuest = Server.empireData.quests) {
        if ((stagePerQuest.get(this.id) ?? 0) !== current || this.stages[current] === undefined) return;
        const nextStage = current + 1;
        if (nextStage === this.stages.size()) {
            this.complete(stagePerQuest);
            return -1;
        }
        stagePerQuest.set(this.id, nextStage);
        return nextStage;
    }

    /**
     * Completes the quest, triggering rewards and cleanup.
     */
    complete(stagePerQuest = Server.empireData.quests) {
        if (stagePerQuest.get(this.id) === -1) return;
        stagePerQuest.set(this.id, -1);
        this.completed = true;

        Packets.questCompleted.toAllClients(this.id);
        const reward = this.reward;
        if (reward.area !== undefined) Server.Area.unlockArea(reward.area);

        // Award experience points
        if (reward.xp !== undefined) {
            const originalXp = Server.Level.getXp();
            if (originalXp === undefined) {
                warn("No original xp, not rewarding");
            } else {
                Server.Level.setXp(originalXp + reward.xp);
            }
        }

        // Award items
        if (reward.items !== undefined) {
            for (const [itemId, amount] of reward.items) {
                const item = Items.getItem(itemId);
                if (item === undefined) {
                    warn(`Could not find item with id ${itemId} to reward for quest ${this.id}`);
                    continue;
                }
                Server.Item.giveItem(item, amount);
            }
        }
        if (stagePerQuest === Server.empireData.quests) Quest.reachStages();
    }

    /**
     * Checks and triggers the reachability of quest stages based on player level.
     *
     * @param level The player level to check quest reachability (defaults to current level).
     */
    static async reachStages(level?: number) {
        const empireData = Server.empireData;
        if (empireData === undefined) {
            // Defer stage reach logic until empire data is available to prevent quests from stalling on load.
            task.spawn(() => {
                let halted = false;
                eat(() => (halted = true));
                while (Server.empireData === undefined && !halted) {
                    task.wait();
                }
                if (!halted) Quest.reachStages(level);
            });
            return;
        }

        const stagePerQuest = empireData.quests;
        if (stagePerQuest === undefined) {
            return;
        }

        for (const [id, quest] of Quest.REGISTRY.OBJECTS) {
            const current = stagePerQuest.get(id) ?? 0;

            const activeStage =
                current >= 0 && quest.level <= (level ?? empireData.level) ? quest.stages[current] : undefined;
            for (const stage of quest.stages) {
                if (stage !== activeStage) stage.leave();
            }

            if (current === -1) {
                // Older saves may have completed the quest without receiving its area unlock.
                if (!quest.completed && quest.reward.area !== undefined) Server.Area.unlockArea(quest.reward.area);
                quest.completed = true;
                quest.completionDialogue?.add(0);
                continue;
            }

            if (quest.completed) quest.completionDialogue?.remove();
            quest.completed = false;
            activeStage?.reach();
            if (activeStage?.requiredQuestId !== undefined && stagePerQuest.get(activeStage.requiredQuestId) === -1) {
                activeStage.complete();
            }
        }
    }
}
