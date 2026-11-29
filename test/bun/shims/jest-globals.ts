import * as bunTest from "bun:test";
import { luaEq, luaTypeOf } from "../runtime/lua";
import { scheduler } from "../runtime/scheduler";

type AnyFn = (...args: unknown[]) => unknown;

/**
 * jest-lua's toBe is LuauPolyfill's Object.is, which uses Lua `==` and therefore honours `__eq` metamethods:
 * two equal Vector3s (or OnoeNums) are `toBe`-equal.
 */
function hasEqMetamethod(a: unknown, b: unknown) {
    return (
        typeof a === "object" &&
        a !== null &&
        typeof b === "object" &&
        b !== null &&
        typeof (a as { __eq?: unknown }).__eq === "function" &&
        Object.getPrototypeOf(a) === Object.getPrototypeOf(b)
    );
}

function wrapMatchers(matchers: object, actual: unknown): object {
    return new Proxy(matchers, {
        get(target, key) {
            if (key === "never") return wrapMatchers((target as { not: object }).not, actual);
            const value = Reflect.get(target, key, target);
            if (key === "not" || key === "resolves" || key === "rejects") return wrapMatchers(value as object, actual);
            if (key === "toBe" && typeof value === "function") {
                return (expected: unknown) =>
                    Reflect.apply(value, target, [
                        hasEqMetamethod(actual, expected) && luaEq(actual, expected) ? actual : expected,
                    ]);
            }
            if (typeof value === "function") return (...args: unknown[]) => Reflect.apply(value, target, args);
            return value;
        },
    });
}

const expectFn = ((actual: unknown, ...rest: unknown[]) =>
    wrapMatchers(
        (bunTest.expect as unknown as AnyFn)(actual, ...rest) as object,
        actual,
    )) as unknown as typeof bunTest.expect;
for (const key of Reflect.ownKeys(bunTest.expect)) {
    if (key === "length" || key === "name" || key === "prototype") continue;
    Object.defineProperty(expectFn, key, Object.getOwnPropertyDescriptor(bunTest.expect, key)!);
}

// jest-lua's expect.any accepts Luau type names (e.g. expect.any("number")).
bunTest.expect.extend({
    __rbxTypeOf(received: unknown, typeName: string) {
        const actual = luaTypeOf(received);
        return {
            pass: actual === typeName,
            message: () => `expected a value of type ${typeName}, got ${actual}`,
        };
    },
});
const bunAny = bunTest.expect.any;
(expectFn as unknown as Record<string, unknown>).any = (type: unknown) =>
    typeof type === "string"
        ? (bunTest.expect as unknown as { __rbxTypeOf: (t: string) => unknown }).__rbxTypeOf(type)
        : bunAny(type as never);

export const expect = expectFn;

const bunJest = bunTest.jest as unknown as Record<string, unknown>;

/**
 * Whether roblox-ts calls `obj[key]` with a colon (passing `self`): methods of class instances and static class
 * methods are; globals and module/namespace functions are not.
 */
function isColonMethod(obj: object, key: PropertyKey) {
    if (obj === globalThis) return false;
    if (typeof obj === "function") return true; // static class method
    const proto = Object.getPrototypeOf(obj);
    if (proto === null || proto === Object.prototype) return false; // plain object / module namespace
    if (Object.prototype.hasOwnProperty.call(obj, key)) return false; // arrow function property
    return true;
}

type MockFn = AnyFn & Record<string, AnyFn>;

/** jest-lua passes `self` as the first argument to implementations of mocked methods. */
function spyOn(obj: object, key: PropertyKey) {
    const colon = isColonMethod(obj, key); // must be checked before spyOn installs an own property
    const spy = (bunTest.spyOn as unknown as (o: object, k: PropertyKey) => MockFn)(obj, key);
    if (!colon) return spy;
    const handle: MockFn = new Proxy(spy, {
        get(target, prop) {
            if (prop === "mockImplementation" || prop === "mockImplementationOnce") {
                return (impl: AnyFn) => {
                    target[prop](function (this: unknown, ...args: unknown[]) {
                        return impl(this, ...args);
                    });
                    return handle;
                };
            }
            const value = Reflect.get(target, prop, target);
            return typeof value === "function" ? (...args: unknown[]) => Reflect.apply(value, target, args) : value;
        },
    });
    return handle;
}

export const jest = new Proxy(bunJest, {
    get(target, key) {
        switch (key) {
            case "globalEnv":
                return globalThis;
            case "spyOn":
                return spyOn;
            case "useFakeTimers":
                return () => scheduler.useFakeTimers();
            case "useRealTimers":
                return () => scheduler.useRealTimers();
            case "advanceTimersByTime":
                return (ms: number) => scheduler.advance(ms / 1000);
            case "runAllTimers":
            case "runOnlyPendingTimers":
                return () => scheduler.runAllTimers();
            case "getTimerCount":
                return () => 0;
            case "restoreAllMocks":
                return () => bunTest.mock.restore();
            case "resetModules":
            case "isolateModules":
                return () => undefined;
        }
        return target[key as string];
    },
}) as unknown as typeof bunTest.jest & { globalEnv: typeof globalThis };

export const describe = bunTest.describe;
export const it = bunTest.it;
export const test = bunTest.test;
export const beforeAll = bunTest.beforeAll;
export const beforeEach = bunTest.beforeEach;
export const afterAll = bunTest.afterAll;
export const afterEach = bunTest.afterEach;
export const xit = bunTest.it.skip;
export const xdescribe = bunTest.describe.skip;
export const fit = ((...args: Parameters<typeof bunTest.it.only>) =>
    bunTest.it.only(...args)) as typeof bunTest.it.only;
export const fdescribe = ((...args: Parameters<typeof bunTest.describe.only>) =>
    bunTest.describe.only(...args)) as typeof bunTest.describe.only;
