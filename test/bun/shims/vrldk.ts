import { CFrame, Color3, TweenInfo, Vector3 } from "../runtime/datatypes";
import { Enum } from "../runtime/enum";
import { createInstance, implOf, type Instance } from "../runtime/instance";
import { LuaError, luaTostring, luaTypeOf, print, string, warn } from "../runtime/lua";
import { task } from "../runtime/scheduler";
import { getService } from "../runtime/services";
import StringBuilder from "./stringbuilder";
import Signal from "./lemon-signal";

const Debris = getService("Debris");
const Players = getService("Players");
const TweenService = getService("TweenService");
const Workspace = getService("Workspace");
const CollectionService = getService("CollectionService");

// InstanceInfo

const infoPerInstance = new Map<Instance, Record<string, unknown>>();

function createInfo(instance: Instance) {
    const info: Record<string, unknown> = {};
    instance.Destroying.Once(() => infoPerInstance.delete(instance));
    infoPerInstance.set(instance, info);
    return info;
}

export function setInstanceInfo(instance: Instance, key: string, value: unknown) {
    const info = infoPerInstance.get(instance) ?? createInfo(instance);
    info[key] = value;
    return info;
}

export function getAllInstanceInfo(instance: Instance) {
    return infoPerInstance.get(instance) ?? createInfo(instance);
}

export function getInstanceInfo(instance: Instance, key: string) {
    return infoPerInstance.get(instance)?.[key];
}

// BasePartUtils

export function weld(part0: Instance, part1: Instance) {
    const w = createInstance("ManualWeld", part0);
    w.Name = part0.Name + "_Weld_" + part1.Name;
    w.C0 = (part0.CFrame as CFrame).Inverse().mul(part1.CFrame as CFrame);
    w.Part0 = part0;
    w.Part1 = part1;
    return w;
}

export function weldParts(parts: Instance[], primary: Instance) {
    for (const part of parts) {
        if (part.IsA("BasePart") && part !== primary) {
            const w = createInstance("WeldConstraint");
            w.Enabled = true;
            w.Part0 = part;
            w.Part1 = primary;
            w.Parent = part;
            part.Anchored = false;
        }
    }
}

export function weldModel(model: Instance) {
    if (model.PrimaryPart !== undefined) {
        weldParts(model.GetDescendants(), model.PrimaryPart);
        return model.PrimaryPart;
    }
    throw new LuaError("No PrimaryPart found for model " + model.Name);
}

const colors = [
    new Color3(1, 0, 0),
    new Color3(1, 1, 0),
    new Color3(0, 1, 0),
    new Color3(0, 1, 1),
    new Color3(0, 0, 1),
    new Color3(1, 0, 1),
];

export function rainbowEffect(basePart: Instance, dur: number) {
    const tweens = colors.map((color) => TweenService.Create(basePart, new TweenInfo(dur), { Color: color }));
    let currentIndex = 0;
    let endRainbow: () => void = () => undefined;
    const playNextTween = () => {
        if (basePart !== undefined && basePart.Parent !== undefined) tweens[currentIndex].Play();
        else endRainbow();
    };
    const size = tweens.length;
    const connections = tweens.map((tween: Instance, index: number) =>
        tween.Completed.Connect(() => {
            currentIndex = (index + 1) % size;
            playNextTween();
        }),
    );
    endRainbow = () => connections.forEach((c: { Disconnect(): void }) => c.Disconnect());
    playNextTween();
    return endRainbow;
}

export function revertSurfaces(part: Instance) {
    for (const face of ["Top", "Bottom", "Left", "Right", "Front", "Back"]) {
        part[`${face}Surface`] = Enum.SurfaceType.Studs;
    }
}

export function isInside(position: Vector3, volumeCenter: CFrame, volumeSize: Vector3) {
    const v3 = volumeCenter.PointToObjectSpace(position) as Vector3;
    return (
        Math.abs(v3.X) <= volumeSize.X / 2 && Math.abs(v3.Y) <= volumeSize.Y / 2 && Math.abs(v3.Z) <= volumeSize.Z / 2
    );
}

export function isInsidePart(position: Vector3, part: Instance | undefined) {
    if (part === undefined) return false;
    return isInside(position, part.CFrame, part.Size);
}

