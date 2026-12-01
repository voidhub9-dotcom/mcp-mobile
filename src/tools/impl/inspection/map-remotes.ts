import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { clientStampPrefix, isSecondaryRelay, relayToolToApi, toolTextResponse } from "../../factory.js";
import { maxOutputCharsSchema } from "../../schemas.js";
import { buildRemoteReport } from "../script/remote-report.js";
import { fetchScriptSearchIndex } from "./script-sources.js";

export default function register(server: McpServer): void {
    server.registerTool("map-remotes", {
        title: "Map the game's remotes and exact payloads",
        description: "One call that answers 'how does this game talk to its server?': reads every client script the MCP has received and lists each remote with every place it is called, the EXACT arguments as written in the code (e.g. `FireServer(coin.Name, true)`), which function calls it, and what handles it on the client (OnClientEvent / OnClientInvoke parameters). Resolves aliases like `local Remotes = ReplicatedStorage:WaitForChild(\"Remotes\")`. Use this FIRST when building any feature that fires remotes (auto farm, buy, collect, attack) instead of guessing names and payloads. Limits: only client-side scripts are visible, so what the server does is unknown, and arguments are shown as written (variables are not resolved). Confirm real values with remote-spy. Use nameFilter to focus (e.g. 'collect').",
        inputSchema: z.object({
            nameFilter: z.string().describe("Only remotes whose name or path contains this text (case-insensitive), e.g. 'collect' or 'shop'.").optional(),
            limit: z.number().describe("Max remotes to list (1-200, default 40).").optional().default(40),
            examples: z.number().describe("Max distinct call shapes shown per remote (1-10, default 4).").optional().default(4),
            allowIncomplete: z.boolean().describe("Run even while the client is still uploading script sources (results may be partial).").optional().default(false),
            maxOutputChars: maxOutputCharsSchema,
        }),
    }, async (options) => {
        if (isSecondaryRelay()) {
            return relayToolToApi("map-remotes", {
                nameFilter: options.nameFilter,
                limit: options.limit,
                examples: options.examples,
                allowIncomplete: options.allowIncomplete,
                maxOutputChars: options.maxOutputChars,
            });
        }
        const found = fetchScriptSearchIndex({ allowIncomplete: options.allowIncomplete });
        if (!found.ok)
            return found.response;
        const { index } = found;
        const partial = index.hasFinishedMapping
            ? undefined
            : `PARTIAL: only ${index.mappedSources} of ${index.sourcesToMap} script sources have arrived so far. Run again in a moment for the full picture.`;
        const text = clientStampPrefix() + buildRemoteReport(index.scripts, options, partial);
        return toolTextResponse(text, {
            maxOutputChars: options.maxOutputChars,
            truncationHint: "Use nameFilter, a lower limit or fewer examples to narrow the report.",
        });
    });
}
