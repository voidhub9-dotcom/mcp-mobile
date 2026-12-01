/**
 * VoidHub lifter — readability passes on structured code.
 *
 * Every rewrite here is meaning-preserving:
 *   v = X; if v then v = Y end        ->  v = X and Y
 *   v = X; if not v then v = Y end    ->  v = X or Y
 *   if c then v = A else v = B end    ->  v = if c then A else B
 *   v = E; <next statement uses v once and nothing else does>  ->  E inlined
 *   v = <no side effects>; v = F      ->  the first store is dropped
 */

import { mapExpr, purity, walkExpr, type Expr, type Stmt } from "./ast.js";

const AUTO_NAME = /^v\d+(_\d+)?$/;

function childLists(s: Stmt): Stmt[][] {
    switch (s.k) {
        case "if":
            return s.else ? [s.then, s.else] : [s.then];
        case "while":
        case "repeat":
        case "fornum":
        case "forin":
            return [s.body];
        default:
            return [];
    }
}

/** Expressions a statement evaluates exactly once, before anything else it does. */
function onceExprs(s: Stmt): Expr[] | undefined {
    switch (s.k) {
        case "assign":
            return [...s.targets.filter((t) => t.k !== "var"), ...s.values];
        case "call":
            return [s.e];
        case "return":
            return s.values;
        case "if":
            return [s.cond];
        case "fornum":
            return s.step ? [s.start, s.limit, s.step] : [s.start, s.limit];
        case "forin":
            return s.exprs;
        default:
            return undefined;
    }
}

function allExprs(s: Stmt): Expr[] {
    switch (s.k) {
        case "assign":
            return [...s.targets, ...s.values];
        case "while":
        case "repeat":
            return [s.cond];
        default:
            return onceExprs(s) ?? [];
    }
}

function singleVarAssign(s: Stmt | undefined): { name: string; value: Expr } | undefined {
    if (!s || s.k !== "assign" || s.local || s.targets.length !== 1 || s.values.length !== 1)
        return undefined;
    const t = s.targets[0]!;
    return t.k === "var" ? { name: t.name, value: s.values[0]! } : undefined;
}

function reads(e: Expr, name: string): boolean {
    let found = false;
    walkExpr(e, (n) => {
        if (n.k === "var" && n.name === name)
            found = true;
    });
    return found;
}

/** v = X; if v then v = Y end  /  if not v then v = Y end */
function mergeAndOr(list: Stmt[]): boolean {
    let changed = false;
    for (let i = 0; i + 1 < list.length; i++) {
        const first = singleVarAssign(list[i]);
        const next = list[i + 1]!;
        if (!first || next.k !== "if" || next.else || next.then.length !== 1)
            continue;
        const inner = singleVarAssign(next.then[0]);
        if (!inner || inner.name !== first.name)
            continue;
        const c = next.cond;
        let op: "and" | "or" | undefined;
        if (c.k === "var" && c.name === first.name)
            op = "and";
        else if (c.k === "un" && c.op === "not" && c.e.k === "var" && c.e.name === first.name)
            op = "or";
        if (!op)
            continue;
        list.splice(i, 2, { k: "assign", targets: [{ k: "var", name: first.name }], values: [{ k: "bin", op, l: first.value, r: inner.value }] });
        changed = true;
        i--;
    }
    return changed;
}

/** if c then v = A else v = B end */
function mergeIfExpressions(list: Stmt[]): boolean {
    let changed = false;
    list.forEach((s, i) => {
        if (s.k !== "if" || !s.else || s.then.length !== 1 || s.else.length !== 1)
            return;
        const a = singleVarAssign(s.then[0]);
        const b = singleVarAssign(s.else[0]);
        if (!a || !b || a.name !== b.name)
            return;
        list[i] = { k: "assign", targets: [{ k: "var", name: a.name }], values: [{ k: "ifexp", cond: s.cond, a: a.value, b: b.value }] };
        changed = true;
    });
    return changed;
}

function countVars(body: Stmt[]): { defs: Map<string, number>; uses: Map<string, number>; captured: Set<string> } {
    const defs = new Map<string, number>();
    const uses = new Map<string, number>();
    const captured = new Set<string>();
    const visitList = (list: Stmt[]): void => {
        for (const s of list) {
            if (s.k === "assign") {
                for (const t of s.targets) {
                    if (t.k === "var")
                        defs.set(t.name, (defs.get(t.name) ?? 0) + 1);
                }
            }
            if (s.k === "fornum")
                defs.set(s.v, (defs.get(s.v) ?? 0) + 1);
            if (s.k === "forin")
                s.vars.forEach((v) => defs.set(v, (defs.get(v) ?? 0) + 1));
            const exprs = s.k === "assign" ? [...s.targets.filter((t) => t.k !== "var"), ...s.values] : allExprs(s);
            for (const e of exprs) {
                walkExpr(e, (n) => {
                    if (n.k === "var")
                        uses.set(n.name, (uses.get(n.name) ?? 0) + 1);
                    if (n.k === "closure") {
                        for (const c of n.captures) {
                            if (c.k === "var")
                                captured.add(c.name);
                        }
                        if (n.selfName)
                            captured.add(n.selfName);
                    }
                });
            }
            for (const child of childLists(s))
                visitList(child);
        }
    };
    visitList(body);
    return { defs, uses, captured };
}

