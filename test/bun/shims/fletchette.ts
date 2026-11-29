import { rt } from "../runtime";
import { createInstance, type Instance } from "../runtime/instance";
import { LuaError } from "../runtime/lua";
import { getService } from "../runtime/services";
import Signal from "./lemon-signal";

const Players = getService("Players");

type Hint = { id: string; returnType: "void" | "value" | "none" };

function takeHint(): Hint {
    const r = rt as unknown as { fletchetteHint?: Hint };
    const hint = r.fletchetteHint ?? { id: `packet_${Math.random()}`, returnType: "none" };
    r.fletchetteHint = undefined;
    return hint;
}

type Fn = (...args: unknown[]) => unknown;

export class Environment {
    static IS_SERVER = true;
    static IS_VIRTUAL = false;
    static setVirtualState(value: boolean) {
        Environment.IS_VIRTUAL = value;
    }
}
export { Environment as FletchetteEnvironment };

export class PacketStorage {
    static getSignalRemote(id: string, isUnreliable?: boolean) {
        const remote = createInstance(isUnreliable ? "UnreliableRemoteEvent" : "RemoteEvent");
        remote.Name = id;
        return remote;
    }
    static getRequestRemote(id: string) {
        const remote = createInstance("RemoteFunction");
        remote.Name = id;
        return remote;
    }
}

abstract class AbstractPacket {
    abstract readonly className: string;
}

export class SignalPacket extends AbstractPacket {
    readonly className = "SignalPacket";
    readonly virtualClientHandlers = new Set<Fn>();
    readonly virtualServerHandlers = new Set<Fn>();
    readonly serverHandlers = new Set<Fn>();
    remoteEvent: Instance;

    constructor(
        readonly id: string,
        isUnreliable?: boolean,
    ) {
        super();
        this.remoteEvent = PacketStorage.getSignalRemote(id, isUnreliable);
    }
    toClient(_player: Instance, ...args: unknown[]) {
        if (Environment.IS_VIRTUAL) for (const h of this.virtualClientHandlers) h(...args);
    }
    toAllClients(...args: unknown[]) {
        if (Environment.IS_VIRTUAL) for (const h of this.virtualClientHandlers) h(...args);
    }
    toClientsInRadius(_position: unknown, _radius: number, ...args: unknown[]) {
        if (Environment.IS_VIRTUAL) for (const h of this.virtualClientHandlers) h(...args);
    }
    toClientsExcept(_player: Instance, ...args: unknown[]) {
        if (Environment.IS_VIRTUAL) for (const h of this.virtualClientHandlers) h(...args);
    }
    toClientsInList(players: Instance[], ...args: unknown[]) {
        for (const p of players) this.toClient(p, ...args);
    }
    /** Invokes the server handlers as if a client (Players.LocalPlayer, i.e. undefined) sent the message. */
    toServer(...args: unknown[]) {
        const handlers = Environment.IS_VIRTUAL ? this.virtualServerHandlers : this.serverHandlers;
        for (const h of handlers) h(Players.LocalPlayer, ...args);
    }
    private createHandler(set: Set<Fn>, handler: Fn) {
        set.add(handler);
        const conn = {
            Connected: true,
            Disconnect: () => {
                conn.Connected = false;
                set.delete(handler);
            },
        };
        return conn;
    }
    fromServer(handler: Fn) {
        return this.createHandler(this.virtualClientHandlers, handler);
    }
    fromClient(handler: Fn) {
        return this.createHandler(Environment.IS_VIRTUAL ? this.virtualServerHandlers : this.serverHandlers, handler);
    }
    destroy() {
        this.virtualClientHandlers.clear();
        this.virtualServerHandlers.clear();
        this.serverHandlers.clear();
        this.remoteEvent.Destroy();
    }
}

export class RequestPacket extends AbstractPacket {
    readonly className = "RequestPacket";
    virtualClientHandler?: Fn;
    virtualServerHandler?: Fn;
    remoteFunction: Instance;

    constructor(readonly id: string) {
        super();
        this.remoteFunction = PacketStorage.getRequestRemote(id);
    }
    toServer(...args: unknown[]) {
        if (this.virtualServerHandler === undefined)
            throw new LuaError(`No server handler for request packet ${this.id}`);
        return this.virtualServerHandler(Players.LocalPlayer, ...args);
    }
    toClient(player: Instance, ...args: unknown[]) {
        if (this.virtualClientHandler === undefined) {
            throw new LuaError(
                `Request packet ${this.id} cannot invoke a client: there are no clients in the Bun runtime`,
            );
        }
        void player;
        return this.virtualClientHandler(...args);
    }
    fromServer(handler: Fn) {
        this.virtualClientHandler = handler;
    }
    fromClient(handler: Fn) {
        this.virtualServerHandler = handler;
        this.remoteFunction.OnServerInvoke = handler;
    }
    destroy() {
        this.remoteFunction.Destroy();
    }
}

