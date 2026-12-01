import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { USER_STOP_MESSAGE, readActiveTask, recordActivity } from "./store.js";

// Tools that must not appear in the feed: the loop's own tools (they are the
// feed), and pure housekeeping that adds noise.
const SKIP = new Set([
    "task-begin", "task-step", "task-status", "task-complete", "task-abort", "task-report",
    "list-clients", "discord-status",
]);

// Short, single-line description of what a call was about, from its input.
const KEYS = ["code", "source", "probe", "nameFilter", "query", "pattern", "selector", "path", "script", "name", "remoteName", "operation", "goal", "placeId", "clientId", "phase"];
export function summarizeInput(input: unknown): string {
    if (!input || typeof input !== "object")
        return "";
    const record = input as Record<string, unknown>;
    for (const key of KEYS) {
        const value = record[key];
        if (typeof value === "string" && value.trim())
            return value.replace(/\s+/g, " ").trim().slice(0, 100);
        if (typeof value === "number")
            return `${key}=${value}`;
    }
    return "";
}

// Wrap registerTool so every tool call made while a task loop is running is
// reported to the dashboard automatically, with no cooperation from the AI.
// Never throws and never delays or alters the tool.
export function installActivityToolHook(server: McpServer): void {
    const original = server.registerTool.bind(server) as (...args: unknown[]) => unknown;
    (server as unknown as { registerTool: (...args: unknown[]) => unknown }).registerTool = (...args: unknown[]) => {
        const name = args[0];
        const cbIndex = args.length - 1;
        const cb = args[cbIndex];
        if (typeof name === "string" && typeof cb === "function" && !SKIP.has(name)) {
            args[cbIndex] = function (this: unknown, ...cbArgs: unknown[]) {
                return (async () => {
                    // The user pressed Stop on the dashboard: refuse the call so the AI
                    // actually stops. Lifted by Clear or by a new task-begin.
                    const task = await readActiveTask().catch(() => null);
                    if (task && task.status === "aborted" && task.endReason === "user") {
                        return { content: [{ type: "text" as const, text: USER_STOP_MESSAGE }], isError: true };
                    }
                    const summary = summarizeInput(cbArgs[0]);
                    let result: unknown;
                    try {
                        result = await (cb as (...a: unknown[]) => unknown).apply(this, cbArgs);
                    }
                    catch (err) {
                        void recordActivity(name, summary, false).catch(() => undefined);
                        throw err;
                    }
                    const failed = Boolean(result && typeof result === "object" && (result as { isError?: boolean }).isError);
                    void recordActivity(name, summary, !failed).catch(() => undefined);
                    return result;
                })();
            };
        }
        return original(...args);
    };
}
