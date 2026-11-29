import { AsyncLocalStorage } from "node:async_hooks";
import { luaFind, luaGmatchIter, luaGsub, luaMatch } from "./luapattern";

export const RBX_TYPE = Symbol.for("rbx.type");

// tostring / typeof

const addressIds = new WeakMap<object, string>();
let nextAddress = 0x1000;
export function addressOf(value: object): string {
    let id = addressIds.get(value);
    if (id === undefined) {
        id = "0x" + (nextAddress++).toString(16).padStart(16, "0");
        addressIds.set(value, id);
    }
    return id;
}

export function formatNumber(n: number): string {
    if (Number.isNaN(n)) return "nan";
    if (n === Infinity) return "inf";
    if (n === -Infinity) return "-inf";
    if (n === 0) return Object.is(n, -0) ? "-0" : "0";
    const s = String(n);
    // Luau pads exponents to at least two digits: 1e-7 -> 1e-07
    return s.replace(/e([+-])(\d)$/, "e$10$2");
}

const objectToString = Object.prototype.toString;
const arrayToString = Array.prototype.toString;

export function luaTypeOf(value: unknown): string {
    switch (typeof value) {
        case "undefined":
            return "nil";
        case "number":
            return "number";
        case "string":
            return "string";
        case "boolean":
            return "boolean";
        case "function":
            return "function";
        case "bigint":
            return "number";
        case "symbol":
            return "userdata";
        case "object": {
            if (value === null) return "nil";
            const tag = (value as { [RBX_TYPE]?: string })[RBX_TYPE];
            if (tag !== undefined) return tag;
            return "table";
        }
    }
    return "userdata";
}

/** Lua's raw `type()` function, which collapses all Roblox datatypes into `userdata`. */
export function luaRawType(value: unknown): string {
    const t = luaTypeOf(value);
    switch (t) {
        case "nil":
        case "number":
        case "string":
        case "boolean":
        case "function":
        case "table":
        case "thread":
        case "buffer":
        case "vector":
            return t;
    }
    return "userdata";
}

