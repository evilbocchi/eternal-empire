import fs from "node:fs";
import path from "node:path";

const root = path.join(import.meta.dir, "..", "..", "..");
const files = ["None.d.ts", "PluginSecurity.d.ts"].map((f) =>
    path.join(root, "node_modules", "@rbxts", "types", "include", "generated", f),
);

const out: Record<string, { events: string[]; methods: string[]; callbacks: string[] }> = {};

for (const file of files) {
    const lines = fs.readFileSync(file, "utf8").split("\n");
    let current: string | undefined;
    for (const line of lines) {
        const header = /^interface (\w+)(?:<.*>)?(?: extends [\w, <>.]+)? \{/.exec(line);
        if (header) {
            current = header[1];
            out[current] ??= { events: [], methods: [], callbacks: [] };
            continue;
        }
        if (line === "}") {
            current = undefined;
            continue;
        }
        if (current === undefined) continue;
        const entry = out[current];
        const event = /^ {4}readonly (\w+): RBXScriptSignal/.exec(line);
        if (event) {
            if (!entry.events.includes(event[1])) entry.events.push(event[1]);
            continue;
        }
        const method = /^ {4}(\w+)(?:<[^>]*>)?\(this: /.exec(line);
        if (method) {
            if (!entry.methods.includes(method[1])) entry.methods.push(method[1]);
            continue;
        }
        const callback = /^ {4}(\w+): \(\(/.exec(line);
        if (callback && !entry.callbacks.includes(callback[1])) entry.callbacks.push(callback[1]);
    }
}

for (const key of Object.keys(out)) {
    const e = out[key];
    if (e.events.length === 0 && e.methods.length === 0 && e.callbacks.length === 0) delete out[key];
}

fs.writeFileSync(path.join(import.meta.dir, "..", "data", "members.json"), JSON.stringify(out));
console.log(`Wrote members for ${Object.keys(out).length} classes`);
