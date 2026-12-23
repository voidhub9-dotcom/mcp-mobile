import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { describeResponse, sendAndWait } from "../../factory.js";
import { maxOutputCharsSchema } from "../../schemas.js";

export default function register(server: McpServer): void {
    server.registerTool("describe-screen", {
        title: "Describe what's on screen (text stand-in for a screenshot)",
        description: "Return a compact text description of the current screen for executors that cannot capture pixels (e.g. Delta and most mobile executors): the player HUD (health, walkspeed, position, equipped tool, leaderstats), every visible UI element (buttons/labels/textboxes with their text and screen quadrant like top-left/center), and on-screen world entities (players/NPCs) placed by screen quadrant with distance, via WorldToViewportPoint. Use this instead of client-screenshot when screenshots are unavailable — it tells you what the player is looking at and where things are, which is what you need to act.",
        inputSchema: z.object({
            maxItems: z
                .number()
                .describe("Max UI elements and max entities to list (5-120, default 40).")
                .optional()
                .default(40),
            maxOutputChars: maxOutputCharsSchema,
        }),
    }, async ({ maxItems, maxOutputChars }) => sendAndWait({
        type: "describe-screen",
        data: { maxItems },
        timeoutMs: 20_000,
        maxOutputChars,
        stampClient: true,
        failureMessage: (response) => "Failed to describe the screen: " + describeResponse(response),
    }));
}
