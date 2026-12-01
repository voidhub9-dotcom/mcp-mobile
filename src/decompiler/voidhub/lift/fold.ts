/**
 * VoidHub lifter — stage B: basic blocks, register liveness and expression folding.
 *
 * Temporaries that are written once and read once inside a block are folded
 * into the instruction that reads them, so `r1 = print; r2 = "hi"; r1(r2)`
 * becomes `print("hi")`. Folding never moves code with side effects past
 * other code with side effects, and never folds a value that is still needed
 * later (checked with liveness).
 */

import { mapExpr, purity, regsOf, walkExpr, type Expr, type Stmt } from "./ast.js";
import { SELF_CAPTURE, type LiftedOp, type Op } from "./lift.js";

export type Terminator =
    | { t: "none" }
    | { t: "return" }
    | { t: "jump"; target: number }
    | { t: "cjump"; cond: Expr; target: number }
    | { t: "fornprep"; v: string; start: Expr; limit: Expr; step: Expr; exit: number }
    | { t: "fornloop"; target: number }
    | { t: "forgprep"; vars: string[]; exprs: Expr[]; loop: number }
    | { t: "forgloop"; target: number; exit: number };

export interface Block {
    id: number;
    start: number;
    /** Word index just past the block. */
    end: number;
    ops: LiftedOp[];
    succ: number[];
    stmts: Stmt[];
    term: Terminator;
}

export interface Naming {
    /** Name of register `r` when read at `pc`. */
    use(r: number, pc: number): string;
    /** Name of register `r` when written by the instruction at `pc` (whose successor is `next`). */
    def(r: number, pc: number, next: number): string;
    /** True when a debug-info local owns the register after this write; such values are never folded. */
    named(r: number, next: number): boolean;
    upvalue(index: number): string;
}

interface Pending {
    dsts: number[];
    parts: Expr[];
    flush: Expr[];
    purity: number;
    multret: boolean;
    multi: boolean;
    reads: Set<number>;
    pc: number;
    next: number;
}

function opSuccessors(op: Op, next: number): number[] {
    switch (op.t) {
        case "jump":
            return [op.target];
        case "cjump":
            return [next, op.target];
        case "return":
            return [];
        case "fornprep":
            return [next, op.exit];
        case "fornloop":
            return [op.target, next];
        case "forgprep":
            return [op.loop];
        case "forgloop":
            return [op.target, next];
        default:
            return [next];
    }
}

function isTerminator(op: Op): boolean {
    return op.t === "jump" || op.t === "cjump" || op.t === "return" || op.t === "fornprep"
        || op.t === "fornloop" || op.t === "forgprep" || op.t === "forgloop";
}

function exprsOf(op: Op): Expr[] {
    switch (op.t) {
        case "def":
            return [op.expr];
        case "store":
            return [op.target, op.value];
        case "call":
            return [op.expr];
        case "return":
            return op.values;
        case "cjump":
            return [op.cond];
        case "setlist":
            return [{ k: "reg", r: op.table }, ...op.values];
        default:
            return [];
    }
}

/** Registers read and written, as liveness sees them. */
function useDef(op: Op, loopVarCount: (pc: number) => number): { uses: number[]; defs: number[] } {
    switch (op.t) {
        case "fornprep":
            return { uses: [op.base, op.base + 1, op.base + 2], defs: [op.base + 2] };
        case "fornloop":
            // The loop's own limit/step/index registers are mechanics: treat the loop
            // as only (re)defining the user-visible index.
            return { uses: [], defs: [op.base + 2] };
        case "forgprep":
            return { uses: [op.base, op.base + 1, op.base + 2], defs: range(op.base + 3, loopVarCount(op.loop)) };
        case "forgloop":
            return { uses: [], defs: range(op.base + 3, op.count) };
        case "def":
            return { uses: exprsOf(op).flatMap((e) => regsOf(e).map((x) => x.r)), defs: op.dsts };
        default:
            return { uses: exprsOf(op).flatMap((e) => regsOf(e).map((x) => x.r)), defs: [] };
    }
}

function range(from: number, count: number): number[] {
    return Array.from({ length: Math.max(0, count) }, (_, i) => from + i);
}

