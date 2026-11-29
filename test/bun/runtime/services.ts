import { randomUUID } from "node:crypto";
import { CFrame, RaycastResult, Vector3 } from "./datatypes";
import { Enum, EnumItem } from "./enum";
import {
    Instance,
    InstanceImpl,
    aabbOverlap,
    classExists,
    defineBehavior,
    expectImpl,
    implOf,
    isInstance,
    partAABB,
    partCFrame,
    partSize,
    setDataModel,
    treeHooks,
} from "./instance";
import { LuaError, luaTostring, luaTypeOf, rbxOutput, warn } from "./lua";
import { scheduler, task } from "./scheduler";
import { RBXScriptSignal } from "./signal";

// DataModel

export const dataModel = new InstanceImpl("DataModel", { name: "Game" });
setDataModel(dataModel);

const serviceCache = new Map<string, InstanceImpl>();

export function getService(name: string): Instance {
    const cached = serviceCache.get(name);
    if (cached) return cached.proxy;
    if (!classExists(name)) throw new LuaError(`'${name}' is not a valid Service name`);
    let impl = dataModel.children.find((c) => c.ClassName === name);
    if (!impl) {
        impl = new InstanceImpl(name);
        impl.name = name;
        impl.setParent(dataModel);
    }
    serviceCache.set(name, impl);
    return impl.proxy;
}

const closeCallbacks: (() => void)[] = [];

defineBehavior("DataModel", {
    get: {
        JobId: () => "00000000-0000-0000-0000-000000000000",
        PlaceId: () => 0,
        GameId: () => 0,
        PlaceVersion: () => 0,
        CreatorId: () => 0,
        CreatorType: () => Enum.CreatorType.User,
        PrivateServerId: () => "",
        PrivateServerOwnerId: () => 0,
        Workspace: () => getService("Workspace"),
    },
    methods: {
        GetService: (_self, name: string) => getService(name),
        FindService: (_self, name: string) => serviceCache.get(name)?.proxy,
        BindToClose: (_self, cb: () => void) => {
            closeCallbacks.push(cb);
        },
        IsLoaded: () => true,
        GetObjects: () => [],
        SetPlaceId: () => undefined,
        GetJobsInfo: () => [],
    },
});

// Workspace (spatial queries are approximated with axis-aligned bounding boxes)

interface FilterParams {
    FilterDescendantsInstances?: Instance[];
    FilterType?: EnumItem;
    MaxParts?: number;
    RespectCanCollide?: boolean;
    CollisionGroup?: string;
}

function makeFilter(params?: FilterParams) {
    if (params === undefined) return () => true;
    const list = (params.FilterDescendantsInstances ?? []).map((i) => implOf(i)).filter((i) => i !== undefined);
    const include = params.FilterType?.Name === "Include" || params.FilterType?.Name === "Whitelist";
    return (part: InstanceImpl) => {
        if (params.RespectCanCollide && part.getProp("CanCollide") === false) return false;
        let inList = false;
        for (const f of list) {
            if (part === f) {
                inList = true;
                break;
            }
            let p = part.parent;
            while (p !== undefined) {
                if (p === f) {
                    inList = true;
                    break;
                }
                p = p.parent;
            }
            if (inList) break;
        }
        return include ? inList : !inList;
    };
}

function queryParts(
    workspace: InstanceImpl,
    min: Vector3,
    max: Vector3,
    params: FilterParams | undefined,
    exclude?: InstanceImpl,
) {
    const filter = makeFilter(params);
    const out: Instance[] = [];
    for (const d of workspace.descendants()) {
        if (d === exclude || !d.isA("BasePart")) continue;
        if (d.getProp("CanQuery") === false) continue;
        if (!filter(d)) continue;
        const [dmin, dmax] = partAABB(d);
        if (aabbOverlap(min, max, dmin, dmax)) {
            out.push(d.proxy);
            if (params?.MaxParts && out.length >= params.MaxParts) break;
        }
    }
    return out;
}

function rayBox(origin: Vector3, dir: Vector3, part: InstanceImpl): [number, Vector3] | undefined {
    // Ray vs oriented box in the part's local space (slab method).
    const cf = partCFrame(part);
    const half = partSize(part).div(2);
    const o = cf.PointToObjectSpace(origin) as Vector3;
    const d = cf.VectorToObjectSpace(dir) as Vector3;
    let tmin = -Infinity;
    let tmax = Infinity;
    let normal = Vector3.zero;
    const axes: ["X" | "Y" | "Z", Vector3][] = [
        ["X", Vector3.xAxis],
        ["Y", Vector3.yAxis],
        ["Z", Vector3.zAxis],
    ];
    for (const [axis, unit] of axes) {
        const oa = o[axis];
        const da = d[axis];
        const h = half[axis];
        if (Math.abs(da) < 1e-12) {
            if (oa < -h || oa > h) return undefined;
            continue;
        }
        let t1 = (-h - oa) / da;
        let t2 = (h - oa) / da;
        let n = unit.mul(-1);
        if (t1 > t2) {
            [t1, t2] = [t2, t1];
            n = unit;
        }
        if (t1 > tmin) {
            tmin = t1;
            normal = n;
        }
        tmax = Math.min(tmax, t2);
        if (tmin > tmax) return undefined;
    }
    if (tmax < 0 || tmin > 1) return undefined;
    const t = Math.max(0, tmin);
    return [t, cf.VectorToWorldSpace(normal) as Vector3];
}

