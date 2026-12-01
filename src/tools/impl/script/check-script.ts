import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { sendAndWait, toolTextResponse } from "../../factory.js";
import { maxOutputCharsSchema } from "../../schemas.js";
import { MAX_COMPILE_CHARS, buildCompileWrapper, parseCompileOutput } from "./compile-check.js";
import { type CompileOutcome, formatReport, lintScript } from "./script-lint.js";

export default function register(server: McpServer): void {
    server.registerTool("check-script", {
        title: "Check a script for bugs before running it",
        description: "Catch the AI's own bugs BEFORE running or delivering a script. Does two things in one call: (1) STATIC CHECKS for the failures that actually break exploit scripts: infinite loops that never yield (freeze the game), `while true` loops that cannot be stopped on unload, remotes fired every frame, InvokeServer without pcall, connections that are never disconnected, mistyped globals (`workpsace`) and mistyped services (`GetService(\"Playrs\")`), too many locals in one function, unbalanced `end`s; (2) a REAL COMPILE CHECK: the script is sent to the connected game, which compiles it with its own Luau compiler WITHOUT running it, so syntax errors come back with the exact line. Set forDelivery=true for the final pass: it also flags comments and `queue_on_teleport`. The static checks are heuristic and cannot know whether remote names or payloads are right: confirm those with map-remotes and remote-spy. Run it after writing or changing a script, and always before delivering.",
        inputSchema: z.object({
            code: z.string().describe("The full script source to check."),
            forDelivery: z.boolean().describe("Final check before handing the script over: also flags comments and queue_on_teleport (persistence). Default false.").optional().default(false),
            compile: z.boolean().describe("Also compile it in the connected game (needs a client; nothing is executed). Default true.").optional().default(true),
            maxOutputChars: maxOutputCharsSchema,
        }),
    }, async ({ code, forDelivery, compile, maxOutputChars }) => {
        if (!code.trim())
            return toolTextResponse("Provide the script source in `code`.", {}, true);

        const lint = lintScript(code, { forDelivery });

        let outcome: CompileOutcome = { status: "skipped", message: "compile check turned off" };
        if (compile) {
            if (code.length > MAX_COMPILE_CHARS) {
                outcome = { status: "skipped", message: `script is ${code.length} characters; the compile check is limited to ${MAX_COMPILE_CHARS}` };
            }
            else {
                const res = await sendAndWait({
                    type: "get-data-by-code",
                    data: { source: buildCompileWrapper(code) },
                    timeoutMs: 20_000,
                    maxOutputChars: 4000,
                });
                const text = (res.content as { text?: string }[])?.map((c) => c.text ?? "").join("") ?? "";
                if (res.isError) {
                    outcome = /No Roblox client connected|Invalid client/.test(text)
                        ? { status: "skipped", message: "no game connected, so the compile check was skipped; the static checks still ran" }
                        : { status: "skipped", message: `the compile check could not run: ${text.slice(0, 120)}` };
                }
                else
                    outcome = parseCompileOutput(text);
            }
        }

        const errors = lint.issues.filter((i) => i.severity === "error").length;
        const failed = outcome.status === "error" || errors > 0;
        return toolTextResponse(formatReport(lint, outcome, code), {
            maxOutputChars,
            truncationHint: "Fix the first errors and run check-script again.",
        }, failed);
    });
}
