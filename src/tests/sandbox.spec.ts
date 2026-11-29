import { describe, expect, it } from "@rbxts/jest-globals";
import { ReplicatedStorage, Workspace } from "@rbxts/services";
import Sandbox from "shared/Sandbox";

function getReplicatedItemModelFolders() {
    return ReplicatedStorage.GetChildren().filter((child) => child.Name === "ItemModels");
}

describe("Sandbox.synthesise", () => {
    it("replaces stale ItemModels in ReplicatedStorage with the Workspace copy", () => {
        // After setup, the live ItemModels folder has already been moved into ReplicatedStorage.
        const live = ReplicatedStorage.FindFirstChild("ItemModels");
        expect(live).toBeDefined();

        // Recreate the pre-play layout of a sandbox place that still carries a stale synced copy.
        live!.Parent = Workspace;
        const stale = new Instance("Folder");
        stale.Name = "ItemModels";
        stale.Parent = ReplicatedStorage;

        expect(Sandbox.synthesise()).toBe(true);

        const folders = getReplicatedItemModelFolders();
        expect(folders.size()).toBe(1);
        expect(folders[0]).toBe(live);
        expect(live!.Parent).toBe(ReplicatedStorage);
        expect(stale.Parent).toBe(undefined);
        expect(Workspace.FindFirstChild("ItemModels")).toBe(undefined);
    });

    it("keeps the existing ItemModels when synthesised again without a Workspace copy", () => {
        const live = ReplicatedStorage.FindFirstChild("ItemModels");
        expect(live).toBeDefined();

        expect(Sandbox.synthesise()).toBe(true);

        const folders = getReplicatedItemModelFolders();
        expect(folders.size()).toBe(1);
        expect(folders[0]).toBe(live);
    });
});
