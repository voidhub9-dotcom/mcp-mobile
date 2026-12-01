/**
 * VoidHub lifter — orchestration: per-function lifting, naming, local
 * declarations and printing of the whole chunk as Luau source.
 */

import type { LuauChunk, LuauProto } from "../lbc.js";
import { walkExpr, type Expr, type Stmt } from "./ast.js";
import { buildBlocks, foldBlocks, type Naming } from "./fold.js";
import { liftProto } from "./lift.js";
import { isIdentifier, Printer } from "./print.js";
import { structureBlocks } from "./structure.js";
import { cleanupBody } from "./cleanup.js";

const MAX_DEPTH = 200;

export interface DecompiledFunction {
    params: string[];
    vararg: boolean;
    body: Stmt[];
    unstructured: number;
    blocks: number;
}

export interface LuauDecompileResult {
    source: string;
    /** Branches/jumps that could not be turned into structured code (marked in the output). */
    unstructured: number;
    blocks: number;
    functions: number;
}

function makeNaming(proto: LuauProto, upNames: string[], reserved: Set<string>, depth: number, upvaluesSeen: Set<string>): Naming {
    const safe = (name: string): string => (reserved.has(name) ? `${name}_${depth}` : name);
    const fallback = (r: number): string => safe(r < proto.numParams ? `a${r + 1}` : `v${r}`);
    const local = (r: number, pc: number): string | undefined => {
        for (const l of proto.locals) {
            if (l.register === r && l.startPc <= pc && pc < l.endPc && l.name && isIdentifier(l.name))
                return safe(l.name);
        }
        return undefined;
    };
    return {
        use: (r, pc) => local(r, pc) ?? fallback(r),
        def: (r, pc, next) => local(r, next) ?? local(r, pc) ?? fallback(r),
        named: (r, next) => local(r, next) !== undefined,
        upvalue: (i) => {
            const name = upNames[i] ?? (proto.upvalueNames[i] && isIdentifier(proto.upvalueNames[i]!) ? safe(proto.upvalueNames[i]!) : `upvalue${i}`);
            upvaluesSeen.add(name);
            return name;
        },
    };
}

export function decompileFunction(chunk: LuauChunk, protoIndex: number, upNames: string[], depth: number): DecompiledFunction {
    const proto = chunk.protos[protoIndex];
    if (!proto)
        throw new Error(`proto ${protoIndex} does not exist`);
    const reserved = new Set(upNames);
    const upvaluesSeen = new Set<string>(upNames);
    const naming = makeNaming(proto, upNames, reserved, depth, upvaluesSeen);
    const ops = liftProto(proto, chunk.protos);
    const blocks = buildBlocks(ops, proto.code.length);
    foldBlocks(blocks, naming);
    const { body, unstructured } = structureBlocks(blocks, proto.code.length);
    const params = Array.from({ length: proto.numParams }, (_, r) => naming.use(r, 0));
    const last = body[body.length - 1];
    if (last && last.k === "return" && last.values.length === 0)
        body.pop();
    cleanupBody(body);
    renameClosureVariables(chunk, body, new Set([...params, ...upvaluesSeen]));
    declareLocals(body, new Set([...params, ...upvaluesSeen]));
    return { params, vararg: proto.isVararg !== 0, body, unstructured, blocks: blocks.length };
}

// ---- local declarations ------------------------------------------------------------

interface PathStep {
    list: Stmt[];
    index: number;
}

interface Occurrence {
    path: PathStep[];
    /** Direct target of an assignment statement (the last path step). */
    def: boolean;
}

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

function ownExprs(s: Stmt): Expr[] {
    switch (s.k) {
        case "assign":
            return [...s.targets.filter((t) => t.k !== "var"), ...s.values];
        case "call":
            return [s.e];
        case "return":
            return s.values;
        case "if":
        case "while":
        case "repeat":
            return [s.cond];
        case "fornum":
            return s.step ? [s.start, s.limit, s.step] : [s.start, s.limit];
        case "forin":
            return s.exprs;
        default:
            return [];
    }
}

