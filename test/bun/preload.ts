import { afterAll, mock } from "bun:test";
import path from "node:path";
import { PROJECT_ROOT, SRC_ROOT } from "./compiler/compile";
import "./compiler/plugin";

type Runtime = typeof import("./runtime");
const isolatedDirectories = [SRC_ROOT, path.join(import.meta.dir, "runtime"), path.join(import.meta.dir, "shims")];
let sandbox: { runtime: Runtime; dispose: () => void } | undefined;

// Bun's default runner shares its module registry across files. Each Roblox spec needs its own
// DataModel, service singletons, and scheduled work, even when running plain `bun test`.
function beginTestFile() {
    sandbox?.dispose();

    for (const filename of Object.keys(require.cache)) {
        if (isolatedDirectories.some((directory) => filename.startsWith(directory + path.sep))) {
            delete require.cache[filename];
        }
    }

    const runtime: Runtime = require("./runtime");
    sandbox = {
        runtime,
        dispose: () => {
            runtime.scheduler.dispose();
            mock.restore();
            sandbox = undefined;
        },
    };

    runtime.installRuntime({ projectRoot: PROJECT_ROOT, projectFile: "sandbox.project.json" });
    // NPC.ts captures this folder at import time and moves it into ServerStorage.
    const workspace = runtime.getService("Workspace");
    if (workspace.FindFirstChild("NPCs") === undefined) {
        const npcs = runtime.rt.newInstance("Folder");
        npcs.Name = "NPCs";
        npcs.Parent = workspace;
    }

    require(path.join(SRC_ROOT, "tests", "setup.ts"));
}

// Register teardown after the spec has registered its own hooks, so their cleanup can still
// use the sandbox. If a file throws during import, beginTestFile also disposes it on the next run.
Object.assign(globalThis, {
    __rbxtsBeginTestFile: beginTestFile,
    __rbxtsEndTestFile: () => {
        const current = sandbox;
        if (current === undefined) return;
        afterAll(() => {
            current.dispose();
            const errors = current.runtime.threadErrors;
            if (errors.length > 0) throw new AggregateError(errors, "Roblox task or signal handler failed");
        });
    },
});
