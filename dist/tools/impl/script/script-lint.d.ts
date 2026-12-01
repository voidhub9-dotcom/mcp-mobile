export type Severity = "error" | "warn" | "info";
export interface Issue {
    id: string;
    severity: Severity;
    line: number;
    message: string;
    fix?: string;
}
export interface LintOptions {
    forDelivery?: boolean;
}
export interface LintResult {
    issues: Issue[];
    stats: {
        lines: number;
        tokens: number;
        functions: number;
        loops: number;
    };
}
export declare function lintScript(src: string, options?: LintOptions): LintResult;
export interface CompileOutcome {
    status: "ok" | "error" | "skipped";
    message?: string;
    line?: number;
}
export declare function formatReport(result: LintResult, compile: CompileOutcome, src: string): string;
