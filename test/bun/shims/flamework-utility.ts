export { isConstructor } from "./flamework";

export function getDeferredConstructor<T extends object>(ctor: new (...args: never[]) => T) {
    const obj = Object.create(ctor.prototype) as T;
    return [obj, (...args: unknown[]) => (ctor as unknown as (...a: unknown[]) => void).apply(obj, args)] as const;
}

export function getParentConstructor(ctor: object) {
    const parent = Object.getPrototypeOf(ctor);
    return parent === Function.prototype ? undefined : parent;
}
