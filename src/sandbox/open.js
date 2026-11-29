import { execFileSync, spawn } from "child_process";
import { once } from "events";
import fs from "fs";
import os from "os";
import path from "path";
import { fileURLToPath } from "url";

function findWindowsStudio(localAppData) {
    const versions = path.join(localAppData, "Roblox", "Versions");
    if (!fs.existsSync(versions)) return undefined;

    const executables = fs
        .readdirSync(versions)
        .map((version) => path.join(versions, version, "RobloxStudioBeta.exe"))
        .filter((exe) => fs.existsSync(exe))
        .map((exe) => ({ exe, modifiedAt: fs.statSync(exe).mtimeMs }));
    executables.sort((a, b) => b.modifiedAt - a.modifiedAt);
    return executables[0]?.exe;
}

function convertWslPath(flag, filename) {
    return execFileSync("wslpath", [flag, filename], { encoding: "utf8" }).trim();
}

async function main() {
    const placePath = fileURLToPath(new URL("../../out/sandbox.rbxl", import.meta.url));
    const isWsl = process.platform === "linux" && /microsoft|wsl/i.test(os.release());
    let studioPlace = placePath;
    let stagingDir;
    let exe;

    try {
        if (isWsl) {
            const [localAppData, tempDir] = execFileSync(
                "powershell.exe",
                [
                    "-NoProfile",
                    "-NonInteractive",
                    "-Command",
                    "[Console]::OutputEncoding = [System.Text.Encoding]::UTF8; $env:LOCALAPPDATA; [System.IO.Path]::GetTempPath()",
                ],
                { encoding: "utf8" },
            )
                .trim()
                .split(/\r?\n/);
            exe = findWindowsStudio(convertWslPath("-u", localAppData));
            if (!exe) throw new Error("Could not find Roblox Studio in Windows' LocalAppData folder.");

            // Studio may not be able to read the WSL filesystem from Windows.
            stagingDir = fs.mkdtempSync(path.join(convertWslPath("-u", tempDir), "eternal-empire-"));
            const stagedPlace = path.join(stagingDir, "sandbox.rbxl");
            fs.copyFileSync(placePath, stagedPlace);
            studioPlace = convertWslPath("-w", stagedPlace);
        } else if (process.platform === "win32") {
            exe = findWindowsStudio(process.env.LOCALAPPDATA ?? path.join(os.homedir(), "AppData", "Local"));
        } else if (process.platform === "darwin") {
            exe = "/Applications/Roblox Studio.app/Contents/MacOS/RobloxStudio";
        }

        if (!exe || !fs.existsSync(exe)) throw new Error("Could not find Roblox Studio executable.");

        const studio = spawn(exe, [studioPlace], { cwd: path.dirname(exe), stdio: "inherit" });
        const [code, signal] = await once(studio, "exit");
        if (code !== 0) throw new Error(`Roblox Studio exited with ${signal ?? `code ${code}`}.`);
    } finally {
        if (stagingDir) fs.rmSync(stagingDir, { recursive: true, force: true });
    }
}

main().catch((error) => {
    console.error(`Failed to open sandbox: ${error.message}`);
    process.exitCode = 1;
});
