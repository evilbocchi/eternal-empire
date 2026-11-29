import { Server } from "shared/api/APIExpose";
import Command from "shared/commands/Command";

export = new Command(script.Name)
    .addAlias("cm")
    .setDescription("<key> : Delete a quest metadata key.")
    .setExecute((_o, key) => {
        if (key === undefined || key === "") {
            Server.ChatHook.sendPrivateMessage(_o, "Usage: clearmeta <key>");
            return;
        }
        const metadata = Server.empireData.questMetadata;
        if (!metadata.has(key)) {
            Server.ChatHook.sendPrivateMessage(_o, `Quest metadata '${key}' is not set.`);
            return;
        }
        metadata.delete(key);
        Server.ChatHook.sendPrivateMessage(_o, `Quest metadata '${key}' deleted.`);
    })
    .setPermissionLevel(4);
