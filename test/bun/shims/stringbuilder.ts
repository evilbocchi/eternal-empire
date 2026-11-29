import { luaTostring } from "../runtime/lua";

export default class StringBuilder {
    private readonly parts: string[];
    constructor(...initial: unknown[]) {
        this.parts = initial.map((v) => luaTostring(v));
    }
    static new(...initial: unknown[]) {
        return new StringBuilder(...initial);
    }
    append(str: unknown) {
        this.parts.push(luaTostring(str));
        return this;
    }
    appendAll(...strs: unknown[]) {
        for (const s of strs) this.parts.push(luaTostring(s));
        return this;
    }
    pop(amount = 1) {
        this.parts.splice(Math.max(0, this.parts.length - amount), amount);
        return this;
    }
    toString() {
        return this.parts.join("");
    }
    *[Symbol.iterator]() {
        for (let i = 0; i < this.parts.length; i++) yield [i + 1, this.parts[i]];
    }
}
