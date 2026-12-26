import { TextChatService, Workspace } from "@rbxts/services";
import { NAMES_PER_USER_ID } from "shared/constants";

function ensureFolder(parent: Instance, name: string) {
    const existing = parent.FindFirstChild(name);
    if (existing !== undefined) return existing;
    const folder = new Instance("Folder");
    folder.Name = name;
    folder.Parent = parent;
    return folder;
}

/**
 * Adds what a live server has but the Rojo-built sandbox place lacks.
 * Must run before Flamework ignites, as services and NPCs look these up while loading.
 */
export default function preparePlace() {
    // Captured by NPC.ts when it is first required. Only the published map ships with NPCs.
    ensureFolder(Workspace, "NPCs");

    // Roblox creates these when a server starts; r-engine does not.
    ensureFolder(TextChatService, "TextChatCommands");
    const channels = ensureFolder(TextChatService, "TextChannels");
    for (const name of ["RBXGeneral", "RBXSystem"]) {
        if (channels.FindFirstChild(name) !== undefined) continue;
        const channel = new Instance("TextChannel");
        channel.Name = name;
        channel.Parent = channels;
    }

    // An empire without an owner has owner 0, which is looked up on the Roblox web API and always fails.
    NAMES_PER_USER_ID.set(0, "no name");
}
