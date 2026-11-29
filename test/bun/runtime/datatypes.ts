import brickColorData from "../data/brickcolors.json";
import { Enum, EnumItem } from "./enum";
import { LuaError, RBX_TYPE, formatNumber } from "./lua";
import { scheduler } from "./scheduler";

const fmt = formatNumber;
const EPS = 1e-5;

function defineType(ctor: { prototype: object }, name: string) {
    Object.defineProperty(ctor.prototype, RBX_TYPE, {
        value: name,
        enumerable: false,
    });
}

// Vector3

export class Vector3 {
    declare readonly [RBX_TYPE]: string;
    readonly X: number;
    readonly Y: number;
    readonly Z: number;

    constructor(x = 0, y = 0, z = 0) {
        this.X = x;
        this.Y = y;
        this.Z = z;
    }

    static readonly zero = new Vector3(0, 0, 0);
    static readonly one = new Vector3(1, 1, 1);
    static readonly xAxis = new Vector3(1, 0, 0);
    static readonly yAxis = new Vector3(0, 1, 0);
    static readonly zAxis = new Vector3(0, 0, 1);

    static FromNormalId(normal: EnumItem) {
        switch (normal.Name) {
            case "Right":
                return new Vector3(1, 0, 0);
            case "Left":
                return new Vector3(-1, 0, 0);
            case "Top":
                return new Vector3(0, 1, 0);
            case "Bottom":
                return new Vector3(0, -1, 0);
            case "Back":
                return new Vector3(0, 0, 1);
            case "Front":
                return new Vector3(0, 0, -1);
        }
        throw new LuaError("Invalid NormalId");
    }

    static FromAxis(axis: EnumItem) {
        switch (axis.Name) {
            case "X":
                return new Vector3(1, 0, 0);
            case "Y":
                return new Vector3(0, 1, 0);
            case "Z":
                return new Vector3(0, 0, 1);
        }
        throw new LuaError("Invalid Axis");
    }

    get x() {
        return this.X;
    }
    get y() {
        return this.Y;
    }
    get z() {
        return this.Z;
    }

    get Magnitude() {
        return Math.sqrt(this.X * this.X + this.Y * this.Y + this.Z * this.Z);
    }

    get Unit() {
        const m = this.Magnitude;
        if (m === 0) return new Vector3(NaN, NaN, NaN);
        return new Vector3(this.X / m, this.Y / m, this.Z / m);
    }

    add(o: Vector3) {
        return new Vector3(this.X + o.X, this.Y + o.Y, this.Z + o.Z);
    }
    sub(o: Vector3) {
        return new Vector3(this.X - o.X, this.Y - o.Y, this.Z - o.Z);
    }
    mul(o: Vector3 | number) {
        if (typeof o === "number") return new Vector3(this.X * o, this.Y * o, this.Z * o);
        return new Vector3(this.X * o.X, this.Y * o.Y, this.Z * o.Z);
    }
    div(o: Vector3 | number) {
        if (typeof o === "number") return new Vector3(this.X / o, this.Y / o, this.Z / o);
        return new Vector3(this.X / o.X, this.Y / o.Y, this.Z / o.Z);
    }
    idiv(o: Vector3 | number) {
        return this.div(o).Floor();
    }
    unm() {
        return new Vector3(-this.X, -this.Y, -this.Z);
    }

    Dot(o: Vector3) {
        return this.X * o.X + this.Y * o.Y + this.Z * o.Z;
    }
    Cross(o: Vector3) {
        return new Vector3(this.Y * o.Z - this.Z * o.Y, this.Z * o.X - this.X * o.Z, this.X * o.Y - this.Y * o.X);
    }
    Lerp(goal: Vector3, alpha: number) {
        return new Vector3(
            this.X + (goal.X - this.X) * alpha,
            this.Y + (goal.Y - this.Y) * alpha,
            this.Z + (goal.Z - this.Z) * alpha,
        );
    }
    FuzzyEq(o: Vector3, epsilon = EPS) {
        return this.sub(o).Magnitude <= epsilon;
    }
    Abs() {
        return new Vector3(Math.abs(this.X), Math.abs(this.Y), Math.abs(this.Z));
    }
    Ceil() {
        return new Vector3(Math.ceil(this.X), Math.ceil(this.Y), Math.ceil(this.Z));
    }
    Floor() {
        return new Vector3(Math.floor(this.X), Math.floor(this.Y), Math.floor(this.Z));
    }
    Sign() {
        return new Vector3(Math.sign(this.X), Math.sign(this.Y), Math.sign(this.Z));
    }
    Min(...others: Vector3[]) {
        let r: Vector3 = this;
        for (const o of others) r = new Vector3(Math.min(r.X, o.X), Math.min(r.Y, o.Y), Math.min(r.Z, o.Z));
        return r;
    }
    Max(...others: Vector3[]) {
        let r: Vector3 = this;
        for (const o of others) r = new Vector3(Math.max(r.X, o.X), Math.max(r.Y, o.Y), Math.max(r.Z, o.Z));
        return r;
    }
    Angle(o: Vector3, axis?: Vector3) {
        const angle = Math.atan2(this.Cross(o).Magnitude, this.Dot(o));
        if (axis !== undefined && this.Cross(o).Dot(axis) < 0) return -angle;
        return angle;
    }

    __eq(o: Vector3) {
        return this.X === o.X && this.Y === o.Y && this.Z === o.Z;
    }
    toString() {
        return `${fmt(this.X)}, ${fmt(this.Y)}, ${fmt(this.Z)}`;
    }
}
defineType(Vector3, "Vector3");

export class Vector3int16 extends Vector3 {
    constructor(x = 0, y = 0, z = 0) {
        super(Math.trunc(x), Math.trunc(y), Math.trunc(z));
    }
}
defineType(Vector3int16, "Vector3int16");

// Vector2

export class Vector2 {
    declare readonly [RBX_TYPE]: string;
    constructor(
        readonly X = 0,
        readonly Y = 0,
    ) {}

    static readonly zero = new Vector2(0, 0);
    static readonly one = new Vector2(1, 1);
    static readonly xAxis = new Vector2(1, 0);
    static readonly yAxis = new Vector2(0, 1);

