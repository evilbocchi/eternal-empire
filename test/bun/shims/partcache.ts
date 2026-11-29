import { CFrame } from "../runtime/datatypes";
import type { Instance } from "../runtime/instance";
import { getService } from "../runtime/services";

export default class PartCache {
    Open: Instance[] = [];
    InUse: Instance[] = [];
    CurrentCacheParent: Instance;
    private static readonly FAR = new CFrame(0, 10e8, 0);
    constructor(
        readonly Template: Instance,
        numPrecreatedParts = 5,
        currentCacheParent?: Instance,
    ) {
        this.CurrentCacheParent = currentCacheParent ?? getService("Workspace");
        for (let i = 0; i < numPrecreatedParts; i++) this.Open.push(this.create());
    }
    private create() {
        const part = this.Template.Clone();
        part.CFrame = PartCache.FAR;
        part.Anchored = true;
        part.Parent = this.CurrentCacheParent;
        return part;
    }
    GetPart() {
        const part = this.Open.pop() ?? this.create();
        this.InUse.push(part);
        return part;
    }
    ReturnPart(part: Instance) {
        const idx = this.InUse.indexOf(part);
        if (idx !== -1) this.InUse.splice(idx, 1);
        this.Open.push(part);
        part.CFrame = PartCache.FAR;
        part.Anchored = true;
    }
    SetCacheParent(parent: Instance) {
        this.CurrentCacheParent = parent;
        for (const p of [...this.Open, ...this.InUse]) p.Parent = parent;
    }
    Expand(numParts = 5) {
        for (let i = 0; i < numParts; i++) this.Open.push(this.create());
    }
    Dispose() {
        for (const p of [...this.Open, ...this.InUse]) p.Destroy();
        this.Open = [];
        this.InUse = [];
    }
}
