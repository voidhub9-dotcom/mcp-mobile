import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { getRoutingClientId, resolveTargetClient } from "../../../bridge/handlers/shared/registry.js";
import { toolTextResponse } from "../../factory.js";
import { clearKnowledge, formatKnowledge, mergeKnowledge } from "./store.js";

const strArray = z.array(z.string()).optional();

export default function register(server: McpServer): void {
    server.registerTool("remember-game", {
        title: "Save findings about a game",
        description: "Persist what you learned about the current game (systems, remotes, key scripts, important values/offsets, the game loop, and free-form notes) so the NEXT session on this game starts warm instead of re-discovering everything. Keyed by placeId (defaults to the active client's game). Arrays are merged/de-duplicated across calls; `flow` is replaced as a whole ordered sequence. Set clear=true to wipe stale saved knowledge for this placeId first. Call this whenever you confirm something useful — a working remote, a leaderstat path, a confirmed offset, the steps of the game loop. Use recall-game or orient to read it back.",
        inputSchema: z.object({
            placeId: z.number().describe("placeId to attach the knowledge to. Defaults to the active/pinned client's current game.").optional(),
            gameName: z.string().describe("Human-readable game name.").optional(),
            clear: z.boolean().describe("When true, erase existing saved knowledge for this placeId (before applying any new fields passed in the same call).").optional().default(false),
            notes: strArray.describe("Free-form facts worth keeping (one per entry)."),
            systems: strArray.describe("Game systems/mechanics, e.g. 'quest: SubmitQuest handled by ReplicatedStorage.Remotes.Submit'."),
            remotes: strArray.describe("Confirmed remotes, e.g. 'ReplicatedStorage.Remotes.Collect (RemoteEvent, Outgoing, args: itemId)'."),
            scripts: strArray.describe("Key scripts and what they do, e.g. 'ReplicatedStorage.Modules.Shop handles buying'."),
            values: strArray.describe("Important values/paths/offsets, e.g. 'Coins at Players.LocalPlayer.leaderstats.Coins'."),
            flow: strArray.describe("Ordered steps of the game loop (replaces the saved flow)."),
        }),
    }, async ({ placeId, gameName, clear, notes, systems, remotes, scripts, values, flow }) => {
        let resolvedPlaceId = placeId;
        let resolvedName = gameName;
        if (resolvedPlaceId === undefined) {
            const target = resolveTargetClient(getRoutingClientId());
            if (target) {
                resolvedPlaceId = target.placeId;
                resolvedName = resolvedName ?? target.placeName;
            }
        }
        if (resolvedPlaceId === undefined || !(resolvedPlaceId > 0)) {
            return toolTextResponse("No placeId given and no active client to derive one from. Pass placeId, or connect/pin a client first.", {}, true);
        }
        const hasNewData = Boolean(
            (notes && notes.length) ||
            (systems && systems.length) ||
            (remotes && remotes.length) ||
            (scripts && scripts.length) ||
            (values && values.length) ||
            (flow && flow.length),
        );
        if (clear) {
            const removed = await clearKnowledge(resolvedPlaceId);
            if (!hasNewData) {
                return toolTextResponse(
                    removed
                        ? `Cleared saved knowledge for place ${resolvedPlaceId}.`
                        : `No saved knowledge existed for place ${resolvedPlaceId}.`,
                );
            }
        }
        const updated = await mergeKnowledge(resolvedPlaceId, { gameName: resolvedName, notes, systems, remotes, scripts, values, flow });
        return toolTextResponse(`Saved. ${formatKnowledge(updated)}`);
    });
}
