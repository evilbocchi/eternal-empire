import { flameworkRegistry } from "../runtime";
import { LuaError, warn } from "../runtime/lua";

type Ctor = (new (...args: never[]) => object) & Record<string, unknown>;

const metadata = new WeakMap<object, Map<string, unknown>>();
const dependencyThunks = new WeakMap<object, () => unknown[]>();

const LIFECYCLE_METHODS: Record<string, string> = {
    OnStart: "onStart",
    OnInit: "onInit",
    OnTick: "onTick",
    OnPhysics: "onPhysics",
    OnRender: "onRender",
};

function getOwn(obj: object, key: string) {
    return metadata.get(obj)?.get(key);
}

export const Reflect = {
    idToObj: new Map<string, object>(),
    objToId: new Map<object, string>(),
    decorators: new Map<string, object[]>(),

    defineMetadata(obj: object, key: string, value: unknown) {
        let m = metadata.get(obj);
        if (!m) {
            m = new Map();
            metadata.set(obj, m);
        }
        m.set(key, value);
    },
    getOwnMetadata(obj: object, key: string) {
        if (key === "flamework:parameters") return resolveParameterIds(obj);
        return getOwn(obj, key);
    },
    hasOwnMetadata(obj: object, key: string) {
        return metadata.get(obj)?.has(key) ?? false;
    },
    getMetadata<T>(obj: object, key: string): T | undefined {
        if (key === "flamework:parameters") return resolveParameterIds(obj) as T;
        // Instances inherit metadata from their constructor (like Flamework's metatable lookup).
        let current: object | null = obj;
        while (current !== null && current !== undefined) {
            const v = getOwn(current, key);
            if (v !== undefined) return v as T;
            if (typeof current === "function") {
                current = Object.getPrototypeOf(current);
                if (current === Function.prototype) break;
            } else {
                const ctor: object | undefined = (current as { constructor?: object }).constructor;
                if (ctor && ctor !== Object && metadata.has(ctor)) {
                    const v2 = Reflect.getMetadata<T>(ctor, key);
                    if (v2 !== undefined) return v2;
                }
                current = Object.getPrototypeOf(current);
            }
        }
        return undefined;
    },
    hasMetadata(obj: object, key: string) {
        return Reflect.getMetadata(obj, key) !== undefined;
    },
    getMetadatas<T>(obj: object, key: string): T[] {
        const v = Reflect.getMetadata<T>(obj, key);
        return v === undefined ? [] : [v];
    },
    getMetadataKeys(obj: object) {
        return [...(metadata.get(obj)?.keys() ?? [])];
    },
    getOwnMetadataKeys(obj: object) {
        return [...(metadata.get(obj)?.keys() ?? [])];
    },
    deleteMetadata(obj: object, key: string) {
        metadata.get(obj)?.delete(key);
    },
};

function resolveParameterIds(obj: object): string[] | undefined {
    const thunk = dependencyThunks.get(obj);
    if (!thunk) return undefined;
    return thunk()
        .map((dep) => (dep !== undefined ? Reflect.objToId.get(dep as object) : undefined))
        .filter((id): id is string => id !== undefined);
}

flameworkRegistry.registerClass = (ctor: unknown, id: string, implementsNames: string[], deps: () => unknown[]) => {
    const c = ctor as Ctor;
    Reflect.defineMetadata(c, "identifier", id);
    Reflect.defineMetadata(c, "flamework:implements", implementsNames);
    Reflect.idToObj.set(id, c);
    Reflect.objToId.set(c, id);
    dependencyThunks.set(c, deps);
};

// Decorators

interface ServiceConfig {
    loadOrder?: number;
}

function singletonDecorator(kind: string) {
    return (config?: ServiceConfig) => (ctor: Ctor) => {
        Reflect.defineMetadata(ctor, "flamework:singleton", true);
        Reflect.defineMetadata(ctor, "flamework:decorators", [`$:flamework@${kind}`]);
        if (config?.loadOrder !== undefined) Reflect.defineMetadata(ctor, "flamework:loadOrder", config.loadOrder);
        Reflect.defineMetadata(ctor, `$:flamework@${kind}`, { arguments: [config] });
        return ctor;
    };
}

export const Service = singletonDecorator("Service");
export const Controller = singletonDecorator("Controller");
export const Singleton = singletonDecorator("Singleton");
export function Optional() {
    return (ctor: Ctor) => {
        Reflect.defineMetadata(ctor, "flamework:optional", true);
    };
}

// Modding

const singletons = new Map<object, object>();
const resolving = new Set<object>();
const listeners = new Set<object>();
const listenerAdded = new Map<string, Set<(obj: object) => void>>();
const listenerRemoved = new Map<string, Set<(obj: object) => void>>();

function implementsInterface(obj: object, name: string): boolean {
    const names = Reflect.getMetadata<string[]>(obj, "flamework:implements");
    if (names?.includes(name)) return true;
    const method = LIFECYCLE_METHODS[name];
    if (method && names === undefined) return typeof (obj as Record<string, unknown>)[method] === "function";
    return false;
}

