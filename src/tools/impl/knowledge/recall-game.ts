import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { getRoutingClientId, resolveTargetClient } from "../../../bridge/handlers/shared/registry.js";
import { toolTextResponse } from "../../factory.js";
import { formatKnowledge, listKnowledge, readKnowledge } from "./store.js";

export default function register(server: McpServer): void {
    server.registerTool("recall-game", {
        title: "Read saved findings about a game",
        description: "Return the knowledge saved by remember-game for a game (systems, remotes, key scripts, values, game loop, notes), keyed by placeId. Defaults to the active/pinned client's game. Set listAll=true to list every game that has saved knowledge on this server. Call this at the start of a task to reuse earlier discovery instead of starting from scratch (orient includes this automatically).",
        inputSchema: z.object({
            placeId: z.number().describe("placeId to read. Defaults to the active/pinned client's current game.").optional(),
            listAll: z.boolean().describe("When true, list all games with saved knowledge instead of reading one placeId.").optional().default(false),
        }),
    }, async ({ placeId, listAll }) => {
        if (listAll) {
            const all = await listKnowledge();
            if (all.length === 0) {
                return toolTextResponse("No saved game knowledge yet. Use remember-game to persist confirmed findings.");
            }
            const lines = [`Saved knowledge for ${all.length} game(s):`, ""];
            for (const k of all) {
                const counts = [
                    k.flow.length ? `${k.flow.length} flow` : null,
                    k.systems.length ? `${k.systems.length} systems` : null,
                    k.remotes.length ? `${k.remotes.length} remotes` : null,
                    k.scripts.length ? `${k.scripts.length} scripts` : null,
                    k.values.length ? `${k.values.length} values` : null,
                    k.notes.length ? `${k.notes.length} notes` : null,
                ].filter(Boolean).join(", ");
                lines.push(`- ${k.gameName ?? "Unknown game"} (placeId=${k.placeId}) — ${counts} [updated ${k.updatedAt}]`);
            }
            return toolTextResponse(lines.join("\n"));
        }
        let resolvedPlaceId = placeId;
        if (resolvedPlaceId === undefined) {
            const target = resolveTargetClient(getRoutingClientId());
            if (target)
                resolvedPlaceId = target.placeId;
        }
        if (resolvedPlaceId === undefined || !(resolvedPlaceId > 0)) {
            return toolTextResponse("No placeId given and no active client to derive one from. Pass placeId, set listAll=true, or connect/pin a client first.", {}, true);
        }
        const knowledge = await readKnowledge(resolvedPlaceId);
        if (!knowledge) {
            return toolTextResponse(`No saved knowledge for place ${resolvedPlaceId} yet. Explore the game, then save findings with remember-game.`);
        }
        return toolTextResponse(formatKnowledge(knowledge));
    });
}