export function isCompletelyInside(cframe: CFrame, size: Vector3, part: Instance) {
    size = size.div(2);
    for (const x of [1, -1]) {
        for (const y of [1, -1]) {
            for (const z of [1, -1]) {
                const corner = cframe.mul(new CFrame(size.X * x, size.Y * y, size.Z * z));
                if (!isInsidePart(corner.Position, part)) return false;
            }
        }
    }
    return true;
}

export function findBaseParts(instance: Instance, name: string) {
    return instance.GetDescendants().filter((v: Instance) => v.Name === name && v.IsA("BasePart"));
}

export function playSoundAtPart(basePart: Instance, sound: Instance | string | number, volume?: number) {
    let soundInstance: Instance;
    if (luaTypeOf(sound) === "Instance") {
        soundInstance = (sound as Instance).Clone();
    } else {
        soundInstance = createInstance("Sound");
        soundInstance.SoundId = typeof sound === "string" ? sound : "rbxassetid://" + luaTostring(sound);
    }
    if (volume !== undefined) soundInstance.Volume = volume;
    soundInstance.Parent = basePart;
    soundInstance.Ended.Once(() => Debris.AddItem(soundInstance, 0.05));
    soundInstance.Stopped.Once(() => Debris.AddItem(soundInstance, 0.05));
    soundInstance.Play();
}

export function addTouchInterest(basePart: Instance) {
    basePart.CanTouch = true;
    basePart.Touched.Connect(() => undefined);
    return basePart.FindFirstChildOfClass("TouchTransmitter");
}

export function getHumanoidsInArea(humanoids: Instance[], area: Instance) {
    area.Touched.Connect(() => undefined);
    const inArea: Instance[] = [];
    for (const otherPart of area.GetTouchingParts() as Instance[]) {
        if (otherPart.Parent) {
            const humanoid = otherPart.Parent.FindFirstChildOfClass("Humanoid");
            if (humanoid && humanoids.includes(humanoid)) inArea.push(humanoid);
        }
    }
    return inArea;
}

export function getPlayer(part: Instance) {
    if (part.Name !== "HumanoidRootPart") return undefined;
    const character = part.Parent;
    if (character === undefined) return undefined;
    return Players.GetPlayerFromCharacter(character) ?? undefined;
}

export function spawnExplosion(position: Vector3, part?: Instance) {
    if (part === undefined) {
        part = createInstance("Part");
        part.Transparency = 1;
        part.Anchored = true;
        part.CanCollide = false;
        part.Position = position;
        part.Parent = Workspace;
    }
    const explosion = createInstance("Explosion");
    explosion.DestroyJointRadiusPercent = 0;
    explosion.ExplosionType = Enum.ExplosionType.NoCraters;
    explosion.Position = position;
    explosion.BlastRadius = 0;
    explosion.Parent = part;
    Debris.AddItem(part, 4);
}

// CollectionCleaner

export function observeTagAdded(
    tag: string,
    callback: (instance: Instance) => (() => void) | void,
    workspaceOnly = false,
) {
    const check = (instance: Instance) => {
        if (workspaceOnly === true && !instance.IsDescendantOf(Workspace)) return;
        const cleanup = callback(instance);
        if (cleanup !== undefined) {
            const connection = instance.AncestryChanged.Connect((_: unknown, parent: unknown) => {
                if (parent === undefined) {
                    cleanup();
                    connection.Disconnect();
                }
            });
        }
    };
    const connection = CollectionService.GetInstanceAddedSignal(tag).Connect(check);
    for (const instance of CollectionService.GetTagged(tag) as Instance[]) check(instance);
    return connection;
}

export function observeTag(
    tag: string,
    addedCallback: (instance: Instance) => (() => void) | void,
    removedCallback: (instance: Instance) => void,
) {
    const connection1 = observeTagAdded(tag, addedCallback);
    const connection2 = CollectionService.GetInstanceRemovedSignal(tag).Connect((instance: Instance) => {
        if (!instance.IsA("BasePart")) return;
        removedCallback(instance);
    });
    return () => {
        connection1.Disconnect();
        connection2.Disconnect();
    };
}

// InstanceUtils

