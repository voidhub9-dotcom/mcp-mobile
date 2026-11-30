import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import crypto from "crypto";
import { WebSocket } from "ws";
import { z } from "zod";
import { getInstanceRole, getRelaySocket, GetResponseOfIdFromClient, } from "../../../bridge/handlers/shared/communication.js";
import { resolveTargetClient, setPinnedClientId } from "../../../bridge/handlers/shared/registry.js";
import { toolTextResponse } from "../../factory.js";
import { NO_CLIENT_ERROR } from "../../errors.js";
export default function register(server: McpServer): void {
    server.registerTool("pin-client", {
        title: "Pin a Roblox client",
        description: "Lock EVERY future Roblox tool call to one specific connected client. While a client is pinned the server never falls back to or switches to a different client (for example one that is now in another game) — if the pinned client disconnects, tool calls fail loudly instead of silently running somewhere else. Use list-clients to get clientIds. Call unpin-client to release.",
        inputSchema: z.object({
            clientId: z
                .string()
                .describe("The client ID to pin. Use list-clients to get available client IDs."),
        }),
    }, async ({ clientId }) => {
        const normalizedClientId = clientId.trim();
        if (getInstanceRole() === "secondary") {
            // Validate against the primary (which owns the registry), then pin the
            // canonical id locally so this instance's routing is locked to it.
            const id = crypto.randomUUID();
            const socket = getRelaySocket();
            if (socket && socket.readyState === WebSocket.OPEN) {
                socket.send(JSON.stringify({
                    id,
                    type: "set-active-client",
                    targetClientId: normalizedClientId,
                }));
                const response = await GetResponseOfIdFromClient(id);
                if (response?.error || !response?.output) {
                    return toolTextResponse(response?.error ?? "Failed to pin client.", {}, true);
                }
                const selectedClientId = typeof response.clientId === "string" ? response.clientId : normalizedClientId;
                setPinnedClientId(selectedClientId, { remote: true });
                return toolTextResponse(`Pinned to client ${selectedClientId}. All tool calls will route here until you call unpin-client.`);
            }
            return NO_CLIENT_ERROR;
        }
        const target = resolveTargetClient(normalizedClientId);
        if (!target) {
            return toolTextResponse(`Invalid or inactive client ID: ${normalizedClientId}. Use list-clients to get active client IDs.`, {}, true);
        }
        setPinnedClientId(target.clientId);
        return toolTextResponse(`Pinned to client ${target.clientId} ` +
            `(${target.username} @ ${target.placeName}, ${target.transport}). ` +
            `All tool calls will route here until you call unpin-client; the server will not switch to another client.`);
    });
}
