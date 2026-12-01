/**
 * VoidHub lifter — stage C: control-flow structuring.
 *
 * Luau's compiler lays code out in source order, so loops and branches map to
 * contiguous instruction ranges. This walks those ranges and rebuilds
 * if/elseif/else (including `and`/`or` condition chains), while, repeat-until,
 * numeric and generic for loops, break and continue. Anything that does not
 * fit is kept and marked with a comment instead of being dropped.
 */

import { isBoolean, negate, purity, type Expr, type Stmt } from "./ast.js";
import type { Block } from "./fold.js";

interface LoopContext {
    brk?: number;
    cont?: number;
}

export interface StructureResult {
    body: Stmt[];
    unstructured: number;
}

export function structureBlocks(blocks: Block[], codeLength: number): StructureResult {
    const byStart = new Map(blocks.map((b) => [b.start, b]));
    let unstructured = 0;

    const blockAt = (pc: number): Block | undefined => byStart.get(pc);

    // Jump threading: a jump into blocks that do nothing (only CLOSEUPVALS and the
    // like) or that only jump on, really goes to where those lead.
    const thread = (pc: number): number => {
        const seen = new Set<number>();
        let target = pc;
        while (!seen.has(target)) {
            seen.add(target);
            const b = byStart.get(target);
            if (!b || b.stmts.length > 0)
                break;
            if (b.term.t === "none")
                target = b.end;
            else if (b.term.t === "jump" && b.term.target > target)
                target = b.term.target;
            else
                break;
        }
        return target;
    };
    for (const b of blocks) {
        const t = b.term;
        if (t.t === "jump" || t.t === "cjump")
            t.target = thread(t.target);
    }

    // Blocks the compiler left behind that nothing can reach (e.g. the jump after a
    // `break`, or the empty `else` of `if a then ... else end`).
    const reachable = new Set<number>();
    const work = blocks.length ? [0] : [];
    while (work.length) {
        const id = work.pop()!;
        if (reachable.has(id))
            continue;
        reachable.add(id);
        for (const next of termSuccessors(blocks[id]!)) {
            const nb = byStart.get(next);
            if (nb)
                work.push(nb.id);
        }
    }
    const reachableStarts = blocks.filter((b) => reachable.has(b.id)).map((b) => b.start);

    /** First reachable instruction at or after pc. */
    const nextLive = (pc: number): number => {
        for (const start of reachableStarts) {
            if (start >= pc)
                return start;
        }
        return codeLength;
    };

    /** Highest block in [pc, end) that jumps back to pc. */
    const findLatch = (pc: number, end: number): Block | undefined => {
        let latch: Block | undefined;
        for (const b of blocks) {
            if (b.start < pc || b.end > end)
                continue;
            const t = b.term;
            if ((t.t === "jump" || t.t === "cjump") && t.target === pc && (!latch || b.start > latch.start))
                latch = b;
        }
        return latch;
    };

    /**
     * Short-circuit condition chain starting at `first`: consecutive blocks that only
     * test and jump, all leaving to either the body start S or the false exit T.
     * Returns the condition under which control reaches S.
     */
    const conditionChain = (first: Block, end: number, wantExit?: number): { enter: Expr; bodyStart: number; exit: number } | undefined => {
        const chain: Block[] = [];
        let b: Block | undefined = first;
        let best: { k: number; enter: Expr; bodyStart: number; exit: number } | undefined;
        while (b && b.term.t === "cjump" && (chain.length === 0 || b.stmts.length === 0) && b.term.target > b.start) {
            chain.push(b);
            const last = chain[chain.length - 1]!;
            const exit = (last.term as { target: number }).target;
            const bodyStart = last.end;
            const fits = chain.slice(0, -1).every((c) => {
                const t = (c.term as { target: number }).target;
                return t === exit || t === bodyStart;
            });
            if (fits && exit > bodyStart && exit <= end && (wantExit === undefined || exit === wantExit)) {
                let enter: Expr = negate((last.term as { cond: Expr }).cond);
                for (let i = chain.length - 2; i >= 0; i--) {
                    const c = chain[i]!.term as { cond: Expr; target: number };
                    enter = c.target === exit
                        ? { k: "bin", op: "and", l: negate(c.cond), r: enter }
                        : { k: "bin", op: "or", l: c.cond, r: enter };
                }
                best = { k: chain.length, enter, bodyStart, exit };
            }
            b = blockAt(b.end);
        }
        return best;
    };

    const singleAssign = (b: Block | undefined): { name: string; value: Expr } | undefined => {
        if (!b || b.stmts.length !== 1)
            return undefined;
        const s = b.stmts[0]!;
        if (s.k !== "assign" || s.targets.length !== 1 || s.values.length !== 1 || s.targets[0]!.k !== "var")
            return undefined;
        return { name: (s.targets[0] as { name: string }).name, value: s.values[0]! };
    };

    const andOrValue = (bodyStart: number, thenEnd: number, end: number): { name: string; x: Expr; y: Expr; join: number } | undefined => {
        const b2 = blockAt(bodyStart);
        const x = singleAssign(b2);
        if (!b2 || !x || b2.end !== thenEnd || b2.term.t !== "cjump")
            return undefined;
        const cond = b2.term.cond;
        if (cond.k !== "var" || cond.name !== x.name)
            return undefined;
        const join = b2.term.target;
        const b3 = blockAt(thenEnd);
        const y = singleAssign(b3);
        if (!b3 || !y || y.name !== x.name || b3.term.t !== "none" || thread(b3.end) !== join || join > end)
            return undefined;
        return { name: x.name, x: x.value, y: y.value, join };
    };

    const structure = (start: number, end: number, exitPc: number, ctx: LoopContext, skipLoopAt?: number): Stmt[] => {
        const out: Stmt[] = [];
        let pc = start;
        let guard = 0;
        while (pc < end && guard++ < 100_000) {
            const b = blockAt(pc);
            if (!b) {
                // Not a block boundary: skip to the next one we know.
                const nextBlock = blocks.find((x) => x.start > pc);
                if (!nextBlock || nextBlock.start >= end)
                    break;
                pc = nextBlock.start;
                continue;
            }
            if (!reachable.has(b.id)) {
                pc = b.end;
                continue;
            }

            // Loops that start here (back edge to this block).
            if (pc !== skipLoopAt) {
                const latch = findLatch(pc, end);
                if (latch) {
                    const exit = thread(latch.end);
                    const inner: LoopContext = { brk: exit };
                    if (latch.term.t === "jump") {
                        inner.cont = pc;
                        const head = b.stmts.length === 0 ? conditionChain(b, latch.end, exit) : undefined;
                        if (head) {
                            const body = structure(head.bodyStart, latch.end, pc, inner);
                            out.push({ k: "while", cond: head.enter, body });
                        }
                        else {
                            // repeat ... until c, compiled as `if c goto exit; jump back`.
                            const condBlock = blocks.find((x) => x.end === latch.start && reachable.has(x.id));
                            const jumpsToHead = blocks.some((x) => x !== latch && x.start >= pc && x.start < latch.start
                                && (x.term.t === "jump" || x.term.t === "cjump") && x.term.target === pc);
                            if (latch.stmts.length === 0 && condBlock && condBlock.start > pc && condBlock.term.t === "cjump"
                                && condBlock.term.target === exit && !jumpsToHead) {
                                const repeatCtx: LoopContext = { brk: exit, cont: condBlock.start };
                                const body = structure(pc, condBlock.start, condBlock.start, repeatCtx, pc);
                                body.push(...condBlock.stmts);
                                out.push({ k: "repeat", body, cond: condBlock.term.cond });
                            }
                            else {
                                const body = structure(pc, latch.end, pc, inner, pc);
                                out.push({ k: "while", cond: { k: "bool", v: true }, body });
                            }
                        }
                        pc = exit;
                        continue;
                    }
                    if (latch.term.t === "cjump") {
                        inner.cont = latch.start;
                        const body = latch.start > pc ? structure(pc, latch.start, latch.start, inner, pc) : [];
                        body.push(...latch.stmts);
                        // The latch jumps back while its condition holds.
                        out.push({ k: "repeat", body, cond: negate(latch.term.cond) });
                        pc = exit;
                        continue;
                    }
                }
            }

            out.push(...b.stmts);
            const t = b.term;
            const after = nextLive(b.end);
            const atEnd = after >= end;
            switch (t.t) {
                case "none":
                case "return":
                case "fornloop":
                case "forgloop":
                    pc = b.end;
                    break;
                case "jump":
                    if (t.target === ctx.brk)
                        out.push({ k: "break" });
                    else if (t.target === ctx.cont && !(atEnd && t.target === exitPc))
                        out.push({ k: "continue" });
                    else if (t.target === after || (t.target === exitPc && atEnd)) {
                        // falls through to where control goes anyway
                    }
                    else {
                        unstructured++;
                        out.push({ k: "comment", text: `[unstructured] goto pc${t.target}` });
                    }
                    pc = b.end;
                    break;
                case "cjump": {
                    if (t.target === after) {
                        // Branch to the next instruction: only the test itself remains.
                        if (purity(t.cond) >= 2)
                            out.push({ k: "if", cond: t.cond, then: [] });
                        pc = b.end;
                        break;
                    }
                    if (t.target === ctx.brk) {
                        out.push({ k: "if", cond: t.cond, then: [{ k: "break" }] });
                        pc = b.end;
                        break;
                    }
                    if (t.target === ctx.cont && t.target !== b.end && t.target !== exitPc) {
                        out.push({ k: "if", cond: t.cond, then: [{ k: "continue" }] });
                        pc = b.end;
                        break;
                    }
                    const chain = conditionChain(b, Math.max(end, exitPc));
                    if (!chain) {
                        unstructured++;
                        out.push({ k: "if", cond: t.cond, then: [{ k: "comment", text: `[unstructured] goto pc${t.target}` }] });
                        pc = b.end;
                        break;
                    }
                    const thenEnd = Math.min(chain.exit, end);
                    // `v = C and X or Y`: then-part is `v = X; if v goto J`, the rest is `v = Y`.
                    const valueOr = andOrValue(chain.bodyStart, thenEnd, end);
                    if (valueOr) {
                        out.push({ k: "assign", targets: [{ k: "var", name: valueOr.name }], values: [{ k: "bin", op: "or", l: { k: "bin", op: "and", l: chain.enter, r: valueOr.x }, r: valueOr.y }] });
                        pc = valueOr.join;
                        break;
                    }
                    // An else branch: the then-part ends with a jump over it.
                    const lastThen = blocks.find((x) => x.end === thenEnd && x.start >= chain.bodyStart);
                    let join = thenEnd;
                    if (lastThen && lastThen.term.t === "jump" && lastThen.term.target > thenEnd
                        && lastThen.term.target !== ctx.brk && lastThen.term.target !== ctx.cont
                        && (lastThen.term.target <= end || lastThen.term.target === exitPc)) {
                        join = lastThen.term.target;
                    }
                    const thenBody = structure(chain.bodyStart, thenEnd, join, ctx);
                    if (join !== thenEnd) {
                        const elseEnd = Math.min(join, end);
                        const elseBody = structure(thenEnd, elseEnd, join, ctx);
                        out.push(makeIf(chain.enter, thenBody, elseBody));
                        pc = elseEnd;
                    }
                    else {
                        out.push(makeIf(chain.enter, thenBody));
                        pc = thenEnd;
                    }
                    break;
                }
                case "fornprep": {
                    const loopPc = t.exit - 1;
                    const body = structure(b.end, loopPc, loopPc, { brk: thread(t.exit), cont: loopPc });
                    const step = t.step.k === "num" && t.step.v === 1 ? undefined : t.step;
                    out.push({ k: "fornum", v: t.v, start: t.start, limit: t.limit, step, body });
                    pc = t.exit;
                    break;
                }
                case "forgprep": {
                    const loopBlock = blockAt(t.loop);
                    const exit = loopBlock && loopBlock.term.t === "forgloop" ? loopBlock.term.exit : t.loop + 2;
                    const body = structure(b.end, t.loop, t.loop, { brk: thread(exit), cont: t.loop });
                    out.push({ k: "forin", vars: t.vars, exprs: t.exprs, body });
                    pc = exit;
                    break;
                }
            }
        }
        return out;
    };

    const body = structure(0, codeLength, codeLength, {});
    return { body, unstructured };
}

