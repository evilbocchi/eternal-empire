import fs from "node:fs";
import path from "node:path";
import { InstanceImpl, classExists, implOf } from "./instance";
import { applyRojoProperties, loadModelJsonInto, loadRbxmxInto, peekRbxmxClass } from "./rbxmx";
import { dataModel, getService } from "./services";

interface ProjectNode {
    $className?: string;
    $path?: string | { optional: string };
    $properties?: Record<string, unknown>;
    $attributes?: Record<string, unknown>;
    $ignoreUnknownInstances?: boolean;
    [child: string]: unknown;
}

const scriptsByPath = new Map<string, InstanceImpl>();

export interface DataModelOptions {
    projectRoot: string;
    /** Maps a project `$path` (e.g. `out/shared`) to the directory/file that should be used instead. */
    mapPath: (p: string) => string | undefined;
}

const SCRIPT_EXTENSIONS = [".tsx", ".ts", ".luau", ".lua"];

function scriptInfo(file: string): { name: string; className: string } | undefined {
    const base = path.basename(file);
    if (base.endsWith(".d.ts")) return undefined;
    for (const ext of SCRIPT_EXTENSIONS) {
        if (!base.endsWith(ext)) continue;
        const stem = base.slice(0, -ext.length);
        if (stem.endsWith(".server")) return { name: stem.slice(0, -7), className: "Script" };
        if (stem.endsWith(".client")) return { name: stem.slice(0, -7), className: "LocalScript" };
        return { name: stem, className: "ModuleScript" };
    }
    return undefined;
}

function makeScript(file: string, info: { name: string; className: string }) {
    const impl = new InstanceImpl(info.className);
    impl.name = info.name;
    if (file.endsWith(".ts") || file.endsWith(".tsx")) {
        impl.modulePath = file;
        scriptsByPath.set(file, impl);
    }
    return impl;
}

function readMeta(file: string):
    | {
          className?: string;
          properties?: Record<string, unknown>;
          attributes?: Record<string, unknown>;
      }
    | undefined {
    if (!fs.existsSync(file)) return undefined;
    return JSON.parse(fs.readFileSync(file, "utf8"));
}

function headOf(file: string) {
    const fd = fs.openSync(file, "r");
    try {
        const buf = Buffer.alloc(4096);
        const n = fs.readSync(fd, buf, 0, buf.length, 0);
        return buf.toString("utf8", 0, n);
    } finally {
        fs.closeSync(fd);
    }
}

/** Creates the instance for a filesystem entry, or undefined if Rojo would ignore it. */
function instanceFromPath(p: string, nameOverride?: string): InstanceImpl | undefined {
    if (!fs.existsSync(p)) return undefined;
    const stat = fs.statSync(p);
    if (stat.isDirectory()) return instanceFromDirectory(p, nameOverride);

    const base = path.basename(p);
    if (base.endsWith(".meta.json")) return undefined;
    if (base.endsWith(".rbxmx")) {
        const impl = new InstanceImpl(peekRbxmxClass(headOf(p)), {
            loader: (self) => loadRbxmxInto(self, fs.readFileSync(p, "utf8")),
        });
        impl.name = nameOverride ?? base.slice(0, -6);
        return impl;
    }
    if (base.endsWith(".model.json")) {
        const json = JSON.parse(fs.readFileSync(p, "utf8"));
        const impl = new InstanceImpl(classExists(json.className) ? json.className : "Folder");
        impl.name = nameOverride ?? json.name ?? base.slice(0, -11);
        loadModelJsonInto(impl, json);
        return impl;
    }
    if (base.endsWith(".txt")) {
        const impl = new InstanceImpl("StringValue");
        impl.name = nameOverride ?? base.slice(0, -4);
        impl.props.set("Value", fs.readFileSync(p, "utf8"));
        return impl;
    }
    const info = scriptInfo(p);
    if (info) {
        const impl = makeScript(p, info);
        if (nameOverride) impl.name = nameOverride;
        const meta = readMeta(p.replace(/(\.server|\.client)?\.(tsx?|luau?)$/, ".meta.json"));
        if (meta) applyRojoProperties(impl, meta.properties, meta.attributes);
        return impl;
    }
    return undefined;
}

