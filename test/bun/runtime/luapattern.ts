const L_ESC = "%";
const SPECIALS = "^$*+?.([%-";
const MAXCCALLS = 200;
const CAP_UNFINISHED = -1;
const CAP_POSITION = -2;

interface MatchState {
    src: string;
    pat: string;
    level: number;
    capture: { init: number; len: number }[];
    matchdepth: number;
}

function classEnd(ms: MatchState, p: number): number {
    const pat = ms.pat;
    const c = pat[p++];
    if (c === L_ESC) {
        if (p >= pat.length) throw "malformed pattern (ends with '%')";
        return p + 1;
    }
    if (c === "[") {
        if (pat[p] === "^") p++;
        do {
            if (p >= pat.length) throw "malformed pattern (missing ']')";
            const cc = pat[p++];
            if (cc === L_ESC && p < pat.length) p++;
        } while (pat[p] !== "]");
        return p + 1;
    }
    return p;
}

function isalpha(c: number) {
    return (c >= 65 && c <= 90) || (c >= 97 && c <= 122);
}
function isdigit(c: number) {
    return c >= 48 && c <= 57;
}
function islower(c: number) {
    return c >= 97 && c <= 122;
}
function isupper(c: number) {
    return c >= 65 && c <= 90;
}
function isspace(c: number) {
    return c === 32 || (c >= 9 && c <= 13);
}
function iscntrl(c: number) {
    return c < 32 || c === 127;
}
function ispunct(c: number) {
    return (c >= 33 && c <= 47) || (c >= 58 && c <= 64) || (c >= 91 && c <= 96) || (c >= 123 && c <= 126);
}
function isxdigit(c: number) {
    return isdigit(c) || (c >= 97 && c <= 102) || (c >= 65 && c <= 70);
}

function singleMatchClass(c: number, cl: string): boolean {
    let res: boolean;
    switch (cl.toLowerCase()) {
        case "a":
            res = isalpha(c);
            break;
        case "c":
            res = iscntrl(c);
            break;
        case "d":
            res = isdigit(c);
            break;
        case "g":
            res = c > 32 && c < 127;
            break;
        case "l":
            res = islower(c);
            break;
        case "p":
            res = ispunct(c);
            break;
        case "s":
            res = isspace(c);
            break;
        case "u":
            res = isupper(c);
            break;
        case "w":
            res = isalpha(c) || isdigit(c);
            break;
        case "x":
            res = isxdigit(c);
            break;
        case "z":
            res = c === 0;
            break;
        default:
            return cl.charCodeAt(0) === c;
    }
    if (isupper(cl.charCodeAt(0))) res = !res;
    return res;
}

function matchBracketClass(ms: MatchState, c: number, p: number, ec: number): boolean {
    const pat = ms.pat;
    let sig = true;
    if (pat[p + 1] === "^") {
        sig = false;
        p++;
    }
    while (++p < ec) {
        if (pat[p] === L_ESC) {
            p++;
            if (singleMatchClass(c, pat[p])) return sig;
        } else if (pat[p + 1] === "-" && p + 2 < ec) {
            p += 2;
            if (pat.charCodeAt(p - 2) <= c && c <= pat.charCodeAt(p)) return sig;
        } else if (pat.charCodeAt(p) === c) return sig;
    }
    return !sig;
}

function singleMatch(ms: MatchState, s: number, p: number, ep: number): boolean {
    if (s >= ms.src.length) return false;
    const c = ms.src.charCodeAt(s);
    switch (ms.pat[p]) {
        case ".":
            return true;
        case L_ESC:
            return singleMatchClass(c, ms.pat[p + 1]);
        case "[":
            return matchBracketClass(ms, c, p, ep - 1);
        default:
            return ms.pat.charCodeAt(p) === c;
    }
}

function matchBalance(ms: MatchState, s: number, p: number): number {
    if (p + 1 >= ms.pat.length) throw "malformed pattern (missing arguments to '%b')";
    if (s >= ms.src.length || ms.src[s] !== ms.pat[p]) return -1;
    const b = ms.pat[p];
    const e = ms.pat[p + 1];
    let cont = 1;
    while (++s < ms.src.length) {
        if (ms.src[s] === e) {
            if (--cont === 0) return s + 1;
        } else if (ms.src[s] === b) cont++;
    }
    return -1;
}

function maxExpand(ms: MatchState, s: number, p: number, ep: number): number {
    let i = 0;
    while (singleMatch(ms, s + i, p, ep)) i++;
    while (i >= 0) {
        const res = doMatch(ms, s + i, ep + 1);
        if (res !== -1) return res;
        i--;
    }
    return -1;
}

