import { PROJECT_ROOT } from "./compiler/compile";
import "./compiler/plugin";

export function installSandbox(runtime: typeof import("./runtime")) {
    runtime.installRuntime({ projectRoot: PROJECT_ROOT, projectFile: "sandbox.project.json" });
    // NPC.ts captures this folder at import time and moves it into ServerStorage.
    const workspace = runtime.getService("Workspace");
    if (workspace.FindFirstChild("NPCs") === undefined) {
        const npcs = runtime.rt.newInstance("Folder");
        npcs.Name = "NPCs";
        npcs.Parent = workspace;
    }
}
