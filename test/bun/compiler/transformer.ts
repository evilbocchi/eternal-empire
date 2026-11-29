import ts from "typescript";
import reflection from "../data/reflection.json";

const factory = ts.factory;

/** roblox-ts macro methods whose behaviour differs from (or does not exist in) JavaScript. */
export const MACRO_METHODS = new Set([
    // Array / Map / Set
    "size",
    "isEmpty",
    "insert",
    "remove",
    "unorderedRemove",
    "clear",
    "filterUndefined",
    "mapFiltered",
    "move",
    "sort",
    "join",
    // string library methods
    "byte",
    "find",
    "format",
    "gmatch",
    "gsub",
    "lower",
    "match",
    "rep",
    "reverse",
    "split",
    "sub",
    "upper",
]);

const creatableClasses = (() => {
    const classes = (reflection as unknown as { classes: Record<string, { tags?: string[] }> }).classes;
    const set = new Set<string>();
    for (const [name, info] of Object.entries(classes)) {
        if (info.tags?.includes("NotCreatable") || info.tags?.includes("Service")) continue;
        set.add(name);
    }
    return set;
})();

/** Datatype constructors that share names with Instance classes are never rewritten. */
const NON_INSTANCE_GLOBALS = new Set(["Instance", "Vector3", "CFrame", "Color3", "Random", "Font", "Ray", "Rect"]);

export interface TransformOptions {
    fileName: string;
    /** Resolves a module specifier to an absolute path (or a virtual specifier) for `require`. */
    resolveModule: (specifier: string, fromFile: string) => string;
    /** Identifier used for the module path of the current file (e.g. relative to the project). */
    moduleId: string;
}

const RT = "__rt";

function rt(...path: string[]): ts.Expression {
    let expr: ts.Expression = factory.createIdentifier(RT);
    for (const p of path) expr = factory.createPropertyAccessExpression(expr, p);
    return expr;
}

function callRt(path: string[], args: readonly ts.Expression[]) {
    return factory.createCallExpression(rt(...path), undefined, args);
}

/** Collects every name declared anywhere in the file (used to decide whether an identifier is a global). */
function collectDeclaredNames(sf: ts.SourceFile): Set<string> {
    const names = new Set<string>();
    const addBinding = (name: ts.BindingName) => {
        if (ts.isIdentifier(name)) names.add(name.text);
        else
            for (const el of name.elements) {
                if (!ts.isOmittedExpression(el)) addBinding(el.name);
            }
    };
    const visit = (node: ts.Node) => {
        if (
            (ts.isVariableDeclaration(node) || ts.isParameter(node) || ts.isBindingElement(node)) &&
            node.name !== undefined
        ) {
            addBinding(node.name);
        } else if (
            (ts.isFunctionDeclaration(node) ||
                ts.isClassDeclaration(node) ||
                ts.isEnumDeclaration(node) ||
                ts.isModuleDeclaration(node) ||
                ts.isFunctionExpression(node) ||
                ts.isClassExpression(node)) &&
            node.name !== undefined &&
            ts.isIdentifier(node.name)
        ) {
            names.add(node.name.text);
        } else if (ts.isImportClause(node) && node.name) {
            names.add(node.name.text);
        } else if (ts.isImportSpecifier(node) || ts.isNamespaceImport(node) || ts.isImportEqualsDeclaration(node)) {
            names.add(node.name.text);
        }
        ts.forEachChild(node, visit);
    };
    visit(sf);
    return names;
}

type FunctionLike =
    | ts.ArrowFunction
    | ts.FunctionExpression
    | ts.FunctionDeclaration
    | ts.MethodDeclaration
    | ts.ConstructorDeclaration
    | ts.GetAccessorDeclaration
    | ts.SetAccessorDeclaration;

function isFunctionLike(node: ts.Node): node is FunctionLike {
    return (
        ts.isArrowFunction(node) ||
        ts.isFunctionExpression(node) ||
        ts.isFunctionDeclaration(node) ||
        ts.isMethodDeclaration(node) ||
        ts.isConstructorDeclaration(node) ||
        ts.isGetAccessorDeclaration(node) ||
        ts.isSetAccessorDeclaration(node)
    );
}

type YieldKind = "taskWait" | "legacyWait" | "signalWait" | "coroutineYield" | "promiseAwait";