function collect(list: Stmt[], prefix: PathStep[], bound: Set<string>, into: Map<string, Occurrence[]>): void {
    list.forEach((s, index) => {
        const path = [...prefix, { list, index }];
        const add = (name: string, def: boolean): void => {
            if (bound.has(name))
                return;
            const arr = into.get(name) ?? [];
            arr.push({ path, def });
            into.set(name, arr);
        };
        const selfNames = new Set<string>();
        if (s.k === "assign") {
            for (const v of s.values) {
                if (v.k === "closure" && v.selfName)
                    selfNames.add(v.selfName);
            }
        }
        for (const e of ownExprs(s)) {
            walkExpr(e, (n) => {
                if (n.k === "var" && !(selfNames.has(n.name) && s.k === "assign"))
                    add(n.name, false);
            });
        }
        if (s.k === "assign") {
            for (const t of s.targets) {
                if (t.k === "var")
                    add(t.name, true);
            }
        }
        if (s.k === "repeat") {
            // `until` sees the body's locals, but keep it simple: treat it as an outer use.
            walkExpr(s.cond, () => undefined);
        }
        const innerBound = s.k === "fornum" ? new Set([...bound, s.v]) : s.k === "forin" ? new Set([...bound, ...s.vars]) : bound;
        for (const child of childLists(s))
            collect(child, path, innerBound, into);
    });
}

function declareLocals(body: Stmt[], outer: Set<string>): void {
    const occ = new Map<string, Occurrence[]>();
    collect(body, [], new Set(), occ);
    const inserts = new Map<Stmt[], Map<number, string[]>>();
    const localAt = new Map<Stmt, Set<string>>();
    const hoist = (list: Stmt[], index: number, name: string): void => {
        const perList = inserts.get(list) ?? new Map<number, string[]>();
        const names = perList.get(index) ?? [];
        names.push(name);
        perList.set(index, names);
        inserts.set(list, perList);
    };

    for (const [name, list] of occ) {
        if (outer.has(name))
            continue;
        // Deepest statement list every occurrence passes through.
        let level = 0;
        for (;;) {
            const index = list[0]!.path[level]!.index;
            if (!list.every((o) => o.path[level]!.index === index) || list.some((o) => o.path.length === level + 1))
                break;
            const nextList = list[0]!.path[level + 1]!.list;
            if (!list.every((o) => o.path[level + 1]!.list === nextList))
                break;
            level++;
        }
        const scope = list[0]!.path[level]!.list;
        const firstIndex = Math.min(...list.map((o) => o.path[level]!.index));
        const atFirst = list.filter((o) => o.path[level]!.index === firstIndex);
        const stmt = scope[firstIndex]!;
        const declaredByStmt = stmt.k === "assign" && atFirst.every((o) => o.def && o.path.length === level + 1);
        if (declaredByStmt) {
            const set = localAt.get(stmt) ?? new Set<string>();
            set.add(name);
            localAt.set(stmt, set);
        }
        else
            hoist(scope, firstIndex, name);
    }

    // An assignment becomes `local` only when it declares every one of its targets.
    for (const [stmt, names] of localAt) {
        if (stmt.k !== "assign")
            continue;
        const allVars = stmt.targets.every((t) => t.k === "var" && names.has(t.name));
        if (allVars) {
            stmt.local = true;
            continue;
        }
        // Mixed targets: declare these names just before it.
        const found = findStmt(body, stmt);
        if (found) {
            for (const n of names)
                hoist(found.list, found.index, n);
        }
    }

    for (const [list, perList] of inserts) {
        const indices = [...perList.keys()].sort((a, b) => b - a);
        for (const index of indices)
            list.splice(index, 0, { k: "local", names: perList.get(index)! });
    }
}

function findStmt(list: Stmt[], target: Stmt): { list: Stmt[]; index: number } | undefined {
    for (let i = 0; i < list.length; i++) {
        const s = list[i]!;
        if (s === target)
            return { list, index: i };
        for (const child of childLists(s)) {
            const found = findStmt(child, target);
            if (found)
                return found;
        }
    }
    return undefined;
}

