/**
 * VoidHub lifter — stage A: bytecode instructions to register-level operations.
 *
 * Each operation keeps its operands as expression trees whose leaves are
 * unresolved register reads ({k:"reg"}). The folder later replaces those with
 * either the expression that produced the value or a named variable.
 */

import { decodeInstructions, type DecodedInstruction } from "../opcodes.js";
import type { LuauConstant, LuauProto } from "../lbc.js";
import type { BinOp, Expr, TableField } from "./ast.js";

export type Op =
    | { t: "def"; pc: number; dsts: number[]; expr: Expr; parts?: Expr[]; flush?: Expr[]; multret?: boolean; multi?: boolean; selfCapture?: boolean }
    | { t: "store"; pc: number; target: Expr; value: Expr }
    | { t: "setlist"; pc: number; table: number; start: number; values: Expr[] }
    | { t: "call"; pc: number; expr: Expr }
    | { t: "return"; pc: number; values: Expr[] }
    | { t: "jump"; pc: number; target: number }
    | { t: "cjump"; pc: number; cond: Expr; target: number }
    | { t: "fornprep"; pc: number; base: number; exit: number }
    | { t: "fornloop"; pc: number; base: number; target: number }
    | { t: "forgprep"; pc: number; base: number; loop: number }
    | { t: "forgloop"; pc: number; base: number; count: number; target: number }
    | { t: "nop"; pc: number }
    | { t: "unknown"; pc: number; text: string };

export interface LiftedOp {
    op: Op;
    /** Word index of the instruction that follows this one. */
    next: number;
}

/** Marker placed in a closure's capture list for a self-reference (local function recursion). */
export const SELF_CAPTURE: Expr = { k: "raw", text: "\u0000self" };

const reg = (r: number): Expr => ({ k: "reg", r });

export function constantExpr(proto: LuauProto, index: number): Expr {
    return constantToExpr(proto, proto.constants[index]);
}

function constantToExpr(proto: LuauProto, c: LuauConstant | undefined): Expr {
    if (!c)
        return { k: "raw", text: "nil --[[missing constant]]" };
    switch (c.type) {
        case "nil":
            return { k: "nil" };
        case "boolean":
            return { k: "bool", v: c.value };
        case "number":
            return { k: "num", v: c.value };
        case "integer":
            return { k: "num", v: Number(c.value) };
        case "string":
            return { k: "str", v: c.value };
        case "vector":
            return { k: "vector", x: c.x, y: c.y, z: c.z };
        case "import":
            return importExpr(proto, c.id);
        case "table":
            return { k: "table", fields: [] };
        case "tableWithConstants": {
            // Constant-packed table: keys with a constant value are filled in here,
            // the others are set by the SETTABLEKS that follow.
            const fields: TableField[] = [];
            c.keys.forEach((keyIndex, i) => {
                const valueIndex = c.constants[i];
                if (valueIndex === null || valueIndex === undefined || valueIndex < 0)
                    return;
                fields.push({ kind: "keyed", key: constantToExpr(proto, proto.constants[keyIndex]), value: constantToExpr(proto, proto.constants[valueIndex]) });
            });
            return { k: "table", fields };
        }
        default:
            return { k: "raw", text: `nil --[[constant ${c.type}]]` };
    }
}

function constantString(proto: LuauProto, index: number): string | undefined {
    const c = proto.constants[index];
    return c && c.type === "string" ? c.value : undefined;
}

/** GETIMPORT path: up to three 10-bit constant indices, count in the top two bits. */
export function importExpr(proto: LuauProto, id: number): Expr {
    const count = id >>> 30;
    const ids = [(id >>> 20) & 1023, (id >>> 10) & 1023, id & 1023].slice(0, count);
    const names = ids.map((i) => constantString(proto, i));
    if (names.length === 0 || names.some((n) => n === undefined))
        return { k: "raw", text: `nil --[[bad import 0x${id.toString(16)}]]` };
    let e: Expr = { k: "global", name: names[0]!, imp: true };
    for (const n of names.slice(1))
        e = { k: "index", obj: e, key: { k: "str", v: n! }, imp: true };
    return e;
}

const ARITH: Record<string, BinOp> = {
    ADD: "+", SUB: "-", MUL: "*", DIV: "/", MOD: "%", POW: "^", IDIV: "//",
};
const ARITHK: Record<string, BinOp> = {
    ADDK: "+", SUBK: "-", MULK: "*", DIVK: "/", MODK: "%", POWK: "^", IDIVK: "//",
};

