import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { getRoutingClientId, resolveTargetClient } from "../../../bridge/handlers/shared/registry.js";
import { toolTextResponse } from "../../factory.js";
import { formatKnowledge, readKnowledge } from "./store.js";

export default function register(server: McpServer): void {
    server.registerTool("recall-game", {
        title: "Read saved findings about a game",
        description: "Return the knowledge saved by remember-game for a game (systems, remotes, key scripts, values, game loop, notes), keyed by placeId. Defaults to the active/pinned client's game. Call this at the start of a task to reuse earlier discovery instead of starting from scratch (orient includes this automatically).",
        inputSchema: z.object({
            placeId: z.number().describe("placeId to read. Defaults to the active/pinned client's current game.").optional(),
        }),
    }, async ({ placeId }) => {
        let resolvedPlaceId = placeId;
        if (resolvedPlaceId === undefined) {
            const target = resolveTargetClient(getRoutingClientId());
            if (target)
                resolvedPlaceId = target.placeId;
        }
        if (resolvedPlaceId === undefined || !(resolvedPlaceId > 0)) {
            return toolTextResponse("No placeId given and no active client to derive one from. Pass placeId, or connect/pin a client first.", {}, true);
        }
        const knowledge = await readKnowledge(resolvedPlaceId);
        if (!knowledge) {
            return toolTextResponse(`No saved knowledge for place ${resolvedPlaceId} yet. Explore the game, then save findings with remember-game.`);
        }
        return toolTextResponse(formatKnowledge(knowledge));
    });
}
