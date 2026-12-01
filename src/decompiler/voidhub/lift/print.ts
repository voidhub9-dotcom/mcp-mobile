/**
 * VoidHub lifter — Luau source printer with operator precedence.
 */

import type { BinOp, Expr, Stmt } from "./ast.js";

const INDENT = "    ";

const KEYWORDS = new Set([
    "and", "break", "do", "else", "elseif", "end", "false", "for", "function", "if", "in",
    "local", "nil", "not", "or", "repeat", "return", "then", "true", "until", "while",
]);

export function isIdentifier(text: string): boolean {
    return /^[A-Za-z_][A-Za-z0-9_]*$/.test(text) && !KEYWORDS.has(text);
}

const PRECEDENCE: Record<BinOp, number> = {
    or: 1,
    and: 2,
    "<": 3, ">": 3, "<=": 3, ">=": 3, "~=": 3, "==": 3,
    "..": 4,
    "+": 5, "-": 5,
    "*": 6, "/": 6, "//": 6, "%": 6,
    "^": 8,
};
const UNARY_PRECEDENCE = 7;
const ATOM = 10;

export function quoteString(value: string): string {
    let out = "\"";
    for (const ch of value) {
        const code = ch.codePointAt(0)!;
        if (ch === "\\")
            out += "\\\\";
        else if (ch === "\"")
            out += "\\\"";
        else if (ch === "\n")
            out += "\\n";
        else if (ch === "\r")
            out += "\\r";
        else if (ch === "\t")
            out += "\\t";
        else if (code < 32 || code === 127)
            out += `\\${code}`;
        else
            out += ch;
    }
    return `${out}"`;
}

export function numberText(v: number): string {
    if (Number.isNaN(v))
        return "0/0";
    if (v === Infinity)
        return "math.huge";
    if (v === -Infinity)
        return "-math.huge";
    if (Object.is(v, -0))
        return "-0";
    return String(v);
}

/** Renders nested functions; supplied by the decompiler so the printer stays pure. */
export type ClosureRenderer = (closure: Extract<Expr, { k: "closure" }>, depth: number, name?: string, method?: boolean) => string;

export class Printer {
    constructor(private readonly renderClosure: ClosureRenderer) {}

    private precedence(e: Expr): number {
        switch (e.k) {
            case "bin":
                return PRECEDENCE[e.op];
            case "ifexp":
                return 0;
            case "un":
                return UNARY_PRECEDENCE;
            case "num":
                return e.v < 0 || Object.is(e.v, -0) || e.v === -Infinity ? UNARY_PRECEDENCE : ATOM;
            default:
                return ATOM;
        }
    }

    private wrap(e: Expr, min: number, depth: number): string {
        const text = this.expr(e, depth);
        return this.precedence(e) < min ? `(${text})` : text;
    }

    /** Expressions that may be called or indexed without parentheses. */
    private prefix(e: Expr, depth: number): string {
        const text = this.expr(e, depth);
        if (e.k === "var" || e.k === "global" || e.k === "index" || e.k === "call" || e.k === "method")
            return text;
        if (e.k === "raw" && /^[A-Za-z_][\w.]*$/.test(e.text))
            return text;
        return `(${text})`;
    }

    private args(list: Expr[], depth: number): string {
        return list.map((a) => this.expr(a, depth)).join(", ");
    }

    expr(e: Expr, depth = 0): string {
        switch (e.k) {
            case "nil":
                return "nil";
            case "bool":
                return e.v ? "true" : "false";
            case "num":
                return numberText(e.v);
            case "str":
                return quoteString(e.v);
            case "vector":
                return `Vector3.new(${numberText(e.x)}, ${numberText(e.y)}, ${numberText(e.z)})`;
            case "varargs":
                return "...";
            case "var":
                return e.name;
            case "reg":
                return `r${e.r}`;
            case "global":
                return isIdentifier(e.name) ? e.name : `getfenv()[${quoteString(e.name)}]`;
            case "index": {
                const obj = this.prefix(e.obj, depth);
                if (e.key.k === "str" && isIdentifier(e.key.v))
                    return `${obj}.${e.key.v}`;
                return `${obj}[${this.expr(e.key, depth)}]`;
            }
            case "call":
                return `${this.prefix(e.fn, depth)}(${this.args(e.args, depth)})`;
            case "method":
                return isIdentifier(e.name)
                    ? `${this.prefix(e.obj, depth)}:${e.name}(${this.args(e.args, depth)})`
                    : `${this.prefix(e.obj, depth)}[${quoteString(e.name)}](${this.args([e.obj, ...e.args], depth)})`;
            case "nameprep":
                return `${this.prefix(e.obj, depth)}.${e.name}`;
            case "bin": {
                const p = PRECEDENCE[e.op];
                const rightAssoc = e.op === ".." || e.op === "^";
                const l = this.wrap(e.l, rightAssoc ? p + 1 : p, depth);
                const r = this.wrap(e.r, rightAssoc ? p : p + 1, depth);
                return `${l} ${e.op} ${r}`;
            }
            case "un": {
                const inner = this.wrap(e.e, UNARY_PRECEDENCE, depth);
                if (e.op === "not")
                    return `not ${inner}`;
                // Avoid `--x`, which would start a comment.
                return e.op === "-" && inner.startsWith("-") ? `- ${inner}` : `${e.op}${inner}`;
            }
            case "table":
                return this.table(e, depth);
            case "closure":
                return this.renderClosure(e, depth);
            case "ifexp": {
                let text = `if ${this.expr(e.cond, depth)} then ${this.expr(e.a, depth)}`;
                let rest = e.b;
                while (rest.k === "ifexp") {
                    text += ` elseif ${this.expr(rest.cond, depth)} then ${this.expr(rest.a, depth)}`;
                    rest = rest.b;
                }
                return `${text} else ${this.expr(rest, depth)}`;
            }
            case "marker":
                return e.kind === "self" ? "--[[self]] nil" : "--[[extra result]] nil";
            case "raw":
                return e.text;
        }
    }

