import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { toolTextResponse } from "../../factory.js";
import { MCP_AUTH_TOKEN, PUBLIC_BASE_URL, WS_PORT } from "../../../config.js";

const GITHUB_RAW_BASE =
    "https://raw.githubusercontent.com/voidhub9-dotcom/mcp-mobile/main";

export default function register(server: McpServer): void {
    server.registerTool("get-loadstring", {
        title: "Get Connector Loadstring",
        description:
            "Returns the Luau loadstring to paste into your Roblox executor (Delta, Codex, desktop, etc.) to connect this client to the MCP bridge. " +
            "Supports both 'mobile' (default, serves /mobile-connector.luau with mobile fallbacks & HTTP polling) and 'desktop' (/script.luau). " +
            "Preserves https:// URLs for Railway/cloud deployments and includes a placeholder for MCP_AUTH_TOKEN when server auth is enabled.",
        inputSchema: z.object({
            bridgeHost: z
                .string()
                .describe("Bridge URL or host:port, e.g. 'https://my-app.up.railway.app' or '192.168.1.5:16384'. Leave blank to use the server default.")
                .optional(),
            connector: z
                .enum(["mobile", "desktop"])
                .describe("Which connector script to generate: 'mobile' (default, works on mobile & cloud) or 'desktop'.")
                .optional()
                .default("mobile"),
            source: z
                .enum(["server", "github"])
                .describe("Load the connector directly from this MCP server (default, always matches server version) or from GitHub raw.")
                .optional()
                .default("server"),
        }),
    }, async ({ bridgeHost, connector, source }) => {
        const rawHost = bridgeHost?.trim() || PUBLIC_BASE_URL?.trim() || `http://localhost:${WS_PORT}`;
        const hasScheme = /^https?:\/\//i.test(rawHost);
        const normalizedUrl = (hasScheme ? rawHost : `http://${rawHost}`).replace(/\/+$/, "");
        const bridgeUrlValue = /^https:\/\//i.test(normalizedUrl)
            ? normalizedUrl
            : normalizedUrl.replace(/^http:\/\//i, "");

        const scriptEndpoint = connector === "mobile"
            ? (source === "github" ? `${GITHUB_RAW_BASE}/mobile-connector.luau` : `${normalizedUrl}/mobile-connector.luau`)
            : (source === "github" ? `${GITHUB_RAW_BASE}/connector.luau` : `${normalizedUrl}/script.luau`);

        const lines: string[] = [
            `-- Paste this into your Roblox executor (${connector} connector):`,
            "",
            `getgenv().BridgeURL = "${bridgeUrlValue}"`,
        ];

        if (MCP_AUTH_TOKEN) {
            lines.push(`getgenv().MCP_AUTH_TOKEN = "<YOUR_MCP_AUTH_TOKEN>" -- server auth is enabled`);
        }

        lines.push(`loadstring(game:HttpGet("${scriptEndpoint}"))()`, "");
        lines.push("-- To reconnect after a crash or server change, re-run the same script (or place it in autoexec).");

        return toolTextResponse(lines.join("\n"));
    });
}