    get x() {
        return this.X;
    }
    get y() {
        return this.Y;
    }
    get Magnitude() {
        return Math.sqrt(this.X * this.X + this.Y * this.Y);
    }
    get Unit() {
        const m = this.Magnitude;
        return new Vector2(this.X / m, this.Y / m);
    }
    add(o: Vector2) {
        return new Vector2(this.X + o.X, this.Y + o.Y);
    }
    sub(o: Vector2) {
        return new Vector2(this.X - o.X, this.Y - o.Y);
    }
    mul(o: Vector2 | number) {
        if (typeof o === "number") return new Vector2(this.X * o, this.Y * o);
        return new Vector2(this.X * o.X, this.Y * o.Y);
    }
    div(o: Vector2 | number) {
        if (typeof o === "number") return new Vector2(this.X / o, this.Y / o);
        return new Vector2(this.X / o.X, this.Y / o.Y);
    }
    idiv(o: Vector2 | number) {
        const d = this.div(o);
        return new Vector2(Math.floor(d.X), Math.floor(d.Y));
    }
    unm() {
        return new Vector2(-this.X, -this.Y);
    }
    Dot(o: Vector2) {
        return this.X * o.X + this.Y * o.Y;
    }
    Cross(o: Vector2) {
        return this.X * o.Y - this.Y * o.X;
    }
    Lerp(goal: Vector2, a: number) {
        return new Vector2(this.X + (goal.X - this.X) * a, this.Y + (goal.Y - this.Y) * a);
    }
    FuzzyEq(o: Vector2, epsilon = EPS) {
        return this.sub(o).Magnitude <= epsilon;
    }
    Abs() {
        return new Vector2(Math.abs(this.X), Math.abs(this.Y));
    }
    Ceil() {
        return new Vector2(Math.ceil(this.X), Math.ceil(this.Y));
    }
    Floor() {
        return new Vector2(Math.floor(this.X), Math.floor(this.Y));
    }
    Sign() {
        return new Vector2(Math.sign(this.X), Math.sign(this.Y));
    }
    Min(...others: Vector2[]) {
        let r: Vector2 = this;
        for (const o of others) r = new Vector2(Math.min(r.X, o.X), Math.min(r.Y, o.Y));
        return r;
    }
    Max(...others: Vector2[]) {
        let r: Vector2 = this;
        for (const o of others) r = new Vector2(Math.max(r.X, o.X), Math.max(r.Y, o.Y));
        return r;
    }
    Angle(o: Vector2, isSigned = false) {
        const a = Math.atan2(this.Cross(o), this.Dot(o));
        return isSigned ? a : Math.abs(a);
    }
    __eq(o: Vector2) {
        return this.X === o.X && this.Y === o.Y;
    }
    toString() {
        return `${fmt(this.X)}, ${fmt(this.Y)}`;
    }
}
defineType(Vector2, "Vector2");

export class Vector2int16 extends Vector2 {
    constructor(x = 0, y = 0) {
        super(Math.trunc(x), Math.trunc(y));
    }
}
defineType(Vector2int16, "Vector2int16");

// CFrame

type Mat = [number, number, number, number, number, number, number, number, number];

function matMul(a: Mat, b: Mat): Mat {
    return [
        a[0] * b[0] + a[1] * b[3] + a[2] * b[6],
        a[0] * b[1] + a[1] * b[4] + a[2] * b[7],
        a[0] * b[2] + a[1] * b[5] + a[2] * b[8],
        a[3] * b[0] + a[4] * b[3] + a[5] * b[6],
        a[3] * b[1] + a[4] * b[4] + a[5] * b[7],
        a[3] * b[2] + a[4] * b[5] + a[5] * b[8],
        a[6] * b[0] + a[7] * b[3] + a[8] * b[6],
        a[6] * b[1] + a[7] * b[4] + a[8] * b[7],
        a[6] * b[2] + a[7] * b[5] + a[8] * b[8],
    ];
}

function rotX(a: number): Mat {
    const c = Math.cos(a),
        s = Math.sin(a);
    return [1, 0, 0, 0, c, -s, 0, s, c];
}
function rotY(a: number): Mat {
    const c = Math.cos(a),
        s = Math.sin(a);
    return [c, 0, s, 0, 1, 0, -s, 0, c];
}
function rotZ(a: number): Mat {
    const c = Math.cos(a),
        s = Math.sin(a);
    return [c, -s, 0, s, c, 0, 0, 0, 1];
}

const IDENTITY: Mat = [1, 0, 0, 0, 1, 0, 0, 0, 1];

function quatToMat(qx: number, qy: number, qz: number, qw: number): Mat {
    const n = Math.sqrt(qx * qx + qy * qy + qz * qz + qw * qw) || 1;
    qx /= n;
    qy /= n;
    qz /= n;
    qw /= n;
    return [
        1 - 2 * (qy * qy + qz * qz),
        2 * (qx * qy - qz * qw),
        2 * (qx * qz + qy * qw),
        2 * (qx * qy + qz * qw),
        1 - 2 * (qx * qx + qz * qz),
        2 * (qy * qz - qx * qw),
        2 * (qx * qz - qy * qw),
        2 * (qy * qz + qx * qw),
        1 - 2 * (qx * qx + qy * qy),
    ];
}

function matToQuat(m: Mat): [number, number, number, number] {
    const trace = m[0] + m[4] + m[8];
    let qx, qy, qz, qw;
    if (trace > 0) {
        const s = Math.sqrt(1 + trace) * 2;
        qw = 0.25 * s;
        qx = (m[7] - m[5]) / s;
        qy = (m[2] - m[6]) / s;
        qz = (m[3] - m[1]) / s;
    } else if (m[0] > m[4] && m[0] > m[8]) {
        const s = Math.sqrt(1 + m[0] - m[4] - m[8]) * 2;
        qw = (m[7] - m[5]) / s;
        qx = 0.25 * s;
        qy = (m[1] + m[3]) / s;
        qz = (m[2] + m[6]) / s;
    } else if (m[4] > m[8]) {
        const s = Math.sqrt(1 + m[4] - m[0] - m[8]) * 2;
        qw = (m[2] - m[6]) / s;
        qx = (m[1] + m[3]) / s;
        qy = 0.25 * s;
        qz = (m[5] + m[7]) / s;
    } else {
        const s = Math.sqrt(1 + m[8] - m[0] - m[4]) * 2;
        qw = (m[3] - m[1]) / s;
        qx = (m[2] + m[6]) / s;
        qy = (m[5] + m[7]) / s;
        qz = 0.25 * s;
    }
    return [qx, qy, qz, qw];
}

function lookAtMatrix(eye: Vector3, target: Vector3, up = Vector3.yAxis): Mat {
    const look = target.sub(eye).Unit;
    if (!isFinite(look.X)) return IDENTITY;
    let right = look.Cross(up);
    if (right.Magnitude < 1e-6) {
        // Looking straight up/down: pick an arbitrary perpendicular.
        right = look.Cross(Vector3.zAxis.Dot(look) > 0.99 ? Vector3.xAxis : Vector3.zAxis);
    }
    right = right.Unit;
    const upv = right.Cross(look).Unit;
    // Columns: right, up, -look
    return [right.X, upv.X, -look.X, right.Y, upv.Y, -look.Y, right.Z, upv.Z, -look.Z];
}

export class CFrame {
    declare readonly [RBX_TYPE]: string;
    readonly X: number;
    readonly Y: number;
    readonly Z: number;
    /** Row-major rotation matrix. */
    readonly R: Mat;