function instanceFromDirectory(dir: string, nameOverride?: string): InstanceImpl {
    const entries = fs.readdirSync(dir).sort();
    const initFile = entries.find((e) => /^init(\.server|\.client)?\.(tsx?|luau?)$/.test(e));
    const meta = readMeta(path.join(dir, "init.meta.json"));
    let impl: InstanceImpl;
    if (initFile) {
        impl = makeScript(path.join(dir, initFile), scriptInfo(path.join(dir, initFile))!);
    } else {
        const className = meta?.className && classExists(meta.className) ? meta.className : "Folder";
        impl = new InstanceImpl(className);
    }
    impl.name = nameOverride ?? path.basename(dir);
    if (meta) applyRojoProperties(impl, meta.properties, meta.attributes);

    for (const entry of entries) {
        if (entry === initFile || entry === "init.meta.json") continue;
        const childPath = path.join(dir, entry);
        const childImpl = instanceFromPath(childPath);
        if (childImpl === undefined) continue;
        childImpl.parent = impl;
        impl.children.push(childImpl);
    }
    return impl;
}

function resolveProjectPath(p: ProjectNode["$path"]) {
    if (p === undefined) return undefined;
    return typeof p === "string" ? p : p.optional;
}

function applyProjectNode(impl: InstanceImpl, node: ProjectNode, options: DataModelOptions) {
    applyRojoProperties(impl, node.$properties, node.$attributes);
    for (const [key, value] of Object.entries(node)) {
        if (key.startsWith("$")) continue;
        const childNode = value as ProjectNode;
        const existing = impl.children.find((c) => c.name === key);
        let childImpl: InstanceImpl | undefined;
        if (existing) {
            childImpl = existing;
        } else if (impl === dataModel && classExists(childNode.$className ?? key) && !childNode.$path) {
            childImpl = implOf(getService(childNode.$className ?? key));
        } else {
            const rawPath = resolveProjectPath(childNode.$path);
            const mapped = rawPath !== undefined ? options.mapPath(rawPath) : undefined;
            if (mapped !== undefined) {
                childImpl = instanceFromPath(path.resolve(options.projectRoot, mapped), key);
                if (
                    childImpl &&
                    childNode.$className &&
                    childImpl.ClassName === "Folder" &&
                    classExists(childNode.$className)
                ) {
                    const replacement = new InstanceImpl(childNode.$className);
                    replacement.name = key;
                    for (const c of [...childImpl.children]) {
                        c.parent = replacement;
                        replacement.children.push(c);
                    }
                    childImpl = replacement;
                }
            }
            if (childImpl === undefined) {
                const className = childNode.$className ?? "Folder";
                childImpl = new InstanceImpl(classExists(className) ? className : "Folder");
                childImpl.name = key;
            }
            if (impl === dataModel) {
                childImpl.setParent(impl);
            } else {
                childImpl.parent = impl;
                impl.children.push(childImpl);
            }
        }
        if (childImpl) applyProjectNode(childImpl, childNode, options);
    }
}

export function buildDataModel(projectFile: string, options: DataModelOptions) {
    const project = JSON.parse(fs.readFileSync(projectFile, "utf8")) as {
        name: string;
        tree: ProjectNode;
    };
    dataModel.name = project.name;
    applyProjectNode(dataModel, project.tree, options);
}

/** Returns (creating if necessary) the script instance representing a source file. */
export function scriptFor(file: string): InstanceImpl {
    let impl = scriptsByPath.get(file);
    if (!impl) {
        const info = scriptInfo(file) ?? {
            name: path.basename(file),
            className: "ModuleScript",
        };
        impl = makeScript(file, info);
    }
    return impl;
}