export function destroyInstance(instance: Instance | undefined, delayBeforeDestruction?: number) {
    const destroy = () => instance?.Destroy();
    if (delayBeforeDestruction) task.delay(delayBeforeDestruction, destroy);
    else destroy();
}

export function findChildren(instance: Instance, name: string) {
    return instance.GetChildren().filter((c: Instance) => c.Name === name);
}

export function findModels(instance: Instance): Instance[] {
    let models: Instance[] = [];
    for (const child of instance.GetChildren() as Instance[]) {
        if (child.IsA("Folder")) models = [...models, ...findModels(child)];
        else if (child.IsA("Model")) models.push(child);
    }
    return models;
}

// NumberAbbreviations / StringUtils / TimeUtils / UIUtils

export function convertToHHMMSS(seconds: number) {
    const minutes = (seconds - (((seconds % 60) + 60) % 60)) / 60;
    const hours = (minutes - (((minutes % 60) + 60) % 60)) / 60;
    return (
        string.format("%02i", hours) +
        ":" +
        string.format("%02i", minutes - hours * 60) +
        ":" +
        string.format("%02i", seconds - minutes * 60)
    );
}

export function convertToMMSS(seconds: number) {
    const remainder = seconds - Math.floor(seconds / 60) * 60;
    return (
        luaTostring(Math.floor(seconds / 60)) +
        ":" +
        (remainder < 10 ? "0" + luaTostring(remainder) : luaTostring(remainder))
    );
}

export function combineHumanReadable(...strings: string[]) {
    let label = "";
    let i = 1;
    let size = strings.length;
    for (const c of strings) {
        if (c === "") {
            size -= 1;
            continue;
        }
        label += c;
        if (i < size) label += ", ";
        i += 1;
    }
    return label;
}

export function buildRichText(
    builder: StringBuilder | undefined,
    text: string,
    color?: Color3,
    size?: number,
    weight?: string | number,
) {
    if (builder === undefined) builder = new StringBuilder("<font");
    else builder.append("<font");
    if (color !== undefined) builder.append(` color="#${color.ToHex()}"`);
    if (size !== undefined) builder.append(` size="${luaTostring(size)}"`);
    if (weight !== undefined) builder.append(` weight="${luaTostring(weight)}"`);
    return builder.append(`>${luaTostring(text)}</font>`);
}

export function formatRichText(text: string, color?: Color3, size?: number, weight?: string | number) {
    return buildRichText(new StringBuilder(), text, color, size, weight).toString();
}

export function buildGradient(text: string, color1: Color3, color2: Color3) {
    const builder = new StringBuilder();
    const size = text.length;
    for (let i = 1; i <= size; i++) buildRichText(builder, string.sub(text, i, i), color1.Lerp(color2, i / size));
    return builder;
}

export function formatGradient(text: string, color1: Color3, color2: Color3) {
    return buildGradient(text, color1, color2).toString();
}

export function simpleInterval(callback: () => void, interval: number) {
    let active = true;
    const loop = () => {
        if (!active) return;
        callback();
        task.delay(interval, loop);
    };
    loop();
    return () => {
        active = false;
    };
}

export function variableInterval(callback: () => void, options: { interval: number }) {
    let active = true;
    const loop = () => {
        if (!active) return;
        callback();
        task.delay(options.interval, loop);
    };
    loop();
    return () => {
        active = false;
    };
}

export function setColor(object: Instance, color: Color3, deepColor?: boolean) {
    if (object.FindFirstChild("ColorIndependent")) return;
    if (object.IsA("UIStroke")) object.Color = color;
    else if (object.IsA("GuiObject")) object.BackgroundColor3 = color;
    if (deepColor && object.IsA("TextLabel")) object.TextColor3 = color;
}

export function paintObjects(objectsDirectory: Instance, color: Color3, deepPaint?: boolean) {
    setColor(objectsDirectory, color, deepPaint);
    for (const v of objectsDirectory.GetDescendants() as Instance[]) setColor(v, color, deepPaint);
}

// RigUtils / PlayerUtils

export function loadAnimation(controller: Instance, animationId: number | string) {
    const animation = createInstance("Animation");
    animation.AnimationId = typeof animationId === "number" ? "rbxassetid://" + luaTostring(animationId) : animationId;
    return controller.FindFirstChildOfClass("Animator")?.LoadAnimation(animation);
}

