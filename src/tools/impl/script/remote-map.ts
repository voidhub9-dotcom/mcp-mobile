import { type Tok, codeTokens, matchBlocks, matchBrackets } from "./luau-lex.js";

// Static map of the remotes a game's client scripts use: which remote, called how,
// with what arguments (as written), from where, and what handles it on the client.
// It reads decompiled sources, so it knows nothing about server-side scripts and
// does not evaluate arguments: variables are shown as written.

export interface ScriptInput {
    path: string;
    source: string;
}

export type UseKind = "FireServer" | "InvokeServer" | "OnClientEvent" | "OnClientInvoke";

export interface RemoteUse {
    kind: UseKind;
    args: string;
    script: string;
    line: number;
    inFunction?: string;
}

export interface RemoteEntry {
    name: string;
    paths: string[];
    uses: RemoteUse[];
}

export interface RemoteMapResult {
    remotes: RemoteEntry[];
    viaVariable: RemoteUse[];
    scriptsScanned: number;
    scriptsWithRemotes: number;
}

const TRIGGERS = ["FireServer", "InvokeServer", "OnClientEvent", "OnClientInvoke"];
const NAV = new Set(["WaitForChild", "FindFirstChild", "GetService", "FindFirstChildOfClass", "FindFirstDescendant"]);
const unquote = (s: string): string => s.replace(/^\[=*\[|\]=*\]$/g, "").replace(/^["'`]|["'`]$/g, "");

function squash(text: string, max = 140): string {
    const one = text.replace(/\s+/g, " ").trim();
    return one.length > max ? one.slice(0, max - 1) + "…" : one;
}

export function mapRemotes(scripts: ScriptInput[], options: { nameFilter?: string } = {}): RemoteMapResult {
    const byName = new Map<string, { paths: Set<string>; uses: RemoteUse[] }>();
    const viaVariable: RemoteUse[] = [];
    let scriptsWithRemotes = 0;
    const filter = options.nameFilter?.trim().toLowerCase();

    for (const script of scripts) {
        const src = script.source;
        if (!src || !TRIGGERS.some((t) => src.includes(t)))
            continue;
        const toks: Tok[] = codeTokens(src);
        const brackets = matchBrackets(toks);
        const { blocks } = matchBlocks(toks);
        const functions = blocks.filter((b) => b.kind === "function");
        const isOp = (i: number, v: string) => toks[i] !== undefined && toks[i]!.t === "op" && toks[i]!.v === v;

        // Parse `a.b["c"]:WaitForChild("d")...` going forward from token i.
        const chainForward = (start: number): string[] | null => {
            if (toks[start]?.t !== "name")
                return null;
            const segs = [toks[start]!.v];
            let i = start + 1;
            while (i < toks.length) {
                if (isOp(i, ".") && toks[i + 1]?.t === "name") {
                    segs.push(toks[i + 1]!.v);
                    i += 2;
                }
                else if (isOp(i, "[") && toks[i + 1]?.t === "string" && isOp(i + 2, "]")) {
                    segs.push(unquote(toks[i + 1]!.v));
                    i += 3;
                }
                else if (isOp(i, ":") && toks[i + 1]?.t === "name" && NAV.has(toks[i + 1]!.v) && isOp(i + 2, "(") && toks[i + 3]?.t === "string") {
                    segs.push(unquote(toks[i + 3]!.v));
                    const close = brackets.get(i + 2);
                    if (close === undefined)
                        break;
                    i = close + 1;
                }
                else
                    break;
            }
            return segs;
        };

        // `local X = <chain>` / `X = <chain>`
        const aliases = new Map<string, string[]>();
        for (let i = 0; i < toks.length; i++) {
            if (toks[i]!.t !== "name" || !isOp(i + 1, "="))
                continue;
            if (isOp(i - 1, ".") || isOp(i - 1, ":"))
                continue;
            const chain = chainForward(i + 2);
            if (chain && chain.length >= 1)
                aliases.set(toks[i]!.v, chain);
        }

        const normalize = (segs: string[]): string[] => {
            let out = segs.slice();
            for (let depth = 0; depth < 4; depth++) {
                const head = out[0];
                const alias = head !== undefined ? aliases.get(head) : undefined;
                if (!alias || (alias.length === 1 && alias[0] === head))
                    break;
                out = [...alias, ...out.slice(1)];
            }
            if (out[0] === "game" && out.length > 1)
                out = out.slice(1);
            return out;
        };

        // Parse the receiver chain ending at token index `end`, going backwards.
        const chainBackward = (end: number): string[] => {
            const segs: string[] = [];
            let i = end;
            while (i >= 0) {
                const tk = toks[i]!;
                if (tk.t === "name") {
                    segs.unshift(tk.v);
                    if (isOp(i - 1, ".")) {
                        i -= 2;
                        continue;
                    }
                    break;
                }
                if (isOp(i, ")")) {
                    const o = brackets.get(i);
                    if (o === undefined)
                        break;
                    const m = toks[o - 1];
                    if (m && m.t === "name" && NAV.has(m.v) && (isOp(o - 2, ":") || isOp(o - 2, ".")) && toks[o + 1]?.t === "string") {
                        segs.unshift(unquote(toks[o + 1]!.v));
                        i = o - 3;
                        continue;
                    }
                    break;
                }
                if (isOp(i, "]")) {
                    const o = brackets.get(i);
                    if (o !== undefined && toks[o + 1]?.t === "string" && o + 2 === i) {
                        segs.unshift(unquote(toks[o + 1]!.v));
                        i = o - 1;
                        continue;
                    }
                    break;
                }
                break;
            }
            return segs;
        };

        // Name of the nearest enclosing function that has one (a pcall callback or
        // event handler is anonymous, so walk outward to the function around it).
        const functionName = (f: (typeof functions)[number]): string | undefined => {
            if (isOp(f.start - 1, "=") && toks[f.start - 2]?.t === "name")
                return toks[f.start - 2]!.v;
            let k = f.start + 1;
            let last: string | undefined;
            while (toks[k] && (toks[k]!.t === "name" || isOp(k, ".") || isOp(k, ":"))) {
                if (toks[k]!.t === "name")
                    last = toks[k]!.v;
                k += 1;
            }
            return last;
        };
        const enclosingFunction = (idx: number): string | undefined => {
            const around = functions
                .filter((f) => f.start < idx && idx < (f.end < 0 ? toks.length : f.end))
                .sort((x, y) => y.start - x.start);
            for (const f of around) {
                const name = functionName(f);
                if (name)
                    return name;
            }
            return undefined;
        };

        const argsAt = (openParen: number): string => {
            const close = brackets.get(openParen);
            if (close === undefined || close === openParen + 1)
                return "";
            return squash(src.slice(toks[openParen + 1]!.s, toks[close - 1]!.e));
        };

        const record = (segsRaw: string[], use: RemoteUse) => {
            if (segsRaw.length === 0)
                return;
            const segs = normalize(segsRaw);
            const name = segs[segs.length - 1]!;
            // A single bare name that was never resolved is a variable or parameter.
            if (segs.length === 1 && !aliases.has(segsRaw[0]!)) {
                viaVariable.push({ ...use, args: `${name}${use.kind === "FireServer" || use.kind === "InvokeServer" ? ":" + use.kind : "." + use.kind}(${use.args})` });
                return;
            }
            if (filter && !name.toLowerCase().includes(filter) && !segs.join(".").toLowerCase().includes(filter))
                return;
            const entry = byName.get(name) ?? { paths: new Set<string>(), uses: [] };
            if (segs.length > 1)
                entry.paths.add(segs.join("."));
            entry.uses.push(use);
            byName.set(name, entry);
        };

        let found = false;
        for (let i = 0; i < toks.length; i++) {
            const tk = toks[i]!;
            if (tk.t !== "name")
                continue;
            // remote:FireServer(...) / remote:InvokeServer(...)
            if ((tk.v === "FireServer" || tk.v === "InvokeServer") && isOp(i - 1, ":") && isOp(i + 1, "(")) {
                const segs = chainBackward(i - 2);
                if (segs.length === 0)
                    continue;
                found = true;
                record(segs, { kind: tk.v, args: argsAt(i + 1), script: script.path, line: tk.line, inFunction: enclosingFunction(i) });
            }
            // remote.OnClientEvent:Connect(function(a, b) ... end)
            else if (tk.v === "OnClientEvent" && isOp(i - 1, ".") && isOp(i + 1, ":") && toks[i + 2]?.t === "name" && isOp(i + 3, "(")) {
                const segs = chainBackward(i - 2);
                if (segs.length === 0)
                    continue;
                found = true;
                let params = "";
                if (toks[i + 4]?.v === "function" && isOp(i + 5, "(")) {
                    const close = brackets.get(i + 5);
                    if (close !== undefined && close > i + 6)
                        params = squash(src.slice(toks[i + 6]!.s, toks[close - 1]!.e));
                }
                else if (toks[i + 4]?.t === "name")
                    params = `-> ${toks[i + 4]!.v}`;
                record(segs, { kind: "OnClientEvent", args: params, script: script.path, line: tk.line, inFunction: enclosingFunction(i) });
            }
            // remote.OnClientInvoke = function(a, b)
            else if (tk.v === "OnClientInvoke" && isOp(i - 1, ".") && isOp(i + 1, "=") && toks[i + 2]?.v === "function" && isOp(i + 3, "(")) {
                const segs = chainBackward(i - 2);
                if (segs.length === 0)
                    continue;
                found = true;
                const close = brackets.get(i + 3);
                const params = close !== undefined && close > i + 4 ? squash(src.slice(toks[i + 4]!.s, toks[close - 1]!.e)) : "";
                record(segs, { kind: "OnClientInvoke", args: params, script: script.path, line: tk.line, inFunction: enclosingFunction(i) });
            }
        }
        if (found)
            scriptsWithRemotes += 1;
    }

    const remotes: RemoteEntry[] = [...byName.entries()]
        .map(([name, v]) => ({ name, paths: [...v.paths].sort(), uses: v.uses }))
        .sort((a, b) => b.uses.length - a.uses.length || a.name.localeCompare(b.name));
    return { remotes, viaVariable, scriptsScanned: scripts.length, scriptsWithRemotes };
}

export function formatRemoteMap(result: RemoteMapResult, options: { limit?: number; examples?: number; filter?: string } = {}): string {
    const limit = options.limit ?? 40;
    const examples = options.examples ?? 4;
    const out: string[] = [];
    out.push(`map-remotes: ${result.remotes.length} remote(s) used by ${result.scriptsWithRemotes} of ${result.scriptsScanned} client script(s)${options.filter ? ` matching "${options.filter}"` : ""}.`);
    out.push("Only client-side scripts are visible: server handlers are not, so what the server does with a call is unknown. Arguments are shown exactly as written in the code (variables are not resolved). Confirm real values with remote-spy.");
    const shown = result.remotes.slice(0, limit);
    shown.forEach((r, idx) => {
        const kinds = new Set(r.uses.map((u) => u.kind));
        const type = kinds.has("InvokeServer") || kinds.has("OnClientInvoke") ? "RemoteFunction" : kinds.has("FireServer") || kinds.has("OnClientEvent") ? "RemoteEvent" : "";
        const scriptsUsing = new Set(r.uses.map((u) => u.script)).size;
        out.push("", `${idx + 1}. ${r.name}${type ? `  [${type}]` : ""}  ${r.uses.length} use(s) in ${scriptsUsing} script(s)`);
        if (r.paths.length)
            out.push(`   path: ${r.paths.slice(0, 3).join("  |  ")}${r.paths.length > 3 ? "  | ..." : ""}`);
        const groups = new Map<string, RemoteUse[]>();
        for (const u of r.uses) {
            const key = `${u.kind}(${u.args})`;
            const list = groups.get(key) ?? [];
            list.push(u);
            groups.set(key, list);
        }
        const ordered = [...groups.entries()].sort((a, b) => b[1].length - a[1].length);
        for (const [shape, list] of ordered.slice(0, examples)) {
            const where = list.slice(0, 3).map((u) => `${u.script.split(".").slice(-2).join(".")}:${u.line}`).join(", ");
            const fns = [...new Set(list.map((u) => u.inFunction).filter((f): f is string => !!f))].slice(0, 3);
            out.push(`   ${shape}${list.length > 1 ? `  x${list.length}` : ""}   ${where}${fns.length ? `   in ${fns.join(", ")}` : ""}`);
        }
        if (ordered.length > examples)
            out.push(`   (+${ordered.length - examples} more call shape(s))`);
    });
    if (result.remotes.length > shown.length)
        out.push("", `... ${result.remotes.length - shown.length} more remote(s) not shown. Use nameFilter or a higher limit.`);
    if (result.viaVariable.length) {
        out.push("", `Called through a variable (the remote's name cannot be worked out statically): ${result.viaVariable.length} call(s), e.g.`);
        for (const u of result.viaVariable.slice(0, 4))
            out.push(`   ${u.args}   ${u.script.split(".").slice(-2).join(".")}:${u.line}${u.inFunction ? `   in ${u.inFunction}` : ""}`);
    }
    if (result.remotes.length === 0 && result.viaVariable.length === 0)
        out.push("", "No remote calls found in the client scripts that were received. The game may fire remotes from modules that have not been uploaded yet, or only from server scripts.");
    return out.join("\n");
}