// ---- readable names for local functions ----------------------------------------------

function forEachExpr(list: Stmt[], visit: (e: Expr) => void): void {
    for (const s of list) {
        if (s.k === "assign")
            s.targets.forEach((t) => walkExpr(t, visit));
        ownExprs(s).forEach((e) => walkExpr(e, visit));
        for (const child of childLists(s))
            forEachExpr(child, visit);
    }
}

function forEachStmt(list: Stmt[], visit: (s: Stmt) => void): void {
    for (const s of list) {
        visit(s);
        for (const child of childLists(s))
            forEachStmt(child, visit);
    }
}

/**
 * `v3 = function ... end` where the function's debug name is `onTouched` and v3
 * holds nothing else: call the variable `onTouched`.
 */
function renameClosureVariables(chunk: LuauChunk, body: Stmt[], outer: Set<string>): void {
    const defs = new Map<string, Expr[]>();
    const loopVars = new Set<string>();
    forEachStmt(body, (s) => {
        if (s.k === "assign") {
            s.targets.forEach((t, i) => {
                if (t.k === "var") {
                    const arr = defs.get(t.name) ?? [];
                    arr.push(s.targets.length === s.values.length ? s.values[i]! : { k: "raw", text: "?" });
                    defs.set(t.name, arr);
                }
            });
        }
        if (s.k === "fornum")
            loopVars.add(s.v);
        if (s.k === "forin")
            s.vars.forEach((v) => loopVars.add(v));
    });
    const taken = new Set<string>([...outer, ...defs.keys(), ...loopVars, ...chunk.strings]);
    for (const [name, values] of defs) {
        if (!/^v\d+(_\d+)?$/.test(name) || values.length !== 1 || loopVars.has(name))
            continue;
        const v = values[0]!;
        if (v.k !== "closure")
            continue;
        const debugName = chunk.protos[v.proto]?.debugName;
        if (!debugName || !isIdentifier(debugName) || taken.has(debugName))
            continue;
        taken.add(debugName);
        forEachExpr(body, (e) => {
            if (e.k === "var" && e.name === name)
                (e as { name: string }).name = debugName;
            if (e.k === "closure" && e.selfName === name)
                e.selfName = debugName;
        });
    }
}

// ---- whole chunk ---------------------------------------------------------------------

export function decompileChunkToLuau(chunk: LuauChunk): LuauDecompileResult {
    let unstructured = 0;
    let blockCount = 0;
    let functions = 0;
    const printer: Printer = new Printer((closure, depth, name) => {
        const pad = "    ".repeat(depth);
        const upNames = closure.captures.map((c, i) => (c.k === "var" ? c.name : `upvalue${i}`));
        const header = (params: string[], vararg: boolean): string =>
            `function${name ? ` ${name}` : ""}(${[...params, ...(vararg ? ["..."] : [])].join(", ")})`;
        if (depth > MAX_DEPTH)
            return `${header([], true)} --[[ nested too deep ]] end`;
        try {
            const fn = decompileFunction(chunk, closure.proto, upNames, depth + 1);
            functions++;
            unstructured += fn.unstructured;
            blockCount += fn.blocks;
            const lines = printer.block(fn.body, depth + 1);
            return lines.length ? `${header(fn.params, fn.vararg)}\n${lines.join("\n")}\n${pad}end` : `${header(fn.params, fn.vararg)} end`;
        }
        catch (error) {
            return `${header([], true)} --[[ VoidHub: could not decompile function ${closure.proto}: ${error instanceof Error ? error.message : String(error)} ]] end`;
        }
    });
    const main = decompileFunction(chunk, chunk.mainIndex, [], 0);
    functions++;
    unstructured += main.unstructured;
    blockCount += main.blocks;
    const source = printer.block(main.body, 0).join("\n");
    return { source, unstructured, blocks: blockCount, functions };
}
