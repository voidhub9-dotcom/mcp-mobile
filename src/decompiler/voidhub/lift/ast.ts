/**
 * VoidHub lifter — expression and statement tree.
 *
 * The lifter turns register-level bytecode into this tree, the structurer
 * arranges it into loops and branches, and the printer renders Luau source.
 */

export type BinOp =
    | "+" | "-" | "*" | "/" | "//" | "%" | "^" | ".."
    | "==" | "~=" | "<" | "<=" | ">" | ">="
    | "and" | "or";

export type UnOp = "not" | "-" | "#";

export type TableField =
    | { kind: "item"; value: Expr }
    | { kind: "keyed"; key: Expr; value: Expr };

export type Expr =
    | { k: "nil" }
    | { k: "bool"; v: boolean }
    | { k: "num"; v: number }
    | { k: "str"; v: string }
    | { k: "vector"; x: number; y: number; z: number }
    | { k: "varargs" }
    /** A named variable: local, parameter or upvalue. */
    | { k: "var"; name: string }
    /** A register read that has not been resolved yet (lifting only). */
    | { k: "reg"; r: number; pin?: boolean }
    | { k: "global"; name: string; imp?: boolean }
    | { k: "index"; obj: Expr; key: Expr; imp?: boolean }
    | { k: "call"; fn: Expr; args: Expr[] }
    | { k: "method"; obj: Expr; name: string; args: Expr[] }
    /** NAMECALL before its CALL is attached (lifting only). */
    | { k: "nameprep"; obj: Expr; name: string }
    | { k: "bin"; op: BinOp; l: Expr; r: Expr }
    | { k: "un"; op: UnOp; e: Expr }
    | { k: "table"; fields: TableField[] }
    | { k: "closure"; proto: number; captures: Expr[]; selfName?: string }
    /** Luau if-expression: `if cond then a else b`. */
    | { k: "ifexp"; cond: Expr; a: Expr; b: Expr }
    /** Placeholder for the extra registers of a multi-register definition. */
    | { k: "marker"; kind: "self" | "tail" }
    | { k: "raw"; text: string };

export type Stmt =
    | { k: "assign"; targets: Expr[]; values: Expr[]; local?: boolean }
    | { k: "local"; names: string[] }
    | { k: "call"; e: Expr }
    | { k: "return"; values: Expr[] }
    | { k: "if"; cond: Expr; then: Stmt[]; else?: Stmt[] }
    | { k: "while"; cond: Expr; body: Stmt[] }
    | { k: "repeat"; body: Stmt[]; cond: Expr }
    | { k: "fornum"; v: string; start: Expr; limit: Expr; step?: Expr; body: Stmt[] }
    | { k: "forin"; vars: string[]; exprs: Expr[]; body: Stmt[] }
    | { k: "break" }
    | { k: "continue" }
    | { k: "comment"; text: string };

export const NIL: Expr = { k: "nil" };

const COMPARISON_NEGATION: Partial<Record<BinOp, BinOp>> = { "==": "~=", "~=": "==" };

/** Logical negation with the obvious simplifications. */
export function negate(e: Expr): Expr {
    if (e.k === "un" && e.op === "not")
        return e.e;
    if (e.k === "bool")
        return { k: "bool", v: !e.v };
    if (e.k === "bin") {
        const flipped = COMPARISON_NEGATION[e.op];
        if (flipped)
            return { k: "bin", op: flipped, l: e.l, r: e.r };
    }
    return { k: "un", op: "not", e };
}

/** True when the expression always evaluates to a boolean. */
export function isBoolean(e: Expr): boolean {
    if (e.k === "bool")
        return true;
    if (e.k === "un" && e.op === "not")
        return true;
    return e.k === "bin" && ["==", "~=", "<", "<=", ">", ">="].includes(e.op);
}

/**
 * How safely an expression can be moved later in the program:
 * 0 = constant, 1 = reads variables only, 2 = may call code or hit metamethods.
 */