    constructor(...args: unknown[]) {
        if (args.length === 0) {
            this.X = this.Y = this.Z = 0;
            this.R = IDENTITY;
        } else if (args.length === 1) {
            const p = args[0] as Vector3;
            this.X = p.X;
            this.Y = p.Y;
            this.Z = p.Z;
            this.R = IDENTITY;
        } else if (args.length === 2) {
            const p = args[0] as Vector3;
            this.X = p.X;
            this.Y = p.Y;
            this.Z = p.Z;
            this.R = lookAtMatrix(p, args[1] as Vector3);
        } else if (args.length === 3) {
            this.X = args[0] as number;
            this.Y = args[1] as number;
            this.Z = args[2] as number;
            this.R = IDENTITY;
        } else if (args.length === 7) {
            const [x, y, z, qx, qy, qz, qw] = args as number[];
            this.X = x;
            this.Y = y;
            this.Z = z;
            this.R = quatToMat(qx, qy, qz, qw);
        } else if (args.length === 12) {
            const n = args as number[];
            this.X = n[0];
            this.Y = n[1];
            this.Z = n[2];
            this.R = [n[3], n[4], n[5], n[6], n[7], n[8], n[9], n[10], n[11]];
        } else {
            throw new LuaError(`Invalid number of arguments: ${args.length}`);
        }
    }

    static fromMatrixRaw(x: number, y: number, z: number, r: Mat) {
        return new CFrame(x, y, z, ...r);
    }

    static readonly identity = new CFrame();

    static Angles(rx: number, ry: number, rz: number) {
        return CFrame.fromMatrixRaw(0, 0, 0, matMul(matMul(rotX(rx), rotY(ry)), rotZ(rz)));
    }
    static fromEulerAnglesXYZ(rx: number, ry: number, rz: number) {
        return CFrame.Angles(rx, ry, rz);
    }
    static fromEulerAnglesYXZ(rx: number, ry: number, rz: number) {
        return CFrame.fromMatrixRaw(0, 0, 0, matMul(matMul(rotY(ry), rotX(rx)), rotZ(rz)));
    }
    static fromOrientation(rx: number, ry: number, rz: number) {
        return CFrame.fromEulerAnglesYXZ(rx, ry, rz);
    }
    static fromEulerAngles(rx: number, ry: number, rz: number, order?: EnumItem) {
        const name = order?.Name ?? "XYZ";
        const mats: Record<string, Mat> = { X: rotX(rx), Y: rotY(ry), Z: rotZ(rz) };
        let m = IDENTITY;
        for (const axis of name) m = matMul(m, mats[axis]);
        return CFrame.fromMatrixRaw(0, 0, 0, m);
    }
    static fromAxisAngle(axis: Vector3, angle: number) {
        const u = axis.Unit;
        const s = Math.sin(angle / 2);
        return CFrame.fromMatrixRaw(0, 0, 0, quatToMat(u.X * s, u.Y * s, u.Z * s, Math.cos(angle / 2)));
    }
    static lookAt(at: Vector3, target: Vector3, up?: Vector3) {
        return CFrame.fromMatrixRaw(at.X, at.Y, at.Z, lookAtMatrix(at, target, up));
    }
    static lookAlong(at: Vector3, direction: Vector3, up?: Vector3) {
        return CFrame.lookAt(at, at.add(direction), up);
    }
    static new(...args: unknown[]) {
        return new CFrame(...args);
    }
    static fromMatrix(pos: Vector3, vX: Vector3, vY: Vector3, vZ?: Vector3) {
        const z = vZ ?? vX.Cross(vY).Unit;
        return new CFrame(pos.X, pos.Y, pos.Z, vX.X, vY.X, z.X, vX.Y, vY.Y, z.Y, vX.Z, vY.Z, z.Z);
    }

    get x() {
        return this.X;
    }
    get y() {
        return this.Y;
    }
    get z() {
        return this.Z;
    }
    get Position() {
        return new Vector3(this.X, this.Y, this.Z);
    }
    get p() {
        return this.Position;
    }
    get Rotation() {
        return CFrame.fromMatrixRaw(0, 0, 0, this.R);
    }
    get RightVector() {
        return new Vector3(this.R[0], this.R[3], this.R[6]);
    }
    get UpVector() {
        return new Vector3(this.R[1], this.R[4], this.R[7]);
    }
    get LookVector() {
        return new Vector3(-this.R[2], -this.R[5], -this.R[8]);
    }
    get XVector() {
        return this.RightVector;
    }
    get YVector() {
        return this.UpVector;
    }
    get ZVector() {
        return new Vector3(this.R[2], this.R[5], this.R[8]);
    }
    get rightVector() {
        return this.RightVector;
    }
    get upVector() {
        return this.UpVector;
    }
    get lookVector() {
        return this.LookVector;
    }

    private rotate(v: Vector3) {
        const r = this.R;
        return new Vector3(
            r[0] * v.X + r[1] * v.Y + r[2] * v.Z,
            r[3] * v.X + r[4] * v.Y + r[5] * v.Z,
            r[6] * v.X + r[7] * v.Y + r[8] * v.Z,
        );
    }
    private rotateInv(v: Vector3) {
        const r = this.R;
        return new Vector3(
            r[0] * v.X + r[3] * v.Y + r[6] * v.Z,
            r[1] * v.X + r[4] * v.Y + r[7] * v.Z,
            r[2] * v.X + r[5] * v.Y + r[8] * v.Z,
        );
    }

    mul(o: CFrame): CFrame;
    mul(o: Vector3): Vector3;
    mul(o: CFrame | Vector3): CFrame | Vector3 {
        if (o instanceof CFrame) {
            const p = this.rotate(new Vector3(o.X, o.Y, o.Z));
            return CFrame.fromMatrixRaw(this.X + p.X, this.Y + p.Y, this.Z + p.Z, matMul(this.R, o.R));
        }
        const p = this.rotate(o);
        return new Vector3(this.X + p.X, this.Y + p.Y, this.Z + p.Z);
    }
    add(v: Vector3) {
        return CFrame.fromMatrixRaw(this.X + v.X, this.Y + v.Y, this.Z + v.Z, this.R);
    }
    sub(v: Vector3) {
        return CFrame.fromMatrixRaw(this.X - v.X, this.Y - v.Y, this.Z - v.Z, this.R);
    }