function jumpTarget(ins: DecodedInstruction, offset: number): number {
    return ins.index + 1 + offset;
}

function regRange(from: number, count: number): Expr[] {
    return Array.from({ length: Math.max(0, count) }, (_, i) => reg(from + i));
}

/** Lift every instruction of a proto. */
export function liftProto(proto: LuauProto, protoTable: readonly LuauProto[]): LiftedOp[] {
    const list = decodeInstructions(proto.code);
    const out: LiftedOp[] = [];
    // Base register of the most recent "values up to top" producer (CALL C=0 / GETVARARGS B=0).
    let top: number | undefined;

    const takeTop = (from: number): Expr[] => {
        if (top === undefined || top < from)
            return [{ k: "raw", text: "--[[values up to stack top]]" }];
        const values = regRange(from, top - from + 1);
        top = undefined;
        return values;
    };

    for (let i = 0; i < list.length; i++) {
        const ins = list[i]!;
        const pc = ins.index;
        const next = pc + (ins.aux !== undefined ? 2 : 1);
        const { a, b, c, d } = ins;
        const aux = ins.aux ?? 0;
        const push = (op: Op, nextPc = next): void => {
            out.push({ op, next: nextPc });
        };
        const def = (dst: number, expr: Expr): void => push({ t: "def", pc, dsts: [dst], expr });

        switch (ins.opName) {
            case "NOP":
            case "BREAK":
            case "COVERAGE":
            case "CLOSEUPVALS":
            case "PREPVARARGS":
            case "NATIVECALL":
            case "FASTCALL":
            case "FASTCALL1":
            case "FASTCALL2":
            case "FASTCALL2K":
            case "FASTCALL3":
            case "FASTPCALL":
            case "CAPTURE":
                push({ t: "nop", pc });
                break;
            case "LOADNIL":
                def(a, { k: "nil" });
                break;
            case "LOADB":
                def(a, { k: "bool", v: b !== 0 });
                if (c !== 0)
                    out.push({ op: { t: "jump", pc, target: next + c }, next });
                break;
            case "LOADN":
                def(a, { k: "num", v: d });
                break;
            case "LOADK":
                def(a, constantExpr(proto, d & 0xffff));
                break;
            case "LOADKX":
                def(a, constantExpr(proto, aux));
                break;
            case "MOVE":
                def(a, reg(b));
                break;
            case "GETGLOBAL": {
                const name = constantString(proto, aux);
                def(a, name !== undefined ? { k: "global", name } : { k: "raw", text: "nil --[[bad global]]" });
                break;
            }
            case "SETGLOBAL": {
                const name = constantString(proto, aux);
                push({ t: "store", pc, target: name !== undefined ? { k: "global", name } : { k: "raw", text: "_" }, value: reg(a) });
                break;
            }
            case "GETUPVAL":
                def(a, { k: "raw", text: `\u0000upval${b}` });
                break;
            case "SETUPVAL":
                push({ t: "store", pc, target: { k: "raw", text: `\u0000upval${b}` }, value: reg(a) });
                break;
            case "GETIMPORT":
                def(a, ins.aux !== undefined ? importExpr(proto, aux) : constantExpr(proto, d & 0xffff));
                break;
            case "GETTABLE":
                def(a, { k: "index", obj: reg(b), key: reg(c) });
                break;
            case "SETTABLE":
                push({ t: "store", pc, target: { k: "index", obj: reg(b), key: reg(c) }, value: reg(a) });
                break;
            case "GETTABLEKS":
            case "GETUDATAKS":
                def(a, { k: "index", obj: reg(b), key: constantExpr(proto, ins.opName === "GETUDATAKS" ? aux & 0xffff : aux) });
                break;
            case "SETTABLEKS":
            case "SETUDATAKS":
                push({ t: "store", pc, target: { k: "index", obj: reg(b), key: constantExpr(proto, ins.opName === "SETUDATAKS" ? aux & 0xffff : aux) }, value: reg(a) });
                break;
            case "GETTABLEN":
                def(a, { k: "index", obj: reg(b), key: { k: "num", v: c + 1 } });
                break;
            case "SETTABLEN":
                push({ t: "store", pc, target: { k: "index", obj: reg(b), key: { k: "num", v: c + 1 } }, value: reg(a) });
                break;
            case "NEWCLOSURE":
            case "DUPCLOSURE": {
                let childIndex: number | undefined;
                if (ins.opName === "NEWCLOSURE")
                    childIndex = proto.children[d & 0xffff];
                else {
                    const k = proto.constants[d & 0xffff];
                    childIndex = k && k.type === "closure" ? k.protoIndex : undefined;
                }
                const child = childIndex !== undefined ? protoTable[childIndex] : undefined;
                if (childIndex === undefined || !child) {
                    def(a, { k: "raw", text: "nil --[[missing function]]" });
                    break;
                }
                const captures: Expr[] = [];
                let selfCapture = false;
                let j = i + 1;
                while (j < list.length && list[j]!.opName === "CAPTURE" && captures.length < child.numUpvalues) {
                    const cap = list[j]!;
                    if (cap.a === 2)
                        captures.push({ k: "raw", text: `\u0000upval${cap.b}` });
                    else if (cap.b === a && ins.opName === "NEWCLOSURE") {
                        // `local function f` captures its own (not yet assigned) register.
                        captures.push(SELF_CAPTURE);
                        selfCapture = true;
                    }
                    else
                        captures.push({ k: "reg", r: cap.b, pin: true });
                    j++;
                }
                push({ t: "def", pc, dsts: [a], expr: { k: "closure", proto: childIndex, captures }, selfCapture });
                break;
            }
            case "NAMECALL":
            case "NAMECALLUDATA": {
                const name = constantString(proto, ins.opName === "NAMECALLUDATA" ? aux & 0xffff : aux) ?? "?";
                const prep: Expr = { k: "nameprep", obj: reg(b), name };
                push({
                    t: "def",
                    pc,
                    dsts: [a, a + 1],
                    expr: prep,
                    parts: [prep, { k: "marker", kind: "self" }],
                    flush: [{ k: "index", obj: reg(b), key: { k: "str", v: name } }, reg(b)],
                    multi: true,
                });
                break;
            }
            case "CALL":
            case "CALLFB": {
                const args = b === 0 ? takeTop(a + 1) : regRange(a + 1, b - 1);
                const call: Expr = { k: "call", fn: reg(a), args };
                if (c === 1)
                    push({ t: "call", pc, expr: call });
                else if (c === 2)
                    def(a, call);
                else if (c === 0) {
                    push({ t: "def", pc, dsts: [a], expr: call, multret: true });
                    top = a;
                }
                else {
                    const dsts = Array.from({ length: c - 1 }, (_, n) => a + n);
                    push({
                        t: "def",
                        pc,
                        dsts,
                        expr: call,
                        parts: [call, ...dsts.slice(1).map((): Expr => ({ k: "marker", kind: "tail" }))],
                        flush: [call],
                        multi: true,
                    });
                }
                break;
            }
            case "RETURN":
                push({ t: "return", pc, values: b === 0 ? takeTop(a) : regRange(a, b - 1) });
                break;
            case "JUMP":
            case "JUMPBACK":
                push({ t: "jump", pc, target: jumpTarget(ins, d) });
                break;
            case "JUMPX":
                push({ t: "jump", pc, target: jumpTarget(ins, ins.e) });
                break;
            case "JUMPIF":
                push({ t: "cjump", pc, cond: reg(a), target: jumpTarget(ins, d) });
                break;
            case "JUMPIFNOT":
                push({ t: "cjump", pc, cond: { k: "un", op: "not", e: reg(a) }, target: jumpTarget(ins, d) });
                break;
            case "JUMPIFEQ":
            case "JUMPIFLE":
            case "JUMPIFLT":
            case "JUMPIFNOTEQ":
            case "JUMPIFNOTLE":
            case "JUMPIFNOTLT": {
                const op: BinOp = ins.opName.endsWith("EQ") ? "==" : ins.opName.endsWith("LE") ? "<=" : "<";
                let cond: Expr = { k: "bin", op, l: reg(a), r: reg(aux & 0xff) };
                if (ins.opName.startsWith("JUMPIFNOT"))
                    cond = op === "==" ? { k: "bin", op: "~=", l: reg(a), r: reg(aux & 0xff) } : { k: "un", op: "not", e: cond };
                push({ t: "cjump", pc, cond, target: jumpTarget(ins, d) });
                break;
            }
            case "JUMPXEQKNIL":
            case "JUMPXEQKB":
            case "JUMPXEQKN":
            case "JUMPXEQKS": {
                const notFlag = (aux >>> 31) !== 0;
                const value: Expr = ins.opName === "JUMPXEQKNIL"
                    ? { k: "nil" }
                    : ins.opName === "JUMPXEQKB"
                        ? { k: "bool", v: (aux & 1) !== 0 }
                        : constantExpr(proto, aux & 0xffffff);
                push({ t: "cjump", pc, cond: { k: "bin", op: notFlag ? "~=" : "==", l: reg(a), r: value }, target: jumpTarget(ins, d) });
                break;
            }
            case "ADD": case "SUB": case "MUL": case "DIV": case "MOD": case "POW": case "IDIV":
                def(a, { k: "bin", op: ARITH[ins.opName]!, l: reg(b), r: reg(c) });
                break;
            case "ADDK": case "SUBK": case "MULK": case "DIVK": case "MODK": case "POWK": case "IDIVK":
                def(a, { k: "bin", op: ARITHK[ins.opName]!, l: reg(b), r: constantExpr(proto, c) });
                break;
            case "SUBRK":
                def(a, { k: "bin", op: "-", l: constantExpr(proto, b), r: reg(c) });
                break;
            case "DIVRK":
                def(a, { k: "bin", op: "/", l: constantExpr(proto, b), r: reg(c) });
                break;
            case "AND":
                def(a, { k: "bin", op: "and", l: reg(b), r: reg(c) });
                break;
            case "OR":
                def(a, { k: "bin", op: "or", l: reg(b), r: reg(c) });
                break;
            case "ANDK":
                def(a, { k: "bin", op: "and", l: reg(b), r: constantExpr(proto, c) });
                break;
            case "ORK":
                def(a, { k: "bin", op: "or", l: reg(b), r: constantExpr(proto, c) });
                break;
            case "CONCAT": {
                const parts = regRange(b, c - b + 1);
                let e: Expr = parts[parts.length - 1] ?? { k: "str", v: "" };
                for (let n = parts.length - 2; n >= 0; n--)
                    e = { k: "bin", op: "..", l: parts[n]!, r: e };
                def(a, e);
                break;
            }
            case "NOT":
                def(a, { k: "un", op: "not", e: reg(b) });
                break;
            case "MINUS":
                def(a, { k: "un", op: "-", e: reg(b) });
                break;
            case "LENGTH":
                def(a, { k: "un", op: "#", e: reg(b) });
                break;
            case "NEWTABLE":
                def(a, { k: "table", fields: [] });
                break;
            case "DUPTABLE": {
                const template = constantExpr(proto, d & 0xffff);
                def(a, template.k === "table" ? template : { k: "table", fields: [] });
                break;
            }
            case "SETLIST": {
                const values = c === 0 ? takeTop(b) : regRange(b, c - 1);
                push({ t: "setlist", pc, table: a, start: aux, values });
                break;
            }
            case "FORNPREP":
                push({ t: "fornprep", pc, base: a, exit: jumpTarget(ins, d) });
                break;
            case "FORNLOOP":
                push({ t: "fornloop", pc, base: a, target: jumpTarget(ins, d) });
                break;
            case "FORGPREP":
            case "FORGPREP_NEXT":
            case "FORGPREP_INEXT":
                push({ t: "forgprep", pc, base: a, loop: jumpTarget(ins, d) });
                break;
            case "FORGLOOP":
                push({ t: "forgloop", pc, base: a, count: (aux & 0xff) || 1, target: jumpTarget(ins, d) });
                break;
            case "GETVARARGS":
                if (b === 0) {
                    push({ t: "def", pc, dsts: [a], expr: { k: "varargs" }, multret: true });
                    top = a;
                }
                else if (b === 2)
                    def(a, { k: "varargs" });
                else if (b > 2) {
                    const dsts = Array.from({ length: b - 1 }, (_, n) => a + n);
                    push({
                        t: "def",
                        pc,
                        dsts,
                        expr: { k: "varargs" },
                        parts: [{ k: "varargs" }, ...dsts.slice(1).map((): Expr => ({ k: "marker", kind: "tail" }))],
                        flush: [{ k: "varargs" }],
                        multi: true,
                    });
                }
                else
                    push({ t: "nop", pc });
                break;
            default:
                push({ t: "unknown", pc, text: `${ins.opName} A=${a} B=${b} C=${c}${ins.aux !== undefined ? ` AUX=${aux}` : ""}` });
        }
    }
    return out;
}
