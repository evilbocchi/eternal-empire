import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const rootDir = path.join(import.meta.dirname, "..");
const outputDir = path.join(rootDir, "docsout");
const outputPrefix = path.join(outputDir, "PROGRESS_ESTIMATION");

/** Printed by src/tests/estimateProgression.ts in front of the JSON report. */
const REPORT_MARKER = "@@progression-report@@";

function estimateProgression(logs) {
    // prettier-ignore
    const args = [
        "run",
        "--harness", "out/tests/estimateProgression.luau",
        "--rojo", "sandbox.project.json",
        "--run-context", "server",
        "--seconds", "1",
        "--script-timeout", "0", // the estimate is a single long computation
        "--native",
        "--host-clock",
        "--offline",
    ];
    const result = spawnSync("r-engine", args, {
        cwd: rootDir,
        encoding: "utf8",
        maxBuffer: 256 * 1024 * 1024,
    });
    if (result.error) throw new Error("Could not start r-engine. Run `mise install` first.", { cause: result.error });

    let run;
    try {
        run = JSON.parse(result.stdout);
    } catch {
        throw new Error(`r-engine exited with code ${result.status} and no result:\n${result.stderr}`);
    }

    let report;
    const errors = [];
    for (const { kind, message, trace } of run.output) {
        if (message.startsWith(REPORT_MARKER)) {
            report = JSON.parse(message.slice(REPORT_MARKER.length));
        } else if (kind === "error") {
            errors.push(trace ? `${message}\n${trace}` : message);
        } else if (message !== "@done") {
            logs.push(kind === "print" ? message : `${kind}: ${message}`);
        }
    }
    // Errors in tasks and signal handlers do not stop the harness, but the report can't be trusted after one.
    if (errors.length > 0) throw new Error(`Luau errors during the estimate:\n${errors.join("\n")}`);
    if (result.status !== 0) throw new Error(`r-engine failed (${result.status}): ${run.failure ?? result.stderr}`);
    if (report === undefined) throw new Error("The harness finished without printing a report.");
    return report;
}

/** Entries of a JSON object whose key order comes from an unordered Luau table. */
function sortedEntries(object) {
    return Object.entries(object).sort(([a], [b]) => (a < b ? -1 : 1));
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
    writeCsv("summary", ["metric", "value"], sortedEntries(summary));
    writeCsv(
        "limiting",
        ["currency", "count"],
        sortedEntries(limitingCurrencyCounts).sort(([, a], [, b]) => b - a),
    );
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
    writeCsv("profiling", ["metric", "value"], sortedEntries(report.profiling));
    const unobtainedColumns = ["itemId", "itemName", "difficulty", "reason"];
    writeCsv(
        "unobtained",
        unobtainedColumns,
        report.unobtained.map((entry) => unobtainedColumns.map((key) => entry[key])),
    );
}

const logs = [];
const meta = { status: "success", detail: "Progression estimated in r-engine." };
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