defineBehavior("Workspace", {
    init: (self) => {
        const camera = new InstanceImpl("Camera");
        camera.setParent(self);
        const terrain = new InstanceImpl("Terrain");
        terrain.setParent(self);
    },
    get: {
        CurrentCamera: (self) => {
            let cam = self.children.find((c) => c.ClassName === "Camera");
            if (!cam) {
                cam = new InstanceImpl("Camera");
                cam.setParent(self);
            }
            return cam.proxy;
        },
        Terrain: (self) => {
            let terrain = self.children.find((c) => c.ClassName === "Terrain");
            if (!terrain) {
                terrain = new InstanceImpl("Terrain");
                terrain.setParent(self);
            }
            return terrain.proxy;
        },
        DistributedGameTime: () => scheduler.now(),
    },
    methods: {
        GetServerTimeNow: () => Date.now() / 1000 + scheduler.wallOffset(),
        GetRealPhysicsFPS: () => 60,
        GetPhysicsThrottling: () => 100,
        GetNumAwakeParts: () => 0,
        GetPartBoundsInBox: (self, cf: CFrame, size: Vector3, params?: FilterParams) => {
            const r = cf.R;
            const h = size.div(2);
            const ex = Math.abs(r[0]) * h.X + Math.abs(r[1]) * h.Y + Math.abs(r[2]) * h.Z;
            const ey = Math.abs(r[3]) * h.X + Math.abs(r[4]) * h.Y + Math.abs(r[5]) * h.Z;
            const ez = Math.abs(r[6]) * h.X + Math.abs(r[7]) * h.Y + Math.abs(r[8]) * h.Z;
            return queryParts(
                self,
                new Vector3(cf.X - ex, cf.Y - ey, cf.Z - ez),
                new Vector3(cf.X + ex, cf.Y + ey, cf.Z + ez),
                params,
            );
        },
        GetPartBoundsInRadius: (self, pos: Vector3, radius: number, params?: FilterParams) =>
            queryParts(
                self,
                pos.sub(new Vector3(radius, radius, radius)),
                pos.add(new Vector3(radius, radius, radius)),
                params,
            ),
        GetPartsInPart: (self, part: Instance, params?: FilterParams) => {
            const impl = expectImpl(part);
            const [min, max] = partAABB(impl);
            return queryParts(self, min, max, params, impl);
        },
        ArePartsTouchingOthers: (self, parts: Instance[]) =>
            parts.some((p) => {
                const impl = expectImpl(p);
                const [min, max] = partAABB(impl);
                return queryParts(self, min, max, undefined, impl).length > 0;
            }),
        Raycast: (self, origin: Vector3, direction: Vector3, params?: FilterParams) => {
            const filter = makeFilter(params);
            let best: [number, Vector3, InstanceImpl] | undefined;
            for (const d of self.descendants()) {
                if (!d.isA("BasePart") || d.getProp("CanQuery") === false || !filter(d)) continue;
                const hit = rayBox(origin, direction, d);
                if (hit && (best === undefined || hit[0] < best[0])) best = [hit[0], hit[1], d];
            }
            if (!best) return undefined;
            const pos = origin.add(direction.mul(best[0]));
            return new RaycastResult(
                best[2].proxy,
                pos,
                best[1],
                direction.Magnitude * best[0],
                (best[2].getProp("Material") as EnumItem) ?? Enum.Material.Plastic,
            );
        },
        Spherecast: () => undefined,
        Blockcast: () => undefined,
        Shapecast: () => undefined,
        FindPartOnRay: () => [undefined, Vector3.zero, Vector3.zero, Enum.Material.Air],
        FindPartOnRayWithIgnoreList: () => [undefined, Vector3.zero, Vector3.zero, Enum.Material.Air],
        FindPartOnRayWithWhitelist: () => [undefined, Vector3.zero, Vector3.zero, Enum.Material.Air],
        FindPartsInRegion3: () => [],
        BulkMoveTo: (_self, parts: Instance[], cframes: CFrame[]) => {
            parts.forEach((p, i) => (p.CFrame = cframes[i]));
        },
        JoinToOutsiders: () => undefined,
        UnjoinFromOutsiders: () => undefined,
    },
});

defineBehavior("Camera", {
    get: {
        ViewportSize: () => ({ X: 1920, Y: 1080 }),
    },
    methods: {
        WorldToScreenPoint: () => [Vector3.zero, false],
        WorldToViewportPoint: () => [Vector3.zero, false],
        ScreenPointToRay: () => undefined,
        ViewportPointToRay: () => undefined,
    },
});

// Players

const players: InstanceImpl[] = [];

defineBehavior("Players", {
    get: {
        LocalPlayer: () => undefined,
        MaxPlayers: () => 50,
    },
    methods: {
        GetPlayers: () => players.map((p) => p.proxy),
        GetPlayerByUserId: (_self, id: number) => players.find((p) => p.getProp("UserId") === id)?.proxy,
        GetPlayerFromCharacter: (_self, character: Instance) =>
            players.find((p) => p.getProp("Character") === character)?.proxy,
        GetNameFromUserIdAsync: (_self, id: number | { UserId: number }) =>
            `Player${typeof id === "number" ? id : id.UserId}`,
        GetUserIdFromNameAsync: (_self, name: string) => {
            const m = /(\d+)$/.exec(name);
            return m ? Number(m[1]) : 1;
        },
        GetUserThumbnailAsync: () => ["rbxasset://textures/ui/GuiImagePlaceholder.png", true],
        GetHumanoidDescriptionFromUserId: () => new InstanceImpl("HumanoidDescription").proxy,
        GetFriendsAsync: () => ({
            GetCurrentPage: () => [],
            IsFinished: true,
            AdvanceToNextPageAsync: () => undefined,
        }),
        CreateHumanoidModelFromDescription: () => new InstanceImpl("Model").proxy,
        BanAsync: () => undefined,
        UnbanAsync: () => undefined,
    },
});