/** Inline `v = E` into the very next statement when that is v's only use. */
function inlineTemporaries(body: Stmt[]): boolean {
    const { defs, uses, captured } = countVars(body);
    let changed = false;
    const visit = (list: Stmt[]): void => {
        for (let i = 0; i + 1 < list.length; i++) {
            const def = singleVarAssign(list[i]);
            if (!def || !AUTO_NAME.test(def.name) || defs.get(def.name) !== 1 || uses.get(def.name) !== 1 || captured.has(def.name))
                continue;
            if (def.value.k === "varargs" || reads(def.value, def.name))
                continue;
            const next = list[i + 1]!;
            const once = onceExprs(next);
            if (!once || !once.some((e) => reads(e, def.name)))
                continue;
            // Moving E later must not reorder it against other side effects.
            if (purity(def.value) >= 2) {
                const others = once.map((e) => mapExpr(e, (n) => (n.k === "var" && n.name === def.name ? { k: "nil" } : n)));
                if (others.some((e) => purity(e) >= 2))
                    continue;
            }
            const replace = (e: Expr): Expr => mapExpr(e, (n) => (n.k === "var" && n.name === def.name ? def.value : n));
            switch (next.k) {
                case "assign":
                    next.targets = next.targets.map((t) => (t.k === "var" ? t : replace(t)));
                    next.values = next.values.map(replace);
                    break;
                case "call":
                    next.e = replace(next.e);
                    break;
                case "return":
                    next.values = next.values.map(replace);
                    break;
                case "if":
                    next.cond = replace(next.cond);
                    break;
                case "fornum":
                    next.start = replace(next.start);
                    next.limit = replace(next.limit);
                    if (next.step)
                        next.step = replace(next.step);
                    break;
                case "forin":
                    next.exprs = next.exprs.map(replace);
                    break;
                default:
                    continue;
            }
            list.splice(i, 1);
            changed = true;
            i--;
        }
        for (const s of list) {
            for (const child of childLists(s))
                visit(child);
        }
    };
    visit(body);
    return changed;
}

/** v = <pure>; v = F (F does not read v)  ->  drop the first store. */
function dropOverwrittenStores(list: Stmt[]): boolean {
    let changed = false;
    for (let i = 0; i + 1 < list.length; i++) {
        const a = singleVarAssign(list[i]);
        const b = singleVarAssign(list[i + 1]);
        if (a && b && a.name === b.name && purity(a.value) <= 1 && !reads(b.value, a.name)) {
            list.splice(i, 1);
            changed = true;
            i--;
        }
    }
    return changed;
}

function isBreakIf(s: Stmt | undefined): s is Extract<Stmt, { k: "if" }> {
    return !!s && s.k === "if" && !s.else && s.then.length === 1 && s.then[0]!.k === "break";
}

/** Any `continue` that belongs to this loop (not to a nested one). */
function hasOwnContinue(list: Stmt[]): boolean {
    return list.some((s) => {
        if (s.k === "continue")
            return true;
        if (s.k === "if")
            return hasOwnContinue(s.then) || hasOwnContinue(s.else ?? []);
        return false;
    });
}

/**
 * if X then break end; if Y then break end  ->  if X or Y then break end
 * while true do ...; if C then break end end  ->  repeat ... until C
 */
function loopExits(list: Stmt[]): boolean {
    let changed = false;
    for (let i = 0; i + 1 < list.length; i++) {
        const a = list[i];
        const b = list[i + 1];
        if (isBreakIf(a) && isBreakIf(b)) {
            list.splice(i, 2, { k: "if", cond: { k: "bin", op: "or", l: a.cond, r: b.cond }, then: [{ k: "break" }] });
            changed = true;
            i--;
        }
    }
    list.forEach((s, i) => {
        if (s.k !== "while" || s.cond.k !== "bool" || !s.cond.v)
            return;
        const last = s.body[s.body.length - 1];
        if (!isBreakIf(last) || s.body.length < 2 || hasOwnContinue(s.body))
            return;
        list[i] = { k: "repeat", body: s.body.slice(0, -1), cond: last.cond };
        changed = true;
    });
    return changed;
}

/** `if x then end` with a side-effect-free test. */
function dropEmptyIfs(list: Stmt[]): boolean {
    let changed = false;
    for (let i = 0; i < list.length; i++) {
        const s = list[i]!;
        if (s.k === "if" && s.then.length === 0 && (!s.else || s.else.length === 0) && purity(s.cond) <= 1) {
            list.splice(i, 1);
            changed = true;
            i--;
        }
    }
    return changed;
}

function eachList(list: Stmt[], fn: (l: Stmt[]) => boolean): boolean {
    let changed = false;
    for (const s of list) {
        for (const child of childLists(s))
            changed = eachList(child, fn) || changed;
    }
    return fn(list) || changed;
}

export function cleanupBody(body: Stmt[]): void {
    for (let round = 0; round < 8; round++) {
        let changed = false;
        changed = eachList(body, dropOverwrittenStores) || changed;
        changed = eachList(body, dropEmptyIfs) || changed;
        changed = eachList(body, mergeAndOr) || changed;
        changed = eachList(body, mergeIfExpressions) || changed;
        changed = eachList(body, loopExits) || changed;
        changed = inlineTemporaries(body) || changed;
        if (!changed)
            break;
    }
}
