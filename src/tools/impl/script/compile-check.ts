import type { CompileOutcome } from "./script-lint.js";

// A real compile check: the script text is sent to the game client, which asks its
// own Luau compiler (loadstring) to compile it WITHOUT running it. Syntax errors
// come back with the exact line, from the same compiler that will run the script.

export const MAX_COMPILE_CHARS = 200_000;

// A long-bracket string whose delimiter cannot appear inside the code.
export function luaLongString(code: string): string {
    let level = 0;
    while (code.includes("]" + "=".repeat(level) + "]"))
        level += 1;
    const eq = "=".repeat(level);
    // A newline right after the opening bracket is skipped by Lua, so line numbers still match.
    return `[${eq}[\n${code}]${eq}]`;
}

export function buildCompileWrapper(code: string): string {
    return [
        `local __cs = ${luaLongString(code)}`,
        `if type(loadstring) ~= "function" then return "__CS_ERR__loadstring is not available on this executor__" end`,
        `local __f, __e = loadstring(__cs)`,
        `if __f then return "__CS_OK__" end`,
        `return "__CS_ERR__" .. tostring(__e) .. "__"`,
    ].join("\n");
}

function clean(raw: string): string {
    return raw.replace(/\\"/g, '"').replace(/\\n/g, " ").replace(/\\\\/g, "\\").trim();
}

export function parseCompileOutput(text: string): CompileOutcome {
    const err = /__CS_ERR__([\s\S]*)__/.exec(text);
    if (err) {
        const message = clean(err[1]!);
        const line = /:(\d+):/.exec(message);
        return { status: "error", message: message.replace(/^\[string "[^"]*"\]:\d+:\s*/, "") || message, line: line ? Number(line[1]) : undefined };
    }
    if (/__CS_OK__/.test(text))
        return { status: "ok" };
    return { status: "skipped", message: `the game returned something unexpected: ${text.slice(0, 100)}` };
}