abstract class AbstractPropertyPacket<T> extends AbstractPacket {
    abstract set(value: T): void;
    abstract setFor(player: Instance, value: T): void;
    abstract clearFor(player: Instance): void;
    abstract get(player?: Instance): T;
    setFilter(predicate: (player: Instance) => boolean, value: T) {
        for (const player of Players.GetPlayers() as Instance[]) if (predicate(player)) this.setFor(player, value);
    }
    setForList(players: Instance[], value: T) {
        for (const p of players) this.setFor(p, value);
    }
    clearForList(players: Instance[]) {
        for (const p of players) this.clearFor(p);
    }
    clearFilter(predicate: (player: Instance) => boolean) {
        for (const player of Players.GetPlayers() as Instance[]) if (predicate(player)) this.clearFor(player);
    }
    getFor(player: Instance) {
        return this.get(player);
    }
}
export { AbstractPropertyPacket };
export default AbstractPropertyPacket;

export class PropertyPacket<T> extends AbstractPropertyPacket<T> {
    readonly className: string = "PropertyPacket";
    readonly signalPacket: SignalPacket;
    protected value: T | undefined;
    readonly changed = new Signal();
    perPlayer = new Map<Instance, T | undefined>();

    constructor(id: string, initialValue?: T, isUnreliable?: boolean) {
        super();
        this.signalPacket = new SignalPacket(id, isUnreliable);
        if (initialValue !== undefined) this.value = initialValue;
    }
    set(value: T) {
        this.value = value;
        this.perPlayer.clear();
        this.changed.Fire(value);
    }
    setTop(value: T) {
        this.value = value;
        this.changed.Fire(value);
    }
    setFor(player: Instance, value: T) {
        if (player.Parent !== undefined) this.perPlayer.set(player, value);
    }
    clearFor(player: Instance) {
        this.perPlayer.delete(player);
    }
    get(player?: Instance): T {
        if (player !== undefined) return (this.perPlayer.get(player) ?? this.value) as T;
        return this.value as T;
    }
    observe(handler: (value: T) => void) {
        if (this.value !== undefined) handler(this.value);
        return this.changed.Connect((v) => handler(v as T));
    }
    destroy() {
        this.signalPacket.destroy();
    }
}

export class BatchedPropertyPacket<T> extends PropertyPacket<T> {
    readonly className = "BatchedPropertyPacket";
}

type SetChange<T> = { type: "add" | "delete"; value: T };

export class ExactSetPropertyPacket<T> extends AbstractPropertyPacket<Set<T>> {
    readonly className = "ExactSetPropertyPacket";
    readonly signalPacket: SignalPacket;
    private state: Set<T>;
    private readonly changed = new Signal();
    private perPlayer = new Map<Instance, Set<T>>();

    constructor(id: string, initialValues?: ReadonlySet<T>, isUnreliable?: boolean) {
        super();
        this.signalPacket = new SignalPacket(id, isUnreliable);
        this.state = new Set(initialValues ?? []);
    }
    private dispatch(changes: SetChange<T>[], full: boolean) {
        this.changed.Fire(new Set(this.state), { full, changes });
    }
    getSnapshot() {
        return new Set(this.state);
    }
    get(player?: Instance) {
        if (player !== undefined) {
            const s = this.perPlayer.get(player);
            if (s) return new Set(s);
        }
        return new Set(this.state);
    }
    set(values: Set<T>) {
        this.state = new Set(values);
        this.perPlayer.clear();
        this.dispatch(
            [...this.state].map((value) => ({ type: "add", value })),
            true,
        );
    }
    setFor(player: Instance, value: Set<T>) {
        this.perPlayer.set(player, new Set(value));
    }
    add(value: T) {
        if (this.state.has(value)) return false;
        this.state.add(value);
        this.dispatch([{ type: "add", value }], false);
        return true;
    }
    delete(value: T) {
        if (!this.state.delete(value)) return false;
        this.dispatch([{ type: "delete", value }], false);
        return true;
    }
    clear() {
        const removed = [...this.state];
        this.state.clear();
        this.dispatch(
            removed.map((value) => ({ type: "delete", value })),
            false,
        );
    }
    clearFor(player: Instance) {
        this.perPlayer.delete(player);
    }
    observe(handler: (snapshot: Set<T>, diff: unknown) => void) {
        handler(new Set(this.state), { full: true, changes: [...this.state].map((value) => ({ type: "add", value })) });
        return this.changed.Connect((s, d) => handler(s as Set<T>, d));
    }
    destroy() {
        this.signalPacket.destroy();
    }
}

class AbstractMapPropertyPacket<K, V> extends AbstractPropertyPacket<Map<K, V>> {
    readonly className: string = "AbstractMapPropertyPacket";
    readonly signalPacket: SignalPacket;
    protected state: Map<K, V>;
    protected readonly changed = new Signal();
    protected perPlayer = new Map<Instance, Map<K, V>>();

