import { LuaError, LuaThread, RBX_TYPE, reportThreadError, resumeThread } from "./lua";

type Handler = (...args: unknown[]) => unknown;

export class RBXScriptConnection {
    declare readonly [RBX_TYPE]: string;
    Connected = true;
    constructor(
        private readonly signal: RBXScriptSignal,
        readonly handler: Handler,
        readonly once: boolean,
    ) {}
    Disconnect() {
        if (!this.Connected) return;
        this.Connected = false;
        this.signal._remove(this);
    }
    disconnect() {
        this.Disconnect();
    }
    toString() {
        return "Connection";
    }
}
Object.defineProperty(RBXScriptConnection.prototype, RBX_TYPE, {
    value: "RBXScriptConnection",
});

export class RBXScriptSignal {
    declare readonly [RBX_TYPE]: string;
    private connections: RBXScriptConnection[] = [];
    private waiters: ((args: unknown[]) => void)[] = [];

    constructor(
        readonly name = "Signal",
        private readonly onConnectionsChanged?: (count: number) => void,
    ) {}

    Connect(handler: Handler) {
        if (typeof handler !== "function")
            throw new LuaError("Attempt to connect failed: Passed value is not a function");
        const conn = new RBXScriptConnection(this, handler, false);
        this.connections.push(conn);
        this.onConnectionsChanged?.(this.connections.length);
        return conn;
    }
    connect(handler: Handler) {
        return this.Connect(handler);
    }
    ConnectParallel(handler: Handler) {
        return this.Connect(handler);
    }
    Once(handler: Handler) {
        const conn = new RBXScriptConnection(this, handler, true);
        this.connections.push(conn);
        this.onConnectionsChanged?.(this.connections.length);
        return conn;
    }
    /** Synchronous Wait cannot suspend JS; the compiler rewrites `.Wait()` to {@link WaitAsync} where possible. */
    Wait(): never {
        throw new LuaError(
            `${this.name}:Wait() was called from a context the Bun runtime could not make asynchronous ` +
                "(constructor, getter or value-returning function)",
        );
    }
    WaitAsync(): Promise<unknown[]> {
        return new Promise((resolve) => this.waiters.push(resolve));
    }

    _remove(conn: RBXScriptConnection) {
        const idx = this.connections.indexOf(conn);
        if (idx !== -1) {
            this.connections.splice(idx, 1);
            this.onConnectionsChanged?.(this.connections.length);
        }
    }

    get _connectionCount() {
        return this.connections.length;
    }

    _fire(...args: unknown[]) {
        if (this.connections.length > 0) {
            for (const conn of [...this.connections]) {
                if (!conn.Connected) continue;
                if (conn.once) conn.Disconnect();
                const thread = new LuaThread(conn.handler);
                const [ok, err, raw] = resumeThread(thread, args);
                if (!ok) reportThreadError(raw ?? err);
            }
        }
        if (this.waiters.length > 0) {
            const waiters = this.waiters;
            this.waiters = [];
            for (const w of waiters) w(args);
        }
    }

    _disconnectAll() {
        for (const conn of [...this.connections]) conn.Disconnect();
    }

    toString() {
        return "Signal " + this.name;
    }
}
Object.defineProperty(RBXScriptSignal.prototype, RBX_TYPE, {
    value: "RBXScriptSignal",
});
