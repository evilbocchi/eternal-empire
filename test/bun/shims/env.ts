export const $env = {
    string(name: string, fallback?: string) {
        return process.env[name] ?? fallback;
    },
    number(name: string, fallback?: number) {
        const v = process.env[name];
        return v === undefined ? fallback : Number(v);
    },
    boolean(name: string, fallback?: boolean) {
        const v = process.env[name];
        return v === undefined ? fallback : v === "true";
    },
};
export const $NODE_ENV = process.env.NODE_ENV ?? "test";
export function $ifEnv(name: string, value: string, fn: () => void) {
    if (process.env[name] === value) fn();
}