    Inverse() {
        const r = this.R;
        const t: Mat = [r[0], r[3], r[6], r[1], r[4], r[7], r[2], r[5], r[8]];
        const p = this.rotateInv(new Vector3(this.X, this.Y, this.Z));
        return CFrame.fromMatrixRaw(-p.X, -p.Y, -p.Z, t);
    }
    inverse() {
        return this.Inverse();
    }
    Lerp(goal: CFrame, alpha: number) {
        const q1 = matToQuat(this.R);
        let q2 = matToQuat(goal.R);
        let dot = q1[0] * q2[0] + q1[1] * q2[1] + q1[2] * q2[2] + q1[3] * q2[3];
        if (dot < 0) {
            q2 = [-q2[0], -q2[1], -q2[2], -q2[3]];
            dot = -dot;
        }
        let q: [number, number, number, number];
        if (dot > 0.9995) {
            q = [0, 1, 2, 3].map((i) => q1[i] + (q2[i] - q1[i]) * alpha) as typeof q;
        } else {
            const theta = Math.acos(dot);
            const s = Math.sin(theta);
            const a = Math.sin((1 - alpha) * theta) / s;
            const b = Math.sin(alpha * theta) / s;
            q = [0, 1, 2, 3].map((i) => q1[i] * a + q2[i] * b) as typeof q;
        }
        return CFrame.fromMatrixRaw(
            this.X + (goal.X - this.X) * alpha,
            this.Y + (goal.Y - this.Y) * alpha,
            this.Z + (goal.Z - this.Z) * alpha,
            quatToMat(q[0], q[1], q[2], q[3]),
        );
    }
    lerp(goal: CFrame, alpha: number) {
        return this.Lerp(goal, alpha);
    }
    Orthonormalize() {
        const right = this.RightVector.Unit;
        const up = this.UpVector.sub(right.mul(right.Dot(this.UpVector))).Unit;
        return CFrame.fromMatrix(this.Position, right, up);
    }
    ToWorldSpace(...cfs: CFrame[]) {
        if (cfs.length <= 1) return this.mul(cfs[0] ?? CFrame.identity);
        return cfs.map((c) => this.mul(c));
    }
    ToObjectSpace(...cfs: CFrame[]) {
        const inv = this.Inverse();
        if (cfs.length <= 1) return inv.mul(cfs[0] ?? CFrame.identity);
        return cfs.map((c) => inv.mul(c));
    }
    toWorldSpace(cf: CFrame) {
        return this.mul(cf);
    }
    toObjectSpace(cf: CFrame) {
        return this.Inverse().mul(cf);
    }
    PointToWorldSpace(...vs: Vector3[]) {
        if (vs.length <= 1) return this.mul(vs[0] ?? Vector3.zero);
        return vs.map((v) => this.mul(v));
    }
    PointToObjectSpace(...vs: Vector3[]) {
        const f = (v: Vector3) => this.rotateInv(v.sub(this.Position));
        if (vs.length <= 1) return f(vs[0] ?? Vector3.zero);
        return vs.map(f);
    }
    pointToWorldSpace(v: Vector3) {
        return this.mul(v);
    }
    pointToObjectSpace(v: Vector3) {
        return this.rotateInv(v.sub(this.Position));
    }
    VectorToWorldSpace(...vs: Vector3[]) {
        if (vs.length <= 1) return this.rotate(vs[0] ?? Vector3.zero);
        return vs.map((v) => this.rotate(v));
    }
    VectorToObjectSpace(...vs: Vector3[]) {
        if (vs.length <= 1) return this.rotateInv(vs[0] ?? Vector3.zero);
        return vs.map((v) => this.rotateInv(v));
    }
    vectorToWorldSpace(v: Vector3) {
        return this.rotate(v);
    }
    vectorToObjectSpace(v: Vector3) {
        return this.rotateInv(v);
    }
    GetComponents() {
        return [this.X, this.Y, this.Z, ...this.R];
    }
    components() {
        return this.GetComponents();
    }
    ToEulerAnglesXYZ() {
        const r = this.R;
        const ry = Math.asin(Math.max(-1, Math.min(1, r[2])));
        let rx, rz;
        if (Math.abs(r[2]) < 0.9999999) {
            rx = Math.atan2(-r[5], r[8]);
            rz = Math.atan2(-r[1], r[0]);
        } else {
            rx = Math.atan2(r[7], r[4]);
            rz = 0;
        }
        return [rx, ry, rz];
    }
    toEulerAnglesXYZ() {
        return this.ToEulerAnglesXYZ();
    }
    ToEulerAnglesYXZ() {
        const r = this.R;
        const rx = Math.asin(Math.max(-1, Math.min(1, -r[5])));
        let ry, rz;
        if (Math.abs(r[5]) < 0.9999999) {
            ry = Math.atan2(r[2], r[8]);
            rz = Math.atan2(r[3], r[4]);
        } else {
            ry = Math.atan2(-r[6], r[0]);
            rz = 0;
        }
        return [rx, ry, rz];
    }
    toEulerAnglesYXZ() {
        return this.ToEulerAnglesYXZ();
    }
    ToOrientation() {
        return this.ToEulerAnglesYXZ();
    }
    ToEulerAngles(order?: EnumItem) {
        if (order === undefined || order.Name === "XYZ") return this.ToEulerAnglesXYZ();
        if (order.Name === "YXZ") return this.ToEulerAnglesYXZ();
        throw new LuaError(`ToEulerAngles order ${order.Name} not supported`);
    }
    ToAxisAngle() {
        const [qx, qy, qz, qw] = matToQuat(this.R);
        const angle = 2 * Math.acos(Math.max(-1, Math.min(1, qw)));
        const s = Math.sqrt(1 - qw * qw);
        if (s < 1e-8) return [new Vector3(1, 0, 0), 0];
        return [new Vector3(qx / s, qy / s, qz / s), angle];
    }
    toAxisAngle() {
        return this.ToAxisAngle();
    }
    FuzzyEq(o: CFrame, epsilon = EPS) {
        const a = this.GetComponents();
        const b = o.GetComponents();
        return a.every((v, i) => Math.abs(v - b[i]) <= epsilon);
    }
    AngleBetween(o: CFrame) {
        const [, angle] = this.Rotation.Inverse().mul(o.Rotation).ToAxisAngle();
        return angle as number;
    }

    __eq(o: CFrame) {
        const a = this.GetComponents();
        const b = o.GetComponents();
        return a.every((v, i) => v === b[i]);
    }
    toString() {
        return this.GetComponents().map(fmt).join(", ");
    }
}
defineType(CFrame, "CFrame");

// Color3 / BrickColor

export class Color3 {
    declare readonly [RBX_TYPE]: string;
    constructor(
        readonly R = 0,
        readonly G = 0,
        readonly B = 0,
    ) {}

    get r() {
        return this.R;
    }
    get g() {
        return this.G;
    }
    get b() {
        return this.B;
    }