/** Adds a fake Player to the Players service (fires PlayerAdded). */
export function addPlayer(userId: number, name = `Player${userId}`): Instance {
    const playersService = implOf(getService("Players"))!;
    const player = new InstanceImpl("Player");
    player.name = name;
    player.props.set("UserId", userId);
    player.props.set("DisplayName", name);
    players.push(player);
    player.setParent(playersService);
    playersService.fire("PlayerAdded", player.proxy);
    return player.proxy;
}

export function removePlayer(player: Instance) {
    const impl = expectImpl(player);
    const playersService = implOf(getService("Players"))!;
    playersService.fire("PlayerRemoving", player);
    const idx = players.indexOf(impl);
    if (idx !== -1) players.splice(idx, 1);
    impl.setParent(undefined);
}

defineBehavior("Player", {
    methods: {
        Kick: (self, message?: string) => {
            rbxOutput.warn(`Player ${self.name} was kicked: ${message ?? ""}`);
            removePlayer(self.proxy);
        },
        GetJoinData: () => ({}),
        LoadCharacter: () => undefined,
        IsInGroup: () => false,
        GetRankInGroup: () => 0,
        GetRoleInGroup: () => "Guest",
        IsFriendsWith: () => false,
        GetFriendStatus: () => Enum.FriendStatus.NotFriend,
        GetMouse: () => undefined,
        GetNetworkPing: () => 0,
        HasAppearanceLoaded: () => true,
        RequestStreamAroundAsync: () => undefined,
        SetSuperSafeChat: () => undefined,
        ClearCharacterAppearance: () => undefined,
        DistanceFromCharacter: () => 0,
        Move: () => undefined,
        GetPlayerGui: (self) => self.findChild("PlayerGui")?.proxy,
    },
});

// RunService

/** Environment reported by RunService. Defaults to Studio edit mode, matching how jest-lua tests were run. */
export const runContext = {
    isServer: true,
    isClient: true,
    isStudio: true,
    isRunning: false,
};

const frameEvents = [
    "Heartbeat",
    "Stepped",
    "RenderStepped",
    "PreSimulation",
    "PostSimulation",
    "PreRender",
    "PreAnimation",
];
const renderSteps = new Map<string, { priority: number; fn: (dt: number) => void }>();

defineBehavior("RunService", {
    init: (self) => {
        // Frame events are created eagerly so we can track connections to drive the frame loop.
        self.signals ??= new Map();
        for (const name of frameEvents) {
            let detach: (() => void) | undefined;
            const signal = new RBXScriptSignal(name, (count) => {
                if (count > 0 && detach === undefined) {
                    detach = scheduler.addFrameListener((dt, time) => {
                        if (name === "Stepped") signal._fire(time, dt);
                        else signal._fire(dt);
                    });
                } else if (count === 0 && detach !== undefined) {
                    detach();
                    detach = undefined;
                }
            });
            self.signals.set(name, signal);
        }
    },
    methods: {
        // The original suite runs through rbxluau (Studio / Open Cloud Luau execution), i.e. in edit mode:
        // the experience is not running and both IsServer and IsClient are true.
        IsServer: () => runContext.isServer,
        IsClient: () => runContext.isClient,
        IsStudio: () => runContext.isStudio,
        IsRunning: () => runContext.isRunning,
        IsRunMode: () => false,
        IsEdit: () => !runContext.isRunning,
        BindToRenderStep: (_self, name: string, priority: number, fn: (dt: number) => void) => {
            renderSteps.set(name, { priority, fn });
        },
        UnbindFromRenderStep: (_self, name: string) => {
            renderSteps.delete(name);
        },
        Pause: () => undefined,
        Run: () => undefined,
        Stop: () => undefined,
        Set3dRenderingEnabled: () => undefined,
    },
});

// HttpService

function toJSONValue(value: unknown, seen = new Set<unknown>()): unknown {
    if (value === undefined) return null;
    if (typeof value === "number") {
        if (!isFinite(value)) throw new LuaError("Can't convert to JSON");
        return value;
    }
    if (typeof value === "string" || typeof value === "boolean") return value;
    if (typeof value === "function") throw new LuaError("Can't convert to JSON");
    if (typeof value === "object" && value !== null) {
        if (seen.has(value)) throw new LuaError("Can't convert to JSON: cyclic table");
        seen.add(value);
        try {
            if (Array.isArray(value)) return value.map((v) => toJSONValue(v, seen));
            if (value instanceof Map) {
                const o: Record<string, unknown> = {};
                for (const [k, v] of value) o[luaTostring(k)] = toJSONValue(v, seen);
                return o;
            }
            if (value instanceof Set) return [...value].map((v) => toJSONValue(v, seen));
            const type = luaTypeOf(value);
            if (type !== "table") return null;
            const o: Record<string, unknown> = {};
            for (const [k, v] of Object.entries(value)) if (v !== undefined) o[k] = toJSONValue(v, seen);
            return o;
        } finally {
            seen.delete(value);
        }
    }
    return null;
}

function fromJSONValue(value: unknown): unknown {
    if (value === null) return undefined;
    if (Array.isArray(value)) return value.map(fromJSONValue);
    if (typeof value === "object") {
        const o: Record<string, unknown> = {};
        for (const [k, v] of Object.entries(value as object)) {
            const decoded = fromJSONValue(v);
            if (decoded !== undefined) o[k] = decoded;
        }
        return o;
    }
    return value;
}

