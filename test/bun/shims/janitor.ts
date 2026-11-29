import { isInstance, type Instance } from "../runtime/instance";
import { LuaThread } from "../runtime/lua";
import { task } from "../runtime/scheduler";

type Cleanup = { object: unknown; method: unknown };

function runCleanup({ object, method }: Cleanup) {
    if (method === true) {
        if (object instanceof LuaThread) task.cancel(object);
        else (object as () => void)();
        return;
    }
    if (typeof method === "function") {
        (method as (o: unknown) => void).call(object, object);
        return;
    }
    const methodName =
        (method as string | undefined) ??
        (typeof object === "function"
            ? undefined
            : isInstance(object)
              ? "Destroy"
              : typeof (object as { Disconnect?: unknown }).Disconnect === "function"
                ? "Disconnect"
                : "Destroy");
    if (methodName === undefined) {
        (object as () => void)();
        return;
    }
    const fn = (object as Record<string, unknown>)[methodName];
    if (typeof fn === "function") fn.call(object);
}

export class Janitor {
    private readonly entries = new Map<unknown, Cleanup>();
    private readonly order: unknown[] = [];
    private autoIndex = 0;

    Add<O>(object: O, methodName?: unknown, index?: unknown): O {
        const key = index ?? `__auto${this.autoIndex++}`;
        if (index !== undefined && this.entries.has(index)) this.Remove(index);
        if (methodName === undefined && typeof object === "function") methodName = true;
        this.entries.set(key, { object, method: methodName });
        this.order.push(key);
        return object;
    }
    AddPromise<O>(promise: O) {
        return this.Add(promise, "cancel");
    }
    Remove(index: unknown) {
        const entry = this.entries.get(index);
        if (entry) {
            this.entries.delete(index);
            this.order.splice(this.order.indexOf(index), 1);
            runCleanup(entry);
        }
        return this;
    }
    RemoveNoClean(index: unknown) {
        if (this.entries.delete(index)) this.order.splice(this.order.indexOf(index), 1);
        return this;
    }
    Get(index: unknown) {
        return this.entries.get(index)?.object;
    }
    Cleanup() {
        while (this.order.length > 0) {
            const key = this.order.pop()!;
            const entry = this.entries.get(key);
            this.entries.delete(key);
            if (entry) runCleanup(entry);
        }
    }
    /** Like the Luau original (`table.clear(self)` + `setmetatable(self, nil)`): the janitor becomes unusable. */
    Destroy() {
        this.Cleanup();
        for (const key of Object.keys(this)) delete (this as Record<string, unknown>)[key];
        Object.setPrototypeOf(this, null);
    }
    LinkToInstance(instance: Instance) {
        return instance.Destroying.Connect(() => this.Destroy());
    }
}
export default Janitor;