function minExpand(ms: MatchState, s: number, p: number, ep: number): number {
    for (;;) {
        const res = doMatch(ms, s, ep + 1);
        if (res !== -1) return res;
        if (singleMatch(ms, s, p, ep)) s++;
        else return -1;
    }
}

function startCapture(ms: MatchState, s: number, p: number, what: number): number {
    ms.capture[ms.level] = { init: s, len: what };
    ms.level++;
    const res = doMatch(ms, s, p);
    if (res === -1) ms.level--;
    return res;
}

function captureToClose(ms: MatchState): number {
    let level = ms.level;
    for (level--; level >= 0; level--) if (ms.capture[level].len === CAP_UNFINISHED) return level;
    throw "invalid pattern capture";
}

function endCapture(ms: MatchState, s: number, p: number): number {
    const l = captureToClose(ms);
    ms.capture[l].len = s - ms.capture[l].init;
    const res = doMatch(ms, s, p);
    if (res === -1) ms.capture[l].len = CAP_UNFINISHED;
    return res;
}

function matchCapture(ms: MatchState, s: number, l: number): number {
    l = l - 49; // '1'
    if (l < 0 || l >= ms.level || ms.capture[l].len === CAP_UNFINISHED) throw "invalid capture index";
    const cap = ms.src.substr(ms.capture[l].init, ms.capture[l].len);
    if (ms.src.length - s >= cap.length && ms.src.substr(s, cap.length) === cap) return s + cap.length;
    return -1;
}

function doMatch(ms: MatchState, s: number, p: number): number {
    if (ms.matchdepth-- === 0) throw "pattern too complex";
    const pat = ms.pat;
    try {
        while (true) {
            if (p >= pat.length) return s;
            switch (pat[p]) {
                case "(":
                    if (pat[p + 1] === ")") return startCapture(ms, s, p + 2, CAP_POSITION);
                    return startCapture(ms, s, p + 1, CAP_UNFINISHED);
                case ")":
                    return endCapture(ms, s, p + 1);
                case "$":
                    if (p + 1 === pat.length) return s === ms.src.length ? s : -1;
                    break;
                case L_ESC: {
                    const nc = pat[p + 1];
                    if (nc === "b") {
                        s = matchBalance(ms, s, p + 2);
                        if (s !== -1) {
                            p += 4;
                            continue;
                        }
                        return -1;
                    } else if (nc === "f") {
                        p += 2;
                        if (pat[p] !== "[") throw "missing '[' after '%f' in pattern";
                        const ep = classEnd(ms, p);
                        const prev = s === 0 ? 0 : ms.src.charCodeAt(s - 1);
                        const cur = s < ms.src.length ? ms.src.charCodeAt(s) : 0;
                        if (!matchBracketClass(ms, prev, p, ep - 1) && matchBracketClass(ms, cur, p, ep - 1)) {
                            p = ep;
                            continue;
                        }
                        return -1;
                    } else if (nc !== undefined && isdigit(nc.charCodeAt(0))) {
                        s = matchCapture(ms, s, nc.charCodeAt(0));
                        if (s === -1) return -1;
                        p += 2;
                        continue;
                    }
                    break;
                }
            }
            // default
            const ep = classEnd(ms, p);
            const m = singleMatch(ms, s, p, ep);
            const epc = pat[ep];
            if (epc === "?") {
                if (m) {
                    const res = doMatch(ms, s + 1, ep + 1);
                    if (res !== -1) return res;
                }
                p = ep + 1;
                continue;
            } else if (epc === "+") {
                return m ? maxExpand(ms, s + 1, p, ep) : -1;
            } else if (epc === "*") {
                return maxExpand(ms, s, p, ep);
            } else if (epc === "-") {
                return minExpand(ms, s, p, ep);
            } else {
                if (!m) return -1;
                s++;
                p = ep;
                continue;
            }
        }
    } finally {
        ms.matchdepth++;
    }
}

function getOneCapture(ms: MatchState, i: number, s: number, e: number): string | number {
    if (i >= ms.level) {
        if (i === 0) return ms.src.slice(s, e);
        throw "invalid capture index";
    }
    const cap = ms.capture[i];
    if (cap.len === CAP_UNFINISHED) throw "unfinished capture";
    if (cap.len === CAP_POSITION) return cap.init + 1;
    return ms.src.substr(cap.init, cap.len);
}

