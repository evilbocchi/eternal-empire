// TypeScript 5.6+ looks these up with three type parameters, but @rbxts/compiler-types declares them with one.
// Without this, every `for...of` over a Map, Set or iterable function fails with TS2802.

declare global {
    interface Iterable<T, TReturn = unknown, TNext = unknown> {}
    interface AsyncIterable<T, TReturn = unknown, TNext = unknown> {}
    interface IterableIterator<T, TReturn = unknown, TNext = unknown> {}
    interface AsyncIterableIterator<T, TReturn = unknown, TNext = unknown> {}
}

export {};
