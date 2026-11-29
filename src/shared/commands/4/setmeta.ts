import { Server } from "shared/api/APIExpose";
import Command from "shared/commands/Command";

export = new Command(script.Name)
    .addAlias("sm")
    .setDescription(
        "<key> <value> : Set a quest metadata value. Value is parsed as a number, true/false, or otherwise a string.",
    )
    .setExecute((_o, key, ...valueParts) => {
        if (key === undefined || key === "" || valueParts.size() === 0) {
            Server.ChatHook.sendPrivateMessage(_o, "Usage: setmeta <key> <value>");
            return;
        }
        const raw = valueParts.join(" ");
        let value: unknown;
        const num = tonumber(raw);
        if (num !== undefined) value = num;
        else if (raw === "true") value = true;
        else if (raw === "false") value = false;
        else value = raw;

        Server.empireData.questMetadata.set(key, value);
        Server.ChatHook.sendPrivateMessage(_o, `${key} = ${tostring(value)} (${typeOf(value)})`);
    })
    .setPermissionLevel(4);
