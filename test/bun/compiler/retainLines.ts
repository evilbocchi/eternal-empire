import ts from "typescript";

const BASE64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
const BASE64_INDEX = new Map([...BASE64].map((c, i) => [c, i]));

/** Returns, for each generated line, the smallest original line it maps to (or -1). */
function originalLinePerGeneratedLine(mappings: string): number[] {
    const result: number[] = [];
    let originalLine = 0;
    for (const lineMappings of mappings.split(";")) {
        let min = -1;
        if (lineMappings.length > 0) {
            for (const segment of lineMappings.split(",")) {
                const values: number[] = [];
                let value = 0;
                let shift = 0;
                for (const ch of segment) {
                    const digit = BASE64_INDEX.get(ch)!;
                    value += (digit & 31) << shift;
                    if (digit & 32) {
                        shift += 5;
                    } else {
                        values.push(value & 1 ? -(value >>> 1) : value >>> 1);
                        value = 0;
                        shift = 0;
                    }
                }
                if (values.length >= 4) {
                    originalLine += values[2];
                    if (min === -1 || originalLine < min) min = originalLine;
                }
            }
        }
        result.push(min);
    }
    return result;
}

/** Offsets of newlines that occur inside template literals (they must be preserved). */
function protectedNewlines(code: string): Set<number> {
    const protectedSet = new Set<number>();
    const scanner = ts.createScanner(ts.ScriptTarget.Latest, false, ts.LanguageVariant.Standard, code);
    let braceDepth: number[] = [];
    let depth = 0;
    let token = scanner.scan();
    const markRange = (start: number, end: number) => {
        for (let i = start; i < end; i++) if (code.charCodeAt(i) === 10) protectedSet.add(i);
    };
    while (token !== ts.SyntaxKind.EndOfFileToken) {
        switch (token) {
            case ts.SyntaxKind.NoSubstitutionTemplateLiteral:
            case ts.SyntaxKind.TemplateHead:
                markRange(scanner.getTokenStart(), scanner.getTokenEnd());
                if (token === ts.SyntaxKind.TemplateHead) braceDepth.push(depth);
                break;
            case ts.SyntaxKind.OpenBraceToken:
                depth++;
                break;
            case ts.SyntaxKind.CloseBraceToken:
                if (braceDepth.length > 0 && braceDepth[braceDepth.length - 1] === depth) {
                    // End of a template substitution: continue scanning the template.
                    token = scanner.reScanTemplateToken(false);
                    markRange(scanner.getTokenStart(), scanner.getTokenEnd());
                    if (token === ts.SyntaxKind.TemplateTail) braceDepth.pop();
                    break;
                }
                depth--;
                break;
        }
        token = scanner.scan();
    }
    braceDepth = [];
    return protectedSet;
}

export function retainLines(code: string, sourceMapText: string): string {
    const map = JSON.parse(sourceMapText) as { mappings: string };
    const targets = originalLinePerGeneratedLine(map.mappings);
    const protectedSet = protectedNewlines(code);

    const lines = code.split("\n");
    let offset = 0;
    let out = "";
    let current = 0;
    for (let i = 0; i < lines.length; i++) {
        const text = lines[i];
        if (i === 0) {
            out += text;
        } else {
            const newlineOffset = offset - 1;
            const target = targets[i] ?? -1;
            if (protectedSet.has(newlineOffset)) {
                out += "\n" + text;
                current++;
            } else if (target > current) {
                out += "\n".repeat(target - current) + text;
                current = target;
            } else {
                out += " " + text.trimStart();
            }
        }
        offset += text.length + 1;
    }
    return out;
}