    static fromRGB(r = 0, g = 0, b = 0) {
        return new Color3(r / 255, g / 255, b / 255);
    }
    static fromHSV(h: number, s: number, v: number) {
        h = ((h % 1) + 1) % 1;
        const i = Math.floor(h * 6);
        const f = h * 6 - i;
        const p = v * (1 - s);
        const q = v * (1 - f * s);
        const t = v * (1 - (1 - f) * s);
        switch (i % 6) {
            case 0:
                return new Color3(v, t, p);
            case 1:
                return new Color3(q, v, p);
            case 2:
                return new Color3(p, v, t);
            case 3:
                return new Color3(p, q, v);
            case 4:
                return new Color3(t, p, v);
            default:
                return new Color3(v, p, q);
        }
    }
    static fromHex(hex: string) {
        hex = hex.replace(/^#/, "");
        if (hex.length === 3)
            hex = hex
                .split("")
                .map((c) => c + c)
                .join("");
        const n = parseInt(hex, 16);
        if (isNaN(n) || hex.length !== 6) throw new LuaError(`Unable to convert characters to hex value`);
        return Color3.fromRGB((n >> 16) & 255, (n >> 8) & 255, n & 255);
    }
    static toHSV(c: Color3) {
        return c.ToHSV();
    }
    static new(r?: number, g?: number, b?: number) {
        return new Color3(r, g, b);
    }

    ToHSV() {
        const { R: r, G: g, B: b } = this;
        const max = Math.max(r, g, b);
        const min = Math.min(r, g, b);
        const d = max - min;
        let h = 0;
        if (d !== 0) {
            if (max === r) h = ((g - b) / d) % 6;
            else if (max === g) h = (b - r) / d + 2;
            else h = (r - g) / d + 4;
            h /= 6;
            if (h < 0) h += 1;
        }
        const s = max === 0 ? 0 : d / max;
        return [h, s, max];
    }
    ToHex() {
        const h = (n: number) =>
            Math.round(Math.min(1, Math.max(0, n)) * 255)
                .toString(16)
                .padStart(2, "0");
        return (h(this.R) + h(this.G) + h(this.B)).toUpperCase();
    }
    Lerp(goal: Color3, a: number) {
        return new Color3(
            this.R + (goal.R - this.R) * a,
            this.G + (goal.G - this.G) * a,
            this.B + (goal.B - this.B) * a,
        );
    }
    lerp(goal: Color3, a: number) {
        return this.Lerp(goal, a);
    }
    __eq(o: Color3) {
        return this.R === o.R && this.G === o.G && this.B === o.B;
    }
    toString() {
        return `${fmt(this.R)}, ${fmt(this.G)}, ${fmt(this.B)}`;
    }
}
defineType(Color3, "Color3");

const brickByNumber = new Map<number, [number, string, number, number, number]>();
const brickByName = new Map<string, [number, string, number, number, number]>();
for (const entry of brickColorData as [number, string, number, number, number][]) {
    brickByNumber.set(entry[0], entry);
    if (!brickByName.has(entry[1])) brickByName.set(entry[1], entry);
}

export class BrickColor {
    declare readonly [RBX_TYPE]: string;
    readonly Number: number;
    readonly Name: string;
    readonly Color: Color3;

    constructor(...args: unknown[]) {
        let entry: [number, string, number, number, number] | undefined;
        const a = args[0];
        if (typeof a === "number" && args.length === 1) {
            entry = brickByNumber.get(a);
        } else if (typeof a === "string") {
            entry = brickByName.get(a);
        } else if (a instanceof Color3 || args.length === 3) {
            const c = a instanceof Color3 ? a : new Color3(args[0] as number, args[1] as number, args[2] as number);
            let best = Infinity;
            for (const e of brickByNumber.values()) {
                const d = (e[2] / 255 - c.R) ** 2 + (e[3] / 255 - c.G) ** 2 + (e[4] / 255 - c.B) ** 2;
                if (d < best) {
                    best = d;
                    entry = e;
                }
            }
        }
        entry ??= brickByNumber.get(194)!;
        this.Number = entry[0];
        this.Name = entry[1];
        this.Color = Color3.fromRGB(entry[2], entry[3], entry[4]);
    }

    get r() {
        return this.Color.R;
    }
    get g() {
        return this.Color.G;
    }
    get b() {
        return this.Color.B;
    }

    static palette(i: number) {
        return new BrickColor([...brickByNumber.keys()][i] ?? 194);
    }
    static random() {
        const keys = [...brickByNumber.keys()];
        return new BrickColor(keys[Math.floor(Math.random() * keys.length)]);
    }
    static White = () => new BrickColor("White");
    static Gray = () => new BrickColor("Medium stone grey");
    static DarkGray = () => new BrickColor("Dark stone grey");
    static Black = () => new BrickColor("Black");
    static Red = () => new BrickColor("Bright red");
    static Yellow = () => new BrickColor("Bright yellow");
    static Green = () => new BrickColor("Dark green");
    static Blue = () => new BrickColor("Bright blue");
    static new(...args: unknown[]) {
        return new BrickColor(...args);
    }

