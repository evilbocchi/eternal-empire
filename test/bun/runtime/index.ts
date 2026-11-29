import path from "node:path";
import { datatypeGlobals } from "./datatypes";
import { buildDataModel, scriptFor } from "./datamodel";
import { Enum } from "./enum";
import { InstanceConstructor, createInstance, implOf, treeHooks } from "./instance";
import {
    $range,
    $tuple,
    LuaError,
    assert,
    bit32,
    collectgarbage,
    coroutine,
    debug,
    gcinfo,
    getmetatable,
    identity,
    ipairs,
    luaEq,
    luaError,
    luaMod,
    luaRawType,
    luaSort,
    luaTonumber,
    luaTostring,
    luaTypeOf,
    math,
    newproxy,
    next,
    pairs,
    pcall,
    print,
    rawequal,
    rawget,
    rawlen,
    rawset,
    select,
    setmetatable,
    string,
    table,
    unpack,
    utf8,
    warn,
    xpcall,
    yieldThread,
} from "./lua";
import { luaGmatch } from "./luapattern";
import { RbxPromise, promiseAwaitAsync } from "./promise";
import { legacyDelay, legacySpawn, legacyWait, legacyWaitAsync, scheduler, task, waitAsync } from "./scheduler";
import { dataModel, getService, getUserSettings } from "./services";

// Macro method dispatch

type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any

function call(obj: Any, name: string, args: unknown[]) {
    const fn = obj[name];
    if (typeof fn !== "function") {
        throw new LuaError(`attempt to call missing method '${name}' of ${luaTypeOf(obj)}`);
    }
    return fn.apply(obj, args);
}

function gmatchIterable(s: string, pattern: string) {
    const gen = luaGmatch(s, pattern);
    const toTuple = (v: unknown) => (Array.isArray(v) ? v : [v]);
    const fn = (() => {
        const r = gen.next();
        return r.done ? undefined : toTuple(r.value);
    }) as (() => unknown) & { [Symbol.iterator]: () => Iterator<unknown> };
    fn[Symbol.iterator] = function* () {
        for (const v of gen) yield toTuple(v);
    };
    return fn;
}

const stringMethods: Record<string, (s: string, ...args: Any[]) => unknown> = {
    size: (s) => s.length,
    byte: string.byte,
    find: string.find,
    format: string.format,
    gmatch: gmatchIterable,
    gsub: string.gsub,
    lower: string.lower,
    match: string.match,
    rep: string.rep,
    reverse: string.reverse,
    split: string.split,
    sub: string.sub,
    upper: string.upper,
};

const macros: Record<string, (obj: Any, ...args: Any[]) => unknown> = {
    size(obj) {
        if (Array.isArray(obj)) return obj.length;
        if (typeof obj === "string") return obj.length;
        if (obj instanceof Map || obj instanceof Set) return obj.size;
        return call(obj, "size", []);
    },
    isEmpty(obj) {
        if (Array.isArray(obj)) return obj.length === 0;
        if (obj instanceof Map || obj instanceof Set) return obj.size === 0;
        if (typeof obj === "string") return obj.length === 0;
        return call(obj, "isEmpty", []);
    },
    insert(obj, ...args) {
        if (Array.isArray(obj)) {
            obj.splice(args[0], 0, args[1]);
            return;
        }
        return call(obj, "insert", args);
    },
    remove(obj, ...args) {
        if (Array.isArray(obj)) {
            const index = args[0] as number;
            if (index < 0 || index >= obj.length) return undefined;
            return obj.splice(index, 1)[0];
        }
        return call(obj, "remove", args);
    },
    unorderedRemove(obj, ...args) {
        if (Array.isArray(obj)) {
            const index = args[0] as number;
            if (index < 0 || index >= obj.length) return undefined;
            const value = obj[index];
            const last = obj.pop();
            if (index < obj.length) obj[index] = last;
            return value;
        }
        return call(obj, "unorderedRemove", args);
    },
    clear(obj, ...args) {
        if (Array.isArray(obj)) {
            obj.length = 0;
            return;
        }
        return call(obj, "clear", args);
    },
    filterUndefined(obj, ...args) {
        if (Array.isArray(obj)) return obj.filter((v) => v !== undefined);
        return call(obj, "filterUndefined", args);
    },
    mapFiltered(obj, ...args) {
        if (Array.isArray(obj)) {
            const cb = args[0] as (v: unknown, i: number, a: unknown[]) => unknown;
            const out: unknown[] = [];
            obj.forEach((v, i) => {
                const r = cb(v, i, obj);
                if (r !== undefined) out.push(r);
            });
            return out;
        }
        return call(obj, "mapFiltered", args);
    },
    move(obj, ...args) {
        if (Array.isArray(obj)) {
            const [start, end, dest, target] = args as [number, number, number, unknown[] | undefined];
            return table.move(obj, start + 1, end + 1, dest + 1, target ?? obj);
        }
        return call(obj, "move", args);
    },
    sort(obj, ...args) {
        if (Array.isArray(obj)) return luaSort(obj, args[0]);
        return call(obj, "sort", args);
    },
    join(obj, ...args) {
        if (Array.isArray(obj)) return obj.map((v) => luaTostring(v)).join(args[0] ?? ", ");
        return call(obj, "join", args);
    },
};

