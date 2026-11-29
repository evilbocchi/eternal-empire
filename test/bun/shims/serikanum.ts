import { LuaError, formatNumber as tostr, luaMod, luaTonumber as tonumber, math, string } from "../runtime/lua";

let THRESHOLD = 16;
let DECIMAL_POINTS = 2;
let DEFAULT_ABBREVIATION: "suffix" | "scientific" = "suffix";
const E = Math.exp(1);
const HUGE = Infinity;
let suffixes = {
    beginning: ["K", "M", "B"],
    first: ["U", "D", "T", "Qd", "Qn", "Sx", "Sp", "Oc", "No"],
    second: ["De", "Vt", "Tg", "Qdg", "Qng", "Sxg", "Spg", "Ocg", "Nog"],
    third: ["Ce", "Dce", "Tce", "Qdce", "Qnce", "Sxce", "Spce", "Occe", "Noce"],
};

type Tuple = [number, number];

/** Lua 1-based array access. */
function at<T>(arr: T[], i: number): T | undefined {
    return Number.isInteger(i) && i >= 1 ? arr[i - 1] : undefined;
}

export const Suffixer = {
    getSuffix(exponent: number): string | undefined {
        if (exponent < 3 || exponent > HUGE) return undefined;
        let firstDivisee = Math.floor(exponent / 3);
        let final: string | undefined = "";
        if (firstDivisee < 4) {
            final = at(suffixes.beginning, firstDivisee);
        } else {
            let secondDivisee: number;
            let thirdDivisee: number | undefined;
            if (exponent > 302) {
                thirdDivisee = Math.floor((exponent - 3) / 300);
                final = at(suffixes.third, thirdDivisee);
                if (final === undefined) return undefined;
            }
            if (exponent > 32) {
                secondDivisee = Math.floor((exponent - 3) / 30);
                if (thirdDivisee !== undefined) {
                    secondDivisee -= thirdDivisee * 10;
                    firstDivisee -= thirdDivisee * 100;
                }
                firstDivisee -= secondDivisee * 10 + 1;
                const second = at(suffixes.second, secondDivisee);
                if (second !== undefined) final = second + final;
                const first = at(suffixes.first, firstDivisee);
                if (first !== undefined) final = first + final;
            } else {
                final = at(suffixes.first, firstDivisee - 1);
            }
        }
        return final;
    },
    getSuffixExponent(suffix: string): number {
        let exponent = 0;
        for (const [list, mult] of [
            [suffixes.third, 300],
            [suffixes.second, 30],
            [suffixes.first, 3],
        ] as const) {
            for (let i = 1; i <= list.length; i++) {
                const [startIndex] = string.find(suffix, list[i - 1]) as [number | undefined];
                if (startIndex !== undefined) {
                    exponent += i * mult;
                    suffix = string.sub(suffix, 1, startIndex - 1);
                    break;
                }
            }
        }
        for (let i = 1; i <= suffixes.beginning.length; i++) {
            const [startIndex] = string.find(suffix, suffixes.beginning[i - 1]) as [number | undefined];
            if (startIndex !== undefined) {
                exponent += i * 3 - 3;
                suffix = string.sub(suffix, 1, startIndex - 1);
                break;
            }
        }
        return exponent + 3;
    },
    changeSuffixes(s: typeof suffixes) {
        suffixes = s;
    },
};

function fixMantissa(mantissa: number, exponent: number): Tuple {
    if (mantissa === 0) return [0, 0];
    if (luaMod(exponent, 1) > 0) {
        mantissa *= Math.pow(10, luaMod(exponent, 1));
        exponent = Math.floor(exponent);
    }
    const exponentGain = Math.floor(Math.log10(Math.abs(mantissa)));
    return [mantissa * Math.pow(10, -exponentGain), exponent + exponentGain];
}

function serikaNew(number: number): Tuple {
    if (number === 0) return [0, 0];
    const exponent = Math.floor(Math.log10(Math.abs(number)));
    return [number / Math.pow(10, exponent), exponent];
}