const PROMISE_AWAIT_METHODS = new Set(["await", "expect", "awaitStatus"]);

function yieldKind(node: ts.CallExpression, isGlobal: (name: string) => boolean): YieldKind | undefined {
    const callee = node.expression;
    if (ts.isIdentifier(callee)) {
        if (callee.text === "wait" && isGlobal("wait")) return "legacyWait";
        return undefined;
    }
    if (ts.isPropertyAccessExpression(callee) && ts.isIdentifier(callee.name)) {
        const name = callee.name.text;
        const obj = callee.expression;
        if (ts.isIdentifier(obj) && obj.text === "task" && name === "wait" && isGlobal("task")) return "taskWait";
        if (ts.isIdentifier(obj) && obj.text === "coroutine" && name === "yield" && isGlobal("coroutine"))
            return "coroutineYield";
        if (name === "Wait" && node.arguments.length === 0) return "signalWait";
        if (PROMISE_AWAIT_METHODS.has(name) && node.arguments.length === 0) return "promiseAwait";
    }
    return undefined;
}

/** Returns true if the function body (excluding nested functions) contains `return <expr>`. */
function returnsValue(fn: FunctionLike): boolean {
    if (ts.isArrowFunction(fn) && !ts.isBlock(fn.body)) return false;
    let found = false;
    const visit = (node: ts.Node) => {
        if (found) return;
        if (node !== fn && isFunctionLike(node)) return;
        if (ts.isClassLike(node)) return;
        if (ts.isReturnStatement(node) && node.expression !== undefined) {
            found = true;
            return;
        }
        ts.forEachChild(node, visit);
    };
    if (fn.body) visit(fn.body);
    return found;
}

function hasModifier(node: ts.Node, kind: ts.SyntaxKind) {
    return (ts.canHaveModifiers(node) ? ts.getModifiers(node) : undefined)?.some((m) => m.kind === kind) ?? false;
}

function canBeAsync(fn: FunctionLike): boolean {
    if (ts.isConstructorDeclaration(fn) || ts.isGetAccessorDeclaration(fn) || ts.isSetAccessorDeclaration(fn))
        return false;
    if ((ts.isFunctionDeclaration(fn) || ts.isFunctionExpression(fn) || ts.isMethodDeclaration(fn)) && fn.asteriskToken)
        return false;
    if (hasModifier(fn, ts.SyntaxKind.AbstractKeyword)) return false;
    if (hasModifier(fn, ts.SyntaxKind.AsyncKeyword)) return true;
    return !returnsValue(fn);
}

function isPrimitiveLiteral(node: ts.Expression): boolean {
    while (ts.isParenthesizedExpression(node)) node = node.expression;
    switch (node.kind) {
        case ts.SyntaxKind.StringLiteral:
        case ts.SyntaxKind.NumericLiteral:
        case ts.SyntaxKind.NoSubstitutionTemplateLiteral:
        case ts.SyntaxKind.TemplateExpression:
        case ts.SyntaxKind.TrueKeyword:
        case ts.SyntaxKind.FalseKeyword:
        case ts.SyntaxKind.NullKeyword:
        case ts.SyntaxKind.TypeOfExpression:
            return true;
    }
    if (ts.isIdentifier(node) && (node.text === "undefined" || node.text === "NaN")) return true;
    if (ts.isPrefixUnaryExpression(node) && ts.isNumericLiteral(node.operand)) return true;
    if (ts.isVoidExpression(node)) return true;
    return false;
}

const BITWISE_BINARY: Partial<Record<ts.SyntaxKind, string>> = {
    [ts.SyntaxKind.AmpersandToken]: "band",
    [ts.SyntaxKind.BarToken]: "bor",
    [ts.SyntaxKind.CaretToken]: "bxor",
    [ts.SyntaxKind.LessThanLessThanToken]: "lshift",
    [ts.SyntaxKind.GreaterThanGreaterThanToken]: "arshift",
    [ts.SyntaxKind.GreaterThanGreaterThanGreaterThanToken]: "rshift",
};
const BITWISE_COMPOUND: Partial<Record<ts.SyntaxKind, string>> = {
    [ts.SyntaxKind.AmpersandEqualsToken]: "band",
    [ts.SyntaxKind.BarEqualsToken]: "bor",
    [ts.SyntaxKind.CaretEqualsToken]: "bxor",
    [ts.SyntaxKind.LessThanLessThanEqualsToken]: "lshift",
    [ts.SyntaxKind.GreaterThanGreaterThanEqualsToken]: "arshift",
    [ts.SyntaxKind.GreaterThanGreaterThanGreaterThanEqualsToken]: "rshift",
};

