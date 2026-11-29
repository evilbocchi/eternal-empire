export function createRoot(_container: unknown) {
    return {
        render: (_element: unknown) => undefined,
        unmount: () => undefined,
    };
}
export const createLegacyRoot = createRoot;
export function createPortal(children: unknown, _container: unknown) {
    return children;
}
export function act(fn: () => void) {
    fn();
}
const ReactRoblox = { createRoot, createLegacyRoot, createPortal, act };
export default ReactRoblox;