const classCache = new WeakMap<object, boolean>();
export function isClass(fn: unknown): fn is { name: string } {
    if (typeof fn !== "function") return false;
    let result = classCache.get(fn);
    if (result === undefined) {
        result = /^class[\s{]/.test(Function.prototype.toString.call(fn));
        classCache.set(fn, result);
    }
    return result;
}

export function luaTostring(value: unknown): string {
    switch (typeof value) {
        case "undefined":
            return "nil";
        case "string":
            return value;
        case "number":
            return formatNumber(value);
        case "boolean":
            return value ? "true" : "false";
        case "function":
            // roblox-ts classes have a __tostring metamethod returning the class name.
            if (isClass(value)) return value.name;
            return "function: " + addressOf(value);
        case "bigint":
            return value.toString();
        case "symbol":
            return value.description ?? "userdata";
        case "object": {
            if (value === null) return "nil";
            const ts = (value as { toString?: () => string }).toString;
            if (typeof ts === "function" && ts !== objectToString && ts !== arrayToString) {
                return String(ts.call(value));
            }
            if (value instanceof Error) return value.message;
            return luaTypeOf(value) + ": " + addressOf(value);
        }
    }
    return String(value);
}

export function luaTonumber(value: unknown, base?: number): number | undefined {
    if (typeof value === "number") return base === undefined ? value : undefined;
    if (typeof value !== "string") return undefined;
    const s = value.trim();
    if (s === "") return undefined;
    if (base !== undefined && base !== 10) {
        if (!/^-?[0-9a-zA-Z]+$/.test(s)) return undefined;
        const neg = s.startsWith("-");
        const digits = neg ? s.slice(1) : s;
        let n = 0;
        for (const ch of digits.toLowerCase()) {
            const d = parseInt(ch, 36);
            if (isNaN(d) || d >= base) return undefined;
            n = n * base + d;
        }
        return neg ? -n : n;
    }
    if (/^-?0[xX][0-9a-fA-F]+$/.test(s)) {
        const neg = s.startsWith("-");
        const n = parseInt(neg ? s.slice(3) : s.slice(2), 16);
        return neg ? -n : n;
    }
    if (/^-?0[bB][01]+$/.test(s)) {
        const neg = s.startsWith("-");
        const n = parseInt(neg ? s.slice(3) : s.slice(2), 2);
        return neg ? -n : n;
    }
    if (!/^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/.test(s)) return undefined;
    return Number(s);
}

// Errors

/** Converts a thrown JS value into the value a Lua `pcall` would observe. */
export function errorValue(err: unknown): unknown {
    if (err instanceof LuaError) return err.value;
    if (err instanceof Error) return err.message;
    return err;
}

/** Wrapper used when `error()` is called with a non-string value so stacks still get captured. */
export class LuaError extends Error {
    constructor(public readonly value: unknown) {
        super(typeof value === "string" ? value : luaTostring(value));
        this.name = "LuaError";
    }
    toString() {
        return typeof this.value === "string" ? this.value : luaTostring(this.value);
    }
}

export function luaError(message?: unknown, _level?: number): never {
    if (typeof message === "string") throw new LuaError(message);
    if (message === undefined) throw new LuaError(undefined);
    throw message;
}

export function pcall(fn: (...args: unknown[]) => unknown, ...args: unknown[]): unknown[] {
    try {
        const result = fn(...args);
        if (result instanceof Promise) {
            // Yielding inside pcall: swallow async errors like a Lua thread would print them.
            result.catch(reportThreadError);
        }
        return [true, result];
    } catch (err) {
        if (TRACE && err instanceof Error) console.error("[pcall caught]", err.stack);
        return [false, errorValue(err)];
    }
}

/** Set BUN_RBXTS_TRACE=1 to print stack traces of errors swallowed by pcall. */
const TRACE = process.env.BUN_RBXTS_TRACE === "1";

export function xpcall(fn: (...args: unknown[]) => unknown, handler: (err: unknown) => unknown, ...args: unknown[]) {
    try {
        return [true, fn(...args)];
    } catch (err) {
        return [false, handler(errorValue(err))];
    }
}

export const threadErrors: unknown[] = [];

export function reportThreadError(err: unknown) {
    threadErrors.push(err);
    const message = err instanceof Error ? (err.stack ?? err.message) : luaTostring(errorValue(err));
    rbxOutput.error(message);
}

// Output

export const rbxOutput = {
    print: (msg: string) => console.log(msg),
    warn: (msg: string) => console.warn("\x1b[33m" + msg + "\x1b[0m"),
    error: (msg: string) => console.error("\x1b[31m" + msg + "\x1b[0m"),
};

export function print(...args: unknown[]) {
    rbxOutput.print(args.map(luaTostring).join(" "));
}

export function warn(...args: unknown[]) {
    rbxOutput.warn(args.map(luaTostring).join(" "));
}

// Iteration helpers

function isPlainTable(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null && (value as { [RBX_TYPE]?: string })[RBX_TYPE] === undefined;
}

export function* pairs(t: unknown): Generator<[unknown, unknown]> {
    if (t === undefined || t === null) throw new LuaError("invalid argument #1 to 'pairs' (table expected, got nil)");
    if (Array.isArray(t)) {
        for (let i = 0; i < t.length; i++) {
            const v = t[i];
            if (v !== undefined) yield [i + 1, v];
        }
        return;
    }
    if (t instanceof Map) {
        for (const [k, v] of t) if (v !== undefined) yield [k, v];
        return;
    }
    if (t instanceof Set) {
        for (const v of t) yield [v, true];
        return;
    }
    if (typeof t === "object" || typeof t === "function") {
        for (const key of Object.keys(t as object)) {
            const v = (t as Record<string, unknown>)[key];
            if (v !== undefined) yield [key, v];
        }
        return;
    }
    throw new LuaError(`invalid argument #1 to 'pairs' (table expected, got ${luaTypeOf(t)})`);
}

export function* ipairs(t: unknown): Generator<[number, unknown]> {
    if (Array.isArray(t)) {
        for (let i = 0; i < t.length; i++) {
            const v = t[i];
            if (v === undefined) return;
            yield [i + 1, v];
        }
        return;
    }
    if (t instanceof Map) {
        for (let i = 1; ; i++) {
            const v = t.get(i);
            if (v === undefined) return;
            yield [i, v];
        }
    }
    if (isPlainTable(t)) {
        for (let i = 1; ; i++) {
            const v = t[i];
            if (v === undefined) return;
            yield [i, v];
        }
    }
}

export function next(t: unknown, key?: unknown): unknown[] {
    let found = key === undefined;
    for (const [k, v] of pairs(t)) {
        if (found) return [k, v];
        if (k === key || (typeof key === "number" && k === String(key))) found = true;
    }
    return [undefined];
}

export function select(index: number | "#", ...args: unknown[]) {
    if (index === "#") return args.length;
    if (index < 0) return args.slice(args.length + index);
    return args.slice(index - 1);
}

export function* $range(start: number, finish: number, step = 1) {
    if (step > 0) for (let i = start; i <= finish; i += step) yield i;
    else for (let i = start; i >= finish; i += step) yield i;
}

export function $tuple(...values: unknown[]) {
    return values;
}

export function identity<T>(value: T) {
    return value;
}

// Operators used by the compiler

/** Lua's floored modulo (`a - floor(a/b)*b`). */
export function luaMod(a: number, b: number) {
    if (b === Infinity) return a >= 0 ? a : b;
    if (b === -Infinity) return a <= 0 ? a : b;
    const r = a % b;
    return r !== 0 && r < 0 !== b < 0 ? r + b : r;
}

/** Equality with support for Roblox datatype value semantics (`__eq`). */
export function luaEq(a: unknown, b: unknown) {
    if (a === b) return true;
    if (typeof a === "object" && a !== null && typeof b === "object" && b !== null) {
        const eq = (a as { __eq?: (o: unknown) => boolean }).__eq;
        if (eq !== undefined && Object.getPrototypeOf(a) === Object.getPrototypeOf(b)) return eq.call(a, b);
    }
    // NaN never equals itself in Lua either.
    return false;
}

// string library

function strSub(s: string, i = 1, j = -1) {
    const len = s.length;
    if (i < 0) i = Math.max(len + i + 1, 1);
    else if (i === 0) i = 1;
    if (j < 0) j = len + j + 1;
    else if (j > len) j = len;
    if (i > j) return "";
    return s.slice(i - 1, j);
}

function padNum(str: string, flags: string, width: number) {
    if (str.length >= width) return str;
    if (flags.includes("-")) return str + " ".repeat(width - str.length);
    if (flags.includes("0")) {
        const sign = /^[+\- ]/.test(str) ? str[0] : "";
        const body = sign ? str.slice(1) : str;
        return sign + "0".repeat(width - str.length) + body;
    }
    return " ".repeat(width - str.length) + str;
}

function fixExp(s: string) {
    return s.replace(/e([+-])(\d)$/, "e$10$2");
}

function formatG(n: number, precision: number, alt: boolean) {
    if (precision === 0) precision = 1;
    if (n === 0) return "0";
    const exp = Math.floor(Math.log10(Math.abs(n)));
    let s: string;
    let e = Number(n.toExponential(precision - 1).split("e")[1]);
    if (isNaN(e)) e = exp;
    if (e < -4 || e >= precision) {
        s = n.toExponential(precision - 1);
        if (!alt) s = s.replace(/\.?0+e/, "e");
        s = fixExp(s);
    } else {
        s = n.toFixed(Math.max(0, precision - 1 - e));
        if (!alt && s.includes(".")) s = s.replace(/\.?0+$/, "");
    }
    return s;
}

export function stringFormat(fmt: string, ...args: unknown[]): string {
    let argIndex = 0;
    let out = "";
    for (let i = 0; i < fmt.length; i++) {
        const ch = fmt[i];
        if (ch !== "%") {
            out += ch;
            continue;
        }
        i++;
        if (fmt[i] === "%") {
            out += "%";
            continue;
        }
        let flags = "";
        while ("-+ #0".includes(fmt[i])) flags += fmt[i++];
        let widthStr = "";
        while (/\d/.test(fmt[i])) widthStr += fmt[i++];
        let precision: number | undefined;
        if (fmt[i] === ".") {
            i++;
            let p = "";
            while (/\d/.test(fmt[i])) p += fmt[i++];
            precision = p === "" ? 0 : Number(p);
        }
        const width = widthStr === "" ? 0 : Number(widthStr);
        const conv = fmt[i];
        const arg = args[argIndex++];
        const num = () => {
            const n = typeof arg === "number" ? arg : luaTonumber(arg);
            if (n === undefined)
                throw new LuaError(
                    `invalid argument #${argIndex + 1} to 'format' (number expected, got ${luaTypeOf(arg)})`,
                );
            return n;
        };
        let s: string;
        switch (conv) {
            case "d":
            case "i": {
                const n = Math.trunc(num());
                s = Math.abs(n).toString();
                if (precision !== undefined) s = s.padStart(precision, "0");
                if (n < 0) s = "-" + s;
                else if (flags.includes("+")) s = "+" + s;
                else if (flags.includes(" ")) s = " " + s;
                s = padNum(s, precision !== undefined ? flags.replace("0", "") : flags, width);
                break;
            }
            case "u":
                s = padNum(Math.trunc(Math.abs(num())).toString(), flags, width);
                break;
            case "c":
                s = String.fromCharCode(num());
                break;
            case "x":
            case "X":
            case "o": {
                const n = Math.trunc(num());
                s = (n < 0 ? BigInt.asUintN(64, BigInt(n)) : BigInt(n)).toString(conv === "o" ? 8 : 16);
                if (conv === "X") s = s.toUpperCase();
                if (flags.includes("#") && n !== 0) s = (conv === "o" ? "0" : conv === "x" ? "0x" : "0X") + s;
                s = padNum(s, flags, width);
                break;
            }
            case "e":
            case "E":
            case "f":
            case "F":
            case "g":
            case "G": {
                const n = num();
                const p = precision ?? 6;
                if (!isFinite(n)) {
                    s = n !== n ? "nan" : n > 0 ? "inf" : "-inf";
                } else if (conv === "e" || conv === "E") {
                    s = fixExp(n.toExponential(p));
                } else if (conv === "f" || conv === "F") {
                    s = n.toFixed(p);
                } else {
                    s = formatG(n, p, flags.includes("#"));
                }
                if (conv === "E" || conv === "G") s = s.toUpperCase();
                if (n >= 0 && flags.includes("+")) s = "+" + s;
                else if (n >= 0 && flags.includes(" ")) s = " " + s;
                s = padNum(s, flags, width);
                break;
            }
            case "s": {
                s = luaTostring(arg);
                if (precision !== undefined) s = s.slice(0, precision);
                s = padNum(s, flags.replace("0", ""), width);
                break;
            }
            case "q": {
                s =
                    '"' +
                    String(arg)
                        .replace(/\\/g, "\\\\")
                        .replace(/"/g, '\\"')
                        .replace(/\n/g, "\\\n")
                        .replace(/\r/g, "\\r")
                        .replace(/\0/g, "\\0") +
                    '"';
                break;
            }
            case "*":
                s = luaTostring(arg);
                break;
            default:
                throw new LuaError(`invalid option '%${conv}' to 'format'`);
        }
        out += s;
    }
    return out;
}

export const string = {
    byte(s: string, i = 1, j?: number) {
        const sub = strSub(s, i, j ?? i);
        const out: number[] = [];
        for (let k = 0; k < sub.length; k++) out.push(sub.charCodeAt(k));
        return out;
    },
    char(...codes: number[]) {
        return String.fromCharCode(...codes);
    },
    find(s: string, pattern: string, init?: number, plain?: boolean) {
        return luaFind(s, pattern, init, plain);
    },
    format: stringFormat,
    gmatch(s: string, pattern: string) {
        return luaGmatchIter(s, pattern);
    },
    gsub(s: string, pattern: string, repl: Parameters<typeof luaGsub>[2], n?: number) {
        return luaGsub(s, pattern, repl, n);
    },
    len(s: string) {
        return s.length;
    },
    lower(s: string) {
        return s.toLowerCase();
    },
    upper(s: string) {
        return s.toUpperCase();
    },
    match(s: string, pattern: string, init?: number) {
        return luaMatch(s, pattern, init);
    },
    rep(s: string, n: number, sep?: string) {
        if (n <= 0) return "";
        if (sep === undefined || sep === "") return s.repeat(n);
        return Array(n).fill(s).join(sep);
    },
    reverse(s: string) {
        return s.split("").reverse().join("");
    },
    split(s: string, sep = ",") {
        return s.split(sep);
    },
    sub: strSub,
    pack() {
        throw new LuaError("string.pack is not supported in the Bun runtime");
    },
    unpack() {
        throw new LuaError("string.unpack is not supported in the Bun runtime");
    },
};

// math library

// Perlin noise (improved noise reference implementation). Roblox's exact output differs but
// the characteristics (range, continuity, 0 at integer lattice points) match.
const perm = (() => {
    const p = [
        151, 160, 137, 91, 90, 15, 131, 13, 201, 95, 96, 53, 194, 233, 7, 225, 140, 36, 103, 30, 69, 142, 8, 99, 37,
        240, 21, 10, 23, 190, 6, 148, 247, 120, 234, 75, 0, 26, 197, 62, 94, 252, 219, 203, 117, 35, 11, 32, 57, 177,
        33, 88, 237, 149, 56, 87, 174, 20, 125, 136, 171, 168, 68, 175, 74, 165, 71, 134, 139, 48, 27, 166, 77, 146,
        158, 231, 83, 111, 229, 122, 60, 211, 133, 230, 220, 105, 92, 41, 55, 46, 245, 40, 244, 102, 143, 54, 65, 25,
        63, 161, 1, 216, 80, 73, 209, 76, 132, 187, 208, 89, 18, 169, 200, 196, 135, 130, 116, 188, 159, 86, 164, 100,
        109, 198, 173, 186, 3, 64, 52, 217, 226, 250, 124, 123, 5, 202, 38, 147, 118, 126, 255, 82, 85, 212, 207, 206,
        59, 227, 47, 16, 58, 17, 182, 189, 28, 42, 223, 183, 170, 213, 119, 248, 152, 2, 44, 154, 163, 70, 221, 153,
        101, 155, 167, 43, 172, 9, 129, 22, 39, 253, 19, 98, 108, 110, 79, 113, 224, 232, 178, 185, 112, 104, 218, 246,
        97, 228, 251, 34, 242, 193, 238, 210, 144, 12, 191, 179, 162, 241, 81, 51, 145, 235, 249, 14, 239, 107, 49, 192,
        214, 31, 181, 199, 106, 157, 184, 84, 204, 176, 115, 121, 50, 45, 127, 4, 150, 254, 138, 236, 205, 93, 222, 114,
        67, 29, 24, 72, 243, 141, 128, 195, 78, 66, 215, 61, 156, 180,
    ];
    return [...p, ...p];
})();
const fade = (t: number) => t * t * t * (t * (t * 6 - 15) + 10);
const lerp = (t: number, a: number, b: number) => a + t * (b - a);
function grad(hash: number, x: number, y: number, z: number) {
    const h = hash & 15;
    const u = h < 8 ? x : y;
    const v = h < 4 ? y : h === 12 || h === 14 ? x : z;
    return ((h & 1) === 0 ? u : -u) + ((h & 2) === 0 ? v : -v);
}
function noise(x = 0, y = 0, z = 0) {
    const X = Math.floor(x) & 255,
        Y = Math.floor(y) & 255,
        Z = Math.floor(z) & 255;
    x -= Math.floor(x);
    y -= Math.floor(y);
    z -= Math.floor(z);
    const u = fade(x),
        v = fade(y),
        w = fade(z);
    const A = perm[X] + Y,
        AA = perm[A] + Z,
        AB = perm[A + 1] + Z,
        B = perm[X + 1] + Y,
        BA = perm[B] + Z,
        BB = perm[B + 1] + Z;
    return lerp(
        w,
        lerp(
            v,
            lerp(u, grad(perm[AA], x, y, z), grad(perm[BA], x - 1, y, z)),
            lerp(u, grad(perm[AB], x, y - 1, z), grad(perm[BB], x - 1, y - 1, z)),
        ),
        lerp(
            v,
            lerp(u, grad(perm[AA + 1], x, y, z - 1), grad(perm[BA + 1], x - 1, y, z - 1)),
            lerp(u, grad(perm[AB + 1], x, y - 1, z - 1), grad(perm[BB + 1], x - 1, y - 1, z - 1)),
        ),
    );
}

export const math = {
    abs: Math.abs,
    acos: Math.acos,
    asin: Math.asin,
    atan: Math.atan,
    atan2: Math.atan2,
    ceil: Math.ceil,
    clamp(x: number, min: number, max: number) {
        if (min > max) throw new LuaError("invalid argument #3 to 'clamp' (max must be greater than or equal to min)");
        return Math.min(Math.max(x, min), max);
    },
    cos: Math.cos,
    cosh: Math.cosh,
    deg: (x: number) => (x * 180) / Math.PI,
    exp: Math.exp,
    floor: Math.floor,
    fmod: (a: number, b: number) => a % b,
    frexp(x: number) {
        if (x === 0 || !isFinite(x)) return [x, 0];
        const e = Math.max(-1023, Math.floor(Math.log2(Math.abs(x))) + 1);
        let m = x * Math.pow(2, -e);
        while (Math.abs(m) < 0.5) {
            m *= 2;
        }
        return [m, e];
    },
    huge: Infinity,
    ldexp: (m: number, e: number) => m * Math.pow(2, e),
    lerp: (a: number, b: number, t: number) => a + (b - a) * t,
    log(x: number, base?: number) {
        if (base === undefined) return Math.log(x);
        if (base === 2) return Math.log2(x);
        if (base === 10) return Math.log10(x);
        return Math.log(x) / Math.log(base);
    },
    log10: Math.log10,
    map: (x: number, inmin: number, inmax: number, outmin: number, outmax: number) =>
        outmin + ((x - inmin) * (outmax - outmin)) / (inmax - inmin),
    max(...args: number[]) {
        if (args.length === 0) throw new LuaError("missing argument #1 to 'max' (number expected)");
        return Math.max(...args);
    },
    min(...args: number[]) {
        if (args.length === 0) throw new LuaError("missing argument #1 to 'min' (number expected)");
        return Math.min(...args);
    },
    modf(x: number) {
        const i = x >= 0 ? Math.floor(x) : Math.ceil(x);
        return [i, isFinite(x) ? x - i : 0];
    },
    noise,
    pi: Math.PI,
    pow: Math.pow,
    rad: (x: number) => (x * Math.PI) / 180,
    random(m?: number, n?: number) {
        const r = Math.random();
        if (m === undefined) return r;
        if (n === undefined) {
            n = m;
            m = 1;
        }
        m = Math.floor(m);
        n = Math.floor(n);
        if (m > n) throw new LuaError("invalid argument #2 to 'random' (interval is empty)");
        return m + Math.floor(r * (n - m + 1));
    },
    randomseed(_seed: number) {},
    round(x: number) {
        const r = x >= 0 ? Math.floor(x + 0.5) : -Math.floor(-x + 0.5);
        return r === 0 && (x < 0 || Object.is(x, -0)) ? -0 : r;
    },
    sign: (x: number) => (x > 0 ? 1 : x < 0 ? -1 : 0),
    sin: Math.sin,
    sinh: Math.sinh,
    sqrt: Math.sqrt,
    tan: Math.tan,
    tanh: Math.tanh,
    isnan: (x: number) => x !== x,
    isinf: (x: number) => x === Infinity || x === -Infinity,
    isfinite: (x: number) => Number.isFinite(x),
};

// table library

const frozen = new WeakSet<object>();

export function luaLess(a: unknown, b: unknown): boolean {
    if (typeof a === "number" && typeof b === "number") return a < b;
    if (typeof a === "string" && typeof b === "string") return a < b;
    const lt = (a as { __lt?: (b: unknown) => boolean } | undefined)?.__lt;
    if (lt) return lt.call(a, b);
    throw new LuaError(`attempt to compare ${luaTypeOf(a)} < ${luaTypeOf(b)}`);
}

export function luaSort<T>(arr: T[], comp?: (a: T, b: T) => unknown): T[] {
    const less = comp ? (a: T, b: T) => !!comp(a, b) : (a: T, b: T) => luaLess(a, b);
    arr.sort((a, b) => {
        if (less(a, b)) return -1;
        if (less(b, a)) return 1;
        return 0;
    });
    return arr;
}

export const table = {
    insert(t: unknown[], posOrValue: unknown, value?: unknown) {
        if (arguments.length === 2) {
            t.push(posOrValue);
        } else {
            t.splice((posOrValue as number) - 1, 0, value);
        }
    },
    remove(t: unknown[], pos?: number) {
        if (t.length === 0) return undefined;
        if (pos === undefined) return t.pop();
        return t.splice(pos - 1, 1)[0];
    },
    concat(t: unknown[], sep = "", i = 1, j?: number) {
        return t
            .slice(i - 1, j ?? t.length)
            .map((v) => (typeof v === "number" ? formatNumber(v) : String(v)))
            .join(sep);
    },
    sort: luaSort,
    clear(t: unknown) {
        if (Array.isArray(t)) t.length = 0;
        else if (t instanceof Map || t instanceof Set) t.clear();
        else if (typeof t === "object" && t !== null) {
            for (const key of Object.keys(t)) delete (t as Record<string, unknown>)[key];
        } else if (typeof t === "function") {
            for (const key of Object.keys(t)) delete (t as unknown as Record<string, unknown>)[key];
        }
    },
    clone<T>(t: T): T {
        if (Array.isArray(t)) return [...t] as T;
        if (t instanceof Map) return new Map(t) as T;
        if (t instanceof Set) return new Set(t) as T;
        if (typeof t === "object" && t !== null) {
            return Object.assign(Object.create(Object.getPrototypeOf(t)), t);
        }
        throw new LuaError("invalid argument #1 to 'clone' (table expected)");
    },
    freeze<T extends object>(t: T): T {
        frozen.add(t);
        return t;
    },
    isfrozen(t: object) {
        return frozen.has(t);
    },
    find(t: unknown[], value: unknown, init = 1) {
        for (let i = init - 1; i < t.length; i++) if (luaEq(t[i], value)) return i + 1;
        return undefined;
    },
    create(n: number, value?: unknown) {
        return value === undefined ? [] : new Array(n).fill(value);
    },
    unpack(t: unknown[], i = 1, j?: number) {
        return t.slice(i - 1, j ?? t.length);
    },
    pack(...args: unknown[]) {
        const t = [...args] as unknown[] & { n?: number };
        t.n = args.length;
        return t;
    },
    move(a1: unknown[], f: number, e: number, t: number, a2: unknown[] = a1) {
        if (e >= f) {
            const items = a1.slice(f - 1, e);
            for (let k = 0; k < items.length; k++) a2[t - 1 + k] = items[k];
        }
        return a2;
    },
    getn(t: unknown[]) {
        return t.length;
    },
    maxn(t: unknown[]) {
        return t.length;
    },
};

export const unpack = table.unpack;

// bit32 / utf8

const u32 = (n: number) => n >>> 0;
export const bit32 = {
    band: (...args: number[]) => u32(args.reduce((a, b) => a & b, 0xffffffff)),
    bor: (...args: number[]) => u32(args.reduce((a, b) => a | b, 0)),
    bxor: (...args: number[]) => u32(args.reduce((a, b) => a ^ b, 0)),
    bnot: (n: number) => u32(~n),
    btest: (...args: number[]) => u32(args.reduce((a, b) => a & b, 0xffffffff)) !== 0,
    lshift: (n: number, d: number) => (d >= 32 ? 0 : u32(n << d)),
    rshift: (n: number, d: number) => (d >= 32 ? 0 : u32(n) >>> d),
    arshift: (n: number, d: number) => u32((n | 0) >> Math.min(d, 31)),
    lrotate: (n: number, d: number) => u32((n << (d & 31)) | (u32(n) >>> (32 - (d & 31)))),
    rrotate: (n: number, d: number) => u32((u32(n) >>> (d & 31)) | (n << (32 - (d & 31)))),
    extract: (n: number, field: number, width = 1) => u32(n >>> field) & (width >= 32 ? 0xffffffff : (1 << width) - 1),
    replace: (n: number, v: number, field: number, width = 1) => {
        const mask = (width >= 32 ? 0xffffffff : (1 << width) - 1) << field;
        return u32((n & ~mask) | ((v << field) & mask));
    },
    countlz: (n: number) => Math.clz32(n),
    countrz: (n: number) => {
        n = u32(n);
        if (n === 0) return 32;
        let c = 0;
        while ((n & 1) === 0) {
            n >>>= 1;
            c++;
        }
        return c;
    },
    byteswap: (n: number) => u32(((n & 0xff) << 24) | ((n & 0xff00) << 8) | ((n >>> 8) & 0xff00) | ((n >>> 24) & 0xff)),
};

export const utf8 = {
    charpattern: "[\0-\x7F\xC2-\xFD][\x80-\xBF]*",
    char: (...codes: number[]) => String.fromCodePoint(...codes),
    codepoint(s: string, i = 1, j?: number) {
        const sub = strSub(s, i, j ?? i);
        return [...sub].map((c) => c.codePointAt(0)!);
    },
    len(s: string) {
        return [...s].length;
    },
    *codes(s: string) {
        let i = 1;
        for (const c of s) {
            yield [i, c.codePointAt(0)!];
            i += c.length;
        }
    },
    offset(s: string, n: number, i?: number) {
        const chars = [...s];
        if (n > 0) {
            let pos = (i ?? 1) - 1;
            let count = 1;
            let idx = 0;
            for (let k = 0; k < chars.length; k++) {
                if (idx >= pos) {
                    if (count === n) return idx + 1;
                    count++;
                }
                idx += chars[k].length;
            }
            return count === n ? s.length + 1 : undefined;
        }
        return undefined;
    },
    graphemes(s: string) {
        let i = 0;
        const chars = [...s];
        return () => {
            if (i >= chars.length) return undefined;
            i++;
            return [i, i];
        };
    },
    nfcnormalize: (s: string) => s.normalize("NFC"),
    nfdnormalize: (s: string) => s.normalize("NFD"),
};

// Threads / coroutines

export type ThreadStatus = "suspended" | "running" | "normal" | "dead";

export class LuaThread {
    readonly [RBX_TYPE] = "thread";
    status: ThreadStatus = "suspended";
    started = false;
    /** Resolver for a pending `coroutine.yield()` inside this thread. */
    pendingResume?: (args: unknown[]) => void;
    /** Resume arguments delivered before the thread got to yield again. */
    queuedResumes: unknown[][] = [];
    cancelled = false;
    constructor(readonly fn?: (...args: unknown[]) => unknown) {}
    toString() {
        return "thread: " + addressOf(this);
    }
}

export const threadStorage = new AsyncLocalStorage<LuaThread>();
export const MAIN_THREAD = new LuaThread();
MAIN_THREAD.status = "running";
MAIN_THREAD.started = true;

export function currentThread(): LuaThread {
    return threadStorage.getStore() ?? MAIN_THREAD;
}

export class ThreadCancelled extends Error {
    constructor() {
        super("thread cancelled");
    }
}

/** Starts or resumes a thread. Returns the result of the synchronous part of the run. */
export function resumeThread(thread: LuaThread, args: unknown[]): unknown[] {
    if (thread.status === "dead") throw new LuaError("cannot resume dead coroutine");
    if (!thread.started) {
        thread.started = true;
        thread.status = "running";
        let result: unknown;
        try {
            result = threadStorage.run(thread, () => thread.fn!(...args));
        } catch (err) {
            thread.status = "dead";
            if (err instanceof ThreadCancelled) return [true];
            // Third element: the raw error (with its stack) for reporting.
            return [false, errorValue(err), err];
        }
        if (result instanceof Promise) {
            if (thread.status === "running") thread.status = "suspended";
            result.then(
                () => {
                    thread.status = "dead";
                },
                (err) => {
                    thread.status = "dead";
                    if (!(err instanceof ThreadCancelled)) reportThreadError(err);
                },
            );
            return [true];
        }
        thread.status = "dead";
        return [true, result];
    }
    if (thread.pendingResume) {
        const resolve = thread.pendingResume;
        thread.pendingResume = undefined;
        thread.status = "running";
        resolve(args);
    } else {
        thread.queuedResumes.push(args);
    }
    return [true];
}

export function yieldThread(values: unknown[]): Promise<unknown[]> {
    const thread = currentThread();
    if (thread === MAIN_THREAD) throw new LuaError("attempt to yield from outside a coroutine");
    void values;
    if (thread.queuedResumes.length > 0) {
        return Promise.resolve(thread.queuedResumes.shift()!);
    }
    thread.status = "suspended";
    return new Promise((resolve, reject) => {
        thread.pendingResume = (args) => {
            if (thread.cancelled) reject(new ThreadCancelled());
            else resolve(args);
        };
    });
}

export const coroutine = {
    create(fn: (...args: unknown[]) => unknown) {
        return new LuaThread(fn);
    },
    resume(thread: LuaThread, ...args: unknown[]) {
        try {
            return resumeThread(thread, args);
        } catch (err) {
            return [false, errorValue(err)];
        }
    },
    running() {
        return currentThread();
    },
    status(thread: LuaThread) {
        if (thread === currentThread()) return "running";
        return thread.status;
    },
    wrap(fn: (...args: unknown[]) => unknown) {
        const thread = new LuaThread(fn);
        return (...args: unknown[]) => {
            const [ok, ...rest] = resumeThread(thread, args);
            if (!ok) throw rest[0];
            return rest[0];
        };
    },
    yield(..._args: unknown[]): never {
        throw new LuaError(
            "coroutine.yield() was called from a context the Bun runtime could not make asynchronous " +
                "(constructor, getter or value-returning function)",
        );
    },
    isyieldable() {
        return currentThread() !== MAIN_THREAD;
    },
    close(thread: LuaThread) {
        thread.cancelled = true;
        thread.status = "dead";
        return [true];
    },
};

// debug / os / misc

export const debug = {
    traceback(message?: unknown) {
        const stack = new Error().stack?.split("\n").slice(2).join("\n") ?? "";
        return (message !== undefined ? luaTostring(message) + "\n" : "") + stack;
    },
    profilebegin(_label: string) {},
    profileend() {},
    setmemorycategory(_tag: string) {},
    resetmemorycategory() {},
    info(..._args: unknown[]) {
        return [undefined];
    },
    getinfo() {
        return {};
    },
    dumpcodesize() {},
};

export function setmetatable<T extends object>(t: T, mt: Record<string, unknown> | undefined): T {
    if (mt === undefined) return t;
    const index = mt.__index;
    if (index !== undefined && typeof index === "object") Object.setPrototypeOf(t, index as object);
    return t;
}

export function getmetatable(_t: unknown) {
    return undefined;
}

/** Raw Lua table read: numeric keys of arrays are 1-based. */
export function rawget(t: Record<string | number, unknown>, k: string | number) {
    if (t === undefined || t === null) throw new LuaError(`attempt to index nil with '${String(k)}'`);
    if (t instanceof Map) return t.get(k);
    if (Array.isArray(t) && typeof k === "number") return t[k - 1];
    return t[k];
}

/** Raw Lua table write. Assigning nil removes array elements at the border (like Lua's `#` semantics). */
export function rawset(t: Record<string | number, unknown>, k: string | number, v: unknown) {
    if (t instanceof Map) {
        if (v === undefined) t.delete(k);
        else t.set(k, v);
    } else if (Array.isArray(t) && typeof k === "number") {
        t[k - 1] = v;
        while (t.length > 0 && t[t.length - 1] === undefined) t.pop();
    } else if (v === undefined) {
        delete t[k];
    } else {
        t[k] = v;
    }
    return t;
}

export function rawequal(a: unknown, b: unknown) {
    return a === b;
}

export function rawlen(t: unknown) {
    if (Array.isArray(t) || typeof t === "string") return t.length;
    return 0;
}

export function assert<T>(value: T, message?: string): T {
    if (value === undefined || value === false || value === null) {
        throw new LuaError(message ?? "assertion failed!");
    }
    return value;
}

export function newproxy() {
    return {};
}

export function gcinfo() {
    return Math.round(process.memoryUsage().heapUsed / 1024);
}

export function collectgarbage(opt?: string) {
    if (opt === "count") return process.memoryUsage().heapUsed / 1024;
    return 0;
}
