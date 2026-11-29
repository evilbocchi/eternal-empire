export default class CameraShaker {
    static Presets = new Proxy({}, { get: () => ({}) });
    static CameraShakeInstance = class {};
    constructor(..._args: unknown[]) {}
    Start() {}
    Stop() {}
    Shake() {}
    ShakeOnce() {}
    StartShake() {}
}