    __eq(o: BrickColor) {
        return this.Number === o.Number;
    }
    toString() {
        return this.Name;
    }
}
defineType(BrickColor, "BrickColor");

// UDim / UDim2 / Rect

export class UDim {
    declare readonly [RBX_TYPE]: string;
    constructor(
        readonly Scale = 0,
        readonly Offset = 0,
    ) {}
    add(o: UDim) {
        return new UDim(this.Scale + o.Scale, this.Offset + o.Offset);
    }
    sub(o: UDim) {
        return new UDim(this.Scale - o.Scale, this.Offset - o.Offset);
    }
    Lerp(goal: UDim, a: number) {
        return new UDim(this.Scale + (goal.Scale - this.Scale) * a, this.Offset + (goal.Offset - this.Offset) * a);
    }
    __eq(o: UDim) {
        return this.Scale === o.Scale && this.Offset === o.Offset;
    }
    toString() {
        return `${fmt(this.Scale)}, ${fmt(this.Offset)}`;
    }
}
defineType(UDim, "UDim");

export class UDim2 {
    declare readonly [RBX_TYPE]: string;
    readonly X: UDim;
    readonly Y: UDim;
    constructor(...args: unknown[]) {
        if (args.length === 2) {
            this.X = args[0] as UDim;
            this.Y = args[1] as UDim;
        } else {
            const [xs = 0, xo = 0, ys = 0, yo = 0] = args as number[];
            this.X = new UDim(xs, xo);
            this.Y = new UDim(ys, yo);
        }
    }
    static fromScale(x = 0, y = 0) {
        return new UDim2(x, 0, y, 0);
    }
    static fromOffset(x = 0, y = 0) {
        return new UDim2(0, x, 0, y);
    }
    get Width() {
        return this.X;
    }
    get Height() {
        return this.Y;
    }
    add(o: UDim2) {
        return new UDim2(this.X.add(o.X), this.Y.add(o.Y));
    }
    sub(o: UDim2) {
        return new UDim2(this.X.sub(o.X), this.Y.sub(o.Y));
    }
    Lerp(goal: UDim2, a: number) {
        return new UDim2(this.X.Lerp(goal.X, a), this.Y.Lerp(goal.Y, a));
    }
    __eq(o: UDim2) {
        return this.X.__eq(o.X) && this.Y.__eq(o.Y);
    }
    toString() {
        return `{${this.X}}, {${this.Y}}`;
    }
}
defineType(UDim2, "UDim2");

export class Rect {
    declare readonly [RBX_TYPE]: string;
    readonly Min: Vector2;
    readonly Max: Vector2;
    constructor(...args: unknown[]) {
        if (args.length === 2) {
            this.Min = args[0] as Vector2;
            this.Max = args[1] as Vector2;
        } else {
            const [a = 0, b = 0, c = 0, d = 0] = args as number[];
            this.Min = new Vector2(a, b);
            this.Max = new Vector2(c, d);
        }
    }
    get Width() {
        return this.Max.X - this.Min.X;
    }
    get Height() {
        return this.Max.Y - this.Min.Y;
    }
    __eq(o: Rect) {
        return this.Min.__eq(o.Min) && this.Max.__eq(o.Max);
    }
    toString() {
        return `${this.Min}, ${this.Max}`;
    }
}
defineType(Rect, "Rect");

// Sequences / ranges

export class NumberRange {
    declare readonly [RBX_TYPE]: string;
    readonly Min: number;
    readonly Max: number;
    constructor(min: number, max = min) {
        if (max < min) throw new LuaError("NumberRange: invalid range");
        this.Min = min;
        this.Max = max;
    }
    __eq(o: NumberRange) {
        return this.Min === o.Min && this.Max === o.Max;
    }
    toString() {
        return `${fmt(this.Min)} ${fmt(this.Max)} `;
    }
}
defineType(NumberRange, "NumberRange");

export class NumberSequenceKeypoint {
    declare readonly [RBX_TYPE]: string;
    constructor(
        readonly Time: number,
        readonly Value: number,
        readonly Envelope = 0,
    ) {}
    __eq(o: NumberSequenceKeypoint) {
        return this.Time === o.Time && this.Value === o.Value && this.Envelope === o.Envelope;
    }
    toString() {
        return `${fmt(this.Time)} ${fmt(this.Value)} ${fmt(this.Envelope)}`;
    }
}
defineType(NumberSequenceKeypoint, "NumberSequenceKeypoint");

export class NumberSequence {
    declare readonly [RBX_TYPE]: string;
    readonly Keypoints: NumberSequenceKeypoint[];
    constructor(...args: unknown[]) {
        if (Array.isArray(args[0])) this.Keypoints = [...(args[0] as NumberSequenceKeypoint[])];
        else if (args.length === 2)
            this.Keypoints = [
                new NumberSequenceKeypoint(0, args[0] as number),
                new NumberSequenceKeypoint(1, args[1] as number),
            ];
        else
            this.Keypoints = [
                new NumberSequenceKeypoint(0, (args[0] as number) ?? 0),
                new NumberSequenceKeypoint(1, (args[0] as number) ?? 0),
            ];
    }
    __eq(o: NumberSequence) {
        return this.Keypoints.length === o.Keypoints.length && this.Keypoints.every((k, i) => k.__eq(o.Keypoints[i]));
    }
    toString() {
        return this.Keypoints.join(" ") + " ";
    }
}
defineType(NumberSequence, "NumberSequence");

export class ColorSequenceKeypoint {
    declare readonly [RBX_TYPE]: string;
    constructor(
        readonly Time: number,
        readonly Value: Color3,
    ) {}
    __eq(o: ColorSequenceKeypoint) {
        return this.Time === o.Time && this.Value.__eq(o.Value);
    }
    toString() {
        return `${fmt(this.Time)} ${this.Value.toString().replace(/,/g, "")} 0`;
    }
}
defineType(ColorSequenceKeypoint, "ColorSequenceKeypoint");

export class ColorSequence {
    declare readonly [RBX_TYPE]: string;
    readonly Keypoints: ColorSequenceKeypoint[];
    constructor(...args: unknown[]) {
        if (Array.isArray(args[0])) this.Keypoints = [...(args[0] as ColorSequenceKeypoint[])];
        else if (args.length === 2)
            this.Keypoints = [
                new ColorSequenceKeypoint(0, args[0] as Color3),
                new ColorSequenceKeypoint(1, args[1] as Color3),
            ];
        else
            this.Keypoints = [
                new ColorSequenceKeypoint(0, args[0] as Color3),
                new ColorSequenceKeypoint(1, args[0] as Color3),
            ];
    }
    __eq(o: ColorSequence) {
        return this.Keypoints.length === o.Keypoints.length && this.Keypoints.every((k, i) => k.__eq(o.Keypoints[i]));
    }
    toString() {
        return this.Keypoints.join(" ") + " ";
    }
}
defineType(ColorSequence, "ColorSequence");

// Misc value types

export class TweenInfo {
    declare readonly [RBX_TYPE]: string;
    readonly Time: number;
    readonly EasingStyle: EnumItem;
    readonly EasingDirection: EnumItem;
    readonly RepeatCount: number;
    readonly Reverses: boolean;
    readonly DelayTime: number;
    constructor(
        time = 1,
        easingStyle?: EnumItem,
        easingDirection?: EnumItem,
        repeatCount = 0,
        reverses = false,
        delayTime = 0,
    ) {
        this.Time = time;
        this.EasingStyle = easingStyle ?? Enum.EasingStyle.Quad;
        this.EasingDirection = easingDirection ?? Enum.EasingDirection.Out;
        this.RepeatCount = repeatCount;
        this.Reverses = reverses;
        this.DelayTime = delayTime;
    }
    toString() {
        return `Time:${fmt(this.Time)} DelayTime:${fmt(this.DelayTime)} RepeatCount:${this.RepeatCount} Reverses:${this.Reverses ? "True" : "False"} EasingDirection:${this.EasingDirection.Name} EasingStyle:${this.EasingStyle.Name}`;
    }
}
defineType(TweenInfo, "TweenInfo");

export class Ray {
    declare readonly [RBX_TYPE]: string;
    constructor(
        readonly Origin = Vector3.zero,
        readonly Direction = Vector3.zero,
    ) {}
    get Unit() {
        return new Ray(this.Origin, this.Direction.Unit);
    }
    ClosestPoint(point: Vector3) {
        const d = this.Direction.Unit;
        const t = Math.max(0, point.sub(this.Origin).Dot(d));
        return this.Origin.add(d.mul(t));
    }
    Distance(point: Vector3) {
        return this.ClosestPoint(point).sub(point).Magnitude;
    }
    toString() {
        return `{${this.Origin}}, {${this.Direction}}`;
    }
}
defineType(Ray, "Ray");

export class Region3 {
    declare readonly [RBX_TYPE]: string;
    readonly CFrame: CFrame;
    readonly Size: Vector3;
    readonly Min: Vector3;
    readonly Max: Vector3;
    constructor(min = Vector3.zero, max = Vector3.zero) {
        this.Min = min;
        this.Max = max;
        this.CFrame = new CFrame(min.add(max).div(2));
        this.Size = max.sub(min);
    }
    ExpandToGrid(res: number) {
        const f = (n: number) => Math.floor(n / res) * res;
        const c = (n: number) => Math.ceil(n / res) * res;
        return new Region3(
            new Vector3(f(this.Min.X), f(this.Min.Y), f(this.Min.Z)),
            new Vector3(c(this.Max.X), c(this.Max.Y), c(this.Max.Z)),
        );
    }
    toString() {
        return `${this.CFrame}; ${this.Size}`;
    }
}
defineType(Region3, "Region3");

export class Region3int16 {
    declare readonly [RBX_TYPE]: string;
    constructor(
        readonly Min = new Vector3int16(),
        readonly Max = new Vector3int16(),
    ) {}
}
defineType(Region3int16, "Region3int16");

export class PhysicalProperties {
    declare readonly [RBX_TYPE]: string;
    readonly Density: number;
    readonly Friction: number;
    readonly Elasticity: number;
    readonly FrictionWeight: number;
    readonly ElasticityWeight: number;
    readonly AcousticAbsorption: number;
    constructor(...args: unknown[]) {
        if (args[0] instanceof EnumItem) {
            this.Density = 0.7;
            this.Friction = 0.3;
            this.Elasticity = 0.5;
            this.FrictionWeight = 1;
            this.ElasticityWeight = 1;
        } else {
            const [d = 0.7, f = 0.3, e = 0.5, fw = 1, ew = 1] = args as number[];
            this.Density = d;
            this.Friction = f;
            this.Elasticity = e;
            this.FrictionWeight = fw;
            this.ElasticityWeight = ew;
        }
        this.AcousticAbsorption = 1;
    }
    toString() {
        return `${fmt(this.Density)}, ${fmt(this.Friction)}, ${fmt(this.Elasticity)}, ${fmt(this.FrictionWeight)}, ${fmt(this.ElasticityWeight)}`;
    }
}
defineType(PhysicalProperties, "PhysicalProperties");

export class Font {
    declare readonly [RBX_TYPE]: string;
    Family: string;
    Weight: EnumItem;
    Style: EnumItem;
    constructor(family: string, weight?: EnumItem, style?: EnumItem) {
        this.Family = family;
        this.Weight = weight ?? Enum.FontWeight.Regular;
        this.Style = style ?? Enum.FontStyle.Normal;
    }
    get Bold() {
        return this.Weight.Value >= 600;
    }
    set Bold(v: boolean) {
        this.Weight = v ? Enum.FontWeight.Bold : Enum.FontWeight.Regular;
    }
    static fromEnum(font: EnumItem) {
        return new Font(`rbxasset://fonts/families/${font.Name}.json`);
    }
    static fromName(name: string, weight?: EnumItem, style?: EnumItem) {
        return new Font(`rbxasset://fonts/families/${name}.json`, weight, style);
    }
    static fromId(id: number, weight?: EnumItem, style?: EnumItem) {
        return new Font(`rbxassetid://${id}`, weight, style);
    }
    __eq(o: Font) {
        return this.Family === o.Family && this.Weight === o.Weight && this.Style === o.Style;
    }
    toString() {
        return `Font { Family = ${this.Family}, Weight = ${this.Weight.Name}, Style = ${this.Style.Name} }`;
    }
}
defineType(Font, "Font");

export class Axes {
    declare readonly [RBX_TYPE]: string;
    readonly X: boolean;
    readonly Y: boolean;
    readonly Z: boolean;
    constructor(...items: EnumItem[]) {
        const names = new Set(items.map((i) => i.Name));
        this.X = names.has("X") || names.has("Right") || names.has("Left");
        this.Y = names.has("Y") || names.has("Top") || names.has("Bottom");
        this.Z = names.has("Z") || names.has("Back") || names.has("Front");
    }
}
defineType(Axes, "Axes");

export class Faces {
    declare readonly [RBX_TYPE]: string;
    readonly Right: boolean;
    readonly Top: boolean;
    readonly Back: boolean;
    readonly Left: boolean;
    readonly Bottom: boolean;
    readonly Front: boolean;
    constructor(...items: EnumItem[]) {
        const names = new Set(items.map((i) => i.Name));
        this.Right = names.has("Right");
        this.Top = names.has("Top");
        this.Back = names.has("Back");
        this.Left = names.has("Left");
        this.Bottom = names.has("Bottom");
        this.Front = names.has("Front");
    }
}
defineType(Faces, "Faces");

// PCG32 based Random, same algorithm family as Roblox (exact sequences are not guaranteed).
export class Random {
    declare readonly [RBX_TYPE]: string;
    private state: bigint;
    private static readonly MULT = 6364136223846793005n;
    private static readonly INC = 1442695040888963407n;
    constructor(seed?: number) {
        this.state = 0n;
        const s = BigInt.asUintN(64, BigInt(Math.floor(seed ?? Math.random() * 2 ** 52)));
        this.next32();
        this.state = BigInt.asUintN(64, this.state + s);
        this.next32();
    }
    private next32(): number {
        const old = this.state;
        this.state = BigInt.asUintN(64, old * Random.MULT + Random.INC);
        const xorshifted = Number(BigInt.asUintN(32, ((old >> 18n) ^ old) >> 27n));
        const rot = Number(old >> 59n);
        return ((xorshifted >>> rot) | (xorshifted << (-rot & 31))) >>> 0;
    }
    private nextFloat() {
        return (this.next32() * 2 ** 21 + (this.next32() >>> 11)) / 2 ** 53;
    }
    NextNumber(min = 0, max = 1) {
        return min + (max - min) * this.nextFloat();
    }
    NextInteger(min: number, max: number) {
        if (max < min) throw new LuaError("invalid argument #2 to 'NextInteger' (interval is empty)");
        return min + Math.floor(this.nextFloat() * (max - min + 1));
    }
    NextUnitVector() {
        const z = this.NextNumber(-1, 1);
        const t = this.NextNumber(0, Math.PI * 2);
        const r = Math.sqrt(1 - z * z);
        return new Vector3(r * Math.cos(t), r * Math.sin(t), z);
    }
    Shuffle(arr: unknown[]) {
        for (let i = arr.length - 1; i > 0; i--) {
            const j = this.NextInteger(0, i);
            [arr[i], arr[j]] = [arr[j], arr[i]];
        }
    }
    Clone() {
        const r = Object.create(Random.prototype) as Random;
        r.state = this.state;
        return r;
    }
    static new(seed?: number) {
        return new Random(seed);
    }
}
defineType(Random, "Random");

function pad(n: number, w = 2) {
    return String(n).padStart(w, "0");
}

export class DateTime {
    declare readonly [RBX_TYPE]: string;
    readonly UnixTimestampMillis: number;
    constructor(millis: number) {
        this.UnixTimestampMillis = Math.floor(millis);
    }
    get UnixTimestamp() {
        return Math.floor(this.UnixTimestampMillis / 1000);
    }
    static now() {
        return new DateTime(Date.now() + scheduler.wallOffset() * 1000);
    }
    static fromUnixTimestamp(ts: number) {
        return new DateTime(ts * 1000);
    }
    static fromUnixTimestampMillis(ms: number) {
        return new DateTime(ms);
    }
    static fromUniversalTime(y = 1970, mo = 1, d = 1, h = 0, mi = 0, s = 0, ms = 0) {
        return new DateTime(Date.UTC(y, mo - 1, d, h, mi, s, ms));
    }
    static fromLocalTime(y = 1970, mo = 1, d = 1, h = 0, mi = 0, s = 0, ms = 0) {
        return new DateTime(new Date(y, mo - 1, d, h, mi, s, ms).getTime());
    }
    static fromIsoDate(iso: string) {
        const t = Date.parse(iso);
        return isNaN(t) ? undefined : new DateTime(t);
    }
    private parts(utc: boolean) {
        const d = new Date(this.UnixTimestampMillis);
        return utc
            ? {
                  Year: d.getUTCFullYear(),
                  Month: d.getUTCMonth() + 1,
                  Day: d.getUTCDate(),
                  Hour: d.getUTCHours(),
                  Minute: d.getUTCMinutes(),
                  Second: d.getUTCSeconds(),
                  Millisecond: d.getUTCMilliseconds(),
              }
            : {
                  Year: d.getFullYear(),
                  Month: d.getMonth() + 1,
                  Day: d.getDate(),
                  Hour: d.getHours(),
                  Minute: d.getMinutes(),
                  Second: d.getSeconds(),
                  Millisecond: d.getMilliseconds(),
              };
    }
    ToUniversalTime() {
        return this.parts(true);
    }
    ToLocalTime() {
        return this.parts(false);
    }
    ToIsoDate() {
        return new Date(this.UnixTimestampMillis).toISOString().replace(/\.\d{3}Z$/, "Z");
    }
    private format(fmtStr: string, utc: boolean) {
        const p = this.parts(utc);
        const months = [
            "January",
            "February",
            "March",
            "April",
            "May",
            "June",
            "July",
            "August",
            "September",
            "October",
            "November",
            "December",
        ];
        const days = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
        const d = new Date(this.UnixTimestampMillis);
        const dow = utc ? d.getUTCDay() : d.getDay();
        const tokens: [string, () => string][] = [
            ["YYYY", () => String(p.Year)],
            ["YY", () => pad(p.Year % 100)],
            ["MMMM", () => months[p.Month - 1]],
            ["MMM", () => months[p.Month - 1].slice(0, 3)],
            ["MM", () => pad(p.Month)],
            ["M", () => String(p.Month)],
            ["DD", () => pad(p.Day)],
            ["D", () => String(p.Day)],
            ["dddd", () => days[dow]],
            ["ddd", () => days[dow].slice(0, 3)],
            ["HH", () => pad(p.Hour)],
            ["H", () => String(p.Hour)],
            ["hh", () => pad(p.Hour % 12 || 12)],
            ["h", () => String(p.Hour % 12 || 12)],
            ["mm", () => pad(p.Minute)],
            ["m", () => String(p.Minute)],
            ["ss", () => pad(p.Second)],
            ["s", () => String(p.Second)],
            ["A", () => (p.Hour < 12 ? "AM" : "PM")],
            ["a", () => (p.Hour < 12 ? "am" : "pm")],
        ];
        let out = "";
        for (let i = 0; i < fmtStr.length;) {
            const tok = tokens.find(([t]) => fmtStr.startsWith(t, i));
            if (tok) {
                out += tok[1]();
                i += tok[0].length;
            } else out += fmtStr[i++];
        }
        return out;
    }
    FormatUniversalTime(f: string, _locale?: string) {
        return this.format(f, true);
    }
    FormatLocalTime(f: string, _locale?: string) {
        return this.format(f, false);
    }
    __eq(o: DateTime) {
        return this.UnixTimestampMillis === o.UnixTimestampMillis;
    }
    toString() {
        return this.ToIsoDate();
    }
}
defineType(DateTime, "DateTime");

export class OverlapParams {
    declare readonly [RBX_TYPE]: string;
    FilterDescendantsInstances: unknown[] = [];
    FilterType: EnumItem = Enum.RaycastFilterType.Exclude;
    CollisionGroup = "Default";
    RespectCanCollide = false;
    BruteForceAllSlow = false;
    MaxParts = 0;
    AddToFilter(inst: unknown) {
        if (Array.isArray(inst)) this.FilterDescendantsInstances.push(...inst);
        else this.FilterDescendantsInstances.push(inst);
    }
}
defineType(OverlapParams, "OverlapParams");

export class RaycastParams {
    declare readonly [RBX_TYPE]: string;
    FilterDescendantsInstances: unknown[] = [];
    FilterType: EnumItem = Enum.RaycastFilterType.Exclude;
    CollisionGroup = "Default";
    RespectCanCollide = false;
    IgnoreWater = false;
    BruteForceAllSlow = false;
    AddToFilter(inst: unknown) {
        if (Array.isArray(inst)) this.FilterDescendantsInstances.push(...inst);
        else this.FilterDescendantsInstances.push(inst);
    }
}
defineType(RaycastParams, "RaycastParams");

export class RaycastResult {
    declare readonly [RBX_TYPE]: string;
    constructor(
        readonly Instance: unknown,
        readonly Position: Vector3,
        readonly Normal: Vector3,
        readonly Distance: number,
        readonly Material: EnumItem,
    ) {}
}
defineType(RaycastResult, "RaycastResult");

export class CatalogSearchParams {
    declare readonly [RBX_TYPE]: string;
    SearchKeyword = "";
}
defineType(CatalogSearchParams, "CatalogSearchParams");

export class User {
    declare readonly [RBX_TYPE]: string;
    constructor(readonly UserId: number) {}
    static fromId(id: number) {
        return new User(id);
    }
    __eq(o: User) {
        return this.UserId === o.UserId;
    }
    toString() {
        return `User(${this.UserId})`;
    }
}
defineType(User, "User");

/** Value types exposed as globals. */
export const datatypeGlobals = {
    Vector3,
    Vector3int16,
    Vector2,
    Vector2int16,
    CFrame,
    Color3,
    BrickColor,
    UDim,
    UDim2,
    Rect,
    NumberRange,
    NumberSequence,
    NumberSequenceKeypoint,
    ColorSequence,
    ColorSequenceKeypoint,
    TweenInfo,
    Ray,
    Region3,
    Region3int16,
    PhysicalProperties,
    Font,
    Axes,
    Faces,
    Random,
    DateTime,
    OverlapParams,
    RaycastParams,
    CatalogSearchParams,
    User,
};
