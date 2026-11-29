import membersData from "../data/members.json";
import reflectionData from "../data/reflection.json";
import {
    BrickColor,
    CFrame,
    Color3,
    ColorSequence,
    ColorSequenceKeypoint,
    Faces,
    Font,
    NumberRange,
    NumberSequence,
    NumberSequenceKeypoint,
    PhysicalProperties,
    Rect,
    UDim,
    UDim2,
    Vector2,
    Vector3,
} from "./datatypes";
import { Enum, EnumItem, getEnumItem } from "./enum";
import { LuaError, RBX_TYPE, luaEq, luaTypeOf, rbxOutput } from "./lua";
import { RBXScriptSignal } from "./signal";

interface ClassInfo {
    superclass?: string;
    tags?: string[];
    properties: Record<string, { type: string; scriptability: string; tags?: string[] }>;
    defaults: Record<string, unknown>;
}

const reflection = reflectionData as unknown as {
    classes: Record<string, ClassInfo>;
};
const members = membersData as Record<string, { events: string[]; methods: string[]; callbacks: string[] }>;

export const IMPL = Symbol.for("rbx.instanceImpl");
const INSPECT = Symbol.for("nodejs.util.inspect.custom");

export type Instance = {
    readonly ClassName: string;
    Name: string;
    Parent: Instance | undefined;
} & Record<
    string,
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    any
>;

// Class metadata

const chainCache = new Map<string, string[]>();
export function classChain(className: string): string[] {
    let chain = chainCache.get(className);
    if (chain) return chain;
    chain = [];
    let current: string | undefined = className;
    while (current !== undefined) {
        chain.push(current);
        const info: ClassInfo | undefined = reflection.classes[current];
        if (info === undefined) break;
        current = info.superclass;
    }
    chainCache.set(className, chain);
    return chain;
}

export function classExists(className: string) {
    return reflection.classes[className] !== undefined;
}

export function classIsA(className: string, base: string) {
    return classChain(className).includes(base);
}

const propertyCache = new Map<string, Map<string, string>>();
/** Map of property name -> datatype for a class including inherited properties. */
export function classProperties(className: string): Map<string, string> {
    let props = propertyCache.get(className);
    if (props) return props;
    props = new Map();
    for (const cls of classChain(className).slice().reverse()) {
        const info = reflection.classes[cls];
        if (!info) continue;
        for (const [name, p] of Object.entries(info.properties)) {
            if (p.scriptability === "None") continue;
            props.set(name, p.type);
        }
    }
    propertyCache.set(className, props);
    return props;
}

const memberCache = new Map<string, { events: Set<string>; methods: Set<string>; callbacks: Set<string> }>();
function classMembers(className: string) {
    let m = memberCache.get(className);
    if (m) return m;
    m = {
        events: new Set(["Changed"]),
        methods: new Set(),
        callbacks: new Set(),
    };
    for (const cls of classChain(className)) {
        const info = members[cls];
        if (!info) continue;
        for (const e of info.events) m.events.add(e);
        for (const e of info.methods) m.methods.add(e);
        for (const e of info.callbacks) m.callbacks.add(e);
    }
    memberCache.set(className, m);
    return m;
}

/** Decodes a value from the reflection JSON / Rojo JSON encodings. */
export function decodeEncoded(value: unknown): unknown {
    if (typeof value !== "object" || value === null) return value;
    const v = value as {
        T: string;
        V?: unknown;
        E?: string;
        N?: string;
        F?: string;
        W?: string;
        S?: string;
    };
    switch (v.T) {
        case "nan":
            return NaN;
        case "inf":
            return Infinity;
        case "-inf":
            return -Infinity;
        case "EnumItem":
            return getEnumItem(v.E!, v.N!);
        case "Vector3":
            return new Vector3(...(v.V as number[]));
        case "Vector2":
            return new Vector2(...(v.V as number[]));
        case "CFrame":
            return new CFrame(...(v.V as number[]));
        case "Color3":
            return new Color3(...(v.V as number[]));
        case "BrickColor":
            return new BrickColor(v.V as number);
        case "UDim":
            return new UDim(...(v.V as number[]));
        case "UDim2":
            return new UDim2(...(v.V as number[]));
        case "NumberRange":
            return new NumberRange(...(v.V as [number, number]));
        case "Rect":
            return new Rect(...(v.V as number[]));
        case "NumberSequence":
            return new NumberSequence((v.V as number[][]).map(([t, val, e]) => new NumberSequenceKeypoint(t, val, e)));
        case "ColorSequence":
            return new ColorSequence(
                (v.V as number[][]).map(([t, r, g, b]) => new ColorSequenceKeypoint(t, new Color3(r, g, b))),
            );
        case "PhysicalProperties":
            return new PhysicalProperties(...(v.V as number[]));
        case "Font":
            return new Font(v.F!, getEnumItem("FontWeight", v.W!), getEnumItem("FontStyle", v.S!));
        case "Faces":
            return new Faces();
    }
    return undefined;
}

const defaultCache = new Map<string, Map<string, unknown>>();
const DEFAULT_OVERRIDES: Record<string, Record<string, unknown>> = {
    Part: { Size: new Vector3(4, 1, 2) },
    WedgePart: { Size: new Vector3(4, 1, 2) },
    CornerWedgePart: { Size: new Vector3(4, 1, 2) },
    TrussPart: { Size: new Vector3(2, 2, 2) },
    MeshPart: { Size: new Vector3(4, 1, 2) },
    SpawnLocation: { Size: new Vector3(12, 1, 12) },
};
function classDefaults(className: string): Map<string, unknown> {
    let d = defaultCache.get(className);
    if (d) return d;
    d = new Map();
    const info = reflection.classes[className];
    if (info) {
        for (const [name, encoded] of Object.entries(info.defaults)) d.set(name, decodeEncoded(encoded));
    }
    const overrides = DEFAULT_OVERRIDES[className];
    if (overrides) for (const [k, v] of Object.entries(overrides)) d.set(k, v);
    defaultCache.set(className, d);
    return d;
}