export function stopAllAnimations(humanoid: Instance) {
    const animator = humanoid.FindFirstChildOfClass("Animator");
    if (animator) {
        for (const track of animator.GetPlayingAnimationTracks() as Instance[]) {
            track.Stop();
            track.Destroy();
        }
    }
}

export function getNearestHumanoid(humanoids: Instance[], origin: Vector3) {
    let nearestDist = 999;
    let nearest: Instance | undefined;
    for (const humanoid of humanoids) {
        if (humanoid.RootPart) {
            const dist = (humanoid.RootPart.Position as Vector3).sub(origin).Magnitude;
            if (dist < nearestDist) {
                nearestDist = dist;
                nearest = humanoid;
            }
        }
    }
    return nearest;
}

export function getNearbyHumanoids(humanoids: Instance[], origin: Vector3, radius: number) {
    return humanoids.filter((h) => h.RootPart && (h.RootPart.Position as Vector3).sub(origin).Magnitude <= radius);
}

export function getCharacter(player: Instance | undefined) {
    return player?.Character;
}
export function getHumanoid(player: Instance | undefined) {
    return getCharacter(player)?.FindFirstChildOfClass("Humanoid");
}
export function getRootPart(player: Instance | undefined) {
    return getHumanoid(player)?.RootPart;
}
export function getAnimator(player: Instance | undefined) {
    return getHumanoid(player)?.FindFirstChildOfClass("Animator");
}
export function getHealth(player: Instance | undefined) {
    const humanoid = getHumanoid(player);
    return humanoid ? (humanoid.Health as number) : 0;
}
export function isDead(player: Instance | undefined) {
    return getHealth(player) <= 0;
}
export function getAllPlayerHumanoids() {
    const humanoids: Instance[] = [];
    for (const player of Players.GetPlayers() as Instance[]) {
        const humanoid = getHumanoid(player);
        if (humanoid) humanoids.push(humanoid);
    }
    return humanoids;
}
export function getNearestPlayerHumanoid(origin: Vector3) {
    return getNearestHumanoid(getAllPlayerHumanoids(), origin);
}
export function getNearbyPlayerHumanoids(origin: Vector3, radius: number) {
    return getNearbyHumanoids(getAllPlayerHumanoids(), origin, radius);
}
export function getPlayerHumanoidsInArea(area: Instance) {
    return getHumanoidsInArea(getAllPlayerHumanoids(), area);
}
export function isAllPlayersDead() {
    return (Players.GetPlayers() as Instance[]).every((p) => isDead(p));
}
export function playAnimationForPlayer(player: Instance, animationId: number | string) {
    const humanoid = getHumanoid(player);
    if (humanoid === undefined) return false;
    const track = loadAnimation(humanoid, animationId);
    if (track === undefined) return false;
    track.Play();
    return true;
}

// Streaming

export namespace Streaming {
    export let streamingRadius = 64;
    export function fireNearby(remote: Instance | undefined, ...args: unknown[]) {
        if (remote === undefined) return;
        const parent = remote.Parent;
        if (parent === undefined || !parent.IsA("BasePart")) return;
        const position = parent.Position as Vector3;
        for (const player of Players.GetPlayers() as Instance[]) {
            const primary = player.Character?.PrimaryPart;
            if (primary === undefined) continue;
            if (position.sub(primary.Position).Magnitude < streamingRadius) remote.FireClient(player, ...args);
        }
    }
    export function onModelStreamIn(model: Instance, callback: (primaryPart: Instance) => (() => void) | void) {
        const load = () => {
            const primaryPart = model.PrimaryPart;
            if (primaryPart === undefined) return;
            const cleanup = callback(primaryPart);
            if (cleanup !== undefined) {
                const connection = primaryPart.AncestryChanged.Connect((_: unknown, parent: unknown) => {
                    if (parent === undefined) {
                        cleanup();
                        connection.Disconnect();
                    }
                });
            }
        };
        const connection = model.GetPropertyChangedSignal("PrimaryPart").Connect(load);
        load();
        return connection;
    }
    export function createStreamableRemote(root: Instance, isUnreliable?: boolean) {
        const parent = root.PrimaryPart;
        if (parent === undefined) throw new LuaError("Root must be a model or part with a primary part.");
        const remote = createInstance(isUnreliable === true ? "UnreliableRemoteEvent" : "RemoteEvent");
        remote.Name = "StreamableRemoteEvent";
        remote.Parent = parent;
        return (...args: unknown[]) => fireNearby(remote, ...args);
    }
    export function onStreamableRemote(root: Instance, callback: (...args: unknown[]) => void) {
        onModelStreamIn(root, (primaryPart) => {
            const remote = primaryPart.WaitForChild("StreamableRemoteEvent");
            if (remote === undefined) return;
            const connection = remote.OnClientEvent.Connect(callback);
            return () => connection.Disconnect();
        });
    }
}

