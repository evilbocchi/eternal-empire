import { LuaError } from "../runtime/lua";

const symbols = ["M", "CM", "D", "CD", "C", "XC", "L", "XL", "X", "IX", "V", "IV", "I"];
const numbers: Record<string, number> = {
    I: 1,
    IV: 4,
    V: 5,
    IX: 9,
    X: 10,
    XL: 40,
    L: 50,
    XC: 90,
    C: 100,
    CD: 400,
    D: 500,
    CM: 900,
    M: 1000,
};

export function parse(numeral: string): number {
    if (typeof numeral !== "string") throw new LuaError(`Expected string, got ${typeof numeral}.`);
    if (numeral.length === 0) throw new LuaError("The numeral must contain at least one symbol.");
    const operations: { kind: "add" | "sub"; amount: number }[] = [];
    for (const symbol of numeral.toUpperCase()) {
        const amount = numbers[symbol];
        if (amount === undefined) throw new LuaError(`"${symbol}" is not a valid symbol.`);
        const last = operations[operations.length - 1];
        if (last) {
            if (last.kind === "add") {
                if (last.amount < amount) operations.push({ kind: "sub", amount: last.amount * 2 });
                operations.push({ kind: "add", amount });
            }
        } else {
            operations.push({ kind: "add", amount });
        }
    }
    return operations.reduce((acc, op) => (op.kind === "add" ? acc + op.amount : acc - op.amount), 0);
}

export function toNumeral(integer: number): string {
    let out = "";
    let n = Math.floor(integer);
    for (const symbol of symbols) {
        while (n >= numbers[symbol]) {
            out += symbol;
            n -= numbers[symbol];
        }
    }
    return out;
}