/** Best-effort default for a property type when the class has no recorded default. */
function typeDefault(type: string): unknown {
    switch (type) {
        case "Bool":
            return false;
        case "Float32":
        case "Float64":
        case "Int32":
        case "Int64":
            return 0;
        case "String":
        case "Content":
        case "ContentId":
            return "";
        case "Vector3":
            return Vector3.zero;
        case "Vector2":
            return Vector2.zero;
        case "CFrame":
            return CFrame.identity;
        case "Color3":
            return new Color3(1, 1, 1);
        case "UDim2":
            return new UDim2();
        case "UDim":
            return new UDim();
    }
    if (type.startsWith("Enum.")) return Enum[type.slice(5)]?.GetEnumItems()[0];
    return undefined;
}

// Behaviours

export interface ClassBehavior {
    get?: Record<string, (self: InstanceImpl) => unknown>;
    set?: Record<string, (self: InstanceImpl, value: unknown) => void>;
    methods?: Record<string, (self: InstanceImpl, ...args: never[]) => unknown>;
    /** Extra properties which are not in the reflection database (or need defaults). */
    props?: Record<string, () => unknown>;
    init?: (self: InstanceImpl) => void;
}

const behaviors = new Map<string, ClassBehavior>();

export function defineBehavior(className: string, behavior: ClassBehavior) {
    resolvedCache.clear();
    const existing = behaviors.get(className);
    if (!existing) {
        behaviors.set(className, behavior);
        return;
    }
    existing.get = { ...existing.get, ...behavior.get };
    existing.set = { ...existing.set, ...behavior.set };
    existing.methods = { ...existing.methods, ...behavior.methods };
    existing.props = { ...existing.props, ...behavior.props };
    if (behavior.init) {
        const prev = existing.init;
        existing.init = prev
            ? (self) => {
                  prev(self);
                  behavior.init!(self);
              }
            : behavior.init;
    }
}

interface ResolvedBehavior {
    get: Map<string, (self: InstanceImpl) => unknown>;
    set: Map<string, (self: InstanceImpl, value: unknown) => void>;
    methods: Map<string, (self: InstanceImpl, ...args: never[]) => unknown>;
    props: Map<string, () => unknown>;
    inits: ((self: InstanceImpl) => void)[];
}
const resolvedCache = new Map<string, ResolvedBehavior>();
function resolveBehavior(className: string): ResolvedBehavior {
    let r = resolvedCache.get(className);
    if (r) return r;
    r = {
        get: new Map(),
        set: new Map(),
        methods: new Map(),
        props: new Map(),
        inits: [],
    };
    for (const cls of classChain(className).slice().reverse()) {
        const b = behaviors.get(cls);
        if (!b) continue;
        for (const [k, v] of Object.entries(b.get ?? {})) r.get.set(k, v);
        for (const [k, v] of Object.entries(b.set ?? {})) r.set.set(k, v);
        for (const [k, v] of Object.entries(b.methods ?? {})) r.methods.set(k, v);
        for (const [k, v] of Object.entries(b.props ?? {})) r.props.set(k, v);
        if (b.init) r.inits.push(b.init);
    }
    resolvedCache.set(className, r);
    return r;
}

// Tree hooks (used by CollectionService etc.)

export const treeHooks = {
    /** Called for every instance entering the DataModel (descendants of `game`). */
    entered: [] as ((impl: InstanceImpl) => void)[],
    left: [] as ((impl: InstanceImpl) => void)[],
    tagAdded: [] as ((impl: InstanceImpl, tag: string) => void)[],
    tagRemoved: [] as ((impl: InstanceImpl, tag: string) => void)[],
};

let dataModelImpl: InstanceImpl | undefined;
export function setDataModel(impl: InstanceImpl) {
    dataModelImpl = impl;
}
export function getDataModel() {
    return dataModelImpl;
}

// InstanceImpl

let debugIdCounter = 0;

export class InstanceImpl {
    readonly proxy: Instance;
    name: string;
    parent: InstanceImpl | undefined;
    private _children: InstanceImpl[] = [];
    readonly props = new Map<string, unknown>();
    readonly attributes = new Map<string, unknown>();
    readonly tags = new Set<string>();
    signals?: Map<string, RBXScriptSignal>;
    propSignals?: Map<string, RBXScriptSignal>;
    attrSignals?: Map<string, RBXScriptSignal>;
    overrides?: Map<string | symbol, unknown>;
    boundMethods?: Map<string, unknown>;
    destroyed = false;
    parentLocked = false;
    /** Lazily populates children/properties (used for large model files). */
    loader?: (impl: InstanceImpl) => void;
    /** For ModuleScripts backed by a source file. */
    modulePath?: string;
    readonly debugId = ++debugIdCounter;
    readonly propertyTypes: Map<string, string>;

    constructor(
        readonly ClassName: string,
        options?: { loader?: (impl: InstanceImpl) => void; name?: string },
    ) {
        this.name = options?.name ?? ClassName;
        this.loader = options?.loader;
        this.propertyTypes = classProperties(ClassName);
        const target = Object.create(null) as Record<symbol, unknown>;
        target[IMPL] = this;
        this.proxy = new Proxy(target, proxyHandler) as unknown as Instance;
        for (const init of this.behavior.inits) init(this);
    }

    get behavior(): ResolvedBehavior {
        return resolveBehavior(this.ClassName);
    }

    ensureLoaded() {
        const loader = this.loader;
        if (loader) {
            this.loader = undefined;
            loader(this);
            if (this.isInGame()) {
                for (const d of this.loadedDescendants()) for (const hook of treeHooks.entered) hook(d);
            }
        }
    }

    /** Descendants that are already materialised (does not trigger lazy loaders). */
    *loadedDescendants(): Generator<InstanceImpl> {
        for (const child of this._children) {
            yield child;
            yield* child.loadedDescendants();
        }
    }

    get children(): InstanceImpl[] {
        if (this.loader) this.ensureLoaded();
        return this._children;
    }