const FLAMEWORK_DECORATORS = new Set(["Service", "Controller", "Singleton"]);

export function createRbxtsTransformer(options: TransformOptions): ts.TransformerFactory<ts.SourceFile> {
    return (context) => (sf) => {
        const declared = collectDeclaredNames(sf);
        const isGlobal = (name: string) => !declared.has(name);
        let usesScript = false;

        // Map of imported local names -> [specifier, exported name] (for Flamework DI).
        const imports = new Map<string, [string, string]>();
        for (const stmt of sf.statements) {
            if (!ts.isImportDeclaration(stmt) || !ts.isStringLiteral(stmt.moduleSpecifier)) continue;
            const spec = stmt.moduleSpecifier.text;
            const clause = stmt.importClause;
            if (!clause) continue;
            if (clause.name) imports.set(clause.name.text, [spec, "default"]);
            const bindings = clause.namedBindings;
            if (bindings && ts.isNamedImports(bindings)) {
                for (const el of bindings.elements) {
                    imports.set(el.name.text, [spec, (el.propertyName ?? el.name).text]);
                }
            }
        }

        // Pre-pass: find functions that should become async because they directly contain yields.
        const asyncFunctions = new Set<ts.Node>();
        const findYields = (node: ts.Node, enclosing: FunctionLike | undefined) => {
            if (isFunctionLike(node)) {
                ts.forEachChild(node, (c) => findYields(c, node));
                return;
            }
            if (ts.isCallExpression(node) && yieldKind(node, isGlobal) !== undefined && enclosing !== undefined) {
                if (canBeAsync(enclosing)) asyncFunctions.add(enclosing);
            }
            ts.forEachChild(node, (c) => findYields(c, enclosing));
        };
        findYields(sf, undefined);

        // Keys produced by `for (const [k, v] of pairs(t))` are Lua keys (1-based for arrays). Element accesses
        // using such a key are raw table accesses and go through __rt.rawget/rawset.
        const luaKeyNames = new Set<ts.Node>();
        const collectLuaKeys = (node: ts.Node) => {
            if (
                ts.isForOfStatement(node) &&
                ts.isCallExpression(node.expression) &&
                ts.isIdentifier(node.expression.expression) &&
                (node.expression.expression.text === "pairs" || node.expression.expression.text === "ipairs") &&
                isGlobal(node.expression.expression.text) &&
                ts.isVariableDeclarationList(node.initializer)
            ) {
                const binding = node.initializer.declarations[0]?.name;
                if (binding && ts.isArrayBindingPattern(binding)) {
                    const first = binding.elements[0];
                    if (first && ts.isBindingElement(first) && ts.isIdentifier(first.name)) {
                        const keyName = first.name.text;
                        const markUses = (n: ts.Node) => {
                            if (
                                ts.isElementAccessExpression(n) &&
                                ts.isIdentifier(n.argumentExpression) &&
                                n.argumentExpression.text === keyName
                            ) {
                                luaKeyNames.add(n);
                            }
                            ts.forEachChild(n, markUses);
                        };
                        markUses(node.statement);
                    }
                }
            }
            ts.forEachChild(node, collectLuaKeys);
        };
        collectLuaKeys(sf);

        const resolveSpec = (spec: string) => options.resolveModule(spec, options.fileName);

        const moduleRequire = (spec: string, exportName: string): ts.Expression =>
            callRt(
                ["importValue"],
                [
                    factory.createCallExpression(factory.createIdentifier("require"), undefined, [
                        factory.createStringLiteral(resolveSpec(spec)),
                    ]),
                    factory.createStringLiteral(exportName),
                ],
            );

        const flameworkMetadata = (node: ts.ClassDeclaration): ts.Statement | undefined => {
            const decorators = ts.getDecorators(node) ?? [];
            const decorator = decorators.find((d) => {
                const e = d.expression;
                const callee = ts.isCallExpression(e) ? e.expression : e;
                return ts.isIdentifier(callee) && FLAMEWORK_DECORATORS.has(callee.text);
            });
            if (!decorator || !node.name) return undefined;
            const className = node.name.text;
            const implementsNames: string[] = [];
            for (const clause of node.heritageClauses ?? []) {
                if (clause.token !== ts.SyntaxKind.ImplementsKeyword) continue;
                for (const t of clause.types) {
                    if (ts.isIdentifier(t.expression)) implementsNames.push(t.expression.text);
                    else if (ts.isPropertyAccessExpression(t.expression)) implementsNames.push(t.expression.name.text);
                }
            }
            const ctor = node.members.find(ts.isConstructorDeclaration);
            const deps: ts.Expression[] = [];
            for (const param of ctor?.parameters ?? []) {
                const type = param.type;
                let expr: ts.Expression = factory.createIdentifier("undefined");
                if (type && ts.isTypeReferenceNode(type) && ts.isIdentifier(type.typeName)) {
                    const name = type.typeName.text;
                    const imported = imports.get(name);
                    if (imported) expr = moduleRequire(imported[0], imported[1]);
                    else if (declared.has(name)) expr = factory.createIdentifier(name);
                }
                deps.push(expr);
            }
            return factory.createExpressionStatement(
                callRt(
                    ["flamework", "registerClass"],
                    [
                        factory.createIdentifier(className),
                        factory.createStringLiteral(`${options.moduleId}@${className}`),
                        factory.createArrayLiteralExpression(
                            implementsNames.map((n) => factory.createStringLiteral(n)),
                        ),
                        factory.createArrowFunction(
                            undefined,
                            undefined,
                            [],
                            undefined,
                            undefined,
                            factory.createArrayLiteralExpression(deps),
                        ),
                    ],
                ),
            );
        };

        const visitor = (node: ts.Node): ts.Node | ts.Node[] => {
            // --- module specifiers --------------------------------------------------------------
            if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
                return factory.updateImportDeclaration(
                    node,
                    node.modifiers,
                    node.importClause,
                    factory.createStringLiteral(resolveSpec(node.moduleSpecifier.text)),
                    node.attributes,
                );
            }
            if (ts.isExportDeclaration(node) && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) {
                return factory.updateExportDeclaration(
                    node,
                    node.modifiers,
                    node.isTypeOnly,
                    node.exportClause,
                    factory.createStringLiteral(resolveSpec(node.moduleSpecifier.text)),
                    node.attributes,
                );
            }
            if (
                ts.isImportEqualsDeclaration(node) &&
                ts.isExternalModuleReference(node.moduleReference) &&
                ts.isStringLiteral(node.moduleReference.expression)
            ) {
                return factory.updateImportEqualsDeclaration(
                    node,
                    node.modifiers,
                    node.isTypeOnly,
                    node.name,
                    factory.createExternalModuleReference(
                        factory.createStringLiteral(resolveSpec(node.moduleReference.expression.text)),
                    ),
                );
            }

            // --- classes (Flamework metadata, reserved static names) ----------------------------
            if (ts.isClassDeclaration(node) || ts.isClassExpression(node)) {
                const meta = ts.isClassDeclaration(node) ? flameworkMetadata(node) : undefined;
                let visited = ts.visitEachChild(node, visitor, context) as ts.ClassDeclaration | ts.ClassExpression;
                visited = rewriteReservedStatics(visited);
                if (meta) return [visited, meta];
                return visited;
            }

            // --- functions that yield become async ---------------------------------------------
            if (isFunctionLike(node) && asyncFunctions.has(node) && !hasModifier(node, ts.SyntaxKind.AsyncKeyword)) {
                const visited = ts.visitEachChild(node, visitor, context) as FunctionLike;
                const asyncMod = factory.createModifier(ts.SyntaxKind.AsyncKeyword);
                const mods = [...(ts.getModifiers(visited) ?? []), asyncMod];
                const decorators = ts.canHaveDecorators(visited) ? (ts.getDecorators(visited) ?? []) : [];
                const allMods = [...decorators, ...mods];
                if (ts.isArrowFunction(visited)) {
                    return factory.updateArrowFunction(
                        visited,
                        mods,
                        visited.typeParameters,
                        visited.parameters,
                        visited.type,
                        visited.equalsGreaterThanToken,
                        visited.body,
                    );
                }
                if (ts.isFunctionExpression(visited)) {
                    return factory.updateFunctionExpression(
                        visited,
                        mods,
                        visited.asteriskToken,
                        visited.name,
                        visited.typeParameters,
                        visited.parameters,
                        visited.type,
                        visited.body,
                    );
                }
                if (ts.isFunctionDeclaration(visited)) {
                    return factory.updateFunctionDeclaration(
                        visited,
                        mods,
                        visited.asteriskToken,
                        visited.name,
                        visited.typeParameters,
                        visited.parameters,
                        visited.type,
                        visited.body,
                    );
                }
                if (ts.isMethodDeclaration(visited)) {
                    return factory.updateMethodDeclaration(
                        visited,
                        allMods,
                        visited.asteriskToken,
                        visited.name,
                        visited.questionToken,
                        visited.typeParameters,
                        visited.parameters,
                        visited.type,
                        visited.body,
                    );
                }
                return visited;
            }

            // --- identifiers ----------------------------------------------------------------------
            if (ts.isIdentifier(node)) {
                if (node.text === "script" && isGlobal("script") && isValueIdentifier(node)) usesScript = true;
                if (node.text === "Promise" && isGlobal("Promise") && isValueIdentifier(node)) {
                    return rt("Promise");
                }
                return node;
            }

            // --- new expressions --------------------------------------------------------------------
            if (ts.isNewExpression(node) && ts.isIdentifier(node.expression)) {
                const name = node.expression.text;
                const args = (node.arguments ?? []).map((a) => ts.visitNode(a, visitor) as ts.Expression);
                if (name === "Array" && isGlobal("Array")) return callRt(["newArray"], args);
                if (creatableClasses.has(name) && !NON_INSTANCE_GLOBALS.has(name) && isGlobal(name)) {
                    return callRt(["newInstance"], [factory.createStringLiteral(name)]);
                }
            }

            // --- calls ------------------------------------------------------------------------------
            if (ts.isCallExpression(node)) {
                // Dynamic import: import("x") -> Promise resolving to the module
                if (node.expression.kind === ts.SyntaxKind.ImportKeyword) {
                    const arg = node.arguments[0];
                    if (arg && ts.isStringLiteral(arg)) {
                        return callRt(
                            ["dynamicImport"],
                            [
                                factory.createArrowFunction(
                                    undefined,
                                    undefined,
                                    [],
                                    undefined,
                                    undefined,
                                    factory.createCallExpression(factory.createIdentifier("require"), undefined, [
                                        factory.createStringLiteral(resolveSpec(arg.text)),
                                    ]),
                                ),
                            ],
                        );
                    }
                }

                const kind = yieldKind(node, isGlobal);
                if (kind !== undefined) {
                    const enclosing = findEnclosingFunction(node);
                    if (
                        enclosing &&
                        (asyncFunctions.has(enclosing) || hasModifier(enclosing, ts.SyntaxKind.AsyncKeyword))
                    ) {
                        const args = node.arguments.map((a) => ts.visitNode(a, visitor) as ts.Expression);
                        let call: ts.Expression;
                        switch (kind) {
                            case "taskWait":
                                call = callRt(["waitAsync"], args);
                                break;
                            case "legacyWait":
                                call = callRt(["legacyWaitAsync"], args);
                                break;
                            case "coroutineYield":
                                call = callRt(["yieldThread"], [factory.createArrayLiteralExpression(args)]);
                                break;
                            case "signalWait": {
                                const obj = ts.visitNode(
                                    (node.expression as ts.PropertyAccessExpression).expression,
                                    visitor,
                                ) as ts.Expression;
                                call = callRt(["signalWaitAsync"], [obj]);
                                break;
                            }
                            case "promiseAwait": {
                                const access = node.expression as ts.PropertyAccessExpression;
                                const obj = ts.visitNode(access.expression, visitor) as ts.Expression;
                                call = callRt(
                                    ["promiseAwaitAsync"],
                                    [obj, factory.createStringLiteral(access.name.text)],
                                );
                                break;
                            }
                        }
                        return factory.createParenthesizedExpression(factory.createAwaitExpression(call));
                    }
                }

                const callee = node.expression;
                // require(moduleScript)
                if (ts.isIdentifier(callee) && callee.text === "require" && isGlobal("require")) {
                    return callRt(
                        ["requireModule"],
                        node.arguments.map((a) => ts.visitNode(a, visitor) as ts.Expression),
                    );
                }

                // Flamework / Modding generic macros: append the type argument names as strings.
                if (
                    node.typeArguments &&
                    node.typeArguments.length > 0 &&
                    ts.isPropertyAccessExpression(callee) &&
                    ts.isIdentifier(callee.expression) &&
                    (callee.expression.text === "Flamework" || callee.expression.text === "Modding") &&
                    imports.has(callee.expression.text)
                ) {
                    const typeNames = node.typeArguments.map((t) =>
                        factory.createStringLiteral(
                            ts.isTypeReferenceNode(t) && ts.isIdentifier(t.typeName) ? t.typeName.text : t.getText(sf),
                        ),
                    );
                    const args = node.arguments.map((a) => ts.visitNode(a, visitor) as ts.Expression);
                    return factory.updateCallExpression(node, callee, undefined, [...args, ...typeNames]);
                }

                // Fletchette macros (packet<T>() etc.) depend on type information: pass it as a hint.
                if (ts.isIdentifier(callee) && imports.get(callee.text)?.[0] === "@rbxts/fletchette") {
                    const typeArg = node.typeArguments?.[0];
                    let returnType = "none";
                    if (typeArg && ts.isFunctionTypeNode(typeArg)) {
                        returnType = typeArg.type.kind === ts.SyntaxKind.VoidKeyword ? "void" : "value";
                    }
                    const pos = sf.getLineAndCharacterOfPosition(node.getStart(sf));
                    const hint = factory.createObjectLiteralExpression([
                        factory.createPropertyAssignment(
                            "id",
                            factory.createStringLiteral(`${options.moduleId}:${pos.line + 1}:${pos.character + 1}`),
                        ),
                        factory.createPropertyAssignment("returnType", factory.createStringLiteral(returnType)),
                    ]);
                    const visitedCall = ts.visitEachChild(node, visitor, context);
                    return factory.createParenthesizedExpression(
                        factory.createCommaListExpression([
                            factory.createAssignment(rt("fletchetteHint"), hint),
                            visitedCall,
                        ]),
                    );
                }

                // Macro methods: obj.size() -> __rt.m.size(obj)
                if (
                    ts.isPropertyAccessExpression(callee) &&
                    ts.isIdentifier(callee.name) &&
                    MACRO_METHODS.has(callee.name.text) &&
                    callee.expression.kind !== ts.SyntaxKind.SuperKeyword
                ) {
                    const optional = ts.isOptionalChain(node) || ts.isOptionalChain(callee);
                    const obj = ts.visitNode(callee.expression, visitor) as ts.Expression;
                    const args = node.arguments.map((a) => ts.visitNode(a, visitor) as ts.Expression);
                    return callRt([optional ? "mo" : "m", callee.name.text], [obj, ...args]);
                }
                return ts.visitEachChild(node, visitor, context);
            }

            // --- raw table accesses keyed by pairs() keys ---------------------------------------------
            if (
                ts.isBinaryExpression(node) &&
                node.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
                ts.isElementAccessExpression(node.left) &&
                luaKeyNames.has(node.left)
            ) {
                return callRt(
                    ["rawset"],
                    [
                        ts.visitNode(node.left.expression, visitor) as ts.Expression,
                        ts.visitNode(node.left.argumentExpression, visitor) as ts.Expression,
                        ts.visitNode(node.right, visitor) as ts.Expression,
                    ],
                );
            }
            if (
                ts.isDeleteExpression(node) &&
                ts.isElementAccessExpression(node.expression) &&
                luaKeyNames.has(node.expression)
            ) {
                return callRt(
                    ["rawset"],
                    [
                        ts.visitNode(node.expression.expression, visitor) as ts.Expression,
                        ts.visitNode(node.expression.argumentExpression, visitor) as ts.Expression,
                        factory.createIdentifier("undefined"),
                    ],
                );
            }
            if (ts.isElementAccessExpression(node) && luaKeyNames.has(node)) {
                return callRt(
                    ["rawget"],
                    [
                        ts.visitNode(node.expression, visitor) as ts.Expression,
                        ts.visitNode(node.argumentExpression, visitor) as ts.Expression,
                    ],
                );
            }

            // --- binary operators ---------------------------------------------------------------------
            if (ts.isBinaryExpression(node)) {
                const op = node.operatorToken.kind;
                if (op === ts.SyntaxKind.PercentToken) {
                    return callRt(
                        ["mod"],
                        [
                            ts.visitNode(node.left, visitor) as ts.Expression,
                            ts.visitNode(node.right, visitor) as ts.Expression,
                        ],
                    );
                }
                if (op === ts.SyntaxKind.PercentEqualsToken) {
                    const left = ts.visitNode(node.left, visitor) as ts.Expression;
                    return factory.createAssignment(
                        left,
                        callRt(["mod"], [left, ts.visitNode(node.right, visitor) as ts.Expression]),
                    );
                }
                const bit = BITWISE_BINARY[op];
                if (bit) {
                    return callRt(
                        ["bit32", bit],
                        [
                            ts.visitNode(node.left, visitor) as ts.Expression,
                            ts.visitNode(node.right, visitor) as ts.Expression,
                        ],
                    );
                }
                const bitCompound = BITWISE_COMPOUND[op];
                if (bitCompound) {
                    const left = ts.visitNode(node.left, visitor) as ts.Expression;
                    return factory.createAssignment(
                        left,
                        callRt(["bit32", bitCompound], [left, ts.visitNode(node.right, visitor) as ts.Expression]),
                    );
                }
                if (
                    op === ts.SyntaxKind.EqualsEqualsEqualsToken ||
                    op === ts.SyntaxKind.ExclamationEqualsEqualsToken ||
                    op === ts.SyntaxKind.EqualsEqualsToken ||
                    op === ts.SyntaxKind.ExclamationEqualsToken
                ) {
                    if (!isPrimitiveLiteral(node.left) && !isPrimitiveLiteral(node.right)) {
                        const eq = callRt(
                            ["eq"],
                            [
                                ts.visitNode(node.left, visitor) as ts.Expression,
                                ts.visitNode(node.right, visitor) as ts.Expression,
                            ],
                        );
                        const negate =
                            op === ts.SyntaxKind.ExclamationEqualsEqualsToken ||
                            op === ts.SyntaxKind.ExclamationEqualsToken;
                        return negate ? factory.createLogicalNot(eq) : eq;
                    }
                }
            }

            if (ts.isPrefixUnaryExpression(node) && node.operator === ts.SyntaxKind.TildeToken) {
                return callRt(["bit32", "bnot"], [ts.visitNode(node.operand, visitor) as ts.Expression]);
            }

            // --- template literals use tostring ----------------------------------------------------
            if (ts.isTemplateExpression(node) && !ts.isTaggedTemplateExpression(node.parent)) {
                return factory.updateTemplateExpression(
                    node,
                    node.head,
                    node.templateSpans.map((span) =>
                        factory.updateTemplateSpan(
                            span,
                            callRt(["tostr"], [ts.visitNode(span.expression, visitor) as ts.Expression]),
                            span.literal,
                        ),
                    ),
                );
            }

            // --- catch clauses unwrap Lua error values --------------------------------------------
            if (ts.isCatchClause(node) && node.variableDeclaration && ts.isIdentifier(node.variableDeclaration.name)) {
                const name = node.variableDeclaration.name.text;
                const raw = factory.createUniqueName("__err");
                const block = ts.visitNode(node.block, visitor) as ts.Block;
                return factory.updateCatchClause(
                    node,
                    factory.createVariableDeclaration(raw),
                    factory.updateBlock(block, [
                        factory.createVariableStatement(
                            undefined,
                            factory.createVariableDeclarationList(
                                [
                                    factory.createVariableDeclaration(
                                        name,
                                        undefined,
                                        undefined,
                                        callRt(["caught"], [raw]),
                                    ),
                                ],
                                ts.NodeFlags.Let,
                            ),
                        ),
                        ...block.statements,
                    ]),
                );
            }

            return ts.visitEachChild(node, visitor, context);
        };

        let result = ts.visitEachChild(sf, visitor, context);
        if (usesScript) {
            const scriptDecl = factory.createVariableStatement(
                undefined,
                factory.createVariableDeclarationList(
                    [
                        factory.createVariableDeclaration(
                            "script",
                            undefined,
                            undefined,
                            callRt(["scriptFor"], [factory.createIdentifier("__filename")]),
                        ),
                    ],
                    ts.NodeFlags.Const,
                ),
            );
            // Insert after imports so hoisted requires keep their order.
            const statements = [...result.statements];
            let idx = 0;
            while (idx < statements.length && ts.isImportDeclaration(statements[idx])) idx++;
            statements.splice(idx, 0, scriptDecl);
            result = factory.updateSourceFile(result, statements);
        }
        return result;
    };
}

