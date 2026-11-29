import { LuaThread, reportThreadError, resumeThread } from "../runtime/lua";

type Fn = (...args: unknown[]) => unknown;

class Connection {
    Connected = true;
    _next: Connection | undefined;
    _prev: Connection | undefined;
    constructor(
        readonly _signal: Signal,
        readonly _fn: Fn,
        readonly _varargs: unknown[] | undefined,
    ) {}

    Disconnect() {
        if (!this.Connected) return;
        this.Connected = false;
        const next = this._next;
        const prev = this._prev;
        if (next) next._prev = prev;
        if (prev) prev._next = next;
        if (this._signal._head === this) this._signal._head = next;
    }
    disconnect() {
        this.Disconnect();
    }
    Reconnect() {
        if (this.Connected) return;
        this.Connected = true;
        const head = this._signal._head;
        if (head) head._prev = this;
        this._signal._head = this;
        this._next = head;
        this._prev = undefined;
    }
    reconnect() {
        this.Reconnect();
    }
}

class Signal {
    _head: Connection | undefined;
    RBXScriptConnection: { Disconnect(): void } | undefined;

    static new() {
        return new Signal();
    }
    static is(value: unknown) {
        return value instanceof Signal;
    }
    static wrap(rbxSignal: { Connect(fn: Fn): { Disconnect(): void } }) {
        const wrapper = new Signal();
        wrapper.RBXScriptConnection = rbxSignal.Connect((...args: unknown[]) => wrapper.Fire(...args));
        return wrapper;
    }

    Connect(fn: Fn, ...varargs: unknown[]) {
        const head = this._head;
        const cn = new Connection(this, fn, varargs.length > 0 ? varargs : undefined);
        cn._next = head;
        if (head) head._prev = cn;
        this._head = cn;
        return cn;
    }
    connect(fn: Fn, ...varargs: unknown[]) {
        return this.Connect(fn, ...varargs);
    }
    Once(fn: Fn, ...varargs: unknown[]) {
        const cn: Connection = this.Connect(
            (...args: unknown[]) => {
                cn.Disconnect();
                return fn(...args);
            },
            ...varargs,
        );
        return cn;
    }
    once(fn: Fn, ...varargs: unknown[]) {
        return this.Once(fn, ...varargs);
    }
    Fire(...args: unknown[]) {
        let cn = this._head;
        while (cn) {
            const callArgs = cn._varargs ? [...cn._varargs, ...args] : args;
            const [ok, err, raw] = resumeThread(new LuaThread(cn._fn), callArgs);
            if (!ok) reportThreadError(raw ?? err);
            cn = cn._next;
        }
    }
    fire(...args: unknown[]) {
        this.Fire(...args);
    }
    /** Async counterpart of Wait (the compiler rewrites `.Wait()` in async contexts to use it). */
    WaitAsync(): Promise<unknown[]> {
        return new Promise((resolve) => {
            const cn: Connection = this.Connect((...args: unknown[]) => {
                cn.Disconnect();
                resolve(args);
            });
        });
    }
    Wait(): never {
        throw new Error("Signal:Wait() cannot yield from a synchronous context in the Bun runtime");
    }
    wait(): never {
        return this.Wait();
    }
    DisconnectAll() {
        let cn = this._head;
        while (cn) {
            cn.Disconnect();
            cn = cn._next;
        }
    }
    disconnectAll() {
        this.DisconnectAll();
    }
    Destroy() {
        this.DisconnectAll();
        if (this.RBXScriptConnection) {
            this.RBXScriptConnection.Disconnect();
            this.RBXScriptConnection = undefined;
        }
    }
    destroy() {
        this.Destroy();
    }
}

export { Connection, Signal };
export default Signal;