    isA(className: string) {
        return classIsA(this.ClassName, className);
    }

    isInGame(): boolean {
        let current: InstanceImpl | undefined = this;
        while (current !== undefined) {
            if (current === dataModelImpl) return true;
            current = current.parent;
        }
        return false;
    }

    signal(name: string): RBXScriptSignal {
        this.signals ??= new Map();
        let s = this.signals.get(name);
        if (!s) {
            s = new RBXScriptSignal(name);
            this.signals.set(name, s);
        }
        return s;
    }

    fire(name: string, ...args: unknown[]) {
        const s = this.signals?.get(name);
        if (s) s._fire(...args);
    }

    propertySignal(prop: string) {
        this.propSignals ??= new Map();
        let s = this.propSignals.get(prop);
        if (!s) {
            s = new RBXScriptSignal(`${prop}Changed`);
            this.propSignals.set(prop, s);
        }
        return s;
    }

    changed(prop: string) {
        if (this.isA("ValueBase") && prop === "Value") this.fire("Changed", this.getProp("Value"));
        else this.fire("Changed", prop);
        const s = this.propSignals?.get(prop);
        if (s) s._fire();
    }

    getProp(name: string): unknown {
        if (this.loader) this.ensureLoaded();
        if (this.props.has(name)) return this.props.get(name);
        if (this.attributes.has("Rojo_Target_" + name)) {
            const target = resolveRojoRef(this, this.attributes.get("Rojo_Target_" + name));
            if (target !== undefined) {
                this.props.set(name, target.proxy);
                return target.proxy;
            }
        }
        const def = classDefaults(this.ClassName);
        if (def.has(name)) return def.get(name);
        const extra = this.behavior.props.get(name);
        if (extra) {
            const v = extra();
            this.props.set(name, v);
            return v;
        }
        const type = this.propertyTypes.get(name);
        if (type !== undefined) return typeDefault(type);
        return undefined;
    }

    /** Raw set with change notification. */
    setProp(name: string, value: unknown, notify = true) {
        if (this.loader) this.ensureLoaded();
        const old = this.getProp(name);
        this.props.set(name, value);
        if (notify && !luaEq(old, value)) this.changed(name);
    }

    hasProperty(name: string) {
        return this.propertyTypes.has(name) || this.behavior.props.has(name) || this.behavior.get.has(name);
    }

    findChild(name: string): InstanceImpl | undefined {
        for (const child of this.children) if (child.name === name) return child;
        return undefined;
    }

    *descendants(): Generator<InstanceImpl> {
        for (const child of this.children) {
            yield child;
            yield* child.descendants();
        }
    }

    fullName(): string {
        const parts: string[] = [];
        let current: InstanceImpl | undefined = this;
        while (current !== undefined && current !== dataModelImpl) {
            parts.unshift(current.name);
            current = current.parent;
        }
        return parts.join(".");
    }

    setParent(newParent: InstanceImpl | undefined) {
        if (newParent === this.parent) return;
        if (this.parentLocked) {
            throw new LuaError(
                `The Parent property of ${this.name} is locked, current parent: ${this.parent?.name ?? "NULL"}, new parent ${newParent?.name ?? "NULL"}`,
            );
        }
        if (newParent !== undefined) {
            let p: InstanceImpl | undefined = newParent;
            while (p !== undefined) {
                if (p === this)
                    throw new LuaError(
                        `Attempt to set parent of ${this.fullName()} to ${newParent.fullName()} would result in circular reference`,
                    );
                p = p.parent;
            }
        }
        const oldParent = this.parent;
        const wasInGame = this.isInGame();
        if (oldParent !== undefined) {
            // DescendantRemoving fires on all ancestors before removal.
            let anc: InstanceImpl | undefined = oldParent;
            while (anc !== undefined) {
                if (anc.signals?.has("DescendantRemoving")) {
                    anc.fire("DescendantRemoving", this.proxy);
                    for (const d of this.descendants()) anc.fire("DescendantRemoving", d.proxy);
                }
                anc = anc.parent;
            }
            const siblings = oldParent.children;
            const idx = siblings.indexOf(this);
            if (idx !== -1) siblings.splice(idx, 1);
        }
        this.parent = newParent;
        if (newParent !== undefined) newParent.children.push(this);
        const nowInGame = this.isInGame();

        if (wasInGame && !nowInGame) {
            for (const hook of treeHooks.left) {
                hook(this);
                for (const d of this.descendants()) hook(d);
            }
        }
        if (oldParent !== undefined) oldParent.fire("ChildRemoved", this.proxy);
        this.changed("Parent");
        if (this.signals?.has("AncestryChanged")) this.fire("AncestryChanged", this.proxy, newParent?.proxy);
        // Lazy model descendants have never been accessed and cannot have ancestry listeners.
        for (const d of this.loadedDescendants()) {
            if (d.signals?.has("AncestryChanged")) d.fire("AncestryChanged", this.proxy, newParent?.proxy);
        }
        if (newParent !== undefined) {
            newParent.fire("ChildAdded", this.proxy);
            let anc: InstanceImpl | undefined = newParent;
            while (anc !== undefined) {
                if (anc.signals?.has("DescendantAdded")) {
                    anc.fire("DescendantAdded", this.proxy);
                    for (const d of this.descendants()) anc.fire("DescendantAdded", d.proxy);
                }
                anc = anc.parent;
            }
        }
        if (!wasInGame && nowInGame) {
            for (const hook of treeHooks.entered) {
                hook(this);
                for (const d of this.descendants()) hook(d);
            }
        }
    }

    destroy() {
        if (this.destroyed) return;
        this.fire("Destroying");
        this.setParent(undefined);
        this.destroyed = true;
        this.parentLocked = true;
        for (const child of [...this.children]) child.destroy();
        if (this.signals) for (const s of this.signals.values()) s._disconnectAll();
        if (this.propSignals) for (const s of this.propSignals.values()) s._disconnectAll();
        if (this.attrSignals) for (const s of this.attrSignals.values()) s._disconnectAll();
    }

