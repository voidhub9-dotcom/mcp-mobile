// A small, dependable Luau tokenizer plus a block matcher. It is built to read
// real exploit scripts (long strings, nested comments, backtick strings,
// compound assignment, if-expressions), not to be a full parser.

export type TokType = "name" | "keyword" | "number" | "string" | "op" | "comment";
export interface Tok {
    t: TokType;
    v: string;
    line: number;
    s: number; // start offset in the source
    e: number; // end offset
}

const KEYWORDS = new Set([
    "and", "break", "do", "else", "elseif", "end", "false", "for", "function", "if", "in",
    "local", "nil", "not", "or", "repeat", "return", "then", "true", "until", "while",
]);
const OPS3 = new Set(["...", "..=", "//="]);
const OPS2 = new Set(["..", "==", "~=", "<=", ">=", "::", "->", "+=", "-=", "*=", "/=", "%=", "^=", "//"]);
const NUMBER = /0[xX][0-9a-fA-F_]+|0[bB][01_]+|(?:\d[\d_]*\.?[\d_]*|\.\d[\d_]*)(?:[eE][+-]?\d+)?/y;
const NAME = /[A-Za-z_][A-Za-z0-9_]*/y;

function longBracket(src: string, i: number): { level: number; bodyStart: number } | null {
    if (src[i] !== "[")
        return null;
    let j = i + 1;
    let level = 0;
    while (src[j] === "=") {
        level += 1;
        j += 1;
    }
    return src[j] === "[" ? { level, bodyStart: j + 1 } : null;
}

function countNewlines(src: string, from: number, to: number): number {
    let n = 0;
    for (let k = from; k < to; k++)
        if (src.charCodeAt(k) === 10)
            n += 1;
    return n;
}

export function tokenize(src: string): Tok[] {
    const toks: Tok[] = [];
    const n = src.length;
    let i = 0;
    let line = 1;
    const push = (t: TokType, s: number, e: number, startLine: number) => {
        toks.push({ t, v: src.slice(s, e), line: startLine, s, e });
    };
    while (i < n) {
        const c = src[i]!;
        if (c === "\n") { line += 1; i += 1; continue; }
        if (c === " " || c === "\t" || c === "\r") { i += 1; continue; }
        if (c === "-" && src[i + 1] === "-") {
            const start = i;
            const startLine = line;
            i += 2;
            const lb = longBracket(src, i);
            if (lb) {
                const close = "]" + "=".repeat(lb.level) + "]";
                const at = src.indexOf(close, lb.bodyStart);
                const stop = at < 0 ? n : at + close.length;
                line += countNewlines(src, i, stop);
                i = stop;
            }
            else {
                while (i < n && src[i] !== "\n")
                    i += 1;
            }
            push("comment", start, i, startLine);
            continue;
        }
        if (c === "[") {
            const lb = longBracket(src, i);
            if (lb) {
                const start = i;
                const startLine = line;
                const close = "]" + "=".repeat(lb.level) + "]";
                const at = src.indexOf(close, lb.bodyStart);
                const stop = at < 0 ? n : at + close.length;
                line += countNewlines(src, i, stop);
                i = stop;
                push("string", start, i, startLine);
                continue;
            }
        }
        if (c === '"' || c === "'" || c === "`") {
            const start = i;
            const startLine = line;
            i += 1;
            while (i < n && src[i] !== c) {
                if (src[i] === "\\") {
                    if (src[i + 1] === "\n")
                        line += 1;
                    i += 2;
                    continue;
                }
                if (src[i] === "\n" && c !== "`")
                    break;
                if (src[i] === "\n")
                    line += 1;
                i += 1;
            }
            if (i < n && src[i] === c)
                i += 1;
            push("string", start, i, startLine);
            continue;
        }
        if ((c >= "0" && c <= "9") || (c === "." && src[i + 1]! >= "0" && src[i + 1]! <= "9")) {
            NUMBER.lastIndex = i;
            const m = NUMBER.exec(src);
            if (m) {
                push("number", i, i + m[0].length, line);
                i += m[0].length;
                continue;
            }
        }
        if (/[A-Za-z_]/.test(c)) {
            NAME.lastIndex = i;
            const m = NAME.exec(src)!;
            push(KEYWORDS.has(m[0]) ? "keyword" : "name", i, i + m[0].length, line);
            i += m[0].length;
            continue;
        }
        const three = src.slice(i, i + 3);
        if (OPS3.has(three)) { push("op", i, i + 3, line); i += 3; continue; }
        const two = src.slice(i, i + 2);
        if (OPS2.has(two)) { push("op", i, i + 2, line); i += 2; continue; }
        push("op", i, i + 1, line);
        i += 1;
    }
    return toks;
}