for (const name of [
    "byte",
    "find",
    "format",
    "gmatch",
    "gsub",
    "lower",
    "match",
    "rep",
    "reverse",
    "split",
    "sub",
    "upper",
]) {
    macros[name] = (obj, ...args) => {
        if (typeof obj === "string") return stringMethods[name](obj, ...args);
        return call(obj, name, args);
    };
}

const optionalMacros: Record<string, (obj: Any, ...args: Any[]) => unknown> = {};
for (const [name, fn] of Object.entries(macros)) {
    optionalMacros[name] = (obj, ...args) => (obj === undefined || obj === null ? undefined : fn(obj, ...args));
}

// Flamework metadata registration (filled in by the flamework shim)

export const flameworkRegistry = {
    registerClass(_ctor: unknown, _id: string, _implements: string[], _deps: () => unknown[]): void {
        throw new Error("Flamework shim not loaded");
    },
};

// Module helpers

function requireModule(target: unknown) {
    const impl = implOf(target);
    if (impl === undefined) {
        throw new LuaError(`Attempted to call require with invalid argument(s). (got ${luaTypeOf(target)})`);
    }
    if (!impl.isA("ModuleScript")) throw new LuaError(`Attempted to call require with a ${impl.ClassName}`);
    if (impl.modulePath === undefined) {
        throw new LuaError(`Requested module ${impl.fullName()} has no TypeScript source and cannot run under Bun`);
    }
    const ns = require(impl.modulePath);
    return ns !== null && typeof ns === "object" && "__cjs" in ns ? ns.__cjs : ns;
}

function importValue(mod: Any, name: string) {
    if (name === "default") return mod && mod.__esModule ? mod.default : mod;
    return mod?.[name];
}

function missingModule(name: string) {
    return new Proxy(
        {},
        {
            get(_t, key) {
                if (key === "__esModule" || typeof key === "symbol" || key === "then") return undefined;
                throw new Error(
                    `Module "${name}" has no Bun shim (tried to access "${String(key)}"). ` +
                        `Add one in test/bun/shims and map it in test/bun/compiler/compile.ts.`,
                );
            },
        },
    );
}

function newArray(size?: number, value?: unknown) {
    if (value === undefined) return [];
    return new Array(size).fill(value);
}

async function signalWaitAsync(signal: Any) {
    if (typeof signal?.WaitAsync === "function") return signal.WaitAsync();
    if (typeof signal?.waitAsync === "function") return signal.waitAsync();
    return signal.Wait();
}

function caught(err: unknown) {
    if (err instanceof LuaError) return err.value;
    return err;
}

// os library

const os = {
    time(t?: { year: number; month: number; day: number; hour?: number; min?: number; sec?: number }) {
        if (t !== undefined) {
            return Math.floor(Date.UTC(t.year, t.month - 1, t.day, t.hour ?? 12, t.min ?? 0, t.sec ?? 0) / 1000);
        }
        return Math.floor(Date.now() / 1000 + scheduler.wallOffset());
    },
    clock() {
        return scheduler.now();
    },
    difftime(a: number, b = 0) {
        return a - b;
    },
    date(format = "%c", time?: number) {
        const utc = format.startsWith("!");
        if (utc) format = format.slice(1);
        const d = new Date((time ?? os.time()) * 1000);
        const get = utc
            ? {
                  year: d.getUTCFullYear(),
                  month: d.getUTCMonth() + 1,
                  day: d.getUTCDate(),
                  hour: d.getUTCHours(),
                  min: d.getUTCMinutes(),
                  sec: d.getUTCSeconds(),
                  wday: d.getUTCDay() + 1,
              }
            : {
                  year: d.getFullYear(),
                  month: d.getMonth() + 1,
                  day: d.getDate(),
                  hour: d.getHours(),
                  min: d.getMinutes(),
                  sec: d.getSeconds(),
                  wday: d.getDay() + 1,
              };
        if (format === "*t") {
            const start = utc ? Date.UTC(get.year, 0, 1) : new Date(get.year, 0, 1).getTime();
            return { ...get, yday: Math.floor((d.getTime() - start) / 86400000) + 1, isdst: false };
        }
        const pad = (n: number) => String(n).padStart(2, "0");
        return format.replace(/%(.)/g, (_m, c: string) => {
            switch (c) {
                case "Y":
                    return String(get.year);
                case "y":
                    return pad(get.year % 100);
                case "m":
                    return pad(get.month);
                case "d":
                    return pad(get.day);
                case "H":
                    return pad(get.hour);
                case "M":
                    return pad(get.min);
                case "S":
                    return pad(get.sec);
                case "p":
                    return get.hour < 12 ? "AM" : "PM";
                case "c":
                    return d.toString();
                case "x":
                    return `${pad(get.month)}/${pad(get.day)}/${pad(get.year % 100)}`;
                case "X":
                    return `${pad(get.hour)}:${pad(get.min)}:${pad(get.sec)}`;
                case "%":
                    return "%";
            }
            return c;
        });
    },
};

