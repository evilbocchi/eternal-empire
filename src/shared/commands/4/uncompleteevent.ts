import { Server } from "shared/api/APIExpose";
import Command from "shared/commands/Command";

export = new Command(script.Name)
    .addAlias("uce")
    .setDescription("<eventId> : Mark an event as not completed.")
    .setExecute((_o, eventId) => {
        if (eventId === undefined || eventId === "") {
            Server.ChatHook.sendPrivateMessage(_o, "Specify an event ID.");
            return;
        }
        if (!Server.Event.setEventCompleted(eventId, false)) {
            Server.ChatHook.sendPrivateMessage(_o, `Event '${eventId}' is not completed.`);
            return;
        }
        Server.ChatHook.sendPrivateMessage(_o, `Event '${eventId}' marked as not completed.`);
    })
    .setPermissionLevel(4);
