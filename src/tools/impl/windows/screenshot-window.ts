import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { BASE_URL, WS_PORT } from "../../../config.js";
import { getInstanceRole } from "../../../bridge/handlers/shared/communication.js";
import { isSupported, performScreenshot, type ScreenshotResult, } from "../../../platform/windows-screenshot.js";
import { buildScreenshotDiagnosis } from "../inspection/client-screenshot.js";
import { exportImageToPasteVoid } from "../../../shared/paste-void.js";

type ToolContent =
    | { type: "text"; text: string }
    | { type: "image"; data: string; mimeType: string };

export default function register(server: McpServer): void {
    server.registerTool("screenshot-window", {
        title: "Take a screenshot of a Roblox window",
        description: "Capture an actual OS screenshot of a Roblox window via Windows APIs (requires this MCP server to be running on the same Windows PC as Roblox; no executor support needed). Returns a downscaled JPEG. Set exportToPasteVoid=true to also upload it to paste-void and get back a shareable https link — useful when the chat cannot render inline images, or to hand the user a link. Provide pid when multiple windows are open; secondary servers relay capture to the primary host.",
        inputSchema: z.object({
            pid: z
                .number()
                .describe("The PID (process ID) of the Roblox window to capture. If omitted and only one Roblox window exists, it is captured automatically. If multiple windows exist and no pid is provided, the tool returns a list of windows for disambiguation.")
                .optional(),
            maxWidth: z
                .number()
                .describe("Maximum image width in pixels; the screenshot is downscaled to this (default: 1280). Lower values cost fewer vision tokens.")
                .optional()
                .default(1280),
            exportToPasteVoid: z
                .boolean()
                .describe("Upload the screenshot to paste-void and include the hosted https link in the response (in addition to the inline image). Use when the user wants a shareable link or the chat can't show inline images.")
                .optional()
                .default(false),
        }),
    }, async ({ pid, maxWidth, exportToPasteVoid }) => {
        if (getInstanceRole() === "secondary") {
            try {
                const primaryBase = BASE_URL ? BASE_URL.replace(/\/$/, "") : `http://localhost:${WS_PORT}`;
                const targetUrl = primaryBase + "/api/screenshot";
                const resp = await fetch(targetUrl, {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ pid, maxWidth }),
                });
                const result = (await resp.json()) as ScreenshotResult;
                return await renderScreenshotResult(result, exportToPasteVoid);
            }
            catch (err) {
                return {
                    content: [{ type: "text" as const, text: `Failed to relay screenshot to primary: ${(err as Error).message || err}` }],
                    isError: true,
                };
            }
        }
        if (!isSupported()) {
            try {
                const { sendAndWait, stripClientStamp } = await import("../../factory.js");
                const result = await sendAndWait({
                    type: "client-screenshot",
                    data: { maxWidth, quality: 80 },
                    timeoutMs: 30000,
                    stampClient: true,
                    skipTruncation: true,
                    failureMessage: () => buildScreenshotDiagnosis(),
                });
                if (result.isError)
                    return result;
                const text = (result.content as { type: string; text?: string }[])
                    ?.filter((c) => c.type === "text")
                    .map((c) => c.text ?? "")
                    .join("");
                const cleanText = stripClientStamp(text).trim();
                try {
                    const parsed = JSON.parse(cleanText) as { imageUrl?: string; imageBase64?: string; mimeType?: string };
                    if (parsed.imageUrl) {
                        const imgRes = await fetch(parsed.imageUrl);
                        if (imgRes.ok) {
                            const b64 = Buffer.from(await imgRes.arrayBuffer()).toString("base64");
                            return await finishImage(b64, parsed.mimeType ?? "image/png", exportToPasteVoid, `In-game screenshot captured (${parsed.imageUrl}).`);
                        }
                        return { content: [{ type: "text" as const, text: `Screenshot URL: ${parsed.imageUrl}` }] };
                    }
                    if (parsed.imageBase64) {
                        return await finishImage(parsed.imageBase64, parsed.mimeType ?? "image/png", exportToPasteVoid, "In-game screenshot captured.");
                    }
                } catch {
                }
                const match = cleanText.match(/data:image\/([a-z]+);base64,([A-Za-z0-9+/=]+)/);
                if (match)
                    return await finishImage(match[2]!, `image/${match[1]}`, exportToPasteVoid, "In-game screenshot captured.");
                return result;
            }
            catch {
                return { content: [{ type: "text" as const, text: buildScreenshotDiagnosis() }], isError: true };
            }
        }
        try {
            return await renderScreenshotResult(performScreenshot(pid, maxWidth), exportToPasteVoid);
        }
        catch (err) {
            return {
                content: [{ type: "text" as const, text: `Screenshot failed: ${(err as Error).message || err}\n\n${buildScreenshotDiagnosis()}` }],
                isError: true,
            };
        }
    });
}

// Upload the captured image to paste-void (when asked) and return the hosted
// link alongside the inline image, so the AI can both show it and share a URL.
async function finishImage(data: string, mimeType: string, exportToPasteVoid: boolean, caption: string) {
    if (exportToPasteVoid) {
        const upload = await exportImageToPasteVoid(data, mimeType);
        const note = upload.ok && upload.url
            ? `${caption} Shareable link: ${upload.url}`
            : `${caption} (paste-void upload failed: ${upload.error ?? "unknown error"})`;
        return { content: [{ type: "text", text: note }, { type: "image", data, mimeType }] as ToolContent[] };
    }
    return { content: [{ type: "text", text: caption }, { type: "image", data, mimeType }] as ToolContent[] };
}

async function renderScreenshotResult(result: ScreenshotResult, exportToPasteVoid: boolean) {
    if (result.error)
        return { content: [{ type: "text" as const, text: result.error }], isError: true };
    if (result.needsDisambiguation && result.windows) {
        const listing = result.windows.map((w) => `  - PID ${w.pid} - "${w.title}"`).join("\n");
        return {
            content: [{
                type: "text" as const,
                text: "Multiple Roblox windows were found. Re-call this tool with the `pid` parameter set to the correct process:\n\n" + listing,
            }],
        };
    }
    if (result.imageBase64)
        return await finishImage(result.imageBase64, result.mimeType ?? "image/jpeg", exportToPasteVoid, "Screenshot captured.");
    return { content: [{ type: "text" as const, text: "Screenshot failed: unexpected result." }], isError: true };
}