// Globals

const _G: Record<string, unknown> = {};
const shared: Record<string, unknown> = {};

function typeIs(value: unknown, type: string) {
    const t = luaTypeOf(value);
    if (t === type) return true;
    if (type === "vector" && t === "Vector3") return true;
    return false;
}

function classIs(instance: Any, className: string) {
    return instance?.ClassName === className;
}

export const rt = {
    m: macros,
    mo: optionalMacros,
    mod: luaMod,
    eq: luaEq,
    rawget,
    rawset,
    tostr: luaTostring,
    bit32,
    caught,
    newArray,
    newInstance: (className: string) => createInstance(className),
    requireModule,
    scriptFor: (file: string) => scriptFor(file).proxy,
    importValue,
    dynamicImport: (thunk: () => unknown) => RbxPromise.try(thunk),
    missingModule,
    waitAsync,
    legacyWaitAsync,
    signalWaitAsync,
    yieldThread,
    promiseAwaitAsync,
    Promise: RbxPromise,
    flamework: flameworkRegistry,
};

const globals: Record<string, unknown> = {
    __rt: rt,
    print,
    warn,
    error: luaError,
    tostring: luaTostring,
    tonumber: luaTonumber,
    typeOf: luaTypeOf,
    typeIs,
    classIs,
    type: luaRawType,
    pairs,
    ipairs,
    next,
    select,
    unpack,
    pcall,
    xpcall,
    assert,
    setmetatable,
    getmetatable,
    rawget,
    rawset,
    rawequal,
    rawlen,
    newproxy,
    gcinfo,
    collectgarbage,
    string,
    math,
    table,
    bit32,
    utf8,
    coroutine,
    debug,
    os,
    task,
    tick: () => Date.now() / 1000 + scheduler.wallOffset(),
    time: () => scheduler.now(),
    elapsedTime: () => scheduler.now(),
    wait: legacyWait,
    delay: legacyDelay,
    spawn: legacySpawn,
    game: dataModel.proxy,
    workspace: getService("Workspace"),
    Enum,
    Instance: InstanceConstructor,
    shared,
    _G,
    $range,
    $tuple,
    identity,
    version: () => "0.0.0.0",
    settings: () => undefined,
    UserSettings: getUserSettings,
    plugin: undefined,
    ...datatypeGlobals,
};

let installed = false;

/** Installs globals and builds the DataModel from the given Rojo project. */
export function installRuntime(options: { projectRoot: string; projectFile: string }) {
    if (installed) return;
    installed = true;
    for (const [key, value] of Object.entries(globals)) {
        Object.defineProperty(globalThis, key, { value, writable: true, configurable: true, enumerable: false });
    }
    buildDataModel(path.join(options.projectRoot, options.projectFile), {
        projectRoot: options.projectRoot,
        mapPath: (p) => {
            if (p === "include" || p.startsWith("node_modules")) return undefined;
            if (p === "out") return "src";
            if (p.startsWith("out/")) {
                const rel = p.slice(4).replace(/\.luau?$/, "");
                const base = path.join("src", rel);
                for (const ext of [".tsx", ".ts"]) {
                    if (Bun.file(path.join(options.projectRoot, base + ext)).size > 0) return base + ext;
                }
                return base;
            }
            return p;
        },
    });
    // Instances created while building the tree were attached directly; announce the loaded ones
    // so tag tracking (CollectionService) sees them.
    for (const d of dataModel.loadedDescendants()) for (const hook of treeHooks.entered) hook(d);
}

export { threadErrors } from "./lua";
export { getService, scheduler };