    constructor(id: string, initialEntries?: ReadonlyMap<K, V>, isUnreliable?: boolean) {
        super();
        this.signalPacket = new SignalPacket(id, isUnreliable);
        this.state = new Map(initialEntries ?? []);
    }
    protected dispatch(changes: unknown[], full: boolean) {
        this.changed.Fire(new Map(this.state), { full, changes });
    }
    getSnapshot() {
        return new Map(this.state);
    }
    getEntry(key: K) {
        return this.state.get(key);
    }
    get(player?: Instance) {
        if (player !== undefined) {
            const m = this.perPlayer.get(player);
            if (m) return new Map(m);
        }
        return new Map(this.state);
    }
    set(entries: Map<K, V>) {
        this.state = new Map(entries);
        this.perPlayer.clear();
        this.dispatch(
            [...this.state].map(([key, value]) => ({ type: "set", key, value })),
            true,
        );
    }
    setFor(player: Instance, value: Map<K, V>) {
        this.perPlayer.set(player, new Map(value));
    }
    setEntry(key: K, value: V) {
        this.state.set(key, value);
        this.dispatch([{ type: "set", key, value }], false);
    }
    setEntries(entries: Map<K, V>) {
        const changes: unknown[] = [];
        for (const [key, value] of entries) {
            this.state.set(key, value);
            changes.push({ type: "set", key, value });
        }
        this.dispatch(changes, false);
    }
    deleteEntry(key: K) {
        if (!this.state.delete(key)) return false;
        this.dispatch([{ type: "delete", key }], false);
        return true;
    }
    setAndDeleteEntries(entriesToSet?: Map<K, V>, keysToDelete?: Set<K>) {
        const changes: unknown[] = [];
        for (const [key, value] of entriesToSet ?? []) {
            this.state.set(key, value);
            changes.push({ type: "set", key, value });
        }
        for (const key of keysToDelete ?? []) {
            if (this.state.delete(key)) changes.push({ type: "delete", key });
        }
        this.dispatch(changes, false);
    }
    clear() {
        const keys = [...this.state.keys()];
        this.state.clear();
        this.dispatch(
            keys.map((key) => ({ type: "delete", key })),
            false,
        );
    }
    clearFor(player: Instance) {
        this.perPlayer.delete(player);
    }
    observe(handler: (snapshot: Map<K, V>, diff: unknown) => void) {
        handler(new Map(this.state), {
            full: true,
            changes: [...this.state].map(([key, value]) => ({ type: "set", key, value })),
        });
        return this.changed.Connect((s, d) => handler(s as Map<K, V>, d));
    }
    destroy() {
        this.signalPacket.destroy();
    }
}

export class ExactMapPropertyPacket<K, V> extends AbstractMapPropertyPacket<K, V> {
    readonly className = "ExactMapPropertyPacket";
}
export class ShallowMapPropertyPacket<K, V> extends AbstractMapPropertyPacket<K, V> {
    readonly className = "ShallowMapPropertyPacket";
}

// Macros

export function signal(isUnreliable?: boolean) {
    return new SignalPacket(takeHint().id, isUnreliable);
}
export function request() {
    return new RequestPacket(takeHint().id);
}
export function property<T>(initialValue?: T, isUnreliable?: boolean) {
    return new PropertyPacket<T>(takeHint().id, initialValue, isUnreliable);
}
export function batchedProperty<T>(_batchIntervalMs: number, initialValue?: T, isUnreliable?: boolean) {
    return new BatchedPropertyPacket<T>(takeHint().id, initialValue, isUnreliable);
}
export function exactMapProperty<K, V>(initialEntries?: Map<K, V>, isUnreliable?: boolean) {
    return new ExactMapPropertyPacket<K, V>(takeHint().id, initialEntries, isUnreliable);
}
export const primitiveMapProperty = exactMapProperty;
export function exactSetProperty<T>(initialValues?: Set<T>, isUnreliable?: boolean) {
    return new ExactSetPropertyPacket<T>(takeHint().id, initialValues, isUnreliable);
}
export function shallowMapProperty<K, V>(initialEntries?: Map<K, V>, isUnreliable?: boolean) {
    return new ShallowMapPropertyPacket<K, V>(takeHint().id, initialEntries, isUnreliable);
}
export const shallowObjectMapProperty = shallowMapProperty;
export function signalOrRequest(isUnreliable?: boolean) {
    const hint = takeHint();
    if (hint.returnType === "value") return new RequestPacket(hint.id);
    return new SignalPacket(hint.id, isUnreliable);
}
export function packet<T>(options?: { initialValue?: T; isUnreliable?: boolean; batchIntervalMs?: number }) {
    const hint = takeHint();
    if (hint.returnType === "void") return new SignalPacket(hint.id, options?.isUnreliable);
    if (hint.returnType === "value") return new RequestPacket(hint.id);
    if (options?.batchIntervalMs !== undefined) {
        return new BatchedPropertyPacket<T>(hint.id, options.initialValue, options.isUnreliable);
    }
    return new PropertyPacket<T>(hint.id, options?.initialValue, options?.isUnreliable);
}