function add(m1: number, e1: number, m2: number, e2: number): Tuple {
    const exponentDiff = e1 - e2;
    if (exponentDiff > THRESHOLD || exponentDiff < -THRESHOLD) {
        return e1 > e2 ? [m1, e1] : [m2, e2];
    }
    m2 *= Math.pow(10, -exponentDiff);
    return fixMantissa(m1 + m2, e1);
}

function sub(m1: number, e1: number, m2: number, e2: number) {
    return add(m1, e1, -m2, e2);
}
function mul(m1: number, e1: number, m2: number, e2: number) {
    return fixMantissa(m1 * m2, e1 + e2);
}
function div(m1: number, e1: number, m2: number, e2: number) {
    return fixMantissa(m1 / m2, e1 - e2);
}

function pow(mantissa: number, exponent: number, power: number): Tuple {
    if (mantissa === 0) {
        if (power > 0) return [0, 0];
        if (power === 0) return [1, 0];
        return [1, HUGE];
    }
    if (mantissa < 0 && luaMod(power, 1) !== 0) {
        return fixMantissa(Math.pow(mantissa, power), exponent * power);
    }
    let sign = 1;
    if (mantissa < 0) {
        mantissa = Math.abs(mantissa);
        if (luaMod(power, 2) !== 0) sign = -1;
    }
    const logarithm = (math.log(mantissa, 10) + exponent) * power;
    const resultExponent = Math.floor(logarithm);
    const resultMantissa = sign * Math.pow(10, logarithm - resultExponent);
    return [resultMantissa, resultExponent];
}

function root(mantissa: number, exponent: number, r: number) {
    return pow(mantissa, exponent, 1 / r);
}

function mod(m1: number, e1: number, m2: number, e2: number): Tuple {
    let [dm, de] = div(m1, e1, m2, e2);
    if (math.sign(m1) === 1) [dm, de] = floor(dm, de);
    else [dm, de] = round(dm, de);
    return sub(m1, e1, ...mul(m2, e2, dm, de));
}

function equals(m1: number, e1: number, m2: number, e2: number, tolerance?: number) {
    return e1 === e2 && Math.abs(m1 - m2) < (tolerance ?? 1e-7);
}
function equalsExact(m1: number, e1: number, m2: number, e2: number) {
    return e1 === e2 && m1 === m2;
}

function compare(m1: number, e1: number, m2: number, e2: number, op: "<" | "<=" | ">" | ">=") {
    const sign1 = math.sign(m1);
    const sign2 = math.sign(m2);
    const lessSide = op === "<" || op === "<=";
    if (sign1 < sign2) return lessSide;
    if (sign1 > sign2) return !lessSide;
    if (e1 === e2) {
        switch (op) {
            case "<":
                return m1 < m2;
            case "<=":
                return m1 <= m2;
            case ">":
                return m1 > m2;
            case ">=":
                return m1 >= m2;
        }
    }
    if (sign1 > 0) {
        switch (op) {
            case "<":
                return e1 < e2;
            case "<=":
                return e1 <= e2;
            case ">":
                return e1 > e2;
            case ">=":
                return e1 >= e2;
        }
    }
    switch (op) {
        case "<":
            return e1 > e2;
        case "<=":
            return e1 >= e2;
        case ">":
            return e1 < e2;
        case ">=":
            return e1 <= e2;
    }
}

const lessThan = (m1: number, e1: number, m2: number, e2: number) => compare(m1, e1, m2, e2, "<");
const lessEquals = (m1: number, e1: number, m2: number, e2: number) => compare(m1, e1, m2, e2, "<=");
const moreThan = (m1: number, e1: number, m2: number, e2: number) => compare(m1, e1, m2, e2, ">");
const moreEquals = (m1: number, e1: number, m2: number, e2: number) => compare(m1, e1, m2, e2, ">=");