// ProfileManager (with an in-memory ProfileService)

/** ProfileService's DeepCopyTable: copies tables recursively and drops metatables (class prototypes). */
function deepCopy<T>(value: T): T {
    if (typeof value !== "object" || value === null) return value;
    if (implOf(value) !== undefined) return value;
    if (luaTypeOf(value) !== "table") return value; // Roblox datatypes are immutable values
    if (Array.isArray(value)) return value.map(deepCopy) as T;
    if (value instanceof Map) return new Map([...value].map(([k, v]) => [k, deepCopy(v)])) as T;
    if (value instanceof Set) return new Set(value) as T;
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) out[k] = deepCopy(v);
    return out as T;
}

function reconcile(target: Record<string, unknown> | Map<unknown, unknown>, template: unknown) {
    if (template instanceof Map) {
        if (!(target instanceof Map)) return;
        for (const [k, v] of template) {
            if (!target.has(k)) target.set(k, deepCopy(v));
            else {
                const existing = target.get(k);
                if (typeof v === "object" && v !== null && typeof existing === "object" && existing !== null)
                    reconcile(existing as Record<string, unknown>, v);
            }
        }
        return;
    }
    if (typeof template !== "object" || template === null || Array.isArray(template)) return;
    if (luaTypeOf(template) !== "table") return;
    const t = target as Record<string, unknown>;
    for (const [k, v] of Object.entries(template)) {
        if (typeof k !== "string") continue;
        if (t[k] === undefined) t[k] = deepCopy(v);
        else if (
            typeof v === "object" &&
            v !== null &&
            !Array.isArray(v) &&
            typeof t[k] === "object" &&
            t[k] !== null
        ) {
            reconcile(t[k] as Record<string, unknown>, v);
        }
    }
}

class MemoryProfile<T extends object> {
    Data: T;
    MetaData: Record<string, unknown>;
    UserIds: number[] = [];
    private active = true;
    private releaseListeners: (() => void)[] = [];

    constructor(
        private readonly store: MemoryProfileStore<T>,
        readonly key: string,
        data: T,
    ) {
        this.Data = data;
        const now = Date.now() / 1000;
        this.MetaData = {
            ProfileCreateTime: now,
            SessionLoadCount: 1,
            ActiveSession: [0, game()],
            MetaTags: {},
            MetaTagsLatest: {},
        };
    }
    Reconcile() {
        reconcile(this.Data as Record<string, unknown>, this.store.template);
    }
    Release() {
        if (!this.active) return;
        this.active = false;
        this.store.persist(this);
        this.store.active.delete(this.key);
        for (const l of this.releaseListeners) l();
    }
    Save() {
        this.store.persist(this);
    }
    IsActive() {
        return this.active;
    }
    ListenToRelease(listener: () => void) {
        this.releaseListeners.push(listener);
        return { Disconnect: () => (this.releaseListeners = this.releaseListeners.filter((l) => l !== listener)) };
    }
    ListenToHopReady(listener: () => void) {
        listener();
        return { Disconnect: () => undefined };
    }
    AddUserId(id: number) {
        if (!this.UserIds.includes(id)) this.UserIds.push(id);
    }
    RemoveUserId(id: number) {
        this.UserIds = this.UserIds.filter((u) => u !== id);
    }
    SetMetaTag(tag: string, value: unknown) {
        (this.MetaData.MetaTags as Record<string, unknown>)[tag] = value;
    }
    GetMetaTag(tag: string) {
        return (this.MetaData.MetaTags as Record<string, unknown>)[tag];
    }
    Identify() {
        return `[Store:"${this.store.name}";Key:"${this.key}"]`;
    }
    ClearGlobalUpdates() {}
    OverwriteAsync() {
        this.store.persist(this);
    }
    GlobalUpdates = {
        GetActiveUpdates: () => [],
        GetLockedUpdates: () => [],
        ListenToNewActiveUpdate: () => ({ Disconnect: () => undefined }),
        ListenToNewLockedUpdate: () => ({ Disconnect: () => undefined }),
        LockActiveUpdate: () => undefined,
        ClearLockedUpdate: () => undefined,
    };
}

