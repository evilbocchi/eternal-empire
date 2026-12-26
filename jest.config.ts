import { defineConfig } from "@isentinel/jest-roblox";

export default defineConfig({
    backend: "r-engine",
    placeFile: "out/test.rbxl",
    rojoProject: "sandbox.project.json",
    timeout: 300_000,
    workers: { isolate: true },
    test: {
        projects: [
            {
                test: {
                    displayName: "server",
                    include: ["src/tests/**/*.spec.ts"],
                    outDir: "out/tests",
                    setupFilesAfterEnv: ["./src/tests/setup.ts"],
                },
            },
        ],
        projectTimeout: 240_000,
        testTimeout: 30_000,
    },
});
