import {
    BrickColor,
    CFrame,
    Color3,
    ColorSequence,
    ColorSequenceKeypoint,
    Font,
    NumberRange,
    NumberSequence,
    NumberSequenceKeypoint,
    PhysicalProperties,
    Rect,
    UDim,
    UDim2,
    Vector2,
    Vector3,
} from "./datatypes";
import { Enum, getEnumItem } from "./enum";
import { InstanceImpl, classExists, classProperties } from "./instance";

// Minimal XML DOM

interface XmlNode {
    tag: string;
    attrs: Record<string, string>;
    children: XmlNode[];
    text: string;
}

const ENTITY: Record<string, string> = {
    lt: "<",
    gt: ">",
    amp: "&",
    quot: '"',
    apos: "'",
};
function decodeEntities(s: string) {
    if (!s.includes("&")) return s;
    return s.replace(/&(#x[0-9a-fA-F]+|#\d+|\w+);/g, (m, e: string) => {
        if (e[0] === "#")
            return String.fromCodePoint(e[1] === "x" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10));
        return ENTITY[e] ?? m;
    });
}

function parseXml(xml: string): XmlNode {
    const root: XmlNode = { tag: "#root", attrs: {}, children: [], text: "" };
    const stack: XmlNode[] = [root];
    const re =
        /<!\[CDATA\[([\s\S]*?)\]\]>|<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<(\/?)([A-Za-z0-9_:.-]+)((?:\s+[A-Za-z0-9_:.-]+\s*=\s*"[^"]*")*)\s*(\/?)>/g;
    let last = 0;
    let m: RegExpExecArray | null;
    while ((m = re.exec(xml)) !== null) {
        const top = stack[stack.length - 1];
        if (m.index > last) top.text += decodeEntities(xml.slice(last, m.index));
        last = re.lastIndex;
        if (m[1] !== undefined) {
            top.text += m[1];
            continue;
        }
        if (m[3] === undefined) continue; // comment / declaration
        if (m[2] === "/") {
            stack.pop();
            continue;
        }
        const attrs: Record<string, string> = {};
        if (m[4]) {
            const ar = /([A-Za-z0-9_:.-]+)\s*=\s*"([^"]*)"/g;
            let a: RegExpExecArray | null;
            while ((a = ar.exec(m[4])) !== null) attrs[a[1]] = decodeEntities(a[2]);
        }
        const node: XmlNode = { tag: m[3], attrs, children: [], text: "" };
        top.children.push(node);
        if (m[5] !== "/") stack.push(node);
    }
    return root;
}

function child(node: XmlNode, tag: string) {
    return node.children.find((c) => c.tag === tag);
}
function num(node: XmlNode | undefined, tag?: string) {
    const n = tag === undefined ? node : node && child(node, tag);
    return n ? parseFloat(n.text.trim()) : 0;
}

// Attribute (AttributesSerialize) decoding

const NORMALS = [
    new Vector3(1, 0, 0),
    new Vector3(0, 1, 0),
    new Vector3(0, 0, 1),
    new Vector3(-1, 0, 0),
    new Vector3(0, -1, 0),
    new Vector3(0, 0, -1),
];

class Reader {
    private offset = 0;
    constructor(private readonly buf: Buffer) {}
    get done() {
        return this.offset >= this.buf.length;
    }
    u8() {
        return this.buf.readUInt8(this.offset++);
    }
    u16() {
        const v = this.buf.readUInt16LE(this.offset);
        this.offset += 2;
        return v;
    }
    u32() {
        const v = this.buf.readUInt32LE(this.offset);
        this.offset += 4;
        return v;
    }
    i32() {
        const v = this.buf.readInt32LE(this.offset);
        this.offset += 4;
        return v;
    }
    f32() {
        const v = this.buf.readFloatLE(this.offset);
        this.offset += 4;
        return Math.fround(v);
    }
    f64() {
        const v = this.buf.readDoubleLE(this.offset);
        this.offset += 8;
        return v;
    }
    str() {
        const len = this.u32();
        const s = this.buf.toString("utf8", this.offset, this.offset + len);
        this.offset += len;
        return s;
    }
}