function game() {
    return 0;
}

class MemoryProfileStore<T extends object> {
    readonly saved = new Map<string, T>();
    readonly active = new Map<string, MemoryProfile<T>>();
    readonly Mock: MemoryProfileStore<T> | undefined;

    constructor(
        readonly name: string,
        readonly template: T,
        isMock = false,
    ) {
        this.Mock = isMock ? undefined : new MemoryProfileStore(name, template, true);
    }
    persist(profile: MemoryProfile<T>) {
        this.saved.set(profile.key, profile.Data);
    }
    LoadProfileAsync(key: string, _notReleasedHandler?: unknown) {
        const existing = this.active.get(key);
        if (existing) {
            existing.Release();
        }
        const data = this.saved.get(key) ?? deepCopy(this.template);
        const profile = new MemoryProfile(this, key, data);
        this.active.set(key, profile);
        return profile;
    }
    ViewProfileAsync(key: string) {
        const data = this.saved.get(key);
        if (data === undefined) return undefined;
        return new MemoryProfile(this, key, data);
    }
    GlobalUpdateProfileAsync() {
        return undefined;
    }
    WipeProfileAsync(key: string) {
        this.saved.delete(key);
        return true;
    }
}

export const ProfileService = {
    GetProfileStore<T extends object>(name: string | { Name: string }, template: T) {
        return new MemoryProfileStore(typeof name === "string" ? name : name.Name, template);
    },
    ServiceLocked: false,
    IssueSignal: new Signal(),
    CorruptionSignal: new Signal(),
    CriticalStateSignal: new Signal(),
};

export class ProfileManager<T extends object> {
    readonly loadedProfiles = new Map<string, MemoryProfile<T>>();
    readonly viewedProfiles = new Map<string, MemoryProfile<T>>();
    readonly awaitingOperations = new Map<string, unknown>();
    readonly profileStore: MemoryProfileStore<T>;

    constructor(
        readonly name: string,
        readonly template: T,
    ) {
        this.profileStore = ProfileService.GetProfileStore(name, template);
    }

    load(profileKey: string) {
        const t = Date.now();
        const cached = this.loadedProfiles.get(profileKey);
        if (cached !== undefined) return cached;
        const profile = this.profileStore.LoadProfileAsync(profileKey);
        this.loadedProfiles.set(profileKey, profile);
        const delta = (Date.now() - t) / 1000;
        profile.Reconcile();
        print("Loaded profile " + profileKey + " in " + luaTostring(Math.floor(delta * 100) / 100) + "s");
        return profile;
    }

    view(profileKey: string) {
        const cached = this.loadedProfiles.get(profileKey) ?? this.viewedProfiles.get(profileKey);
        if (cached !== undefined) return cached;
        const profile = this.profileStore.ViewProfileAsync(profileKey);
        if (profile !== undefined) this.viewedProfiles.set(profileKey, profile);
        print("Viewed profile " + profileKey + " in 0s");
        return profile;
    }

    unload(profileKey: string) {
        const profile = this.loadedProfiles.get(profileKey);
        profile?.Release();
        const success = this.loadedProfiles.delete(profileKey);
        if (success) print("Unloaded profile " + profileKey);
        else warn("Could not unload profile " + profileKey);
        return success;
    }

    save(profileKey: string) {
        const profile = this.loadedProfiles.get(profileKey);
        if (profile !== undefined) {
            profile.Save();
            return true;
        }
        return false;
    }
}

export { CFrame };
