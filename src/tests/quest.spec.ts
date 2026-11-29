import { afterEach, beforeEach, describe, expect, it, jest } from "@rbxts/jest-globals";
import Quest, { Stage } from "server/quests/Quest";
import { Server } from "shared/api/APIExpose";
import Item from "shared/item/Item";
import Wool from "shared/items/negative/a/Wool";
import Grass from "shared/items/negative/tfd/Grass";

describe("quest progression", () => {
    let quest: Quest;
    let stage: Stage;
    let reachedCount: number;
    let empireData: EmpireData;
    let savedStages: EmpireData["quests"];
    let originalQuests: Map<string, Quest>;

    beforeEach(() => {
        empireData = Server.empireData;
        savedStages = empireData.quests;
        empireData.quests = new Map();

        originalQuests = table.clone(Quest.REGISTRY.OBJECTS);
        Quest.REGISTRY.OBJECTS.clear();
        reachedCount = 0;
        quest = new Quest("TestQuest").setName("Test Quest").setOrder(0).setLevel(0).setLength(1);
        stage = new Stage()
            .setDescription("Reachable test stage")
            .setPosition(new Vector3())
            .onReached(() => {
                reachedCount += 1;
                return () => {};
            });
        quest.addStage(stage);
        Quest.REGISTRY.OBJECTS.set(quest.id, quest);
    });

    afterEach(() => {
        for (const [, testQuest] of Quest.REGISTRY.OBJECTS) {
            for (const stage of testQuest.stages) stage.unload();
        }
        Quest.REGISTRY.OBJECTS.clear();
        for (const [id, original] of originalQuests) Quest.REGISTRY.OBJECTS.set(id, original);
        empireData.quests = savedStages;
        jest.restoreAllMocks();
    });

    it("reaches the active stage when data is loaded", () => {
        expect(reachedCount).toBe(0);

        Quest.reachStages();

        expect(reachedCount).toBe(1);
    });

    it("keeps the original cleanup across refreshes and reactivates a revisited stage", () => {
        let cleanups = 0;
        stage.onReached(() => {
            reachedCount++;
            return () => cleanups++;
        });
        quest.addStage(new Stage());
        quest.init();
        Quest.reachStages();
        Quest.reachStages();
        stage.complete();
        expect(cleanups).toBe(1);
        expect(empireData.quests.get(quest.id)).toBe(1);

        empireData.quests.set(quest.id, 0);
        Quest.reachStages();
        expect(reachedCount).toBe(2);
        stage.complete();
        expect(empireData.quests.get(quest.id)).toBe(1);
        expect(cleanups).toBe(2);
    });

    it("cleans up a stage that completes inside its reach callback", () => {
        let cleanups = 0;
        stage.onReached(() => {
            stage.complete();
            return () => cleanups++;
        });
        quest.addStage(new Stage());
        quest.init();
        Quest.reachStages();
        expect(empireData.quests.get(quest.id)).toBe(1);
        expect(cleanups).toBe(1);
    });

    it("does not let an early completion consume a later stage", () => {
        const nextStage = new Stage();
        quest.addStage(nextStage);
        quest.init();
        Quest.reachStages();
        nextStage.complete();
        stage.complete();
        nextStage.complete();
        expect(empireData.quests.get(quest.id)).toBe(-1);
    });

    it("persists direct completion and recognizes it when loaded below the level requirement", () => {
        let rewardsGranted = 0;
        jest.spyOn(Server.Level, "setXp").mockImplementation(() => {
            rewardsGranted++;
        });
        quest.setReward({ xp: 5 });
        quest.complete();
        quest.complete();
        expect(empireData.quests.get(quest.id)).toBe(-1);
        const loaded = new Quest(quest.id).setLevel(100);
        Quest.REGISTRY.OBJECTS.set(loaded.id, loaded);
        Quest.reachStages(1);
        expect(loaded.completed).toBe(true);
        loaded.setReward({ xp: 5 }).complete();
        expect(rewardsGranted).toBe(1);
    });

    it("allows other quests to run while waiting for a prerequisite", () => {
        const dependent = new Quest("Dependent").addStage(new Stage(quest.id)).addStage(new Stage());
        Quest.REGISTRY.OBJECTS.clear();
        Quest.REGISTRY.OBJECTS.set(dependent.id, dependent);
        Quest.REGISTRY.OBJECTS.set(quest.id, quest);
        dependent.init();
        quest.init();
        Quest.reachStages();
        expect(reachedCount).toBe(1);
        expect(empireData.quests.get(dependent.id)).toBeUndefined();
        stage.complete();
        expect(empireData.quests.get(dependent.id)).toBe(1);
    });

    it("takes a whole hand-in only if all items are available", () => {
        const { inventory, researching } = empireData.items;
        const originalWool = inventory.get(Wool.id);
        const originalGrass = inventory.get(Grass.id);
        const originalReserved = researching.get(Grass.id);
        const materials = new Map<Item, number>([
            [Wool, 1],
            [Grass, 3],
        ]);
        try {
            inventory.set(Wool.id, 1);
            inventory.set(Grass.id, 3);
            researching.set(Grass.id, 1);
            expect(Server.Quest.takeQuestItems(materials)).toBe(false);
            expect(inventory.get(Wool.id)).toBe(1);
            expect(inventory.get(Grass.id)).toBe(3);
            researching.delete(Grass.id);
            expect(Server.Quest.takeQuestItems(materials)).toBe(true);
            expect(inventory.get(Wool.id)).toBe(0);
            expect(inventory.get(Grass.id)).toBe(0);
        } finally {
            if (originalWool === undefined) inventory.delete(Wool.id);
            else inventory.set(Wool.id, originalWool);
            if (originalGrass === undefined) inventory.delete(Grass.id);
            else inventory.set(Grass.id, originalGrass);
            if (originalReserved === undefined) researching.delete(Grass.id);
            else researching.set(Grass.id, originalReserved);
        }
    });

    it("defers stage reach until data becomes available", () => {
        const originalData = Server.empireData;
        Server.empireData = undefined as never;

        Quest.reachStages();

        expect(reachedCount).toBe(0);

        Server.empireData = originalData;
        task.wait(); // Allow deferred task to run

        expect(reachedCount).toBe(1);
    });
});