defineBehavior("HttpService", {
    get: {
        HttpEnabled: () => true,
    },
    methods: {
        GenerateGUID: (_self, wrap = true) => {
            const guid = randomUUID().toUpperCase();
            return wrap ? `{${guid}}` : guid;
        },
        JSONEncode: (_self, value: unknown) => JSON.stringify(toJSONValue(value)),
        JSONDecode: (_self, json: string) => {
            try {
                return fromJSONValue(JSON.parse(json));
            } catch (err) {
                throw new LuaError(`Can't parse JSON: ${(err as Error).message}`);
            }
        },
        UrlEncode: (_self, s: string) => encodeURIComponent(s),
        GetAsync: () => {
            throw new LuaError("HttpService requests are disabled in the Bun test runtime");
        },
        PostAsync: () => {
            throw new LuaError("HttpService requests are disabled in the Bun test runtime");
        },
        RequestAsync: () => {
            throw new LuaError("HttpService requests are disabled in the Bun test runtime");
        },
        GetSecret: () => {
            throw new LuaError("Secrets are not available in the Bun test runtime");
        },
    },
});

// CollectionService

const tagged = new Map<string, Set<InstanceImpl>>();
const tagAddedSignals = new Map<string, RBXScriptSignal>();
const tagRemovedSignals = new Map<string, RBXScriptSignal>();

function trackTag(impl: InstanceImpl, tag: string) {
    let set = tagged.get(tag);
    if (!set) {
        set = new Set();
        tagged.set(tag, set);
    }
    if (set.has(impl)) return;
    set.add(impl);
    tagAddedSignals.get(tag)?._fire(impl.proxy);
}
function untrackTag(impl: InstanceImpl, tag: string) {
    const set = tagged.get(tag);
    if (!set || !set.has(impl)) return;
    set.delete(impl);
    tagRemovedSignals.get(tag)?._fire(impl.proxy);
}

treeHooks.entered.push((impl) => {
    for (const tag of impl.tags) trackTag(impl, tag);
});
treeHooks.left.push((impl) => {
    for (const tag of impl.tags) untrackTag(impl, tag);
});
treeHooks.tagAdded.push((impl, tag) => {
    if (impl.isInGame()) trackTag(impl, tag);
});
treeHooks.tagRemoved.push((impl, tag) => untrackTag(impl, tag));

defineBehavior("CollectionService", {
    methods: {
        GetTagged: (_self, tag: string) => [...(tagged.get(tag) ?? [])].map((i) => i.proxy),
        AddTag: (_self, inst: Instance, tag: string) => {
            inst.AddTag(tag);
        },
        RemoveTag: (_self, inst: Instance, tag: string) => {
            inst.RemoveTag(tag);
        },
        HasTag: (_self, inst: Instance, tag: string) => expectImpl(inst).tags.has(tag),
        GetTags: (_self, inst: Instance) => [...expectImpl(inst).tags],
        GetAllTags: () => [...tagged.keys()],
        GetInstanceAddedSignal: (_self, tag: string) => {
            let s = tagAddedSignals.get(tag);
            if (!s) {
                s = new RBXScriptSignal(`${tag}Added`);
                tagAddedSignals.set(tag, s);
            }
            return s;
        },
        GetInstanceRemovedSignal: (_self, tag: string) => {
            let s = tagRemovedSignals.get(tag);
            if (!s) {
                s = new RBXScriptSignal(`${tag}Removed`);
                tagRemovedSignals.set(tag, s);
            }
            return s;
        },
    },
});

// TweenService (tweens snap to their goal when they complete)

function ease(style: string, direction: string, t: number) {
    const easeIn = (x: number): number => {
        switch (style) {
            case "Linear":
                return x;
            case "Sine":
                return 1 - Math.cos((x * Math.PI) / 2);
            case "Quad":
                return x * x;
            case "Cubic":
                return x * x * x;
            case "Quart":
                return x ** 4;
            case "Quint":
                return x ** 5;
            case "Exponential":
                return x === 0 ? 0 : 2 ** (10 * x - 10);
            case "Circular":
                return 1 - Math.sqrt(1 - x * x);
            case "Back":
                return 2.70158 * x ** 3 - 1.70158 * x * x;
            default:
                return x;
        }
    };
    if (direction === "In") return easeIn(t);
    if (direction === "Out") return 1 - easeIn(1 - t);
    return t < 0.5 ? easeIn(t * 2) / 2 : 1 - easeIn((1 - t) * 2) / 2;
}

defineBehavior("TweenService", {
    methods: {
        Create: (
            _self,
            instance: Instance,
            info: { Time: number; DelayTime: number },
            goals: Record<string, unknown>,
        ) => {
            const tween = new InstanceImpl("Tween");
            tween.props.set("Instance", instance);
            tween.props.set("TweenInfo", info);
            tween.props.set("PlaybackState", Enum.PlaybackState.Begin);
            (tween as InstanceImpl & { goals?: Record<string, unknown> }).goals = goals;
            return tween.proxy;
        },
        GetValue: (_self, alpha: number, style: EnumItem, direction: EnumItem) =>
            ease(style.Name, direction.Name, alpha),
        SmoothDamp: (_self, current: unknown) => [current, 0],
    },
});

type TweenImpl = InstanceImpl & {
    goals?: Record<string, unknown>;
    job?: { cancelled: boolean };
};