/** Function properties that are non-writable in JS but are ordinary fields on roblox-ts classes. */
const RESERVED_STATICS = new Set(["length", "name", "caller", "arguments"]);

/** `static length = x` -> `static { Object.defineProperty(this, "length", { value: x, writable: true, ... }) }` */
function rewriteReservedStatics<T extends ts.ClassDeclaration | ts.ClassExpression>(node: T): T {
    let changed = false;
    const members = node.members.map((member) => {
        if (
            !ts.isPropertyDeclaration(member) ||
            !hasModifier(member, ts.SyntaxKind.StaticKeyword) ||
            !ts.isIdentifier(member.name) ||
            !RESERVED_STATICS.has(member.name.text) ||
            member.initializer === undefined
        ) {
            return member;
        }
        changed = true;
        const define = factory.createCallExpression(
            factory.createPropertyAccessExpression(factory.createIdentifier("Object"), "defineProperty"),
            undefined,
            [
                factory.createThis(),
                factory.createStringLiteral(member.name.text),
                factory.createObjectLiteralExpression([
                    factory.createPropertyAssignment("value", member.initializer),
                    factory.createPropertyAssignment("writable", factory.createTrue()),
                    factory.createPropertyAssignment("configurable", factory.createTrue()),
                    factory.createPropertyAssignment("enumerable", factory.createTrue()),
                ]),
            ],
        );
        return factory.createClassStaticBlockDeclaration(
            factory.createBlock([factory.createExpressionStatement(define)]),
        );
    });
    if (!changed) return node;
    if (ts.isClassDeclaration(node)) {
        return factory.updateClassDeclaration(
            node,
            node.modifiers,
            node.name,
            node.typeParameters,
            node.heritageClauses,
            members,
        ) as T;
    }
    return factory.updateClassExpression(
        node as ts.ClassExpression,
        node.modifiers,
        node.name,
        node.typeParameters,
        node.heritageClauses,
        members,
    ) as T;
}