export function buildBlocks(ops: LiftedOp[], codeLength: number): Block[] {
    const leaders = new Set<number>();
    if (ops.length)
        leaders.add(ops[0]!.op.pc);
    for (const { op, next } of ops) {
        if (!isTerminator(op))
            continue;
        for (const s of opSuccessors(op, next)) {
            if (s >= 0 && s < codeLength)
                leaders.add(s);
        }
        if (next < codeLength)
            leaders.add(next);
    }
    const blocks: Block[] = [];
    let current: Block | undefined;
    for (const item of ops) {
        // Several ops can share one pc (LOADB+jump, SETLIST); only the first may lead.
        const prev = current?.ops.at(-1);
        const startsHere = leaders.has(item.op.pc) && (!prev || prev.op.pc !== item.op.pc);
        if (!current || startsHere || (prev && isTerminator(prev.op))) {
            current = { id: blocks.length, start: item.op.pc, end: item.next, ops: [], succ: [], stmts: [], term: { t: "none" } };
            blocks.push(current);
        }
        current.ops.push(item);
        current.end = Math.max(current.end, item.next);
    }
    const byStart = new Map(blocks.map((b) => [b.start, b]));
    for (const b of blocks) {
        const last = b.ops.at(-1)!;
        const targets = isTerminator(last.op) ? opSuccessors(last.op, last.next) : [last.next];
        b.succ = targets.map((t) => byStart.get(t)?.id).filter((id): id is number => id !== undefined);
    }
    return blocks;
}

/** Per-block live-out register sets. */
function liveness(blocks: Block[], loopVarCount: (pc: number) => number): Set<number>[] {
    const gen: Set<number>[] = [];
    const kill: Set<number>[] = [];
    for (const b of blocks) {
        const g = new Set<number>();
        const k = new Set<number>();
        for (const { op } of b.ops) {
            const { uses, defs } = useDef(op, loopVarCount);
            for (const u of uses) {
                if (!k.has(u))
                    g.add(u);
            }
            for (const d of defs)
                k.add(d);
        }
        gen.push(g);
        kill.push(k);
    }
    const liveIn: Set<number>[] = blocks.map(() => new Set());
    const liveOut: Set<number>[] = blocks.map(() => new Set());
    let changed = true;
    let guard = 0;
    while (changed && guard++ < 10_000) {
        changed = false;
        for (let i = blocks.length - 1; i >= 0; i--) {
            const out = new Set<number>();
            for (const s of blocks[i]!.succ) {
                for (const r of liveIn[s]!)
                    out.add(r);
            }
            const inn = new Set(gen[i]);
            for (const r of out) {
                if (!kill[i]!.has(r))
                    inn.add(r);
            }
            if (inn.size !== liveIn[i]!.size || out.size !== liveOut[i]!.size) {
                changed = true;
                liveIn[i] = inn;
                liveOut[i] = out;
            }
            else {
                for (const r of inn) {
                    if (!liveIn[i]!.has(r)) {
                        changed = true;
                        liveIn[i] = inn;
                        break;
                    }
                }
                liveOut[i] = out;
            }
        }
    }
    return liveOut;
}

/** Run liveness and folding; fills `stmts` and `term` on every block. */
export function foldBlocks(blocks: Block[], naming: Naming): void {
    const forgloopCount = new Map<number, number>();
    for (const b of blocks) {
        for (const { op } of b.ops) {
            if (op.t === "forgloop")
                forgloopCount.set(op.pc, op.count);
        }
    }
    const loopVarCount = (pc: number): number => forgloopCount.get(pc) ?? 2;
    const liveOut = liveness(blocks, loopVarCount);
    for (const b of blocks)
        foldBlock(b, liveOut[b.id]!, naming, loopVarCount, forgloopCount);
}