function readAttributeValue(r: Reader, type: number): unknown {
    switch (type) {
        case 0x02:
            return r.str();
        case 0x03:
            return r.u8() !== 0;
        case 0x05:
            return r.f32();
        case 0x06:
            return r.f64();
        case 0x09:
            return new UDim(r.f32(), r.i32());
        case 0x0a:
            return new UDim2(r.f32(), r.i32(), r.f32(), r.i32());
        case 0x0e:
            return new BrickColor(r.u32());
        case 0x0f:
            return new Color3(r.f32(), r.f32(), r.f32());
        case 0x10:
            return new Vector2(r.f32(), r.f32());
        case 0x11:
            return new Vector3(r.f32(), r.f32(), r.f32());
        case 0x14: {
            const pos = [r.f32(), r.f32(), r.f32()];
            const id = r.u8();
            if (id === 0) {
                const m = Array.from({ length: 9 }, () => r.f32());
                return new CFrame(pos[0], pos[1], pos[2], ...m);
            }
            const xv = NORMALS[Math.floor((id - 1) / 6)];
            const yv = NORMALS[(id - 1) % 6];
            return CFrame.fromMatrix(new Vector3(pos[0], pos[1], pos[2]), xv, yv);
        }
        case 0x15: {
            const enumName = r.str();
            const value = r.u32();
            return getEnumItem(enumName, value);
        }
        case 0x17: {
            const count = r.u32();
            const kps: NumberSequenceKeypoint[] = [];
            for (let i = 0; i < count; i++) {
                const envelope = r.f32();
                const time = r.f32();
                const value = r.f32();
                kps.push(new NumberSequenceKeypoint(time, value, envelope));
            }
            return new NumberSequence(kps);
        }
        case 0x19: {
            const count = r.u32();
            const kps: ColorSequenceKeypoint[] = [];
            for (let i = 0; i < count; i++) {
                r.f32(); // envelope
                const time = r.f32();
                kps.push(new ColorSequenceKeypoint(time, new Color3(r.f32(), r.f32(), r.f32())));
            }
            return new ColorSequence(kps);
        }
        case 0x1b:
            return new NumberRange(r.f32(), r.f32());
        case 0x1c:
            return new Rect(r.f32(), r.f32(), r.f32(), r.f32());
        case 0x21: {
            const weight = r.u16();
            const style = r.u8();
            const family = r.str();
            r.str(); // cached face id
            return new Font(
                family,
                Enum.FontWeight.FromValue(weight) ?? Enum.FontWeight.Regular,
                style === 1 ? Enum.FontStyle.Italic : Enum.FontStyle.Normal,
            );
        }
    }
    throw new Error(`Unsupported attribute type 0x${type.toString(16)}`);
}

export function decodeAttributes(base64: string): Map<string, unknown> {
    const out = new Map<string, unknown>();
    const text = base64.trim();
    if (text === "") return out;
    const r = new Reader(Buffer.from(text, "base64"));
    if (r.done) return out;
    const count = r.u32();
    for (let i = 0; i < count; i++) {
        const key = r.str();
        const type = r.u8();
        try {
            out.set(key, readAttributeValue(r, type));
        } catch {
            break; // unknown type: we can't continue reading safely
        }
    }
    return out;
}

// rbxmx -> instances

/** Serialized property names that differ from their scriptable counterparts. */
const PROPERTY_ALIASES: Record<string, string> = {
    Color3uint8: "Color",
    size: "Size",
    shape: "Shape",
    formFactorRaw: "FormFactor",
    WorldPivotData: "WorldPivot",
    Health_XML: "Health",
    MaxPlayersInternal: "MaxPlayers",
    xmlRead_MaxDistance_3: "RollOffMaxDistance",
    MeshID: "MeshId",
    TextureID: "TextureId",
};

function cframeFrom(node: XmlNode) {
    return new CFrame(
        num(node, "X"),
        num(node, "Y"),
        num(node, "Z"),
        num(node, "R00"),
        num(node, "R01"),
        num(node, "R02"),
        num(node, "R10"),
        num(node, "R11"),
        num(node, "R12"),
        num(node, "R20"),
        num(node, "R21"),
        num(node, "R22"),
    );
}