function interfaceNames(obj: object) {
    return Reflect.getMetadata<string[]>(obj, "flamework:implements") ?? [];
}

function fireListenerAdded(obj: object) {
    for (const name of interfaceNames(obj)) {
        for (const cb of listenerAdded.get(name) ?? []) cb(obj);
    }
}

export const Modding = {
    resolveSingleton<T extends object>(ctor: new (...args: never[]) => T): T {
        const existing = singletons.get(ctor);
        if (existing) return existing as T;
        if (resolving.has(ctor)) {
            const id = Reflect.objToId.get(ctor) ?? (ctor as { name?: string }).name;
            throw new LuaError(`Circular dependency detected while resolving ${id}`);
        }
        resolving.add(ctor);
        try {
            const thunk = dependencyThunks.get(ctor);
            const deps = (thunk ? thunk() : []).map((dep) => {
                if (typeof dep === "function" && Reflect.objToId.has(dep)) {
                    return Modding.resolveSingleton(dep as new () => object);
                }
                return undefined;
            });
            const instance = new (ctor as unknown as new (...args: unknown[]) => T)(...deps);
            singletons.set(ctor, instance);
            Modding.addListener(instance);
            return instance;
        } finally {
            resolving.delete(ctor);
        }
    },
    getSingletons() {
        return singletons;
    },
    addListener(obj: object) {
        if (listeners.has(obj)) return;
        listeners.add(obj);
        fireListenerAdded(obj);
    },
    removeListener(obj: object) {
        if (!listeners.delete(obj)) return;
        for (const name of interfaceNames(obj)) {
            for (const cb of listenerRemoved.get(name) ?? []) cb(obj);
        }
    },
    onListenerAdded(callback: (obj: object) => void, interfaceName?: string) {
        if (interfaceName === undefined) throw new LuaError("Modding.onListenerAdded requires a type argument");
        let set = listenerAdded.get(interfaceName);
        if (!set) {
            set = new Set();
            listenerAdded.set(interfaceName, set);
        }
        set.add(callback);
        for (const obj of listeners) if (implementsInterface(obj, interfaceName)) callback(obj);
        return () => set!.delete(callback);
    },
    onListenerRemoved(callback: (obj: object) => void, interfaceName?: string) {
        if (interfaceName === undefined) throw new LuaError("Modding.onListenerRemoved requires a type argument");
        let set = listenerRemoved.get(interfaceName);
        if (!set) {
            set = new Set();
            listenerRemoved.set(interfaceName, set);
        }
        set.add(callback);
        return () => set!.delete(callback);
    },
    getDecorator() {
        return undefined;
    },
    getDecorators() {
        return [];
    },
    createDecorator() {
        return () => () => undefined;
    },
    createMetaDecorator() {
        return () => () => undefined;
    },
};

export function Dependency<T extends object>(ctor?: new (...args: never[]) => T): T {
    if (ctor === undefined)
        throw new LuaError("Dependency<T>() macro is not supported in the Bun runtime; pass the class");
    return Modding.resolveSingleton(ctor);
}

// Flamework

let ignited = false;

export const Flamework = {
    implements(obj: object, interfaceName?: string) {
        if (interfaceName === undefined) return false;
        return implementsInterface(obj, interfaceName);
    },
    addPaths(..._paths: string[]) {},
    ignite() {
        if (ignited) throw new LuaError("Flamework.ignite() should only be called once");
        ignited = true;
        for (const [, ctor] of Reflect.idToObj) {
            if (typeof ctor !== "function") continue;
            if (Reflect.getMetadata(ctor, "flamework:optional")) continue;
            if (!Reflect.getMetadata(ctor, "flamework:singleton")) continue;
            Modding.resolveSingleton(ctor as new () => object);
        }
        const deps = [...singletons.entries()].sort(
            ([a], [b]) =>
                (Reflect.getMetadata<number>(a, "flamework:loadOrder") ?? 1) -
                (Reflect.getMetadata<number>(b, "flamework:loadOrder") ?? 1),
        );
        for (const [, dep] of deps) {
            if (Flamework.implements(dep, "OnInit")) (dep as { onInit(): void }).onInit();
        }
        for (const [, dep] of deps) {
            if (Flamework.implements(dep, "OnStart")) {
                try {
                    const r = (dep as { onStart(): unknown }).onStart();
                    if (r instanceof Promise) r.catch((e) => warn(String(e)));
                } catch (err) {
                    warn(String(err));
                }
            }
        }
    },
    isInitialized: () => ignited,
    id: (obj: object) => Reflect.objToId.get(obj),
    createGuard: () => () => true,
};

export function isConstructor(obj: unknown) {
    return typeof obj === "function" && /^class[\s{]/.test(Function.prototype.toString.call(obj));
}

// Interfaces (types only at compile time) exported as undefined values for completeness.
export const OnStart = undefined;
export const OnInit = undefined;
export const OnTick = undefined;
export const OnPhysics = undefined;
export const OnRender = undefined;
