import fs from "node:fs";
import path from "node:path";
import { unwrapModule } from "./bun/compiler/plugin";
import * as runtime from "./bun/runtime";
import { rbxOutput } from "./bun/runtime/lua";
import { installSandbox } from "./bun/sandbox";

const outputDir = path.join(import.meta.dirname, "..", "docsout");
const outputPrefix = path.join(outputDir, "PROGRESS_ESTIMATION");

function estimateProgression(logs) {
    const output = { ...rbxOutput };
    rbxOutput.print = (message) => logs.push(message);
    rbxOutput.warn = (message) => logs.push(`Warning: ${message}`);
    rbxOutput.error = (message) => logs.push(`Error: ${message}`);

    let cleanup;
    try {
        installSandbox(runtime);
        // Load game modules only after the compiler and sandbox globals are installed.
        const Sandbox = unwrapModule(require("../src/shared/Sandbox")).default;
        Sandbox.synthesise();
        const ignite = unwrapModule(require("../src/shared/hamster/manuallyIgniteFlamework")).default;
        ({ cleanup } = ignite());
        const { Server } = unwrapModule(require("../src/shared/api/APIExpose"));
        const report = Server.ProgressEstimation.estimate();
        if (runtime.threadErrors.length > 0) {
            throw new AggregateError(runtime.threadErrors, "Roblox task or signal handler failed");
        }
        return report;
    } finally {
        cleanup?.();
        runtime.scheduler.dispose();
        Object.assign(rbxOutput, output);
    }
}

function csvEscape(value) {
    const str = String(value ?? "");
    return /[",\r\n]/.test(str) ? `"${str.replaceAll('"', '""')}"` : str;
}

function writeCsv(name, header, rows) {
    const lines = [header, ...rows].map((row) => row.map(csvEscape).join(","));
    fs.writeFileSync(`${outputPrefix}_${name}.csv`, lines.join("\n"));
}

function writeReport(report) {
    const { limitingCurrencyCounts, ...summary } = report.summary;
    writeCsv("summary", ["metric", "value"], Object.entries(summary));
    writeCsv("limiting", ["currency", "count"], Object.entries(limitingCurrencyCounts));
    const columns = [
        "order",
        "itemId",
        "itemName",
        "difficulty",
        "timeToObtainSeconds",
        "timeToObtainLabel",
        "cumulativeTimeSeconds",
        "cumulativeTimeLabel",
        "limitingCurrency",
        "limitingCurrencyLabel",
        "isLong",
    ];
    writeCsv(
        "progression",
        columns,
        report.progression.map((entry) => columns.map((key) => entry[key])),
    );
    writeCsv(
        "top_longest",
        ["rank", "itemName", "timeLabel", "timeSeconds"],
        report.topLongest.map((entry) => [entry.rank, entry.itemName, entry.timeLabel, entry.timeSeconds]),
    );
    writeCsv("profiling", ["metric", "value"], Object.entries(report.profiling));
    const unobtainedColumns = ["itemId", "itemName", "difficulty", "reason"];
    writeCsv(
        "unobtained",
        unobtainedColumns,
        report.unobtained.map((entry) => unobtainedColumns.map((key) => entry[key])),
    );
}

const logs = [];
const meta = { status: "success", detail: "Progression estimated in the Bun sandbox." };
fs.mkdirSync(outputDir, { recursive: true });
fs.copyFileSync(path.join(import.meta.dirname, "templates", "progressionDashboard.html"), `${outputPrefix}.html`);
try {
    const report = estimateProgression(logs);
    writeReport(report);
    meta.generatedAt = report.generatedAt;
    meta.runDurationSeconds = report.runDurationSeconds;
    console.log(
        `Estimated ${report.summary.totalItems} item acquisitions (${report.summary.unobtainedItems} items never obtained). Dashboard: ${outputPrefix}.html`,
    );
} catch (error) {
    meta.status = "error";
    meta.detail = error?.message ?? String(error);
    logs.push(error?.stack ?? meta.detail);
    console.error(error);
    process.exitCode = 1;
    // Don't display stale or partial data alongside a failed run.
    for (const name of ["summary", "limiting", "progression", "top_longest", "profiling", "unobtained"]) {
        fs.rmSync(`${outputPrefix}_${name}.csv`, { force: true });
    }
}
meta.exportedAt = new Date().toISOString();
writeCsv("meta", ["key", "value"], Object.entries(meta));
fs.writeFileSync(`${outputPrefix}_logs.txt`, logs.join("\n") || "No Roblox log entries captured.");