function findEnclosingFunction(node: ts.Node): FunctionLike | undefined {
    let current: ts.Node | undefined = node.parent;
    while (current !== undefined) {
        if (isFunctionLike(current)) return current;
        current = current.parent;
    }
    return undefined;
}

/** True if the identifier is used as a value (not a property name, type, or declaration name). */
function isValueIdentifier(node: ts.Identifier): boolean {
    const parent = node.parent;
    if (!parent) return true;
    if (ts.isPropertyAccessExpression(parent) && parent.name === node) return false;
    if (ts.isQualifiedName(parent)) return false;
    if (ts.isTypeReferenceNode(parent) || ts.isTypeQueryNode(parent)) return false;
    if (ts.isPropertyAssignment(parent) && parent.name === node) return false;
    if (ts.isShorthandPropertyAssignment(parent)) return true;
    if (
        (ts.isPropertyDeclaration(parent) ||
            ts.isMethodDeclaration(parent) ||
            ts.isPropertySignature(parent) ||
            ts.isMethodSignature(parent) ||
            ts.isGetAccessorDeclaration(parent) ||
            ts.isSetAccessorDeclaration(parent) ||
            ts.isEnumMember(parent)) &&
        parent.name === node
    )
        return false;
    if (ts.isImportSpecifier(parent) || ts.isExportSpecifier(parent) || ts.isImportClause(parent)) return false;
    if (ts.isTypeAliasDeclaration(parent) || ts.isInterfaceDeclaration(parent)) return false;
    if (ts.isExpressionWithTypeArguments(parent) && ts.isHeritageClause(parent.parent)) {
        return parent.parent.token === ts.SyntaxKind.ExtendsKeyword;
    }
    if (ts.isLabeledStatement(parent) || ts.isBreakOrContinueStatement(parent)) return false;
    return true;
}
