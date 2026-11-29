import { errorValue, LuaError, reportThreadError } from "./lua";
import { scheduler } from "./scheduler";

const Status = { Started: "Started", Resolved: "Resolved", Rejected: "Rejected" } as const;
type PromiseStatus = (typeof Status)[keyof typeof Status];
type Callback = (...values: unknown[]) => unknown;

/** roblox-ts promises let a synchronous caller read results that have already settled. */
export class RbxPromise {
    static readonly Status = Status;
    private status: PromiseStatus = Status.Started;
    private values: unknown[] = [];
    private listeners: (() => void)[] = [];
    private observed = false;

    constructor(executor: (resolve: Callback, reject: Callback) => unknown) {
        let resolutionStarted = false;
        const finishRejection = (...values: unknown[]) => this.finish(Status.Rejected, values);
        const reject = (...values: unknown[]) => {
            if (!resolutionStarted) finishRejection(...values);
        };
        const resolve = (...values: unknown[]) => {
            if (resolutionStarted || this.status !== Status.Started) return;
            resolutionStarted = true;
            const first = values[0];
            if (values.length === 1 && first instanceof RbxPromise) {
                if (first === this) finishRejection(new LuaError("A promise cannot resolve to itself"));
                else first.andThen((...results) => this.finish(Status.Resolved, results), finishRejection);
            } else if (values.length === 1 && first instanceof Promise) {
                void first.then((result) => this.finish(Status.Resolved, [result]), finishRejection);
            } else {
                this.finish(Status.Resolved, values);
            }
        };

        try {
            const result = executor(resolve, reject);
            if (result instanceof Promise) void result.catch((err) => reject(errorValue(err)));
        } catch (err) {
            reject(errorValue(err));
        }
    }

    static is(value: unknown): value is RbxPromise {
        return value instanceof RbxPromise;
    }

    static resolve(...values: unknown[]) {
        return new RbxPromise((resolve) => resolve(...values));
    }

    static try(callback: Callback, ...args: unknown[]) {
        return new RbxPromise((resolve) => resolve(callback(...args)));
    }

    static all(promises: RbxPromise[]) {
        return new RbxPromise((resolve, reject) => {
            const results: unknown[] = [];
            let remaining = promises.length;
            if (remaining === 0) resolve(results);
            promises.forEach((promise, index) => {
                promise.andThen((result) => {
                    results[index] = result;
                    if (--remaining === 0) resolve(results);
                }, reject);
            });
        });
    }

    andThen(onResolved: Callback, onRejected?: Callback): RbxPromise {
        return new RbxPromise((resolve, reject) => {
            this.observe(() => {
                try {
                    if (this.status === Status.Resolved) resolve(onResolved(...this.values));
                    else if (onRejected) resolve(onRejected(...this.values));
                    else reject(...this.values);
                } catch (err) {
                    reject(errorValue(err));
                }
            });
        });
    }

    awaitStatus(): [PromiseStatus, ...unknown[]] {
        if (this.status === Status.Started) throw new LuaError("Cannot synchronously wait on a pending Roblox promise");
        this.observed = true;
        return [this.status, ...this.values];
    }

    await(): [boolean, ...unknown[]] {
        const [status, ...values] = this.awaitStatus();
        return [status === Status.Resolved, ...values];
    }

    expect(): unknown {
        const [ok, result] = this.await();
        if (!ok) throw result;
        return result;
    }

    async waitForResult() {
        await new Promise<void>((resolve) => this.observe(resolve));
        return this.awaitStatus();
    }

    // Let JavaScript `await` pick up the first Lua return value.
    then(onResolved: Callback, onRejected: Callback) {
        return this.waitForResult().then(([status, value]) =>
            status === Status.Resolved ? onResolved(value) : onRejected(value),
        );
    }

    private observe(listener: () => void) {
        this.observed = true;
        if (this.status === Status.Started) this.listeners.push(listener);
        else listener();
    }

    private finish(status: PromiseStatus, values: unknown[]) {
        if (this.status !== Status.Started) return;
        this.status = status;
        this.values = values;
        for (const listener of this.listeners) listener();
        this.listeners.length = 0;
        if (this.status === Status.Rejected && !this.observed) {
            scheduler.defer(() => {
                if (!this.observed) reportThreadError(values[0]);
            });
        }
    }
}

export async function promiseAwaitAsync(value: unknown, method: "await" | "expect" | "awaitStatus") {
    if (!RbxPromise.is(value)) return (value as Record<string, () => unknown>)[method]();
    const [status, ...values] = await value.waitForResult();
    if (method === "awaitStatus") return [status, ...values];
    if (method === "await") return [status === Status.Resolved, ...values];
    if (status !== Status.Resolved) throw values[0];
    return values[0];
}
