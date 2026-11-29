import { ReplicatedStorage, Workspace } from "@rbxts/services";
import BuildBounds from "shared/placement/BuildBounds";

/**
 * Provides utilities for managing the sandbox environment in the game,
 * including toggling sandbox mode, creating baseplate bounds, and synthesizing workspace objects.
 */
export default class Sandbox {
    private static readonly SYNTHESISED_FOLDERS = ["ItemModels"];

    private static readonly sandboxValue = (() => {
        const value = Workspace.FindFirstChild("SANDBOX") as BoolValue | undefined;
        if (value?.Value === true) {
            Workspace.SetAttribute("Sandbox", true);
        }
        return value;
    })();

    /**
     * The `Workspace.Baseplate` part if sandbox mode is enabled.
     */
    static readonly baseplate = (() => {
        if (!this.getEnabled()) return undefined;
        return Workspace.FindFirstChild("Baseplate") as Part;
    })();

    /**
     * BuildBounds for {@link baseplate} if sandbox mode is enabled.
     */
    static readonly baseplateBounds = (() => (this.baseplate ? new BuildBounds(this.baseplate) : undefined))();

    /**
     * Checks if sandbox mode is enabled.
     * @returns True if sandbox mode is enabled, false otherwise.
     */
    static getEnabled() {
        return Workspace.GetAttribute("Sandbox") === true;
    }

    /**
     * Synthesizes and sets up sandbox workspace objects if sandbox mode is enabled.
     * @returns True if synthesis occurred, false otherwise.
     */
    static synthesise() {
        if (!this.getEnabled()) {
            return false;
        }
        for (const name of this.SYNTHESISED_FOLDERS) {
            const source = Workspace.FindFirstChild(name);
            if (source === undefined) continue;

            for (const child of ReplicatedStorage.GetChildren()) {
                if (child.Name === name) {
                    warn(`Removing stale ReplicatedStorage.${name} before sandbox synthesis`);
                    child.Destroy();
                }
            }
            source.Parent = ReplicatedStorage;
        }
        return true;
    }

    static getId() {
        return this.sandboxValue?.GetAttribute("Id") as string | undefined;
    }
}