function floor(mantissa: number, exponent: number): Tuple {
    const shift = Math.pow(10, -exponent);
    return [Math.floor(mantissa / shift) * shift, exponent];
}
function round(mantissa: number, exponent: number): Tuple {
    [mantissa, exponent] = add(mantissa, exponent, 5, -1);
    return floor(mantissa, exponent);
}
function ceil(mantissa: number, exponent: number): Tuple {
    const shift = Math.pow(10, -exponent);
    return [Math.ceil(mantissa / shift) * shift, exponent];
}
function abs(mantissa: number, exponent: number): Tuple {
    return [Math.abs(mantissa), exponent];
}
function unary(mantissa: number, exponent: number): Tuple {
    return [-mantissa, exponent];
}
function reciprocal(mantissa: number, exponent: number) {
    return div(1, 0, mantissa, exponent);
}
function revert(mantissa: number, exponent: number) {
    return mantissa * Math.pow(10, exponent);
}
function log(mantissa: number, exponent: number, base?: number): Tuple | undefined {
    if (mantissa < 0) return undefined;
    base ??= E;
    return serikaNew(math.log(mantissa, base) + exponent * math.log(10, base));
}
function log10(mantissa: number, exponent: number) {
    return log(mantissa, exponent, 10);
}

function random(m1: number, e1: number, m2: number, e2: number): Tuple {
    if (moreThan(m1, e1, m2, e2)) [m1, e1, m2, e2] = [m2, e2, m1, e1];
    if (m1 === 0 && m2 === 0) return [0, 0];
    if (equals(m1, e1, m2, e2)) return [m1, e1];
    if (e1 === e2) return fixMantissa(m1 + Math.random() * (m2 - m1), e1);
    const exponentDiff = e2 - e1;
    const sign1 = math.sign(m1);
    const sign2 = math.sign(m2);
    if (sign1 !== sign2) {
        const minValue = revert(m1, e1);
        const maxValue = revert(m2, e2);
        if (Math.abs(maxValue - minValue) < 1e15) return serikaNew(minValue + Math.random() * (maxValue - minValue));
    }
    if (exponentDiff <= 15) {
        const min = revert(m1, e1);
        const max = revert(m2, e2);
        if (Math.abs(max) < 1e100 && Math.abs(min) < 1e100) return serikaNew(min + Math.random() * (max - min));
    }
    if (sign1 > 0 && sign2 > 0) {
        const randomExponent = math.random(e1, e2 - 1);
        if (randomExponent === e1) return fixMantissa(m1 + Math.random() * (10 - m1), randomExponent);
        if (randomExponent === e2 - 1) return fixMantissa(1 + Math.random() * (m2 - 1), randomExponent);
        return fixMantissa(1 + Math.random() * 9, randomExponent);
    }
    const min = revert(m1, e1);
    const max = revert(m2, e2);
    return serikaNew(min + Math.random() * (max - min));
}

function enforceDecimalPoints(mantissa: number, exponent: number) {
    if (DECIMAL_POINTS <= 0) return tostr(math.round(revert(mantissa, exponent)));
    const shift = Math.pow(10, DECIMAL_POINTS);
    return tostr(math.round(revert(mantissa, exponent) * shift) / shift);
}

function toSuffix(mantissa: number, exponent: number): string {
    if (exponent < 3) return enforceDecimalPoints(mantissa, exponent);
    const suffix = Suffixer.getSuffix(exponent);
    if (suffix === undefined) return toScientific(mantissa, exponent, false);
    return enforceDecimalPoints(mantissa, luaMod(exponent, 3)) + suffix;
}

function toScientific(mantissa: number, exponent: number, shorten?: boolean): string {
    const shift = Math.pow(10, DECIMAL_POINTS);
    if (shorten === false) return tostr(Math.floor(mantissa * shift) / shift) + "e" + tostr(exponent);
    const [eM, eE] = serikaNew(exponent);
    return tostr(Math.floor(mantissa * shift) / shift) + "e" + toSuffix(eM, eE);
}

