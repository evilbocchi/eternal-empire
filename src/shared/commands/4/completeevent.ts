import { Server } from "shared/api/APIExpose";
import Command from "shared/commands/Command";

export = new Command(script.Name)
    .addAlias("ce")
    .setDescription("<eventId> : Mark an event as completed.")
    .setExecute((_o, eventId) => {
        if (eventId === undefined || eventId === "") {
            Server.ChatHook.sendPrivateMessage(_o, "Specify an event ID.");
            return;
        }
        if (Server.Event.isEventCompleted(eventId)) {
            Server.ChatHook.sendPrivateMessage(_o, `Event '${eventId}' is already completed.`);
            return;
        }
        Server.Event.setEventCompleted(eventId, true);
        Server.ChatHook.sendPrivateMessage(_o, `Event '${eventId}' marked as completed.`);
    })
    .setPermissionLevel(4);
