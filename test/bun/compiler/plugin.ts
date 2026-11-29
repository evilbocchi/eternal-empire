import { plugin } from "bun";
import path from "node:path";
import { SRC_ROOT, compileFile } from "./compile";

const escaped = SRC_ROOT.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
const testRoot = path.join(SRC_ROOT, "tests") + path.sep;

export function unwrapModule(ns: unknown) {
    if (ns !== null && typeof ns === "object" && "__cjs" in ns) return (ns as { __cjs: unknown }).__cjs;
    return ns;
}

(globalThis as Record<string, unknown>).__rbxtsUnwrapModule = unwrapModule;

function wrap(file: string, body: string) {
    const f = JSON.stringify(file);
    const isTest = file.startsWith(testRoot) && /\.(spec|test)\.tsx?$/.test(file);
    const header =
        `import { createRequire as __createRequire } from "node:module";` +
        `const __nodeRequire = __createRequire(${f});` +
        `const __module = { exports: {} };` +
        `const __require = (spec) => globalThis.__rbxtsUnwrapModule(__nodeRequire(spec));` +
        (isTest ? "globalThis.__rbxtsBeginTestFile();" : "") +
        `(function (exports, require, module, __filename, __dirname) {`;
    // The header stays on the first line so the compiled body keeps the source's line numbers.
    const footer =
        `\n}).call(__module.exports, __module.exports, __require, __module, ${f}, ${JSON.stringify(path.dirname(file))});` +
        (isTest ? "\nglobalThis.__rbxtsEndTestFile();" : "") +
        `\nexport const __cjs = __module.exports;\nexport default __module.exports;`;
    return header + body + footer;
}

plugin({
    name: "roblox-ts",
    setup(build) {
        build.onLoad({ filter: new RegExp(`^${escaped}[\\\\/].*\\.tsx?$`) }, (args) => {
            if (args.path.endsWith(".d.ts")) return { contents: "export {};", loader: "js" };
            return { contents: wrap(args.path, compileFile(args.path)), loader: "js" };
        });

        build.onResolve({ filter: /^rbxmissing:/ }, (args) => ({ path: args.path, namespace: "rbxmissing" }));
        build.onLoad({ filter: /.*/, namespace: "rbxmissing" }, (args) => ({
            contents: `const m = globalThis.__rt.missingModule(${JSON.stringify(args.path.slice("rbxmissing:".length))}); export const __cjs = m; export default m;`,
            loader: "js",
        }));
    },
});
