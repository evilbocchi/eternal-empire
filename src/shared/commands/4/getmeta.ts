import { Server } from "shared/api/APIExpose";
import Command from "shared/commands/Command";

export = new Command(script.Name)
    .addAlias("gm")
    .setDescription("[key] : Print a quest metadata value, or list all keys if no key is given.")
    .setExecute((_o, key) => {
        const metadata = Server.empireData.questMetadata;
        if (key === undefined || key === "") {
            const lines = new Array<string>();
            for (const [k, v] of metadata) lines.push(`${k} = ${tostring(v)}`);
            lines.sort();
            Server.ChatHook.sendPrivateMessage(_o, lines.size() > 0 ? lines.join("\n") : "No quest metadata set.");
            return;
        }
        if (!metadata.has(key)) {
            Server.ChatHook.sendPrivateMessage(_o, `Quest metadata '${key}' is not set.`);
            return;
        }
        const value = metadata.get(key);
        Server.ChatHook.sendPrivateMessage(_o, `${key} = ${tostring(value)} (${typeOf(value)})`);
    })
    .setPermissionLevel(4);