function decodeProperty(node: XmlNode, propType: string | undefined): unknown {
    const text = node.text;
    switch (node.tag) {
        case "string":
        case "ProtectedString":
            return text;
        case "bool":
            return text.trim() === "true";
        case "float":
        case "double":
        case "int":
        case "int64": {
            const t = text.trim();
            if (t === "INF") return Infinity;
            if (t === "-INF") return -Infinity;
            if (t === "NAN") return NaN;
            return parseFloat(t);
        }
        case "token": {
            const value = parseInt(text.trim(), 10);
            if (propType?.startsWith("Enum.")) return getEnumItem(propType.slice(5), value);
            return value;
        }
        case "Vector3":
            return new Vector3(num(node, "X"), num(node, "Y"), num(node, "Z"));
        case "Vector2":
            return new Vector2(num(node, "X"), num(node, "Y"));
        case "CoordinateFrame":
            return cframeFrom(node);
        case "OptionalCoordinateFrame": {
            const cf = child(node, "CFrame");
            return cf ? cframeFrom(cf) : undefined;
        }
        case "Color3": {
            if (node.children.length === 0) {
                const n = parseInt(text.trim(), 10);
                return Color3.fromRGB((n >> 16) & 255, (n >> 8) & 255, n & 255);
            }
            return new Color3(num(node, "R"), num(node, "G"), num(node, "B"));
        }
        case "Color3uint8": {
            const n = Number(text.trim());
            return Color3.fromRGB((n >>> 16) & 255, (n >>> 8) & 255, n & 255);
        }
        case "BrickColor":
            return new BrickColor(parseInt(text.trim(), 10));
        case "UDim":
            return new UDim(num(node, "S"), num(node, "O"));
        case "UDim2":
            return new UDim2(num(node, "XS"), num(node, "XO"), num(node, "YS"), num(node, "YO"));
        case "Rect2D": {
            const min = child(node, "min");
            const max = child(node, "max");
            return new Rect(num(min, "X"), num(min, "Y"), num(max, "X"), num(max, "Y"));
        }
        case "NumberRange": {
            const [a, b] = text.trim().split(/\s+/).map(Number);
            return new NumberRange(a, b ?? a);
        }
        case "NumberSequence": {
            const n = text.trim().split(/\s+/).map(Number);
            const kps: NumberSequenceKeypoint[] = [];
            for (let i = 0; i + 2 < n.length; i += 3) kps.push(new NumberSequenceKeypoint(n[i], n[i + 1], n[i + 2]));
            return new NumberSequence(kps);
        }
        case "ColorSequence": {
            const n = text.trim().split(/\s+/).map(Number);
            const kps: ColorSequenceKeypoint[] = [];
            for (let i = 0; i + 4 < n.length; i += 5)
                kps.push(new ColorSequenceKeypoint(n[i], new Color3(n[i + 1], n[i + 2], n[i + 3])));
            return new ColorSequence(kps);
        }
        case "PhysicalProperties": {
            if (child(node, "CustomPhysics")?.text.trim() !== "true") return undefined;
            return new PhysicalProperties(
                num(node, "Density"),
                num(node, "Friction"),
                num(node, "Elasticity"),
                num(node, "FrictionWeight"),
                num(node, "ElasticityWeight"),
            );
        }
        case "Content":
        case "ContentId": {
            if (node.children.length === 0) return text.trim();
            const url = child(node, "url") ?? child(node, "uri");
            return url ? url.text.trim() : "";
        }
        case "Font": {
            const family = child(node, "Family");
            const famUrl = family ? (child(family, "url")?.text.trim() ?? family.text.trim()) : "";
            const weight = Number(child(node, "Weight")?.text.trim() ?? 400);
            const style = child(node, "Style")?.text.trim() ?? "Normal";
            return new Font(
                famUrl,
                Enum.FontWeight.FromValue(weight) ?? Enum.FontWeight.Regular,
                Enum.FontStyle.FromName(style) ?? Enum.FontStyle.Normal,
            );
        }
    }
    return undefined;
}