    clone(mapping?: Map<InstanceImpl, InstanceImpl>): InstanceImpl | undefined {
        if (this.getProp("Archivable") === false) return undefined;
        this.ensureLoaded();
        const root = mapping === undefined;
        mapping ??= new Map();
        const copy = new InstanceImpl(this.ClassName);
        mapping.set(this, copy);
        copy.name = this.name;
        copy.modulePath = this.modulePath;
        for (const [k, v] of this.props) copy.props.set(k, v);
        for (const [k, v] of this.attributes) copy.attributes.set(k, v);
        for (const t of this.tags) copy.tags.add(t);
        for (const child of this.children) {
            const c = child.clone(mapping);
            if (c !== undefined) {
                c.parent = copy;
                copy._children.push(c);
            }
        }
        if (root) {
            // Remap references pointing inside the cloned subtree.
            for (const [orig, cloned] of mapping) {
                for (const [k, v] of orig.props) {
                    const impl = implOf(v);
                    if (impl !== undefined) {
                        const target = mapping.get(impl);
                        if (target !== undefined) cloned.props.set(k, target.proxy);
                    }
                }
            }
        }
        return copy;
    }

    toString() {
        return this.name;
    }
}

/**
 * Resolves Rojo's `Rojo_Target_<Property>` reference attributes, which point at the instance carrying a matching
 * `Rojo_Id` attribute (usually a descendant, possibly defined in another file of the same model).
 */
function resolveRojoRef(self: InstanceImpl, id: unknown): InstanceImpl | undefined {
    if (typeof id !== "string") return undefined;
    for (const d of self.descendants()) if (d.attributes.get("Rojo_Id") === id) return d;
    let root: InstanceImpl = self;
    while (root.parent !== undefined) root = root.parent;
    for (const d of root.loadedDescendants()) if (d.attributes.get("Rojo_Id") === id) return d;
    return undefined;
}

export function implOf(value: unknown): InstanceImpl | undefined {
    if (typeof value === "object" && value !== null) {
        const impl = (value as Record<symbol, unknown>)[IMPL];
        if (impl instanceof InstanceImpl) return impl;
    }
    return undefined;
}

export function isInstance(value: unknown): value is Instance {
    return implOf(value) !== undefined;
}

function expectImpl(value: unknown, what = "Instance"): InstanceImpl {
    const impl = implOf(value);
    if (impl === undefined) throw new LuaError(`${what} expected, got ${luaTypeOf(value)}`);
    return impl;
}

// Proxy handler

const JS_PROBES = new Set(["then", "toJSON", "asymmetricMatch", "$$typeof", "nodeType", "constructor", "length"]);

function invalidMember(impl: InstanceImpl, key: string): never {
    throw new LuaError(`${key} is not a valid member of ${impl.ClassName} "${impl.fullName()}"`);
}

function getMember(impl: InstanceImpl, key: string): unknown {
    if (impl.overrides?.has(key)) return impl.overrides.get(key);

    const getter = impl.behavior.get.get(key);
    if (getter) return getter(impl);

    const method = impl.behavior.methods.get(key);
    if (method) {
        impl.boundMethods ??= new Map();
        let bound = impl.boundMethods.get(key);
        if (!bound) {
            bound = (...args: never[]) => method(impl, ...args);
            impl.boundMethods.set(key, bound);
        }
        return bound;
    }

    const m = classMembers(impl.ClassName);
    if (m.events.has(key)) return impl.signal(key);

    if (impl.hasProperty(key) || impl.props.has(key)) return impl.getProp(key);
    if (m.callbacks.has(key)) return impl.props.get(key);

    const child = impl.findChild(key);
    if (child) return child.proxy;

    if (m.methods.has(key)) {
        return () => {
            throw new LuaError(`${impl.ClassName}:${key}() is not implemented in the Bun Roblox runtime`);
        };
    }
    return invalidMember(impl, key);
}

