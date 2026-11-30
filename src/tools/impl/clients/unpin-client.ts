import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { clearPinnedClient } from "../../../bridge/handlers/shared/registry.js";
import { toolTextResponse } from "../../factory.js";
export default function register(server: McpServer): void {
    server.registerTool("unpin-client", {
        title: "Unpin the Roblox client",
        description: "Release a pin set by pin-client. After this, tool calls use the active client again and the server may fall back to other connected clients as before.",
    }, async () => {
        const previous = clearPinnedClient();
        if (!previous) {
            return toolTextResponse("No client was pinned.");
        }
        return toolTextResponse(`Unpinned client ${previous}. Tool calls are no longer locked to it.`);
    });
}