defineBehavior("Tween", {
    methods: {
        Play: (self) => {
            const t = self as TweenImpl;
            const info = self.getProp("TweenInfo") as {
                Time: number;
                DelayTime: number;
                RepeatCount: number;
            };
            self.setProp("PlaybackState", Enum.PlaybackState.Playing);
            const total = (info.Time + info.DelayTime) * (info.RepeatCount < 0 ? 1 : info.RepeatCount + 1);
            if (t.job) t.job.cancelled = true;
            const job = { cancelled: false };
            t.job = job;
            task.delay(total, () => {
                if (job.cancelled) return;
                const inst = self.getProp("Instance") as Instance;
                if (!implOf(inst)?.destroyed) {
                    for (const [k, v] of Object.entries(t.goals ?? {})) {
                        try {
                            inst[k] = v;
                        } catch (err) {
                            warn(`Tween failed to set ${k}: ${err}`);
                        }
                    }
                }
                self.setProp("PlaybackState", Enum.PlaybackState.Completed);
                self.fire("Completed", Enum.PlaybackState.Completed);
            });
        },
        Cancel: (self) => {
            const t = self as TweenImpl;
            if (t.job) t.job.cancelled = true;
            self.setProp("PlaybackState", Enum.PlaybackState.Cancelled);
            self.fire("Completed", Enum.PlaybackState.Cancelled);
        },
        Pause: (self) => {
            const t = self as TweenImpl;
            if (t.job) t.job.cancelled = true;
            self.setProp("PlaybackState", Enum.PlaybackState.Paused);
        },
    },
});

// Debris / misc services

defineBehavior("Debris", {
    methods: {
        AddItem: (_self, item: Instance, lifetime = 10) => {
            task.delay(lifetime, () => {
                if (isInstance(item)) item.Destroy();
            });
        },
        addItem: (_self, item: Instance, lifetime = 10) => {
            task.delay(lifetime, () => item.Destroy());
        },
    },
});

class MemoryDataStore {
    readonly data = new Map<string, unknown>();
    readonly versions = new Map<string, number>();
    constructor(readonly name: string) {}
}
const dataStores = new Map<string, MemoryDataStore>();
function getStore(name: string, scope = "global") {
    const key = `${scope}/${name}`;
    let store = dataStores.get(key);
    if (!store) {
        store = new MemoryDataStore(name);
        dataStores.set(key, store);
    }
    return store;
}

function clone<T>(v: T): T {
    return v === undefined ? v : structuredClone(v);
}

function keyInfo(version: number) {
    return {
        Version: String(version),
        CreatedTime: 0,
        UpdatedTime: Date.now(),
        GetMetadata: () => ({}),
        GetUserIds: () => [],
    };
}

function makeDataStore(store: MemoryDataStore, ordered: boolean) {
    const ds = new InstanceImpl(ordered ? "OrderedDataStore" : "DataStore");
    ds.name = store.name;
    const api = {
        GetAsync: (key: string) => [clone(store.data.get(key)), keyInfo(store.versions.get(key) ?? 0)],
        SetAsync: (key: string, value: unknown) => {
            store.data.set(key, clone(value));
            const v = (store.versions.get(key) ?? 0) + 1;
            store.versions.set(key, v);
            return String(v);
        },
        UpdateAsync: (key: string, transform: (old: unknown, info: unknown) => unknown) => {
            const result = transform(clone(store.data.get(key)), keyInfo(store.versions.get(key) ?? 0));
            const value = Array.isArray(result) && ordered === false ? result : result;
            if (value !== undefined) {
                store.data.set(key, clone(value));
                store.versions.set(key, (store.versions.get(key) ?? 0) + 1);
            }
            return [clone(value), keyInfo(store.versions.get(key) ?? 0)];
        },
        IncrementAsync: (key: string, delta = 1) => {
            const v = ((store.data.get(key) as number | undefined) ?? 0) + delta;
            store.data.set(key, v);
            return v;
        },
        RemoveAsync: (key: string) => {
            const old = store.data.get(key);
            store.data.delete(key);
            return [old, keyInfo(store.versions.get(key) ?? 0)];
        },
        GetSortedAsync: (ascending: boolean, pageSize: number, min?: number, max?: number) => {
            const entries = [...store.data.entries()]
                .filter(
                    ([, v]) =>
                        typeof v === "number" && (min === undefined || v >= min) && (max === undefined || v <= max),
                )
                .sort((a, b) => (ascending ? (a[1] as number) - (b[1] as number) : (b[1] as number) - (a[1] as number)))
                .map(([key, value]) => ({ key, value }));
            let page = 0;
            const pages = {
                IsFinished: entries.length <= pageSize,
                GetCurrentPage: () => entries.slice(page * pageSize, (page + 1) * pageSize),
                AdvanceToNextPageAsync: () => {
                    page++;
                    pages.IsFinished = (page + 1) * pageSize >= entries.length;
                },
            };
            return pages;
        },
        ListKeysAsync: () => ({
            IsFinished: true,
            GetCurrentPage: () => [...store.data.keys()].map((KeyName) => ({ KeyName })),
            AdvanceToNextPageAsync: () => undefined,
        }),
        ListVersionsAsync: () => ({
            IsFinished: true,
            GetCurrentPage: () => [],
            AdvanceToNextPageAsync: () => undefined,
        }),
        GetVersionAsync: (key: string) => [clone(store.data.get(key)), keyInfo(store.versions.get(key) ?? 0)],
    };
    ds.overrides = new Map(Object.entries(api));
    return ds.proxy;
}

defineBehavior("DataStoreService", {
    methods: {
        GetDataStore: (_self, name: string, scope?: string) => makeDataStore(getStore(name, scope), false),
        GetGlobalDataStore: () => makeDataStore(getStore("global"), false),
        GetOrderedDataStore: (_self, name: string, scope?: string) => makeDataStore(getStore(name, scope), true),
        GetRequestBudgetForRequestType: () => 1000,
        ListDataStoresAsync: () => ({
            IsFinished: true,
            GetCurrentPage: () => [],
            AdvanceToNextPageAsync: () => undefined,
        }),
    },
});

/** Clears all in-memory data stores. */
export function resetDataStores() {
    dataStores.clear();
}