const proxyHandler: ProxyHandler<Record<symbol, unknown>> = {
    get(target, key) {
        const impl = target[IMPL] as InstanceImpl;
        if (typeof key === "symbol") {
            if (key === IMPL) return impl;
            if (key === RBX_TYPE) return "Instance";
            if (key === INSPECT) return () => `${impl.ClassName}(${JSON.stringify(impl.fullName())})`;
            if (key === Symbol.toPrimitive) return () => impl.name;
            if (impl.overrides?.has(key)) return impl.overrides.get(key);
            return undefined;
        }
        if (key === "toString") return () => impl.name;
        if (/^[a-z_$]/.test(key)) {
            if (impl.overrides?.has(key)) return impl.overrides.get(key);
            if (JS_PROBES.has(key)) return undefined;
            // Deprecated lowercase aliases (e.g. `findFirstChild`, `clone`).
            const upper = key[0].toUpperCase() + key.slice(1);
            if (impl.behavior.methods.has(upper)) return getMember(impl, upper);
            return undefined;
        }
        return getMember(impl, key);
    },
    set(target, key, value) {
        const impl = target[IMPL] as InstanceImpl;
        if (typeof key === "symbol") {
            impl.overrides ??= new Map();
            impl.overrides.set(key, value);
            return true;
        }
        const setter = impl.behavior.set.get(key);
        if (setter) {
            setter(impl, value);
            return true;
        }
        if (impl.hasProperty(key)) {
            const type = impl.propertyTypes.get(key);
            if (type === "Ref" || type === undefined) {
                if (value !== undefined && type === "Ref" && !isInstance(value)) {
                    throw new LuaError(`Unable to assign property ${key}. Instance expected, got ${luaTypeOf(value)}`);
                }
            }
            impl.setProp(key, value);
            return true;
        }
        const m = classMembers(impl.ClassName);
        if (m.callbacks.has(key)) {
            impl.props.set(key, value);
            return true;
        }
        if (typeof value === "function" || /^[a-z_$]/.test(key) || impl.overrides?.has(key)) {
            // Allows jest.spyOn(instance, "Method") and similar monkey patching.
            impl.overrides ??= new Map();
            impl.overrides.set(key, value);
            return true;
        }
        return invalidMember(impl, key);
    },
    has(target, key) {
        const impl = target[IMPL] as InstanceImpl;
        if (typeof key === "symbol") return key === IMPL || key === RBX_TYPE;
        if (impl.overrides?.has(key)) return true;
        if (impl.behavior.get.has(key) || impl.behavior.methods.has(key) || impl.hasProperty(key)) return true;
        const m = classMembers(impl.ClassName);
        if (m.events.has(key) || m.methods.has(key)) return true;
        return impl.findChild(key) !== undefined;
    },
    deleteProperty(target, key) {
        const impl = target[IMPL] as InstanceImpl;
        impl.overrides?.delete(key);
        return true;
    },
    ownKeys() {
        return ["ClassName", "Name"];
    },
    getOwnPropertyDescriptor(target, key) {
        const impl = target[IMPL] as InstanceImpl;
        if (key === "ClassName")
            return {
                value: impl.ClassName,
                enumerable: true,
                configurable: true,
                writable: false,
            };
        if (key === "Name")
            return {
                value: impl.name,
                enumerable: true,
                configurable: true,
                writable: true,
            };
        if (typeof key === "string" && impl.overrides?.has(key)) {
            return {
                value: impl.overrides.get(key),
                enumerable: false,
                configurable: true,
                writable: true,
            };
        }
        if (typeof key === "string" && /^[A-Z]/.test(key)) {
            // Needed so jest.spyOn can see methods as "own" properties.
            try {
                const value = getMember(impl, key);
                return { value, enumerable: false, configurable: true, writable: true };
            } catch {
                return undefined;
            }
        }
        return undefined;
    },
    defineProperty(target, key, descriptor) {
        const impl = target[IMPL] as InstanceImpl;
        impl.overrides ??= new Map();
        impl.overrides.set(key, descriptor.value ?? descriptor.get?.());
        return true;
    },
    getPrototypeOf() {
        return InstanceConstructor.prototype;
    },
};

// Construction

export function createInstanceImpl(className: string, checkCreatable = true): InstanceImpl {
    const info = reflection.classes[className];
    if (info === undefined) throw new LuaError(`Unable to create an Instance of type "${className}"`);
    if (checkCreatable && (info.tags?.includes("NotCreatable") || info.tags?.includes("Service"))) {
        throw new LuaError(`Unable to create an Instance of type "${className}"`);
    }
    return new InstanceImpl(className);
}

export function createInstance(className: string, parent?: Instance): Instance {
    const impl = createInstanceImpl(className);
    if (parent !== undefined) impl.setParent(expectImpl(parent, "Parent"));
    return impl.proxy;
}

/** The global `Instance` (supports both `new Instance("Part")` and `Instance.new("Part")`). */
export const InstanceConstructor = function Instance(this: unknown, className: string, parent?: Instance) {
    return createInstance(className, parent);
} as unknown as {
    new (className: string, parent?: Instance): Instance;
    new: (className: string, parent?: Instance) => Instance;
    fromExisting: (instance: Instance) => Instance;
    prototype: object;
};
InstanceConstructor.new = createInstance;
InstanceConstructor.fromExisting = (instance: Instance) => {
    const impl = expectImpl(instance);
    const copy = new InstanceImpl(impl.ClassName);
    for (const [k, v] of impl.props) copy.props.set(k, v);
    copy.name = impl.name;
    return copy.proxy;
};

// Base Instance behaviour

function toProxy(impl: InstanceImpl | undefined) {
    return impl?.proxy;
}

const ATTRIBUTE_TYPES = new Set([
    "string",
    "boolean",
    "number",
    "UDim",
    "UDim2",
    "BrickColor",
    "Color3",
    "Vector2",
    "Vector3",
    "CFrame",
    "NumberSequence",
    "ColorSequence",
    "NumberRange",
    "Rect",
    "Font",
    "EnumItem",
]);