export function purity(e: Expr): number {
    switch (e.k) {
        case "nil":
        case "bool":
        case "num":
        case "str":
        case "vector":
        case "marker":
            return 0;
        case "varargs":
        case "var":
        case "reg":
            return 1;
        case "global":
            return e.imp ? 0 : 2;
        case "index":
            return e.imp ? 0 : 2;
        case "call":
        case "method":
        case "nameprep":
        case "raw":
            return 2;
        case "bin":
            return Math.max(1, purity(e.l), purity(e.r));
        case "un":
            return Math.max(1, purity(e.e));
        case "table":
            return e.fields.reduce((m, f) => Math.max(m, purity(f.value), f.kind === "keyed" ? purity(f.key) : 0), 0);
        case "closure":
            return e.captures.length > 0 ? 1 : 0;
        case "ifexp":
            return Math.max(purity(e.cond), purity(e.a), purity(e.b));
    }
}

/** Visit every sub-expression (pre-order). */
export function walkExpr(e: Expr, visit: (e: Expr) => void): void {
    visit(e);
    switch (e.k) {
        case "index":
            walkExpr(e.obj, visit);
            walkExpr(e.key, visit);
            break;
        case "call":
            walkExpr(e.fn, visit);
            e.args.forEach((a) => walkExpr(a, visit));
            break;
        case "method":
            walkExpr(e.obj, visit);
            e.args.forEach((a) => walkExpr(a, visit));
            break;
        case "nameprep":
            walkExpr(e.obj, visit);
            break;
        case "bin":
            walkExpr(e.l, visit);
            walkExpr(e.r, visit);
            break;
        case "un":
            walkExpr(e.e, visit);
            break;
        case "table":
            for (const f of e.fields) {
                if (f.kind === "keyed")
                    walkExpr(f.key, visit);
                walkExpr(f.value, visit);
            }
            break;
        case "closure":
            e.captures.forEach((c) => walkExpr(c, visit));
            break;
        case "ifexp":
            walkExpr(e.cond, visit);
            walkExpr(e.a, visit);
            walkExpr(e.b, visit);
            break;
        default:
            break;
    }
}

/** Rebuild an expression bottom-up, replacing nodes via `map`. */
export function mapExpr(e: Expr, map: (e: Expr) => Expr): Expr {
    let out: Expr;
    switch (e.k) {
        case "index":
            out = { k: "index", obj: mapExpr(e.obj, map), key: mapExpr(e.key, map), imp: e.imp };
            break;
        case "call":
            out = { k: "call", fn: mapExpr(e.fn, map), args: e.args.map((a) => mapExpr(a, map)) };
            break;
        case "method":
            out = { k: "method", obj: mapExpr(e.obj, map), name: e.name, args: e.args.map((a) => mapExpr(a, map)) };
            break;
        case "nameprep":
            out = { k: "nameprep", obj: mapExpr(e.obj, map), name: e.name };
            break;
        case "bin":
            out = { k: "bin", op: e.op, l: mapExpr(e.l, map), r: mapExpr(e.r, map) };
            break;
        case "un":
            out = { k: "un", op: e.op, e: mapExpr(e.e, map) };
            break;
        case "table":
            out = {
                k: "table",
                fields: e.fields.map((f) => f.kind === "keyed"
                    ? { kind: "keyed" as const, key: mapExpr(f.key, map), value: mapExpr(f.value, map) }
                    : { kind: "item" as const, value: mapExpr(f.value, map) }),
            };
            break;
        case "closure":
            // Captures keep their identity so later renames reach nested functions.
            out = { k: "closure", proto: e.proto, captures: e.captures.map((c) => (c.k === "var" ? c : mapExpr(c, map))), selfName: e.selfName };
            break;
        case "ifexp":
            out = { k: "ifexp", cond: mapExpr(e.cond, map), a: mapExpr(e.a, map), b: mapExpr(e.b, map) };
            break;
        default:
            out = e;
    }
    return map(out);
}

/** Registers an expression reads, in evaluation order. */
export function regsOf(e: Expr): { r: number; pin: boolean }[] {
    const out: { r: number; pin: boolean }[] = [];
    walkExpr(e, (n) => {
        if (n.k === "reg")
            out.push({ r: n.r, pin: n.pin === true });
    });
    return out;
}
