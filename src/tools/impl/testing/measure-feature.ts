import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { sendAndWait, threadIdentityPreamble, toolTextResponse } from "../../factory.js";
import { threadContextSchema } from "../../schemas.js";
import { formatMeasurement, parseActionOutput, parseProbeOutput, runMeasurement, wrapAction, wrapProbe } from "./measure.js";

const MAX_TOTAL_SECONDS = 150;

interface ToolExtra {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    sendNotification?: (n: any) => Promise<void>;
    _meta?: { progressToken?: string | number };
}

export default function register(server: McpServer): void {
    server.registerTool("measure-feature", {
        title: "Measure a feature with numbers",
        description: "Test a feature in ONE call instead of many: reads a value with the feature OFF (baseline), runs your enable code, keeps reading while it is ON, runs your disable code, then keeps reading to confirm it STOPPED. Returns the readings and the rate per minute for each phase, so you can judge against your pass condition with real numbers (coins per minute, kills, studs moved). The value must be a number you can read, e.g. `return game.Players.LocalPlayer.leaderstats.Coins.Value`. Always runs your disable code at the end, even after an error. Takes about baseline + duration + settle seconds in total (default about 50), so keep durations short. The result is measurements only, not a verdict. Pin the client first with pin-client.",
        inputSchema: z.object({
            probe: z.string().describe("Luau that returns ONE number to track, e.g. `return game.Players.LocalPlayer.leaderstats.Coins.Value`. A bare expression also works."),
            enableCode: z.string().describe("Luau that turns the feature on, e.g. `getgenv().ApertureGame.UI:set('AutoFarm', true)`."),
            disableCode: z.string().describe("Luau that turns the feature off again."),
            baselineSeconds: z.number().describe("Seconds to read with the feature OFF (2-60, default 10).").optional().default(10),
            durationSeconds: z.number().describe("Seconds to read with the feature ON (4-150, default 30).").optional().default(30),
            settleSeconds: z.number().describe("Seconds to read after turning it OFF, to confirm it stopped (2-30, default 6).").optional().default(6),
            intervalSeconds: z.number().describe("Seconds between readings (1-15, default 3).").optional().default(3),
            threadContext: threadContextSchema,
        }),
    }, async ({ probe, enableCode, disableCode, baselineSeconds, durationSeconds, settleSeconds, intervalSeconds, threadContext }, extra: ToolExtra) => {
        const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, Number.isFinite(v) ? v : lo));
        const opts = {
            baselineSeconds: clamp(baselineSeconds, 2, 60),
            durationSeconds: clamp(durationSeconds, 4, 150),
            settleSeconds: clamp(settleSeconds, 2, 30),
            intervalSeconds: clamp(intervalSeconds, 1, 15),
        };
        const total = opts.baselineSeconds + opts.durationSeconds + opts.settleSeconds;
        if (total > MAX_TOTAL_SECONDS)
            return toolTextResponse(`Too long: baseline + duration + settle is ${total}s, the limit is ${MAX_TOTAL_SECONDS}s. Shorten the durations.`, {}, true);
        if (!probe.trim() || !enableCode.trim() || !disableCode.trim())
            return toolTextResponse("probe, enableCode and disableCode must all be non-empty.", {}, true);

        const token = extra?._meta?.progressToken;
        let step = 0;
        const progress = (message: string) => {
            step += 1;
            if (token === undefined || !extra.sendNotification)
                return;
            void extra.sendNotification({ method: "notifications/progress", params: { progressToken: token, progress: step, total: 6, message } }).catch(() => undefined);
        };

        const call = async (code: string, timeoutMs: number): Promise<string | { error: string }> => {
            const res = await sendAndWait({
                type: "get-data-by-code",
                data: { source: `${threadIdentityPreamble(threadContext)}\n${code}` },
                timeoutMs,
                maxOutputChars: 4000,
            });
            const text = (res.content as { text?: string }[])?.map((c) => c.text ?? "").join("") ?? "";
            return res.isError ? { error: text.slice(0, 200) } : text;
        };

        const wrappedProbe = wrapProbe(probe);
        const result = await runMeasurement(opts, {
            probe: async () => {
                const out = await call(wrappedProbe, 10_000);
                return typeof out === "string" ? parseProbeOutput(out) : { error: out.error };
            },
            run: async (which) => {
                const out = await call(wrapAction(which === "enable" ? enableCode : disableCode), 15_000);
                return typeof out === "string" ? parseActionOutput(out) : { ok: false, error: out.error };
            },
            now: () => Date.now(),
            sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
            progress,
        });
        return toolTextResponse(formatMeasurement(result, probe), { maxOutputChars: 6000 }, !result.ok);
    });
}