function foldBlock(block: Block, liveOutSet: Set<number>, naming: Naming, loopVarCount: (pc: number) => number, forgloopCount: Map<number, number>): void {
    // live-after for every op, computed backwards.
    const liveAfter: Set<number>[] = new Array(block.ops.length);
    let live = new Set(liveOutSet);
    for (let i = block.ops.length - 1; i >= 0; i--) {
        liveAfter[i] = new Set(live);
        const { uses, defs } = useDef(block.ops[i]!.op, loopVarCount);
        for (const d of defs)
            live.delete(d);
        for (const u of uses)
            live.add(u);
    }

    const pending: Pending[] = [];
    const stmts: Stmt[] = [];
    const emitPending = (p: Pending, keepIfDead: boolean, liveNow: Set<number>): void => {
        const used = p.dsts.some((d) => liveNow.has(d));
        if (!used && !keepIfDead && p.purity <= 1)
            return; // dead value without side effects
        const targets: Expr[] = p.dsts.map((d) => ({ k: "var", name: naming.def(d, p.pc, p.next) }));
        stmts.push({ k: "assign", targets, values: p.flush });
    };

    /** Flush pending[0..index] in order. */
    const flushThrough = (index: number, readRegs: Set<number>, liveNow: Set<number>, redefined: ReadonlySet<number> = new Set()): void => {
        const taken = pending.splice(0, index + 1);
        for (const p of taken) {
            // A value the current op overwrites without reading is dead unless read here.
            const live = new Set([...liveNow].filter((r) => !redefined.has(r) || readRegs.has(r)));
            emitPending(p, p.dsts.some((d) => readRegs.has(d)), live);
        }
    };

    for (let i = 0; i < block.ops.length; i++) {
        const { op, next } = block.ops[i]!;
        if (op.t === "nop")
            continue;
        const after = liveAfter[i]!;
        const { uses, defs } = useDef(op, loopVarCount);
        const defSet = new Set(defs);

        if (op.t === "unknown") {
            flushThrough(pending.length - 1, new Set(), after);
            stmts.push({ k: "comment", text: `unsupported instruction ${op.text}` });
            continue;
        }

        // Which registers this op reads, and which of them may be folded.
        const operandRegs: { r: number; pin: boolean }[] = op.t === "fornprep" || op.t === "forgprep"
            ? uses.map((r) => ({ r, pin: false }))
            : exprsOf(op).flatMap((e) => regsOf(e));
        const readSet = new Set(operandRegs.map((x) => x.r));
        const foldable = new Set(operandRegs.filter((x) => !x.pin).map((x) => x.r));
        const pinned = new Set(operandRegs.filter((x) => x.pin).map((x) => x.r));
        const loopPrep = op.t === "fornprep" || op.t === "forgprep";
        const deadAfter = (r: number): boolean => loopPrep || !after.has(r) || defSet.has(r);

        // Table constructor folding: a store into a table that is still pending.
        if ((op.t === "setlist" || (op.t === "store" && op.target.k === "index" && op.target.obj.k === "reg")) && tryTableFold(op, pending, pinned, deadAfter, naming)) {
            continue;
        }

        // 1. Fold: the trailing run of pending values this op consumes, plus earlier
        //    side-effect-free ones.
        const isCandidate = (p: Pending): boolean => {
            if (p.multi && p.parts[0]!.k !== "nameprep" && op.t !== "forgprep")
                return false;
            return p.dsts.every((d) => foldable.has(d) && deadAfter(d));
        };
        const taken: Pending[] = [];
        let idx = pending.length - 1;
        while (idx >= 0 && isCandidate(pending[idx]!)) {
            taken.push(pending[idx]!);
            pending.splice(idx, 1);
            idx--;
        }
        for (let j = idx; j >= 0; j--) {
            const p = pending[j]!;
            if (p.purity <= 1 && !p.multret && isCandidate(p)) {
                taken.push(p);
                pending.splice(j, 1);
            }
        }
        const subst = substitution(taken);

        // 2. Flush what must happen before this op.
        const emitted = !(op.t === "def" && canPend(op, naming, next));
        let flushTo = -1;
        for (let j = 0; j < pending.length; j++) {
            const p = pending[j]!;
            const readsIt = p.dsts.some((d) => readSet.has(d));
            const clobbers = defs.some((d) => p.dsts.includes(d) || p.reads.has(d));
            const ordered = emitted && p.purity >= 1;
            if (readsIt || clobbers || ordered)
                flushTo = j;
        }
        if (isTerminator(op))
            flushTo = pending.length - 1;
        if (flushTo >= 0) {
            const liveNow = new Set([...after, ...readSet]);
            flushThrough(flushTo, readSet, liveNow, defSet);
        }

        const resolve = (e: Expr): Expr => resolveExpr(e, subst, naming, op.pc);
        const readsOfResult = new Set<number>();
        for (const t of taken) {
            for (const r of t.reads)
                readsOfResult.add(r);
        }
        for (const x of operandRegs) {
            if (!subst.has(x.r))
                readsOfResult.add(x.r);
        }

        switch (op.t) {
            case "def": {
                let expr = resolve(op.expr);
                const parts = op.parts ? op.parts.map((p) => (p === op.expr ? expr : resolve(p))) : [expr];
                const flush = op.flush ? op.flush.map(resolve) : [expr];
                if (op.selfCapture && expr.k === "closure") {
                    const name = naming.def(op.dsts[0]!, op.pc, next);
                    expr = { ...expr, selfName: name, captures: expr.captures.map((c) => (c === SELF_CAPTURE ? { k: "var", name } : c)) };
                    stmts.push({ k: "assign", targets: [{ k: "var", name }], values: [expr] });
                    break;
                }
                if (!emitted) {
                    pending.push({
                        dsts: op.dsts,
                        parts: op.parts ? parts : [expr],
                        flush: op.flush ? flush : [expr],
                        purity: Math.max(purity(expr), ...taken.map((t) => t.purity)),
                        multret: op.multret === true,
                        multi: op.multi === true,
                        reads: readsOfResult,
                        pc: op.pc,
                        next,
                    });
                }
                else {
                    stmts.push({
                        k: "assign",
                        targets: op.dsts.map((d) => ({ k: "var", name: naming.def(d, op.pc, next) })),
                        values: op.flush ? flush : [expr],
                    });
                }
                break;
            }
            case "store": {
                const target = resolve(op.target);
                const value = resolve(op.value);
                stmts.push({ k: "assign", targets: [target], values: [value] });
                break;
            }
            case "call":
                stmts.push({ k: "call", e: resolve(op.expr) });
                break;
            case "setlist": {
                const table = resolve({ k: "reg", r: op.table });
                const values = op.values.map(resolve);
                stmts.push({ k: "assign", targets: values.map((_, n) => ({ k: "index", obj: table, key: { k: "num", v: op.start + n } })), values });
                break;
            }
            case "return":
                stmts.push({ k: "return", values: op.values.map(resolve) });
                block.term = { t: "return" };
                break;
            case "jump":
                block.term = { t: "jump", target: op.target };
                break;
            case "cjump":
                block.term = { t: "cjump", cond: resolve(op.cond), target: op.target };
                break;
            case "fornprep": {
                const get = (r: number): Expr => resolve({ k: "reg", r });
                block.term = {
                    t: "fornprep",
                    v: naming.def(op.base + 2, op.pc, next),
                    start: get(op.base + 2),
                    limit: get(op.base),
                    step: get(op.base + 1),
                    exit: op.exit,
                };
                break;
            }
            case "fornloop":
                block.term = { t: "fornloop", target: op.target };
                break;
            case "forgprep": {
                const count = loopVarCount(op.loop);
                const vars = range(op.base + 3, count).map((r) => naming.def(r, op.pc, next));
                let exprs = [0, 1, 2].map((n) => resolve({ k: "reg", r: op.base + n }));
                exprs = exprs.filter((e) => !(e.k === "marker"));
                while (exprs.length > 1 && exprs[exprs.length - 1]!.k === "nil")
                    exprs.pop();
                block.term = { t: "forgprep", vars, exprs, loop: op.loop };
                break;
            }
            case "forgloop":
                block.term = { t: "forgloop", target: op.target, exit: next };
                void forgloopCount;
                break;
        }
    }
    // Values still pending at the end of the block.
    flushThrough(pending.length - 1, new Set(), liveOutSet);
    block.stmts = stmts;
}

