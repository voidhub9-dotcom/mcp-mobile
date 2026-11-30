import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { sendAndWait } from "../../factory.js";
import { maxOutputCharsSchema } from "../../schemas.js";

export default function register(server: McpServer): void {
    server.registerTool("anticheat-bypass", {
        title: "Generate anti-cheat bypass script",
        description: "Detects anti-cheat in the game and generates a tailored, review-first client-side bypass. The emitted script installs ONE idempotent hook set (re-running re-arms, never stacks hooks) gated by a runtime flag you can turn off with getgenv().__ACB.disable(). It blocks Player:Kick and report/flag remote calls (matched by captured reference first, name keyword second), and spoofs movement reads (WalkSpeed/JumpPower/JumpHeight) ONLY to anti-cheat callers (via getcallingscript) using the baseline captured at install, so the player's own code keeps seeing real values. Aggressive mode disconnects only live connections whose function belongs to a detected anti-cheat script. Every capability is probed and the script degrades with a clear message instead of emitting code the executor cannot run. The response includes `applied` (what actually turns on), `executorCapabilities`, detected components, report remotes, and `notes` (limitations, incl. that server-side validation cannot be bypassed from the client). Returns code for review — it is NOT auto-executed. Call scan-anticheat first for a detailed report.",
        inputSchema: z.object({
            mode: z
                .enum(["safe", "aggressive"])
                .describe("safe: hook-based bypass that keeps scripts running but spoofs values. aggressive: disables detected anti-cheat scripts entirely.")
                .optional()
                .default("safe"),
            target: z
                .string()
                .describe("Target anti-cheat script name or 'auto' to auto-detect. Default 'auto'.")
                .optional()
                .default("auto"),
            maxScripts: z
                .number()
                .describe("Max scripts to scan when auto-detecting (5-50). Default 20.")
                .optional()
                .default(20),
            maxOutputChars: maxOutputCharsSchema,
        }),
    }, async ({ mode, target, maxScripts, maxOutputChars }) => sendAndWait({
        type: "anticheat-bypass",
        data: { mode, target, maxScripts },
        maxOutputChars,
        stampClient: true,
        failureMessage: () => "Failed to generate anti-cheat bypass.",
    }));
}