const messagingSubscriptions = new Map<string, Set<(msg: { Data: unknown; Sent: number }) => void>>();
defineBehavior("MessagingService", {
    methods: {
        PublishAsync: (_self, topic: string, data: unknown) => {
            for (const cb of messagingSubscriptions.get(topic) ?? []) {
                task.defer(() => cb({ Data: clone(data), Sent: Date.now() / 1000 }));
            }
        },
        SubscribeAsync: (_self, topic: string, cb: (msg: { Data: unknown; Sent: number }) => void) => {
            let set = messagingSubscriptions.get(topic);
            if (!set) {
                set = new Set();
                messagingSubscriptions.set(topic, set);
            }
            set.add(cb);
            const subscription = {
                Connected: true,
                Disconnect: () => {
                    set!.delete(cb);
                    subscription.Connected = false;
                },
            };
            return subscription;
        },
    },
});

defineBehavior("MarketplaceService", {
    methods: {
        GetProductInfo: (_self, assetId: number) => ({
            Name: `Product ${assetId}`,
            Description: "",
            PriceInRobux: 0,
            ProductId: assetId,
            AssetId: assetId,
            IsForSale: true,
            Creator: { Name: "Roblox", Id: 1 },
        }),
        UserOwnsGamePassAsync: () => false,
        PlayerOwnsAsset: () => false,
        PromptProductPurchase: () => undefined,
        PromptGamePassPurchase: () => undefined,
        PromptPurchase: () => undefined,
        PromptPremiumPurchase: () => undefined,
        GetDeveloperProductsAsync: () => ({
            IsFinished: true,
            GetCurrentPage: () => [],
            AdvanceToNextPageAsync: () => undefined,
        }),
    },
});

defineBehavior("TextService", {
    methods: {
        FilterStringAsync: (_self, text: string) => ({
            GetNonChatStringForBroadcastAsync: () => text,
            GetNonChatStringForUserAsync: () => text,
            GetChatForUserAsync: () => text,
        }),
        GetTextSize: (_self, text: string, size: number) => ({
            X: text.length * size * 0.5,
            Y: size,
        }),
        GetTextBoundsAsync: () => ({ X: 0, Y: 0 }),
    },
});

defineBehavior("BadgeService", {
    methods: {
        AwardBadge: () => true,
        UserHasBadgeAsync: () => false,
        GetBadgeInfoAsync: (_self, id: number) => ({
            Name: `Badge ${id}`,
            Description: "",
            IconImageId: 0,
            IsEnabled: true,
        }),
        CheckUserBadgesAsync: () => [],
    },
});

defineBehavior("TeleportService", {
    methods: {
        TeleportAsync: () => undefined,
        Teleport: () => undefined,
        TeleportToPrivateServer: () => undefined,
        ReserveServer: () => ["reserved", "reserved"],
        GetLocalPlayerTeleportData: () => undefined,
        SetTeleportGui: () => undefined,
        GetPlayerPlaceInstanceAsync: () => [false, "", 0, ""],
    },
});

defineBehavior("AnalyticsService", {
    methods: {
        LogEconomyEvent: () => undefined,
        LogCustomEvent: () => undefined,
        LogOnboardingFunnelStepEvent: () => undefined,
        LogFunnelStepEvent: () => undefined,
        LogProgressionEvent: () => undefined,
        LogProgressionStartEvent: () => undefined,
        LogProgressionCompleteEvent: () => undefined,
        LogProgressionFailEvent: () => undefined,
    },
});

const collisionGroups = new Set(["Default"]);
defineBehavior("PhysicsService", {
    methods: {
        RegisterCollisionGroup: (_self, name: string) => {
            collisionGroups.add(name);
        },
        UnregisterCollisionGroup: (_self, name: string) => {
            collisionGroups.delete(name);
        },
        CollisionGroupSetCollidable: () => undefined,
        CollisionGroupsAreCollidable: () => true,
        IsCollisionGroupRegistered: (_self, name: string) => collisionGroups.has(name),
        GetRegisteredCollisionGroups: () => [...collisionGroups].map((name) => ({ name, id: 0, mask: 0 })),
        GetMaxCollisionGroups: () => 32,
        CreateCollisionGroup: (_self, name: string) => {
            collisionGroups.add(name);
            return 0;
        },
        SetPartCollisionGroup: (_self, part: Instance, group: string) => {
            part.CollisionGroup = group;
        },
    },
});

defineBehavior("SoundService", {
    methods: {
        PlayLocalSound: () => undefined,
        SetListener: () => undefined,
    },
});

defineBehavior("LocalizationService", {
    get: {
        RobloxLocaleId: () => "en-us",
        SystemLocaleId: () => "en-us",
    },
    methods: {
        GetCountryRegionForPlayerAsync: () => "US",
        GetTranslatorForPlayerAsync: () => undefined,
    },
});

defineBehavior("GroupService", {
    methods: {
        GetGroupInfoAsync: (_self, id: number) => ({
            Name: `Group ${id}`,
            Id: id,
            Owner: { Name: "Roblox", Id: 1 },
        }),
        GetGroupsAsync: () => [],
    },
});

defineBehavior("PolicyService", {
    methods: {
        GetPolicyInfoForPlayerAsync: () => ({
            AreAdsAllowed: true,
            ArePaidRandomItemsRestricted: false,
            AllowedExternalLinkReferences: [],
            IsPaidItemTradingAllowed: true,
            IsSubjectToChinaPolicies: false,
        }),
    },
});

