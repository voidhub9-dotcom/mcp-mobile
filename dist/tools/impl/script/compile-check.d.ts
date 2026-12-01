import type { CompileOutcome } from "./script-lint.js";
export declare const MAX_COMPILE_CHARS = 200000;
export declare function luaLongString(code: string): string;
export declare function buildCompileWrapper(code: string): string;
export declare function parseCompileOutput(text: string): CompileOutcome;