export function codeTokens(src: string): Tok[] {
    return tokenize(src).filter((t) => t.t !== "comment");
}

export interface Block {
    kind: "function" | "if" | "do" | "while" | "for" | "repeat";
    start: number; // index of the opening keyword
    bodyStart: number; // first token of the body
    end: number; // index of `end` / `until`, or -1 when never closed
}

export interface BlockProblem {
    line: number;
    message: string;
}

// Tokens after which a following `if` begins an if-expression (no `end`).
function startsExpression(prev: Tok | undefined): boolean {
    if (!prev)
        return false;
    if (prev.t === "op")
        return ![")", "]", "}", ";"].includes(prev.v);
    return prev.t === "keyword" && ["return", "and", "or", "not", "in"].includes(prev.v);
}

export function matchBlocks(toks: Tok[]): { blocks: Block[]; problems: BlockProblem[] } {
    const blocks: Block[] = [];
    const problems: BlockProblem[] = [];
    interface Frame { block: Block; waitingDo: boolean }
    const stack: Frame[] = [];
    for (let i = 0; i < toks.length; i++) {
        const tk = toks[i]!;
        if (tk.t !== "keyword")
            continue;
        switch (tk.v) {
            case "function": {
                const b: Block = { kind: "function", start: i, bodyStart: i + 1, end: -1 };
                blocks.push(b);
                stack.push({ block: b, waitingDo: false });
                break;
            }
            case "if": {
                if (startsExpression(toks[i - 1]))
                    break;
                const b: Block = { kind: "if", start: i, bodyStart: i + 1, end: -1 };
                blocks.push(b);
                stack.push({ block: b, waitingDo: false });
                break;
            }
            case "while":
            case "for": {
                const b: Block = { kind: tk.v, start: i, bodyStart: i + 1, end: -1 };
                blocks.push(b);
                stack.push({ block: b, waitingDo: true });
                break;
            }
            case "repeat": {
                const b: Block = { kind: "repeat", start: i, bodyStart: i + 1, end: -1 };
                blocks.push(b);
                stack.push({ block: b, waitingDo: false });
                break;
            }
            case "do": {
                const top = stack[stack.length - 1];
                if (top && top.waitingDo) {
                    top.waitingDo = false;
                    top.block.bodyStart = i + 1;
                }
                else {
                    const b: Block = { kind: "do", start: i, bodyStart: i + 1, end: -1 };
                    blocks.push(b);
                    stack.push({ block: b, waitingDo: false });
                }
                break;
            }
            case "until": {
                const top = stack[stack.length - 1];
                if (top && top.block.kind === "repeat") {
                    top.block.end = i;
                    stack.pop();
                }
                else
                    problems.push({ line: tk.line, message: "`until` without a matching `repeat`" });
                break;
            }
            case "end": {
                const top = stack[stack.length - 1];
                if (top && top.block.kind !== "repeat") {
                    top.block.end = i;
                    stack.pop();
                }
                else if (top && top.block.kind === "repeat")
                    problems.push({ line: tk.line, message: "`end` found where `until` was expected to close the `repeat` from line " + toks[top.block.start]!.line });
                else
                    problems.push({ line: tk.line, message: "extra `end` with nothing open" });
                break;
            }
            default:
                break;
        }
    }
    for (const f of stack)
        problems.push({ line: toks[f.block.start]!.line, message: `\`${toks[f.block.start]!.v}\` block opened here is never closed` });
    return { blocks, problems };
}

// Index of the matching bracket for every ( [ { and its closer.
export function matchBrackets(toks: Tok[]): Map<number, number> {
    const pairs = new Map<number, number>();
    const stack: number[] = [];
    for (let i = 0; i < toks.length; i++) {
        const v = toks[i]!.t === "op" ? toks[i]!.v : "";
        if (v === "(" || v === "[" || v === "{")
            stack.push(i);
        else if (v === ")" || v === "]" || v === "}") {
            const open = stack.pop();
            if (open !== undefined) {
                pairs.set(open, i);
                pairs.set(i, open);
            }
        }
    }
    return pairs;
}
