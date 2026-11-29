import { Server } from "shared/api/APIExpose";
import Command from "shared/commands/Command";

export = new Command(script.Name)
    .addAlias("sset")
    .setDescription("<questId> <stage> : Set the stage number for the quest.")
    .setExecute((_o, questId, stage) => {
        const quest = Server.Quest.Quest.REGISTRY.OBJECTS.get(questId);
        if (quest === undefined) {
            Server.ChatHook.sendPrivateMessage(_o, `Quest with ID '${questId}' not found.`);
            return;
        }
        const index = tonumber(stage);
        if (index === undefined || index % 1 !== 0 || index < -1 || index >= quest.stages.size()) {
            Server.ChatHook.sendPrivateMessage(_o, `Expected a stage from -1 to ${quest.stages.size() - 1}.`);
            return;
        }
        Server.empireData.quests.set(questId, index);
        Server.Quest.Quest.reachStages();
    })
    .setPermissionLevel(4);