const SKIPPED_TAGS = new Set(["SecurityCapabilities", "UniqueId", "SharedString", "NetAssetRef", "Faces", "Axes"]);

interface PendingRef {
    impl: InstanceImpl;
    prop: string;
    referent: string;
}

function buildItem(node: XmlNode, refs: Map<string, InstanceImpl>, pending: PendingRef[], target?: InstanceImpl) {
    const className = node.attrs.class;
    const impl = target ?? new InstanceImpl(classExists(className) ? className : "Folder");
    if (node.attrs.referent) refs.set(node.attrs.referent, impl);
    const propsNode = child(node, "Properties");
    const types = classProperties(impl.ClassName);
    if (propsNode) {
        for (const p of propsNode.children) {
            const rawName = p.attrs.name;
            if (rawName === undefined || SKIPPED_TAGS.has(p.tag)) continue;
            if (rawName === "Name") {
                if (target === undefined) impl.name = p.text;
                continue;
            }
            if (rawName === "AttributesSerialize") {
                for (const [k, v] of decodeAttributes(p.text)) impl.attributes.set(k, v);
                continue;
            }
            if (rawName === "Tags") {
                const raw = Buffer.from(p.text.trim(), "base64").toString("utf8");
                for (const tag of raw.split("\0")) if (tag !== "") impl.tags.add(tag);
                continue;
            }
            if (p.tag === "BinaryString") continue;
            if (p.tag === "Ref") {
                const ref = p.text.trim();
                if (ref !== "null" && ref !== "") pending.push({ impl, prop: rawName, referent: ref });
                continue;
            }
            const name = PROPERTY_ALIASES[rawName] ?? rawName;
            const value = decodeProperty(p, types.get(name));
            if (value !== undefined) impl.props.set(name, value);
        }
    }
    for (const c of node.children) {
        if (c.tag !== "Item") continue;
        const childImpl = buildItem(c, refs, pending);
        childImpl.parent = impl;
        impl.children.push(childImpl);
    }
    return impl;
}

/** Parses an .rbxmx document and populates `target` with its first top-level item. */
export function loadRbxmxInto(target: InstanceImpl, xml: string) {
    const doc = parseXml(xml);
    const roblox = child(doc, "roblox");
    if (!roblox) throw new Error("Not an rbxmx document");
    const items = roblox.children.filter((c) => c.tag === "Item");
    const refs = new Map<string, InstanceImpl>();
    const pending: PendingRef[] = [];
    if (items.length > 0) buildItem(items[0], refs, pending, target);
    for (const extra of items.slice(1)) {
        const impl = buildItem(extra, refs, pending);
        impl.parent = target;
        target.children.push(impl);
    }
    for (const { impl, prop, referent } of pending) {
        const ref = refs.get(referent);
        if (ref) impl.props.set(prop, ref.proxy);
    }
}

/** Reads the class of the first item in an rbxmx file without parsing it fully. */
export function peekRbxmxClass(head: string): string {
    const m = /<Item class="([^"]+)"/.exec(head);
    return m && classExists(m[1]) ? m[1] : "Folder";
}

// Rojo JSON values