function toStringSerika(mantissa: number, exponent: number, mode?: "suffix" | "scientific"): string {
    mode ??= DEFAULT_ABBREVIATION;
    if (mode === "suffix") return toSuffix(mantissa, exponent);
    if (mode === "scientific") return toScientific(mantissa, exponent);
    throw new LuaError("Please enter a valid mode 'suffix' or 'scientific'. Given: " + String(mode));
}

function toSingle(mantissa: number, exponent: number) {
    const [withoutDot] = string.gsub(tostr(mantissa), "%.", "");
    return Math.floor((tonumber(tostr(exponent) + "." + string.sub(withoutDot, 1, 5)) ?? 0) * 10000);
}

function fromSingle(single: number): Tuple {
    single /= 10000;
    const split = tostr(single).split(".");
    const exponent = split[0];
    const mantissa = split[1];
    if (mantissa === undefined) return [0, 0];
    const wholeMantissa = string.sub(mantissa, 1, 1);
    const decimalMantissa = string.sub(mantissa, 2);
    return [tonumber(wholeMantissa + "." + decimalMantissa) ?? 0, tonumber(exponent) ?? 0];
}

function fromSuffix(str: string): Tuple {
    const [suffix] = string.match(str, "%a+") as [string | undefined];
    if (suffix === undefined) {
        const parsed = tonumber(str);
        if (parsed === undefined) return [0, 0];
        return serikaNew(parsed);
    }
    const [found] = string.find(str, suffix) as [number | undefined];
    if (found === undefined) return [0, 0];
    const mantissa = tonumber(string.sub(str, 1, found - 1));
    const exponent = Suffixer.getSuffixExponent(suffix);
    if (mantissa !== undefined && exponent > 0) return fixMantissa(mantissa, exponent);
    return [0, 0];
}

function fromString(str: string): Tuple {
    const split = str.split("e");
    if (split.length > 1 && split[1].length > 0) {
        const mantissa = tonumber(split[0]) as number;
        const [eM, eE] = fromSuffix(split[1]);
        return fixMantissa(mantissa, eM * Math.pow(10, eE));
    }
    return fromSuffix(str);
}

export const SerikaNum = {
    new: serikaNew,
    add,
    sub,
    mul,
    div,
    pow,
    root,
    mod,
    equals,
    equalsExact,
    lessThan,
    lessEquals,
    moreThan,
    moreEquals,
    floor,
    round,
    ceil,
    abs,
    unary,
    reciprocal,
    revert,
    log,
    log10,
    random,
    toString: toStringSerika,
    toSuffix,
    toScientific,
    toSingle,
    fromSingle,
    fromSuffix,
    fromString,
    changeThreshold(t: number) {
        THRESHOLD = t;
    },
    changeDecimalPoints(d: number) {
        DECIMAL_POINTS = d;
    },
    changeDefaultAbbreviation(mode: "suffix" | "scientific") {
        DEFAULT_ABBREVIATION = mode;
    },
    eq: equals,
    lt: lessThan,
    le: lessEquals,
    mt: moreThan,
    me: moreEquals,
    unm: unary,
    fixMantissa,
    lbencode: toSingle,
    lbdecode: fromSingle,
    Suffixer,
    OnoeNum: undefined as unknown,
    SerikaNum: undefined as unknown,
    default: undefined as unknown,
};

export interface BaseOnoeNum {
    mantissa: number;
    exponent: number;
}
type Num = number | BaseOnoeNum;

function toSerika(number: Num): Tuple {
    if (typeof number === "number") return serikaNew(number);
    if (typeof number === "object" && number !== null) return [number.mantissa, number.exponent];
    throw new LuaError("Number is not a primitive number, OnoeNum nor BaseOnoeNum.");
}