function tryTableFold(op: Extract<Op, { t: "store" | "setlist" }>, pending: Pending[], pinned: Set<number>, deadAfter: (r: number) => boolean, naming: Naming): boolean {
    let tableReg: number;
    let operands: Expr[];
    if (op.t === "setlist") {
        tableReg = op.table;
        operands = op.values;
    }
    else {
        if (op.target.k !== "index" || op.target.obj.k !== "reg")
            return false;
        tableReg = op.target.obj.r;
        operands = [op.target.key, op.value];
    }
    const innerRegs = operands.flatMap((e) => regsOf(e).map((x) => x.r));
    if (innerRegs.includes(tableReg))
        return false;
    const inner = new Set(innerRegs);
    // The operands must be the newest pending values...
    let cut = pending.length;
    while (cut > 0) {
        const p = pending[cut - 1]!;
        if (!p.multi && p.dsts.every((d) => inner.has(d) && !pinned.has(d) && deadAfter(d)))
            cut--;
        else
            break;
    }
    // ...sitting directly on top of the pending table.
    const tableEntry = pending[cut - 1];
    if (!tableEntry || tableEntry.dsts.length !== 1 || tableEntry.dsts[0] !== tableReg || tableEntry.parts[0]!.k !== "table")
        return false;
    const folded = pending.slice(cut);
    const foldedRegs = new Set(folded.flatMap((f) => f.dsts));
    // An operand that is not folded must not still be waiting to be written.
    for (const r of inner) {
        if (!foldedRegs.has(r) && pending.slice(0, cut).some((p) => p.dsts.includes(r)))
            return false;
    }
    pending.splice(cut);
    const subst = substitution(folded);
    const resolve = (e: Expr): Expr => resolveExpr(e, subst, naming, op.pc);
    const table = tableEntry.parts[0] as Extract<Expr, { k: "table" }>;
    const added: Expr[] = [];
    if (op.t === "setlist") {
        const items = table.fields.filter((f) => f.kind === "item").length;
        op.values.forEach((v, i) => {
            const value = resolve(v);
            added.push(value);
            if (op.start === items + 1)
                table.fields.push({ kind: "item", value });
            else
                table.fields.push({ kind: "keyed", key: { k: "num", v: op.start + i }, value });
        });
    }
    else {
        const value = resolve(op.value);
        added.push(value);
        table.fields.push({ kind: "keyed", key: resolve((op.target as Extract<Expr, { k: "index" }>).key), value });
    }
    tableEntry.purity = Math.max(tableEntry.purity, ...added.map(purity), ...folded.map((f) => f.purity));
    for (const f of folded) {
        for (const r of f.reads)
            tableEntry.reads.add(r);
    }
    for (const r of inner) {
        if (!foldedRegs.has(r))
            tableEntry.reads.add(r);
    }
    tableEntry.flush = [table];
    return true;
}