defineBehavior("TextChatService", {
    init: (self) => {
        const commands = new InstanceImpl("Folder");
        commands.name = "TextChatCommands";
        commands.setParent(self);
        const channels = new InstanceImpl("Folder");
        channels.name = "TextChannels";
        channels.setParent(self);
        for (const name of ["RBXGeneral", "RBXSystem"]) {
            const channel = new InstanceImpl("TextChannel");
            channel.name = name;
            channel.setParent(channels);
        }
        for (const cls of ["ChatWindowConfiguration", "ChatInputBarConfiguration", "BubbleChatConfiguration"]) {
            const config = new InstanceImpl(cls);
            config.setParent(self);
        }
    },
    methods: {
        CanUsersChatAsync: () => true,
        DisplayBubble: () => undefined,
    },
});

defineBehavior("TextChannel", {
    methods: {
        DisplaySystemMessage: () => undefined,
        SendAsync: () => undefined,
        AddUserAsync: () => [undefined, true],
        SetDirectChatRequester: () => undefined,
    },
});

defineBehavior("StarterGui", {
    methods: {
        SetCore: () => undefined,
        GetCore: () => undefined,
        SetCoreGuiEnabled: () => undefined,
        GetCoreGuiEnabled: () => true,
    },
});

defineBehavior("ContentProvider", {
    methods: {
        PreloadAsync: () => undefined,
    },
});

defineBehavior("InsertService", {
    methods: {
        LoadAsset: () => {
            throw new LuaError("InsertService:LoadAsset is not available in the Bun test runtime");
        },
    },
});

defineBehavior("MemoryStoreService", {
    methods: {
        GetSortedMap: () => {
            const data = new Map<string, unknown>();
            return {
                GetAsync: (k: string) => data.get(k),
                SetAsync: (k: string, v: unknown) => {
                    data.set(k, v);
                    return true;
                },
                RemoveAsync: (k: string) => data.delete(k),
                UpdateAsync: (k: string, fn: (old: unknown) => unknown) => {
                    const v = fn(data.get(k));
                    if (v !== undefined) data.set(k, v);
                    return v;
                },
                GetRangeAsync: () => [...data.entries()].map(([key, value]) => ({ key, value })),
            };
        },
        GetQueue: () => ({
            AddAsync: () => undefined,
            ReadAsync: () => [[], ""],
            RemoveAsync: () => undefined,
        }),
        GetHashMap: () => ({ GetAsync: () => undefined, SetAsync: () => true }),
    },
});

defineBehavior("UserInputService", {
    get: {
        TouchEnabled: () => false,
        KeyboardEnabled: () => true,
        MouseEnabled: () => true,
        GamepadEnabled: () => false,
    },
    methods: {
        GetLastInputType: () => Enum.UserInputType.Keyboard,
        IsKeyDown: () => false,
        GetMouseLocation: () => ({ X: 0, Y: 0 }),
        GetFocusedTextBox: () => undefined,
        GetConnectedGamepads: () => [],
        GetNavigationGamepads: () => [],
        GetPlatform: () => Enum.Platform.Windows,
    },
});

defineBehavior("GuiService", {
    methods: {
        GetGuiInset: () => [
            { X: 0, Y: 36 },
            { X: 0, Y: 0 },
        ],
        IsTenFootInterface: () => false,
    },
});

defineBehavior("ContextActionService", {
    methods: {
        BindAction: () => undefined,
        UnbindAction: () => undefined,
        BindActionAtPriority: () => undefined,
        SetTitle: () => undefined,
        SetImage: () => undefined,
        SetPosition: () => undefined,
        GetButton: () => undefined,
    },
});

defineBehavior("ProximityPromptService", {});

// Class-specific behaviour for common objects

defineBehavior("BindableEvent", {
    methods: {
        Fire: (self, ...args: never[]) => self.signal("Event")._fire(...args),
    },
});

defineBehavior("BindableFunction", {
    methods: {
        Invoke: (self, ...args: never[]) => {
            const cb = self.props.get("OnInvoke") as ((...a: unknown[]) => unknown) | undefined;
            if (!cb) throw new LuaError("BindableFunction has no OnInvoke callback");
            return cb(...args);
        },
    },
});

defineBehavior("BaseRemoteEvent", {
    methods: {
        FireClient: () => undefined,
        FireAllClients: () => undefined,
        FireServer: (self, ...args: never[]) => self.signal("OnServerEvent")._fire(undefined, ...args),
    },
});

defineBehavior("RemoteFunction", {
    methods: {
        InvokeClient: () => {
            throw new LuaError("RemoteFunction:InvokeClient is not supported in the Bun test runtime (no clients)");
        },
        InvokeServer: (self, ...args: never[]) => {
            const cb = self.props.get("OnServerInvoke") as ((...a: unknown[]) => unknown) | undefined;
            if (!cb) throw new LuaError("RemoteFunction has no OnServerInvoke callback");
            return cb(undefined, ...args);
        },
    },
});

defineBehavior("Sound", {
    methods: {
        Play: (self) => {
            self.setProp("IsPlaying", true);
            self.setProp("Playing", true);
            self.fire("Played", self.getProp("SoundId"));
        },
        Stop: (self) => {
            self.setProp("IsPlaying", false);
            self.setProp("Playing", false);
            self.fire("Stopped", self.getProp("SoundId"));
        },
        Pause: (self) => {
            self.setProp("IsPlaying", false);
            self.setProp("Playing", false);
            self.fire("Paused", self.getProp("SoundId"));
        },
        Resume: (self) => {
            self.setProp("IsPlaying", true);
            self.setProp("Playing", true);
            self.fire("Resumed", self.getProp("SoundId"));
        },
    },
});

defineBehavior("ParticleEmitter", {
    methods: {
        Emit: () => undefined,
        Clear: () => undefined,
    },
});
defineBehavior("Trail", { methods: { Clear: () => undefined } });
defineBehavior("Beam", { methods: { SetTextureOffset: () => undefined } });