defineBehavior("Instance", {
    get: {
        Name: (self) => self.name,
        Parent: (self) => toProxy(self.parent),
        ClassName: (self) => self.ClassName,
        className: (self) => self.ClassName,
        Archivable: (self) => self.getProp("Archivable") ?? true,
    },
    set: {
        Name: (self, value) => {
            const v = String(value);
            if (v === self.name) return;
            self.name = v;
            self.changed("Name");
        },
        Parent: (self, value) => {
            if (self.destroyed && value !== undefined) {
                throw new LuaError(
                    `The Parent property of ${self.name} is locked, current parent: NULL, new parent ${implOf(value)?.name}`,
                );
            }
            self.setParent(value === undefined ? undefined : expectImpl(value, "Parent"));
        },
        ClassName: () => {
            throw new LuaError("Unable to assign property ClassName. Property is read only");
        },
    },
    methods: {
        IsA: (self, className: string) => self.isA(className),
        FindFirstChild: (self, name: string, recursive?: boolean) => {
            if (recursive) {
                for (const d of self.descendants()) if (d.name === name) return d.proxy;
                return undefined;
            }
            return toProxy(self.findChild(name));
        },
        FindFirstChildOfClass: (self, className: string) =>
            toProxy(self.children.find((c) => c.ClassName === className)),
        FindFirstChildWhichIsA: (self, className: string, recursive?: boolean) => {
            if (recursive) {
                for (const d of self.descendants()) if (d.isA(className)) return d.proxy;
                return undefined;
            }
            return toProxy(self.children.find((c) => c.isA(className)));
        },
        FindFirstDescendant: (self, name: string) => {
            for (const d of self.descendants()) if (d.name === name) return d.proxy;
            return undefined;
        },
        FindFirstAncestor: (self, name: string) => {
            let p = self.parent;
            while (p !== undefined) {
                if (p.name === name) return p.proxy;
                p = p.parent;
            }
            return undefined;
        },
        FindFirstAncestorOfClass: (self, className: string) => {
            let p = self.parent;
            while (p !== undefined) {
                if (p.ClassName === className) return p.proxy;
                p = p.parent;
            }
            return undefined;
        },
        FindFirstAncestorWhichIsA: (self, className: string) => {
            let p = self.parent;
            while (p !== undefined) {
                if (p.isA(className)) return p.proxy;
                p = p.parent;
            }
            return undefined;
        },
        GetChildren: (self) => self.children.map((c) => c.proxy),
        GetDescendants: (self) => [...self.descendants()].map((d) => d.proxy),
        IsAncestorOf: (self, other: Instance) => {
            let p = implOf(other)?.parent;
            while (p !== undefined) {
                if (p === self) return true;
                p = p.parent;
            }
            return false;
        },
        IsDescendantOf: (self, other: Instance) => {
            const target = implOf(other);
            let p = self.parent;
            while (p !== undefined) {
                if (p === target) return true;
                p = p.parent;
            }
            return false;
        },
        GetFullName: (self) => self.fullName(),
        Clone: (self) => toProxy(self.clone()),
        Destroy: (self) => self.destroy(),
        Remove: (self) => self.setParent(undefined),
        ClearAllChildren: (self) => {
            for (const child of [...self.children]) child.destroy();
        },
        WaitForChild: (self, name: string, timeout?: number) => {
            const child = self.findChild(name);
            if (child) return child.proxy;
            if (timeout === undefined) {
                rbxOutput.warn(
                    `Infinite yield possible on '${self.fullName()}:WaitForChild("${name}")' (child does not exist; the Bun runtime cannot wait for it)`,
                );
            }
            return undefined;
        },
        GetAttribute: (self, name: string) => self.attributes.get(name),
        SetAttribute: (self, name: string, value: unknown) => {
            if (value !== undefined && !ATTRIBUTE_TYPES.has(luaTypeOf(value))) {
                throw new LuaError(`${luaTypeOf(value)} is not a supported attribute type`);
            }
            const old = self.attributes.get(name);
            if (value === undefined) self.attributes.delete(name);
            else self.attributes.set(name, value);
            if (!luaEq(old, value)) {
                self.fire("AttributeChanged", name);
                self.attrSignals?.get(name)?._fire();
            }
        },
        GetAttributes: (self) => new Map(self.attributes),
        GetAttributeChangedSignal: (self, name: string) => {
            self.attrSignals ??= new Map();
            let s = self.attrSignals.get(name);
            if (!s) {
                s = new RBXScriptSignal(`${name}AttributeChanged`);
                self.attrSignals.set(name, s);
            }
            return s;
        },
        GetPropertyChangedSignal: (self, prop: string) => {
            if (!self.hasProperty(prop) && prop !== "Name" && prop !== "Parent") invalidMember(self, prop);
            return self.propertySignal(prop);
        },
        AddTag: (self, tag: string) => {
            if (self.tags.has(tag)) return;
            self.tags.add(tag);
            for (const hook of treeHooks.tagAdded) hook(self, tag);
        },
        RemoveTag: (self, tag: string) => {
            if (!self.tags.has(tag)) return;
            self.tags.delete(tag);
            for (const hook of treeHooks.tagRemoved) hook(self, tag);
        },
        HasTag: (self, tag: string) => self.tags.has(tag),
        GetTags: (self) => [...self.tags],
        GetActor: () => undefined,
        GetDebugId: (self) => String(self.debugId),
        IsPropertyModified: (self, prop: string) => self.props.has(prop),
        ResetPropertyToDefault: (self, prop: string) => {
            self.props.delete(prop);
            self.changed(prop);
        },
        GetStyled: (self, prop: string) => self.getProp(prop),
    },
});

// Geometry helpers

export function partCFrame(impl: InstanceImpl): CFrame {
    return (impl.getProp("CFrame") as CFrame | undefined) ?? CFrame.identity;
}

export function partSize(impl: InstanceImpl): Vector3 {
    return (impl.getProp("Size") as Vector3 | undefined) ?? new Vector3(4, 1, 2);
}

function setPartCFrame(impl: InstanceImpl, cf: CFrame) {
    const old = partCFrame(impl);
    impl.props.set("CFrame", cf);
    if (!luaEq(old, cf)) {
        impl.changed("CFrame");
        if (old.X !== cf.X || old.Y !== cf.Y || old.Z !== cf.Z) impl.changed("Position");
        if (!old.R.every((v, i) => v === cf.R[i])) {
            impl.changed("Orientation");
            impl.changed("Rotation");
        }
    }
}

/** World-space AABB of a part (accounts for rotation). */
export function partAABB(impl: InstanceImpl): [Vector3, Vector3] {
    const cf = partCFrame(impl);
    const s = partSize(impl);
    const r = cf.R;
    const hx = s.X / 2,
        hy = s.Y / 2,
        hz = s.Z / 2;
    const ex = Math.abs(r[0]) * hx + Math.abs(r[1]) * hy + Math.abs(r[2]) * hz;
    const ey = Math.abs(r[3]) * hx + Math.abs(r[4]) * hy + Math.abs(r[5]) * hz;
    const ez = Math.abs(r[6]) * hx + Math.abs(r[7]) * hy + Math.abs(r[8]) * hz;
    return [new Vector3(cf.X - ex, cf.Y - ey, cf.Z - ez), new Vector3(cf.X + ex, cf.Y + ey, cf.Z + ez)];
}

function partCorners(impl: InstanceImpl): Vector3[] {
    const cf = partCFrame(impl);
    const s = partSize(impl).div(2);
    const out: Vector3[] = [];
    for (const x of [-1, 1])
        for (const y of [-1, 1]) for (const z of [-1, 1]) out.push(cf.mul(new Vector3(s.X * x, s.Y * y, s.Z * z)));
    return out;
}

function deg(r: number) {
    return (r * 180) / Math.PI;
}
function rad(d: number) {
    return (d * Math.PI) / 180;
}