const UPVALUE_TEXT = /^\u0000upval(\d+)$/;

function canPend(op: Extract<Op, { t: "def" }>, naming: Naming, next: number): boolean {
    if (op.selfCapture)
        return false;
    return op.dsts.every((d) => !naming.named(d, next));
}

function substitution(taken: Pending[]): Map<number, Expr> {
    const map = new Map<number, Expr>();
    for (const p of taken)
        p.dsts.forEach((d, i) => map.set(d, p.parts[i] ?? { k: "marker", kind: "tail" }));
    return map;
}

/** Replace register reads with folded expressions or variable names, then tidy up calls. */
function resolveExpr(e: Expr, subst: Map<number, Expr>, naming: Naming, pc: number): Expr {
    const mapped = mapExpr(e, (n) => {
        if (n.k === "reg")
            return subst.get(n.r) ?? { k: "var", name: naming.use(n.r, pc) };
        if (n.k === "raw") {
            const m = UPVALUE_TEXT.exec(n.text);
            if (m)
                return { k: "var", name: naming.upvalue(Number(m[1])) };
        }
        return n;
    });
    return tidy(mapped);
}

function tidy(e: Expr): Expr {
    return mapExpr(e, (n) => {
        if (n.k === "call") {
            if (n.fn.k === "nameprep" && n.args[0] && n.args[0].k === "marker" && n.args[0].kind === "self")
                return { k: "method", obj: n.fn.obj, name: n.fn.name, args: n.args.slice(1) };
            const args = n.args.filter((a) => !(a.k === "marker" && a.kind === "tail"));
            if (args.length !== n.args.length)
                return { ...n, args };
        }
        return n;
    });
}

/** Debug helper: list every variable name an expression mentions. */
export function namesIn(e: Expr): string[] {
    const out: string[] = [];
    walkExpr(e, (n) => {
        if (n.k === "var")
            out.push(n.name);
    });
    return out;
}
