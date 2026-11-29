import fs from "node:fs";
import path from "node:path";
import ts from "typescript";
import { retainLines } from "./retainLines";
import { createRbxtsTransformer } from "./transformer";

export const PROJECT_ROOT = path.resolve(import.meta.dir, "..", "..", "..");
export const SRC_ROOT = path.join(PROJECT_ROOT, "src");
const SHIM_ROOT = path.resolve(import.meta.dir, "..", "shims");

/** Top-level folders under `src` which are importable via `baseUrl`. */
const BASE_URL_ROOTS = new Set(
    fs.readdirSync(SRC_ROOT).filter((name) => fs.statSync(path.join(SRC_ROOT, name)).isDirectory()),
);

/** Package name -> shim module (relative to `test/bun/shims`). */
const SHIMS: Record<string, string> = {
    "@rbxts/services": "services.ts",
    "@flamework/core": "flamework.ts",
    "@flamework/core/out/utility": "flamework-utility.ts",
    "@rbxts/jest-globals": "jest-globals.ts",
    "@rbxts/serikanum": "serikanum.ts",
    "@rbxts/ejt": "ejt.ts",
    "@antivivi/vrldk": "vrldk.ts",
    "@antivivi/lemon-signal": "lemon-signal.ts",
    "@rbxts/fletchette": "fletchette.ts",
    "@rbxts/fletchette/out/AbstractPropertyPacket": "fletchette.ts",
    "@rbxts/ui-labs": "ui-labs.ts",
    "@rbxts/ui-labs/src/ControlTypings/Advanced": "ui-labs.ts",
    "@rbxts/react": "react.ts",
    "@rbxts/react-roblox": "react-roblox.ts",
    "@rbxts/react-globals": "react.ts",
    "@rbxts/react-devtools-core": "react.ts",
    "@rbxts/janitor": "janitor.ts",
    "@rbxts/stringbuilder": "stringbuilder.ts",
    "@rbxts/flamework-binary-serializer": "binary-serializer.ts",
    "@rbxts/fuzzy-search": "fuzzy-search.ts",
    "@antivivi/rbxnamecolor": "rbxnamecolor.ts",
    "@rbxts/roman-numerals": "roman-numerals.ts",
    "@rbxts/camera-shaker": "camera-shaker.ts",
    "@rbxts/partcache": "partcache.ts",
    "@rbxts/partcache/out/class": "partcache.ts",
    "rbxts-transform-env": "env.ts",
};

const PROBE_SUFFIXES = [".ts", ".tsx", "/init.ts", "/init.tsx", "/index.ts", "/index.tsx", ""];

function probe(base: string): string | undefined {
    for (const suffix of PROBE_SUFFIXES) {
        const candidate = base + suffix;
        if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) return candidate;
    }
    if (fs.existsSync(base + ".d.ts")) return "rbxmissing:types-only:" + base;
    return undefined;
}

export function resolveModule(spec: string, fromFile: string): string {
    if (spec.startsWith("./") || spec.startsWith("../")) {
        return probe(path.resolve(path.dirname(fromFile), spec)) ?? "rbxmissing:" + spec;
    }
    const first = spec.split("/")[0];
    if (BASE_URL_ROOTS.has(first)) {
        return probe(path.join(SRC_ROOT, spec)) ?? "rbxmissing:" + spec;
    }
    const shim = SHIMS[spec];
    if (shim) return path.join(SHIM_ROOT, shim);
    if (spec.startsWith("bun:") || spec.startsWith("node:")) return spec;
    return "rbxmissing:" + spec;
}

const COMPILER_OPTIONS: ts.CompilerOptions = {
    module: ts.ModuleKind.CommonJS,
    target: ts.ScriptTarget.ES2022,
    jsx: ts.JsxEmit.React,
    jsxFactory: "React.createElement",
    jsxFragmentFactory: "React.Fragment",
    experimentalDecorators: true,
    emitDecoratorMetadata: false,
    useDefineForClassFields: false,
    esModuleInterop: true,
    allowSyntheticDefaultImports: true,
    preserveConstEnums: true,
    isolatedModules: true,
    sourceMap: true,
    removeComments: true,
    importHelpers: false,
    downlevelIteration: false,
};

function moduleIdFor(file: string) {
    return path
        .relative(SRC_ROOT, file)
        .replace(/\\/g, "/")
        .replace(/\.tsx?$/, "");
}

function compileSource(file: string, source: string): string {
    const result = ts.transpileModule(source, {
        fileName: file,
        compilerOptions: COMPILER_OPTIONS,
        reportDiagnostics: false,
        transformers: {
            before: [
                createRbxtsTransformer({
                    fileName: file,
                    resolveModule,
                    moduleId: moduleIdFor(file),
                }),
            ],
        },
    });
    const code = result.outputText.replace(/\n\/\/# sourceMappingURL=.*$/, "");
    return result.sourceMapText ? retainLines(code, result.sourceMapText) : code;
}

// Specs reevaluate game modules in separate sandboxes. Reuse compiled code within the run.
const compiled = new Map<string, { source: string; output: string }>();
export function compileFile(file: string): string {
    const source = fs.readFileSync(file, "utf8");
    const cached = compiled.get(file);
    if (cached?.source === source) return cached.output;
    const output = compileSource(file, source);
    compiled.set(file, { source, output });
    return output;
}