function makeAnimationTrack(animation?: Instance) {
    const track = new InstanceImpl("AnimationTrack");
    track.props.set("Animation", animation);
    return track.proxy;
}

defineBehavior("AnimationTrack", {
    methods: {
        Play: (self) => {
            self.setProp("IsPlaying", true);
        },
        Stop: (self) => {
            self.setProp("IsPlaying", false);
            self.fire("Stopped");
        },
        AdjustSpeed: (self, speed: number) => self.setProp("Speed", speed),
        AdjustWeight: () => undefined,
        GetMarkerReachedSignal: (self, name: string) => self.signal(`Marker:${name}`),
        GetTimeOfKeyframe: () => 0,
    },
});

defineBehavior("Animator", {
    methods: {
        LoadAnimation: (_self, animation: Instance) => makeAnimationTrack(animation),
        GetPlayingAnimationTracks: () => [],
        ApplyJointVelocities: () => undefined,
        StepAnimations: () => undefined,
    },
});

defineBehavior("Humanoid", {
    get: {
        RootPart: (self) => {
            const parent = self.parent;
            if (parent === undefined) return undefined;
            const root = parent.findChild("HumanoidRootPart") ?? implOf(parent.getProp("PrimaryPart"));
            return root?.isA("BasePart") ? root.proxy : undefined;
        },
    },
    methods: {
        LoadAnimation: (_self, animation: Instance) => makeAnimationTrack(animation),
        GetPlayingAnimationTracks: () => [],
        MoveTo: (self, position: Vector3, part?: Instance) => {
            self.props.set("WalkToPoint", position);
            self.props.set("WalkToPart", part);
            const root = self.parent?.findChild("HumanoidRootPart");
            if (root) {
                const cf = partCFrame(root);
                root.setProp("CFrame", CFrame.fromMatrixRaw(position.X, position.Y + 3, position.Z, cf.R));
            }
            task.defer(() => self.fire("MoveToFinished", true));
        },
        Move: () => undefined,
        TakeDamage: (self, amount: number) => {
            const health = Math.max(0, (self.getProp("Health") as number) - amount);
            self.setProp("Health", health);
            if (health <= 0) self.fire("Died");
        },
        GetState: () => Enum.HumanoidStateType.Running,
        ChangeState: (self, state: EnumItem) => self.fire("StateChanged", Enum.HumanoidStateType.Running, state),
        SetStateEnabled: () => undefined,
        GetStateEnabled: () => true,
        EquipTool: (self, tool: Instance) => {
            if (self.parent) tool.Parent = self.parent.proxy;
        },
        UnequipTools: () => undefined,
        GetAppliedDescription: () => new InstanceImpl("HumanoidDescription").proxy,
        ApplyDescription: () => undefined,
        ApplyDescriptionReset: () => undefined,
        GetAccessories: (self) =>
            self.parent ? self.parent.children.filter((c) => c.isA("Accessory")).map((c) => c.proxy) : [],
        AddAccessory: (self, acc: Instance) => {
            if (self.parent) acc.Parent = self.parent.proxy;
        },
        RemoveAccessories: () => undefined,
        BuildRigFromAttachments: () => undefined,
        GetLimb: () => Enum.Limb.Unknown,
        GetMoveVelocity: () => Vector3.zero,
        ReplaceBodyPartR15: () => true,
        GetBodyPartR15: () => Enum.BodyPartR15.Unknown,
    },
});

defineBehavior("GuiObject", {
    get: {
        AbsoluteSize: () => ({ X: 0, Y: 0 }),
        AbsolutePosition: () => ({ X: 0, Y: 0 }),
        AbsoluteRotation: () => 0,
    },
    methods: {
        TweenPosition: () => true,
        TweenSize: () => true,
        TweenSizeAndPosition: () => true,
    },
});

defineBehavior("TextLabel", {
    get: { TextBounds: () => ({ X: 0, Y: 0 }), TextFits: () => true },
});
defineBehavior("TextButton", {
    get: { TextBounds: () => ({ X: 0, Y: 0 }), TextFits: () => true },
});
defineBehavior("TextBox", {
    get: { TextBounds: () => ({ X: 0, Y: 0 }), TextFits: () => true },
    methods: {
        CaptureFocus: () => undefined,
        ReleaseFocus: () => undefined,
        IsFocused: () => false,
    },
});

defineBehavior("Tool", {
    methods: {
        Activate: (self) => self.fire("Activated"),
        Deactivate: (self) => self.fire("Deactivated"),
    },
});

defineBehavior("Explosion", {});

defineBehavior("SpecialMesh", {});

// Light & effect defaults handled by reflection defaults.

// UserSettings() (GlobalSettings-like container of per-user services such as UserGameSettings).
const userSettings = new InstanceImpl("UserSettings");
userSettings.name = "UserSettings";
defineBehavior("UserSettings", {
    methods: {
        GetService: (self, name: string) => {
            let service = self.children.find((c) => c.ClassName === name);
            if (!service) {
                service = new InstanceImpl(name);
                service.name = name;
                service.setParent(self);
            }
            return service.proxy;
        },
        IsUserFeatureEnabled: () => false,
    },
});
defineBehavior("UserGameSettings", {
    methods: {
        GetCameraYInvertValue: () => 1,
        GetOnboardingCompleted: () => true,
        SetOnboardingCompleted: () => undefined,
        InFullScreen: () => false,
        InStudioMode: () => true,
    },
});
export function getUserSettings() {
    return userSettings.proxy;
}

export function runBindToClose() {
    for (const cb of closeCallbacks) cb();
}