defineBehavior("PVInstance", {
    methods: {
        GetPivot: (self) => getPivot(self),
        PivotTo: (self, cf: CFrame) => pivotTo(self, cf),
    },
});

export function getPivot(self: InstanceImpl): CFrame {
    if (self.isA("BasePart")) {
        return partCFrame(self).mul((self.getProp("PivotOffset") as CFrame | undefined) ?? CFrame.identity);
    }
    if (self.isA("Model")) {
        const primary = implOf(self.getProp("PrimaryPart"));
        if (primary !== undefined) return getPivot(primary);
        const wp = self.props.get("WorldPivot") as CFrame | undefined;
        if (wp !== undefined) return wp;
        const [cf] = boundingBox(self);
        return cf;
    }
    return CFrame.identity;
}

export function pivotTo(self: InstanceImpl, cf: CFrame) {
    if (self.isA("BasePart")) {
        const offset = (self.getProp("PivotOffset") as CFrame | undefined) ?? CFrame.identity;
        setPartCFrame(self, cf.mul(offset.Inverse()));
        return;
    }
    if (self.isA("Model")) {
        const current = getPivot(self);
        const delta = cf.mul(current.Inverse());
        for (const d of self.descendants()) {
            if (d.isA("BasePart")) setPartCFrame(d, delta.mul(partCFrame(d)));
        }
        if (implOf(self.getProp("PrimaryPart")) === undefined || self.props.has("WorldPivot")) {
            self.props.set("WorldPivot", cf);
        }
    }
}

function boundingBox(self: InstanceImpl, orientation?: CFrame): [CFrame, Vector3] {
    const parts = [...self.descendants()].filter((d) => d.isA("BasePart"));
    if (parts.length === 0) return [(self.props.get("WorldPivot") as CFrame) ?? CFrame.identity, Vector3.zero];
    const primary = implOf(self.getProp("PrimaryPart"));
    const basis =
        orientation ??
        (primary !== undefined
            ? partCFrame(primary).Rotation
            : ((self.props.get("WorldPivot") as CFrame | undefined)?.Rotation ?? CFrame.identity));
    let min = new Vector3(Infinity, Infinity, Infinity);
    let max = new Vector3(-Infinity, -Infinity, -Infinity);
    for (const part of parts) {
        for (const corner of partCorners(part)) {
            const local = basis.PointToObjectSpace(corner) as Vector3;
            min = min.Min(local);
            max = max.Max(local);
        }
    }
    const centerLocal = min.add(max).div(2);
    const center = basis.mul(centerLocal);
    return [CFrame.fromMatrixRaw(center.X, center.Y, center.Z, basis.R), max.sub(min)];
}

defineBehavior("BasePart", {
    get: {
        Position: (self) => partCFrame(self).Position,
        Orientation: (self) => {
            const [rx, ry, rz] = partCFrame(self).ToOrientation();
            return new Vector3(deg(rx), deg(ry), deg(rz));
        },
        Rotation: (self) => {
            const [rx, ry, rz] = partCFrame(self).ToEulerAnglesXYZ();
            return new Vector3(deg(rx), deg(ry), deg(rz));
        },
        BrickColor: (self) => new BrickColor((self.getProp("Color") as Color3) ?? new Color3(0.64, 0.64, 0.65)),
        ExtentsSize: (self) => partSize(self),
        Mass: (self) => {
            const s = partSize(self);
            return s.X * s.Y * s.Z * 0.7;
        },
        AssemblyMass: (self) => {
            const s = partSize(self);
            return s.X * s.Y * s.Z * 0.7;
        },
        AssemblyRootPart: (self) => self.proxy,
    },
    set: {
        CFrame: (self, value) => {
            if (!(value instanceof CFrame)) throw new LuaError(`Unable to assign property CFrame. CFrame expected`);
            setPartCFrame(self, value);
        },
        Position: (self, value) => {
            const v = value as Vector3;
            const cf = partCFrame(self);
            setPartCFrame(self, CFrame.fromMatrixRaw(v.X, v.Y, v.Z, cf.R));
        },
        Orientation: (self, value) => {
            const v = value as Vector3;
            const p = partCFrame(self).Position;
            setPartCFrame(self, new CFrame(p).mul(CFrame.fromOrientation(rad(v.X), rad(v.Y), rad(v.Z))));
        },
        Rotation: (self, value) => {
            const v = value as Vector3;
            const p = partCFrame(self).Position;
            setPartCFrame(self, new CFrame(p).mul(CFrame.Angles(rad(v.X), rad(v.Y), rad(v.Z))));
        },
        Size: (self, value) => {
            const v = value as Vector3;
            self.setProp("Size", new Vector3(Math.max(v.X, 0.001), Math.max(v.Y, 0.001), Math.max(v.Z, 0.001)));
        },
        BrickColor: (self, value) => {
            self.setProp("Color", (value as BrickColor).Color);
            self.changed("BrickColor");
        },
    },
    methods: {
        GetTouchingParts: (self) => {
            const workspace = getDataModel()?.findChild("Workspace");
            if (!workspace || !self.isInGame()) return [];
            const [min, max] = partAABB(self);
            const out: Instance[] = [];
            for (const d of workspace.descendants()) {
                if (d === self || !d.isA("BasePart")) continue;
                if (d.getProp("CanTouch") === false) continue;
                const [dmin, dmax] = partAABB(d);
                if (aabbOverlap(min, max, dmin, dmax)) out.push(d.proxy);
            }
            return out;
        },
        GetConnectedParts: (self) => [self.proxy],
        GetJoints: () => [],
        GetRootPart: (self) => self.proxy,
        GetMass: (self) => {
            const s = partSize(self);
            return s.X * s.Y * s.Z * 0.7;
        },
        SetNetworkOwner: () => undefined,
        GetNetworkOwner: () => undefined,
        SetNetworkOwnershipAuto: () => undefined,
        GetNetworkOwnershipAuto: () => true,
        CanSetNetworkOwnership: () => [true, undefined],
        ApplyImpulse: () => undefined,
        ApplyAngularImpulse: () => undefined,
        ApplyImpulseAtPosition: () => undefined,
        BreakJoints: () => undefined,
        MakeJoints: () => undefined,
        Resize: () => false,
        IsGrounded: (self) => self.getProp("Anchored") === true,
        GetVelocityAtPosition: (self) => self.getProp("AssemblyLinearVelocity") ?? Vector3.zero,
        GetRenderCFrame: (self) => partCFrame(self),
        CanCollideWith: () => true,
        GetClosestPointOnSurface: (self, point: Vector3) => {
            const cf = partCFrame(self);
            const s = partSize(self).div(2);
            const local = cf.PointToObjectSpace(point) as Vector3;
            const clamped = new Vector3(
                Math.max(-s.X, Math.min(s.X, local.X)),
                Math.max(-s.Y, Math.min(s.Y, local.Y)),
                Math.max(-s.Z, Math.min(s.Z, local.Z)),
            );
            return cf.mul(clamped);
        },
    },
});