function getCaptures(ms: MatchState, s: number, e: number, wholeIfNone: boolean): (string | number)[] {
    const n = ms.level === 0 && wholeIfNone ? 1 : ms.level;
    const out: (string | number)[] = [];
    for (let i = 0; i < n; i++) out.push(getOneCapture(ms, i, s, e));
    return out;
}

function newState(src: string, pat: string): MatchState {
    return { src, pat, level: 0, capture: [], matchdepth: MAXCCALLS };
}

function hasSpecials(pat: string) {
    for (const ch of pat) if (SPECIALS.includes(ch)) return true;
    return false;
}

function posrelat(pos: number, len: number) {
    if (pos >= 0) return pos;
    if (-pos > len) return 0;
    return len + pos + 1;
}

function strFindAux(s: string, pat: string, init: number | undefined, plain: boolean | undefined, find: boolean) {
    let i = posrelat(init ?? 1, s.length) - 1;
    if (i < 0) i = 0;
    else if (i > s.length) return [undefined];
    if (find && (plain || !hasSpecials(pat))) {
        const idx = s.indexOf(pat, i);
        if (idx === -1) return [undefined];
        return [idx + 1, idx + pat.length];
    }
    let p = 0;
    const anchor = pat[0] === "^";
    if (anchor) p = 1;
    let s1 = i;
    do {
        const ms = newState(s, pat);
        const e = doMatch(ms, s1, p);
        if (e !== -1) {
            if (find) return [s1 + 1, e, ...getCaptures(ms, -1, -1, false)];
            return getCaptures(ms, s1, e, true);
        }
        s1++;
    } while (s1 <= s.length && !anchor);
    return [undefined];
}

export function luaFind(s: string, pat: string, init?: number, plain?: boolean) {
    return strFindAux(s, pat, init, plain, true);
}

export function luaMatch(s: string, pat: string, init?: number) {
    return strFindAux(s, pat, init, false, false);
}

export function* luaGmatch(s: string, pat: string): Generator<string | number | (string | number)[]> {
    let srcpos = 0;
    while (srcpos <= s.length) {
        const ms = newState(s, pat);
        const e = doMatch(ms, srcpos, 0);
        if (e !== -1) {
            const newstart = e === srcpos ? e + 1 : e;
            const caps = getCaptures(ms, srcpos, e, true);
            srcpos = newstart;
            yield caps.length === 1 ? caps[0] : caps;
        } else srcpos++;
    }
}

/** Returns a Lua-style iterator function (each call returns the next capture tuple) for `string.gmatch`. */
export function luaGmatchIter(s: string, pat: string) {
    const gen = luaGmatch(s, pat);
    return () => {
        const r = gen.next();
        if (r.done) return undefined;
        return r.value;
    };
}

type Repl = string | ((...caps: (string | number)[]) => unknown) | Record<string, unknown> | Map<unknown, unknown>;

export function luaGsub(s: string, pat: string, repl: Repl, maxN?: number): [string, number] {
    let p = 0;
    const anchor = pat[0] === "^";
    if (anchor) p = 1;
    let src = 0;
    let n = 0;
    let out = "";
    const max = maxN ?? s.length + 1;
    while (n < max) {
        const ms = newState(s, pat);
        const e = doMatch(ms, src, p);
        if (e !== -1) {
            n++;
            const whole = s.slice(src, e);
            const caps = getCaptures(ms, src, e, true);
            let value: unknown;
            if (typeof repl === "string") {
                let r = "";
                for (let i = 0; i < repl.length; i++) {
                    const ch = repl[i];
                    if (ch === L_ESC) {
                        i++;
                        const d = repl[i];
                        if (d === undefined) throw "invalid use of '%' in replacement string";
                        if (isdigit(d.charCodeAt(0))) {
                            if (d === "0") r += whole;
                            else {
                                const cap = getOneCapture(ms, d.charCodeAt(0) - 49, src, e);
                                r += String(cap);
                            }
                        } else r += d;
                    } else r += ch;
                }
                value = r;
            } else if (typeof repl === "function") {
                value = repl(...caps);
            } else if (repl instanceof Map) {
                value = repl.get(caps[0]);
            } else {
                value = (repl as Record<string, unknown>)[String(caps[0])];
            }
            if (value === undefined || value === false) out += whole;
            else if (typeof value === "string" || typeof value === "number") out += String(value);
            else throw `invalid replacement value (a ${typeof value})`;
        }
        if (e !== -1 && e > src) src = e;
        else if (src < s.length) out += s[src++];
        else break;
        if (anchor) break;
    }
    out += s.slice(src);
    return [out, n];
}
