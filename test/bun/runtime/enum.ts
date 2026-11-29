import reflection from "../data/reflection.json";
import { LuaError, RBX_TYPE } from "./lua";

const enumData = (reflection as { enums: Record<string, Record<string, number>> }).enums;

export class EnumItem {
    declare readonly [RBX_TYPE]: string;
    constructor(
        readonly Name: string,
        readonly Value: number,
        readonly EnumType: EnumType,
    ) {}
    IsA(enumName: string) {
        return this.EnumType.name === enumName;
    }
    toString() {
        return `Enum.${this.EnumType.name}.${this.Name}`;
    }
}
Object.defineProperty(EnumItem.prototype, RBX_TYPE, { value: "EnumItem" });

export class EnumType {
    declare readonly [RBX_TYPE]: string;
    readonly items: EnumItem[] = [];
    readonly byName = new Map<string, EnumItem>();
    readonly byValue = new Map<number, EnumItem>();
    constructor(readonly name: string) {}
    GetEnumItems() {
        return [...this.items];
    }
    FromName(name: string) {
        return this.byName.get(name);
    }
    FromValue(value: number) {
        return this.byValue.get(value);
    }
    toString() {
        return this.name;
    }
}
Object.defineProperty(EnumType.prototype, RBX_TYPE, { value: "Enum" });

const enumCache = new Map<string, EnumType>();

function buildEnum(name: string): EnumType | undefined {
    const cached = enumCache.get(name);
    if (cached) return cached;
    const data = enumData[name];
    if (data === undefined) return undefined;
    const type = new EnumType(name);
    const entries = Object.entries(data).sort((a, b) => a[1] - b[1]);
    for (const [itemName, value] of entries) {
        const item = new EnumItem(itemName, value, type);
        type.items.push(item);
        type.byName.set(itemName, item);
        if (!type.byValue.has(value)) type.byValue.set(value, item);
    }
    // Item access via `Enum.Material.Plastic`
    const proxy = new Proxy(type, {
        get(target, key, receiver) {
            if (typeof key === "string") {
                const item = target.byName.get(key);
                if (item !== undefined) return item;
            }
            const v = Reflect.get(target, key, receiver);
            if (v === undefined && typeof key === "string" && /^[A-Z]/.test(key)) {
                throw new LuaError(`${key} is not a valid member of "Enum.${target.name}"`);
            }
            return typeof v === "function" ? v.bind(target) : v;
        },
    });
    enumCache.set(name, proxy);
    return proxy;
}

class Enums {
    declare readonly [RBX_TYPE]: string;
    GetEnums() {
        return Object.keys(enumData).map((n) => buildEnum(n)!);
    }
    toString() {
        return "Enums";
    }
}
Object.defineProperty(Enums.prototype, RBX_TYPE, { value: "Enums" });

type EnumGlobal = Enums & Record<string, EnumType & Record<string, EnumItem>>;

export const Enum = new Proxy(new Enums(), {
    get(target, key, receiver) {
        if (typeof key === "string" && key !== "GetEnums" && key !== "toString") {
            const e = buildEnum(key);
            if (e !== undefined) return e;
        }
        return Reflect.get(target, key, receiver);
    },
}) as EnumGlobal;

/** Resolves an enum item from an enum name and either the item name or value. */
export function getEnumItem(enumName: string, nameOrValue: string | number): EnumItem | undefined {
    const e = buildEnum(enumName.replace(/^Enum\./, ""));
    if (e === undefined) return undefined;
    return typeof nameOrValue === "number" ? e.byValue.get(nameOrValue) : e.byName.get(nameOrValue);
}