export function aabbOverlap(amin: Vector3, amax: Vector3, bmin: Vector3, bmax: Vector3) {
    return (
        amin.X <= bmax.X &&
        amax.X >= bmin.X &&
        amin.Y <= bmax.Y &&
        amax.Y >= bmin.Y &&
        amin.Z <= bmax.Z &&
        amax.Z >= bmin.Z
    );
}

defineBehavior("Model", {
    get: {
        WorldPivot: (self) => getPivot(self),
    },
    set: {
        WorldPivot: (self, value) => self.setProp("WorldPivot", value),
        PrimaryPart: (self, value) => {
            if (value !== undefined) {
                const impl = expectImpl(value);
                if (!impl.isA("BasePart")) throw new LuaError("PrimaryPart must be a BasePart");
            }
            self.setProp("PrimaryPart", value);
        },
    },
    methods: {
        GetBoundingBox: (self) => boundingBox(self),
        GetExtentsSize: (self) => boundingBox(self)[1],
        GetModelSize: (self) => boundingBox(self)[1],
        GetModelCFrame: (self) => boundingBox(self)[0],
        MoveTo: (self, position: Vector3) => {
            const pivot = getPivot(self);
            pivotTo(self, CFrame.fromMatrixRaw(position.X, position.Y, position.Z, pivot.R));
        },
        TranslateBy: (self, delta: Vector3) => pivotTo(self, getPivot(self).add(delta)),
        SetPrimaryPartCFrame: (self, cf: CFrame) => {
            const primary = implOf(self.getProp("PrimaryPart"));
            if (primary === undefined)
                throw new LuaError("Model:SetPrimaryPartCFrame() failed because no PrimaryPart has been set");
            const delta = cf.mul(partCFrame(primary).Inverse());
            for (const d of self.descendants()) if (d.isA("BasePart")) setPartCFrame(d, delta.mul(partCFrame(d)));
        },
        GetPrimaryPartCFrame: (self) => {
            const primary = implOf(self.getProp("PrimaryPart"));
            return primary ? partCFrame(primary) : undefined;
        },
        GetScale: (self) => (self.props.get("__scale") as number | undefined) ?? 1,
        ScaleTo: (self, scale: number) => {
            const current = (self.props.get("__scale") as number | undefined) ?? 1;
            const factor = scale / current;
            const pivot = getPivot(self);
            for (const d of self.descendants()) {
                if (!d.isA("BasePart")) continue;
                const local = pivot.ToObjectSpace(partCFrame(d)) as CFrame;
                const scaled = CFrame.fromMatrixRaw(local.X * factor, local.Y * factor, local.Z * factor, local.R);
                setPartCFrame(d, pivot.mul(scaled));
                d.setProp("Size", partSize(d).mul(factor));
            }
            self.props.set("__scale", scale);
        },
        BreakJoints: () => undefined,
        MakeJoints: () => undefined,
        AddPersistentPlayer: () => undefined,
        RemovePersistentPlayer: () => undefined,
    },
});

defineBehavior("Attachment", {
    get: {
        WorldCFrame: (self) => {
            const parent = self.parent;
            const local = (self.getProp("CFrame") as CFrame) ?? CFrame.identity;
            if (parent && parent.isA("BasePart")) return partCFrame(parent).mul(local);
            return local;
        },
        WorldPosition: (self) => {
            const parent = self.parent;
            const local = (self.getProp("CFrame") as CFrame) ?? CFrame.identity;
            if (parent && parent.isA("BasePart")) return partCFrame(parent).mul(local).Position;
            return local.Position;
        },
        Position: (self) => ((self.getProp("CFrame") as CFrame) ?? CFrame.identity).Position,
    },
    set: {
        Position: (self, value) => {
            const v = value as Vector3;
            const cf = (self.getProp("CFrame") as CFrame) ?? CFrame.identity;
            self.setProp("CFrame", CFrame.fromMatrixRaw(v.X, v.Y, v.Z, cf.R));
            self.changed("Position");
        },
        WorldPosition: (self, value) => {
            const v = value as Vector3;
            const parent = self.parent;
            const cf = (self.getProp("CFrame") as CFrame) ?? CFrame.identity;
            const local = parent && parent.isA("BasePart") ? (partCFrame(parent).PointToObjectSpace(v) as Vector3) : v;
            self.setProp("CFrame", CFrame.fromMatrixRaw(local.X, local.Y, local.Z, cf.R));
        },
        WorldCFrame: (self, value) => {
            const parent = self.parent;
            const cf = value as CFrame;
            self.setProp(
                "CFrame",
                parent && parent.isA("BasePart") ? (partCFrame(parent).ToObjectSpace(cf) as CFrame) : cf,
            );
        },
    },
});

defineBehavior("ValueBase", {
    set: {
        Value: (self, value) => {
            const old = self.getProp("Value");
            self.props.set("Value", value);
            if (!luaEq(old, value)) self.changed("Value");
        },
    },
});

export { expectImpl, toProxy };
export { EnumItem };