function fromSerika([mantissa, exponent]: Tuple): OnoeNum {
    const o = Object.create(OnoeNum.prototype) as OnoeNum;
    o.mantissa = mantissa;
    o.exponent = exponent;
    return o;
}

export class OnoeNum implements BaseOnoeNum {
    declare mantissa: number;
    declare exponent: number;

    constructor(number: Num) {
        if (typeof number === "number") {
            const [m, e] = serikaNew(number);
            this.mantissa = m;
            this.exponent = e;
            return;
        }
        // Like setmetatable(number, OnoeNum): the given table itself becomes the OnoeNum.
        Object.setPrototypeOf(number, OnoeNum.prototype);
        return number as OnoeNum;
    }

    static fromSerika(mantissa: number, exponent: number) {
        return fromSerika(fixMantissa(mantissa, exponent));
    }

    static add(a: Num, b: Num) {
        return fromSerika(add(...toSerika(a), ...toSerika(b)));
    }
    static sub(a: Num, b: Num) {
        return fromSerika(sub(...toSerika(a), ...toSerika(b)));
    }
    static mul(a: Num, b: Num) {
        return fromSerika(mul(...toSerika(a), ...toSerika(b)));
    }
    static div(a: Num, b: Num) {
        return fromSerika(div(...toSerika(a), ...toSerika(b)));
    }
    static pow(a: Num, b: Num) {
        return fromSerika(pow(...toSerika(a), typeof b === "number" ? b : OnoeNum.revert(b)));
    }
    static mod(a: Num, b: Num) {
        return fromSerika(mod(...toSerika(a), ...toSerika(b)));
    }
    static equals(a: Num, b: Num) {
        return equals(...toSerika(a), ...toSerika(b));
    }
    static lessThan(a: Num, b: Num) {
        return lessThan(...toSerika(a), ...toSerika(b));
    }
    static lessEquals(a: Num, b: Num) {
        return lessEquals(...toSerika(a), ...toSerika(b));
    }
    static moreThan(a: Num, b: Num) {
        return moreThan(...toSerika(a), ...toSerika(b));
    }
    static moreEquals(a: Num, b: Num) {
        return moreEquals(...toSerika(a), ...toSerika(b));
    }
    static floor(n: Num) {
        return fromSerika(floor(...toSerika(n)));
    }
    static round(n: Num) {
        return fromSerika(round(...toSerika(n)));
    }
    static ceil(n: Num) {
        return fromSerika(ceil(...toSerika(n)));
    }
    static abs(n: Num) {
        return fromSerika(abs(...toSerika(n)));
    }
    static unary(n: Num) {
        return fromSerika(unary(...toSerika(n)));
    }
    static reciprocal(n: Num) {
        return fromSerika(reciprocal(...toSerika(n)));
    }
    static root(n: Num, r: number) {
        return fromSerika(root(...toSerika(n), r));
    }
    static revert(n: BaseOnoeNum) {
        return revert(n.mantissa, n.exponent);
    }
    static log(n: Num, base?: number) {
        const r = log(...toSerika(n), base);
        if (r === undefined || r[0] === undefined || r[1] === undefined) return undefined;
        return fromSerika(r);
    }
    static log10(n: Num) {
        return OnoeNum.log(n, 10);
    }
    static toString(n: Num, mode?: "suffix" | "scientific") {
        return toStringSerika(...toSerika(n), mode);
    }
    static toSuffix(n: Num) {
        return toSuffix(...toSerika(n));
    }
    static toScientific(n: Num) {
        return toScientific(...toSerika(n));
    }
    static toSingle(n: Num) {
        return toSingle(...toSerika(n));
    }
    static fromSingle(single: number) {
        return fromSerika(fromSingle(single));
    }
    static fromSuffix(str: string) {
        return fromSerika(fromSuffix(str));
    }
    static fromString(str: string) {
        return fromSerika(fromString(str));
    }
    static max(...numbers: Num[]) {
        let max: OnoeNum | undefined;
        for (const n of numbers) {
            const num = new OnoeNum(n);
            if (max === undefined || num.moreThan(max)) max = num;
        }
        return max;
    }
    static min(...numbers: Num[]) {
        let min: OnoeNum | undefined;
        for (const n of numbers) {
            const num = new OnoeNum(n);
            if (min === undefined || num.lessThan(min)) min = num;
        }
        return min;
    }
    static minmax(a: Num, b: Num) {
        const numA = new OnoeNum(a);
        const numB = new OnoeNum(b);
        return numA.lessThan(numB) ? [numA, numB] : [numB, numA];
    }
    static random(min: Num, max: Num) {
        return fromSerika(random(...toSerika(min), ...toSerika(max)));
    }
    static toSerika = toSerika;
    static lbencode = OnoeNum.toSingle;
    static lbdecode = OnoeNum.fromSingle;
    static eq = OnoeNum.equals;
    static lt = OnoeNum.lessThan;
    static le = OnoeNum.lessEquals;
    static mt = OnoeNum.moreThan;
    static me = OnoeNum.moreEquals;
    static unm = OnoeNum.unary;