function decodeExplicit(key: string, v: unknown): unknown {
    const a = v as number[];
    switch (key) {
        case "Bool":
        case "String":
        case "Float32":
        case "Float64":
        case "Int32":
        case "Int64":
        case "Content":
        case "ContentId":
            return v;
        case "Vector3":
            return new Vector3(a[0], a[1], a[2]);
        case "Vector2":
            return new Vector2(a[0], a[1]);
        case "Color3":
            return new Color3(a[0], a[1], a[2]);
        case "Color3uint8":
            return Color3.fromRGB(a[0], a[1], a[2]);
        case "BrickColor":
            return new BrickColor(v as number);
        case "UDim":
            return new UDim(a[0], a[1]);
        case "UDim2": {
            const u = v as number[][];
            return new UDim2(u[0][0], u[0][1], u[1][0], u[1][1]);
        }
        case "NumberRange":
            return new NumberRange(a[0], a[1]);
        case "Rect": {
            const r = v as number[][];
            return new Rect(r[0][0], r[0][1], r[1][0], r[1][1]);
        }
        case "CFrame": {
            if (Array.isArray(v)) return new CFrame(...(v as number[]));
            const c = v as { position: number[]; orientation: number[][] };
            const o = c.orientation;
            return new CFrame(...c.position, ...o[0], ...o[1], ...o[2]);
        }
        case "NumberSequence":
            return new NumberSequence(
                (
                    v as {
                        keypoints: { time: number; value: number; envelope: number }[];
                    }
                ).keypoints.map((k) => new NumberSequenceKeypoint(k.time, k.value, k.envelope)),
            );
        case "ColorSequence":
            return new ColorSequence(
                (v as { keypoints: { time: number; color: number[] }[] }).keypoints.map(
                    (k) => new ColorSequenceKeypoint(k.time, new Color3(k.color[0], k.color[1], k.color[2])),
                ),
            );
        case "Font": {
            const f = v as { family: string; weight?: string; style?: string };
            return new Font(
                f.family,
                f.weight ? Enum.FontWeight.FromName(f.weight) : undefined,
                f.style ? Enum.FontStyle.FromName(f.style) : undefined,
            );
        }
        case "PhysicalProperties": {
            if (v === "Default") return undefined;
            const p = v as {
                density: number;
                friction: number;
                elasticity: number;
                frictionWeight: number;
                elasticityWeight: number;
            };
            return new PhysicalProperties(p.density, p.friction, p.elasticity, p.frictionWeight, p.elasticityWeight);
        }
    }
    return undefined;
}

/** Decodes a Rojo property value (implicit or explicit) for a given property datatype. */
export function decodeRojoValue(value: unknown, type: string | undefined): unknown {
    if (typeof value === "object" && value !== null && !Array.isArray(value)) {
        const entries = Object.entries(value);
        if (entries.length === 1) {
            const [key, inner] = entries[0];
            if (key === "Enum" && type?.startsWith("Enum.")) return getEnumItem(type.slice(5), inner as number);
            return decodeExplicit(key, inner);
        }
        if (type === "CFrame") return decodeExplicit("CFrame", value);
        return undefined;
    }
    if (type === undefined) return value;
    if (type.startsWith("Enum.") && typeof value === "string") return getEnumItem(type.slice(5), value);
    if (type.startsWith("Enum.") && typeof value === "number") return getEnumItem(type.slice(5), value);
    if (Array.isArray(value)) return decodeExplicit(type, value);
    return value;
}

export function applyRojoProperties(
    impl: InstanceImpl,
    properties?: Record<string, unknown>,
    attributes?: Record<string, unknown>,
) {
    const types = classProperties(impl.ClassName);
    for (const [rawName, value] of Object.entries(properties ?? {})) {
        if (rawName === "Attributes") {
            for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
                impl.attributes.set(k, decodeRojoValue(v, undefined));
            }
            continue;
        }
        if (rawName === "Tags") {
            for (const t of value as string[]) impl.tags.add(t);
            continue;
        }
        const name = PROPERTY_ALIASES[rawName] ?? rawName;
        const decoded = decodeRojoValue(value, types.get(name));
        if (decoded !== undefined) impl.props.set(name, decoded);
    }
    for (const [k, v] of Object.entries(attributes ?? {})) {
        impl.attributes.set(k, decodeRojoValue(v, undefined));
    }
}

interface RojoModelJson {
    name?: string;
    className: string;
    properties?: Record<string, unknown>;
    attributes?: Record<string, unknown>;
    children?: RojoModelJson[];
}

export function loadModelJsonInto(target: InstanceImpl, json: RojoModelJson) {
    applyRojoProperties(target, json.properties, json.attributes);
    for (const c of json.children ?? []) {
        const impl = new InstanceImpl(classExists(c.className) ? c.className : "Folder");
        impl.name = c.name ?? c.className;
        loadModelJsonInto(impl, c);
        impl.parent = target;
        target.children.push(impl);
    }
}