function termSuccessors(b: Block): number[] {
    const t = b.term;
    switch (t.t) {
        case "jump":
            return [t.target];
        case "cjump":
            return [b.end, t.target];
        case "return":
            return [];
        case "fornprep":
            return [b.end, t.exit];
        case "fornloop":
            return [t.target, b.end];
        case "forgprep":
            return [t.loop];
        case "forgloop":
            return [t.target, t.exit];
        default:
            return [b.end];
    }
}

function makeIf(cond: Expr, thenBody: Stmt[], elseBody?: Stmt[]): Stmt {
    const hasElse = elseBody !== undefined && elseBody.length > 0;
    // `x = cond` written as if/else with boolean constants.
    if (hasElse && thenBody.length === 1 && elseBody!.length === 1) {
        const a = thenBody[0]!;
        const b = elseBody![0]!;
        if (a.k === "assign" && b.k === "assign" && a.targets.length === 1 && b.targets.length === 1
            && a.values.length === 1 && b.values.length === 1
            && a.targets[0]!.k === "var" && b.targets[0]!.k === "var" && a.targets[0]!.name === b.targets[0]!.name) {
            const va = a.values[0]!;
            const vb = b.values[0]!;
            if (va.k === "bool" && vb.k === "bool" && va.v !== vb.v && isBoolean(cond))
                return { k: "assign", targets: a.targets, values: [va.v ? cond : negate(cond)] };
        }
    }
    if (thenBody.length === 0 && hasElse)
        return { k: "if", cond: negate(cond), then: elseBody! };
    return hasElse ? { k: "if", cond, then: thenBody, else: elseBody } : { k: "if", cond, then: thenBody };
}
