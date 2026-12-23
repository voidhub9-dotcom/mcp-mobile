import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { getRoutingClientId, resolveTargetClient } from "../../../bridge/handlers/shared/registry.js";
import { toolTextResponse } from "../../factory.js";
import { INVALID_CLIENT_ERROR, NO_CLIENT_ERROR } from "../../errors.js";
export default function register(server: McpServer): void {
    server.registerTool("get-client-capabilities", {
        title: "Get Active Client Capabilities",
        description: "Returns the capability profile of the active/pinned (or specified) Roblox client, including executor name, platform (mobile/desktop), and which APIs are available (loadstring, request, WebSocket, decompile, getscripts, firesignal, hookmetamethod, etc.). Use this to determine which tools will work on the connected client, especially for mobile executors with limited API support.",
        inputSchema: z.object({
            clientId: z.string().describe("Optional client ID to inspect. Defaults to the active/pinned client.").optional(),
        }),
    }, async ({ clientId }) => {
        const requestedId = clientId?.trim() || getRoutingClientId();
        const target = resolveTargetClient(requestedId);
        if (!target)
            return requestedId ? INVALID_CLIENT_ERROR : NO_CLIENT_ERROR;
        const lines: string[] = [];
        lines.push(`Client: ${target.clientId}`);
        lines.push(`Username: ${target.username}`);
        lines.push(`Place: ${target.placeName} (${target.placeId})`);
        lines.push(`Transport: ${target.transport}`);
        lines.push(`Mobile: ${target.mobile ? "Yes" : "No"}`);
        if (target.executor || target.platform) {
            lines.push(`Executor: ${target.executor ?? "Unknown"}`);
            lines.push(`Platform: ${target.platform ?? "Unknown"}`);
        }
        if (target.capabilities) {
            lines.push("");
            lines.push("Capabilities:");
            const capNames = Object.keys(target.capabilities).sort();
            for (const name of capNames) {
                const available = target.capabilities[name];
                lines.push(`  ${available ? "[OK]" : "[--]"} ${name}`);
            }
            lines.push("");
            lines.push("Tool Availability:");
            const caps = target.capabilities;
            const hasLoadstring = !!caps.loadstring;
            const hasDecompile = !!(caps.decompile || caps.getscriptbytecode);
            const hasHooks = !!(caps.hookmetamethod || caps.getrawmetatable);
            const toolChecks: Array<{
                tool: string;
                available: boolean;
                reason?: string;
            }> = [
                { tool: "orient / get-game-info / get-player-state / get-game-guis", available: true },
                { tool: "describe-screen", available: true, reason: "text stand-in when screenshots are unavailable" },
                { tool: "execute / get-data-by-code", available: hasLoadstring },
                { tool: "inspect-instance / fire-remote / interact-world / watch-instance", available: hasLoadstring },
                { tool: "inspect-module", available: hasLoadstring, reason: "GC/upvalue modes also use getgc/debug.getupvalues when present" },
                { tool: "get-console-output", available: true },
                { tool: "search-instances / get-descendants-tree", available: hasLoadstring },
                { tool: "get-script-content", available: hasDecompile },
                { tool: "script-grep / map-remotes", available: !!caps.getscripts && hasDecompile },
                { tool: "check-script", available: true, reason: hasLoadstring ? "static lint + live Luau compile" : "static lint only" },
                { tool: "measure-feature / server-hop / anti-afk", available: hasLoadstring },
                { tool: "remote-spy / decrypt-remote", available: hasLoadstring && hasHooks, reason: hasHooks ? undefined : "needs hookmetamethod or getrawmetatable" },
                { tool: "scan-anticheat / anticheat-bypass", available: hasLoadstring },
                { tool: "type-text-box", available: true },
                { tool: "click-button", available: !!caps.firesignal || !!caps.VirtualInputManager },
                { tool: "client-screenshot", available: !!caps.screenshot || !!caps.takescreenshot || !!caps.screenshot_protocol, reason: "requires screenshot(), takescreenshot(), or executor screenshot:// support — on Windows the server falls back to an OS-level screenshot when the executor can't capture" },
                { tool: "screenshot-window", available: !target.mobile, reason: target.mobile ? "Use client-screenshot on mobile." : undefined },
            ];
            for (const { tool, available, reason } of toolChecks) {
                const status = available ? "[OK]" : "[NA]";
                const suffix = reason ? ` (${reason})` : "";
                lines.push(`  ${status} ${tool}${suffix}`);
            }
        }
        else {
            lines.push("");
            lines.push("Capabilities: Not reported (desktop client or older connector version)");
            lines.push("All tools should be available.");
        }
        return toolTextResponse(lines.join("\n"));
    });
}