    private table(e: Extract<Expr, { k: "table" }>, depth: number): string {
        if (e.fields.length === 0)
            return "{}";
        const parts = e.fields.map((f) => {
            if (f.kind === "item")
                return this.expr(f.value, depth + 1);
            if (f.key.k === "str" && isIdentifier(f.key.v))
                return `${f.key.v} = ${this.expr(f.value, depth + 1)}`;
            return `[${this.expr(f.key, depth + 1)}] = ${this.expr(f.value, depth + 1)}`;
        });
        const inline = `{${parts.join(", ")}}`;
        if (inline.length <= 80 && !inline.includes("\n"))
            return inline;
        const pad = INDENT.repeat(depth + 1);
        return `{\n${parts.map((p) => `${pad}${p},`).join("\n")}\n${INDENT.repeat(depth)}}`;
    }

    /** Dotted function name for `function a.b.c()` sugar, or undefined. */
    private functionName(target: Expr): string | undefined {
        if (target.k === "var" || (target.k === "global" && isIdentifier(target.name)))
            return target.name;
        if (target.k === "index" && target.key.k === "str" && isIdentifier(target.key.v)) {
            const base = this.functionName(target.obj);
            return base ? `${base}.${target.key.v}` : undefined;
        }
        return undefined;
    }

    block(list: Stmt[], depth: number): string[] {
        const out: string[] = [];
        list.forEach((s, i) => {
            // break/continue/return must end a block; wrap one that does not.
            const last = i === list.length - 1;
            if (!last && (s.k === "break" || s.k === "continue" || s.k === "return")) {
                const pad = INDENT.repeat(depth);
                out.push(`${pad}do`, ...this.stmt(s, depth + 1), `${pad}end`);
            }
            else
                out.push(...this.stmt(s, depth));
        });
        return out;
    }

    stmt(s: Stmt, depth: number): string[] {
        const pad = INDENT.repeat(depth);
        switch (s.k) {
            case "assign": {
                const single = s.targets.length === 1 && s.values.length === 1 ? s.values[0]! : undefined;
                if (single && single.k === "closure") {
                    const target = s.targets[0]!;
                    const name = s.local && target.k === "var" ? target.name : this.functionName(target);
                    if (name !== undefined && (s.local || target.k !== "var")) {
                        const text = this.renderClosure(single, depth, name);
                        return [`${pad}${s.local ? "local " : ""}${text}`];
                    }
                }
                const lhs = s.targets.map((t) => this.expr(t, depth)).join(", ");
                const rhs = s.values.map((v) => this.expr(v, depth)).join(", ");
                if (s.local)
                    return [rhs === "" ? `${pad}local ${lhs}` : `${pad}local ${lhs} = ${rhs}`];
                return [`${pad}${lhs} = ${rhs}`];
            }
            case "local":
                return [`${pad}local ${s.names.join(", ")}`];
            case "call":
                return [`${pad}${this.expr(s.e, depth)}`];
            case "return":
                return [s.values.length ? `${pad}return ${this.args(s.values, depth)}` : `${pad}return`];
            case "if": {
                const out = [`${pad}if ${this.expr(s.cond, depth)} then`, ...this.block(s.then, depth + 1)];
                let rest = s.else;
                while (rest && rest.length === 1 && rest[0]!.k === "if") {
                    const nested = rest[0] as Extract<Stmt, { k: "if" }>;
                    out.push(`${pad}elseif ${this.expr(nested.cond, depth)} then`, ...this.block(nested.then, depth + 1));
                    rest = nested.else;
                }
                if (rest && rest.length > 0)
                    out.push(`${pad}else`, ...this.block(rest, depth + 1));
                out.push(`${pad}end`);
                return out;
            }
            case "while":
                return [`${pad}while ${this.expr(s.cond, depth)} do`, ...this.block(s.body, depth + 1), `${pad}end`];
            case "repeat":
                return [`${pad}repeat`, ...this.block(s.body, depth + 1), `${pad}until ${this.expr(s.cond, depth)}`];
            case "fornum": {
                const step = s.step ? `, ${this.expr(s.step, depth)}` : "";
                return [
                    `${pad}for ${s.v} = ${this.expr(s.start, depth)}, ${this.expr(s.limit, depth)}${step} do`,
                    ...this.block(s.body, depth + 1),
                    `${pad}end`,
                ];
            }
            case "forin":
                return [
                    `${pad}for ${s.vars.join(", ")} in ${this.args(s.exprs, depth)} do`,
                    ...this.block(s.body, depth + 1),
                    `${pad}end`,
                ];
            case "break":
                return [`${pad}break`];
            case "continue":
                return [`${pad}continue`];
            case "comment":
                return s.text.split("\n").map((line) => `${pad}-- ${line}`);
        }
    }
}
