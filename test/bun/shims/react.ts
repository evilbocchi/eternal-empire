export interface ReactElement {
    type: unknown;
    props: Record<string, unknown>;
    key?: unknown;
}

export function createElement(
    type: unknown,
    props?: Record<string, unknown> | null,
    ...children: unknown[]
): ReactElement {
    const p: Record<string, unknown> = { ...(props ?? {}) };
    if (children.length > 0) p.children = children.length === 1 ? children[0] : children;
    return { type, props: p, key: p.Key ?? p.key };
}
export const Fragment = Symbol.for("react.fragment");
export const createFragment = (children: Record<string, unknown>) => createElement(Fragment, null, children);
export const cloneElement = (el: ReactElement, props?: Record<string, unknown>) => ({
    ...el,
    props: { ...el.props, ...props },
});
export const isValidElement = (v: unknown) => typeof v === "object" && v !== null && "type" in v && "props" in v;

export function createContext<T>(defaultValue: T) {
    const ctx = { _currentValue: defaultValue, Provider: (p: unknown) => p, Consumer: (p: unknown) => p };
    return ctx;
}
export function createRef<T>() {
    return { current: undefined as T | undefined };
}
export function forwardRef<T>(render: T) {
    return render;
}
export function memo<T>(component: T) {
    return component;
}
export const Event = new Proxy({}, { get: (_t, k) => `Event:${String(k)}` });
export const Change = new Proxy({}, { get: (_t, k) => `Change:${String(k)}` });
export const Tag = "Tag";

export class Component<P = unknown, S = unknown> {
    state: S = {} as S;
    constructor(public props: P) {}
    setState(partial: Partial<S>) {
        this.state = { ...this.state, ...partial };
    }
}
export class PureComponent<P = unknown, S = unknown> extends Component<P, S> {}

// Hooks: usable only for trivial evaluation outside of a renderer.
export const useState = <T>(initial: T | (() => T)) => [
    typeof initial === "function" ? (initial as () => T)() : initial,
    () => undefined,
];
export const useReducer = <S>(_r: unknown, initial: S) => [initial, () => undefined];
export const useEffect = () => undefined;
export const useLayoutEffect = () => undefined;
export const useMemo = <T>(fn: () => T) => fn();
export const useCallback = <T>(fn: T) => fn;
export const useRef = <T>(initial?: T) => ({ current: initial });
export const useContext = <T>(ctx: { _currentValue: T }) => ctx._currentValue;
export const useImperativeHandle = () => undefined;
export function createBinding<T>(initial: T) {
    let value = initial;
    const binding = {
        getValue: () => value,
        map: (fn: (v: T) => unknown) => ({ getValue: () => fn(value), map: binding.map }),
    };
    return [binding, (v: T) => (value = v)] as const;
}
export const useBinding = createBinding;
export function joinBindings(bindings: Record<string, { getValue(): unknown }>) {
    return {
        getValue: () => Object.fromEntries(Object.entries(bindings).map(([k, b]) => [k, b.getValue()])),
        map: () => undefined,
    };
}
export const Children = {
    map: (children: unknown[], fn: (c: unknown) => unknown) => (Array.isArray(children) ? children.map(fn) : []),
    count: (children: unknown[]) => (Array.isArray(children) ? children.length : 0),
};

const React = {
    createElement,
    Fragment,
    createFragment,
    cloneElement,
    isValidElement,
    createContext,
    createRef,
    forwardRef,
    memo,
    Event,
    Change,
    Tag,
    Component,
    PureComponent,
    useState,
    useReducer,
    useEffect,
    useLayoutEffect,
    useMemo,
    useCallback,
    useRef,
    useContext,
    useImperativeHandle,
    createBinding,
    useBinding,
    joinBindings,
    Children,
};
export default React;