    add(n: Num) {
        return OnoeNum.add(this, n);
    }
    sub(n: Num) {
        return OnoeNum.sub(this, n);
    }
    mul(n: Num) {
        return OnoeNum.mul(this, n);
    }
    div(n: Num) {
        return OnoeNum.div(this, n);
    }
    pow(n: Num) {
        return OnoeNum.pow(this, n);
    }
    mod(n: Num) {
        return OnoeNum.mod(this, n);
    }
    equals(n: Num) {
        return OnoeNum.equals(this, n);
    }
    eq(n: Num) {
        return OnoeNum.equals(this, n);
    }
    lessThan(n: Num) {
        return OnoeNum.lessThan(this, n);
    }
    lt(n: Num) {
        return OnoeNum.lessThan(this, n);
    }
    lessEquals(n: Num) {
        return OnoeNum.lessEquals(this, n);
    }
    le(n: Num) {
        return OnoeNum.lessEquals(this, n);
    }
    moreThan(n: Num) {
        return OnoeNum.moreThan(this, n);
    }
    mt(n: Num) {
        return OnoeNum.moreThan(this, n);
    }
    moreEquals(n: Num) {
        return OnoeNum.moreEquals(this, n);
    }
    me(n: Num) {
        return OnoeNum.moreEquals(this, n);
    }
    floor() {
        return OnoeNum.floor(this);
    }
    round() {
        return OnoeNum.round(this);
    }
    ceil() {
        return OnoeNum.ceil(this);
    }
    abs() {
        return OnoeNum.abs(this);
    }
    unary() {
        return OnoeNum.unary(this);
    }
    unm() {
        return OnoeNum.unary(this);
    }
    reciprocal() {
        return OnoeNum.reciprocal(this);
    }
    root(r: number) {
        return OnoeNum.root(this, r);
    }
    revert() {
        return OnoeNum.revert(this);
    }
    log(base?: number) {
        return OnoeNum.log(this, base);
    }
    log10() {
        return OnoeNum.log10(this);
    }
    toString(mode?: "suffix" | "scientific") {
        return OnoeNum.toString(this, mode);
    }
    toSuffix() {
        return OnoeNum.toSuffix(this);
    }
    toScientific() {
        return OnoeNum.toScientific(this);
    }
    toSingle() {
        return OnoeNum.toSingle(this);
    }
    lbencode() {
        return OnoeNum.toSingle(this);
    }

    /** Lua `__eq` metamethod (used by the runtime's equality helper). */
    __eq(n: Num) {
        return OnoeNum.equals(this, n);
    }
    __lt(n: Num) {
        return OnoeNum.lessThan(this, n);
    }
}

SerikaNum.OnoeNum = OnoeNum;
SerikaNum.SerikaNum = SerikaNum;
SerikaNum.default = SerikaNum;

export default SerikaNum;
