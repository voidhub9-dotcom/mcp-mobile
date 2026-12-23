import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { installPresenceToolHook } from "../discord/tool-hook.js";
import { registerAllTools } from "./index.js";

export interface ToolCatalogEntry {
    name: string;
    title: string;
    description: string;
    category: string;
    categoryOrder: number;
    requiresClient: boolean;
    inputSchema: Record<string, unknown>;
}

export interface CatalogToolImage {
    data: string;
    mimeType: string;
}

export interface CatalogToolCallResult {
    text: string;
    images: CatalogToolImage[];
    isError: boolean;
}

export const TOOL_CATEGORIES = [
    "Discovery & Inspection",
    "Scripts & Code",
    "Execution & Testing",
    "Remotes & Security",
    "GUI & Screenshots",
    "Clients & Control",
    "Knowledge & AI Loop",
    "Other",
] as const;

const CATEGORY_ORDER = new Map<string, number>(
    TOOL_CATEGORIES.map((category, index) => [category, index]),
);

const TOOL_CATEGORY_BY_NAME: Record<string, string> = {
    // Discovery & Inspection
    "orient": "Discovery & Inspection",
    "get-game-info": "Discovery & Inspection",
    "get-player-state": "Discovery & Inspection",
    "get-game-guis": "Discovery & Inspection",
    "find-game-systems": "Discovery & Inspection",
    "trace-game-activity": "Discovery & Inspection",
    "describe-screen": "Discovery & Inspection",
    "search-instances": "Discovery & Inspection",
    "get-descendants-tree": "Discovery & Inspection",
    "inspect-instance": "Discovery & Inspection",
    "watch-instance": "Discovery & Inspection",
    "get-console-output": "Discovery & Inspection",
    "research-game": "Discovery & Inspection",

    // Scripts & Code
    "script-grep": "Scripts & Code",
    "semantic-search-scripts": "Scripts & Code",
    "get-script-content": "Scripts & Code",
    "get-ai-script-context": "Scripts & Code",
    "inspect-module": "Scripts & Code",
    "map-remotes": "Scripts & Code",
    "check-script": "Scripts & Code",

    // Execution & Testing
    "execute": "Execution & Testing",
    "execute-file": "Execution & Testing",
    "get-data-by-code": "Execution & Testing",
    "measure-feature": "Execution & Testing",
    "broadcast-execute": "Execution & Testing",
    "broadcast-get-data": "Execution & Testing",

    // Remotes & Security
    "remote-spy": "Remotes & Security",
    "fire-remote": "Remotes & Security",
    "decrypt-remote": "Remotes & Security",
    "scan-anticheat": "Remotes & Security",
    "anticheat-bypass": "Remotes & Security",

    // GUI & Screenshots
    "click-button": "GUI & Screenshots",
    "type-text-box": "GUI & Screenshots",
    "interact-world": "GUI & Screenshots",
    "client-screenshot": "GUI & Screenshots",
    "screenshot-window": "GUI & Screenshots",
    "list-roblox-windows": "GUI & Screenshots",

    // Clients & Control
    "list-clients": "Clients & Control",
    "set-active-client": "Clients & Control",
    "pin-client": "Clients & Control",
    "unpin-client": "Clients & Control",
    "get-client-capabilities": "Clients & Control",
    "get-connector-health": "Clients & Control",
    "get-loadstring": "Clients & Control",
    "get-session-alerts": "Clients & Control",
    "create-diagnostic-snapshot": "Clients & Control",
    "anti-afk": "Clients & Control",
    "server-hop": "Clients & Control",
    "phone-shell": "Clients & Control",
    "discord-status": "Clients & Control",

    // Knowledge & AI Loop
    "remember-game": "Knowledge & AI Loop",
    "recall-game": "Knowledge & AI Loop",
    "task-begin": "Knowledge & AI Loop",
    "task-step": "Knowledge & AI Loop",
    "task-report": "Knowledge & AI Loop",
    "task-status": "Knowledge & AI Loop",
    "task-complete": "Knowledge & AI Loop",
    "task-abort": "Knowledge & AI Loop",
};

const SERVER_OR_OFFLINE_TOOLS = new Set([
    "orient",
    "research-game",
    "check-script",
    "screenshot-window",
    "list-roblox-windows",
    "list-clients",
    "set-active-client",
    "pin-client",
    "unpin-client",
    "get-connector-health",
    "get-loadstring",
    "get-session-alerts",
    "create-diagnostic-snapshot",
    "phone-shell",
    "discord-status",
    "remember-game",
    "recall-game",
    "task-begin",
    "task-step",
    "task-report",
    "task-status",
    "task-complete",
    "task-abort",
]);

const ACRONYMS: Record<string, string> = {
    ai: "AI",
    afk: "AFK",
    gui: "GUI",
    guis: "GUIs",
    id: "ID",
    mcp: "MCP",
    rpc: "RPC",
    ui: "UI",
};

function formatToolTitle(name: string, explicitTitle?: string): string {
    if (explicitTitle && explicitTitle.trim()) {
        return explicitTitle.trim();
    }
    return name
        .split("-")
        .filter(Boolean)
        .map((part) => ACRONYMS[part.toLowerCase()] ?? (part.charAt(0).toUpperCase() + part.slice(1)))
        .join(" ");
}

let clientPromise: Promise<Client> | null = null;
let catalogPromise: Promise<ToolCatalogEntry[]> | null = null;

async function getCatalogClient(): Promise<Client> {
    if (!clientPromise) {
        clientPromise = (async () => {
            const internalServer = new McpServer(
                { name: "roblox-mcp-catalog", version: "2.0.0" },
                { instructions: "Internal MCP server for dashboard tool discovery and execution." },
            );
            installPresenceToolHook(internalServer);
            registerAllTools(internalServer);
            const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
            const client = new Client({ name: "dashboard-tool-runner", version: "1.0.0" }, { capabilities: {} });
            await internalServer.connect(serverTransport);
            await client.connect(clientTransport);
            return client;
        })().catch((err) => {
            clientPromise = null;
            throw err;
        });
    }
    return clientPromise;
}

export async function getMcpToolCatalog(): Promise<ToolCatalogEntry[]> {
    if (!catalogPromise) {
        catalogPromise = (async () => {
            const client = await getCatalogClient();
            const listed = await client.listTools();
            const entries: ToolCatalogEntry[] = listed.tools.map((tool) => {
                const category = TOOL_CATEGORY_BY_NAME[tool.name] ?? "Other";
                return {
                    name: tool.name,
                    title: formatToolTitle(tool.name, tool.title),
                    description: tool.description ?? "",
                    category,
                    categoryOrder: CATEGORY_ORDER.get(category) ?? TOOL_CATEGORIES.length,
                    requiresClient: !SERVER_OR_OFFLINE_TOOLS.has(tool.name),
                    inputSchema: (tool.inputSchema as Record<string, unknown>) ?? {
                        type: "object",
                        properties: {},
                    },
                };
            });
            entries.sort((a, b) => {
                if (a.categoryOrder !== b.categoryOrder) {
                    return a.categoryOrder - b.categoryOrder;
                }
                return a.name.localeCompare(b.name);
            });
            return entries;
        })().catch((err) => {
            catalogPromise = null;
            throw err;
        });
    }
    return catalogPromise;
}

export async function getMcpToolMap(): Promise<Map<string, ToolCatalogEntry>> {
    const catalog = await getMcpToolCatalog();
    return new Map(catalog.map((entry) => [entry.name, entry]));
}

export async function getRegisteredToolNames(): Promise<string[]> {
    const catalog = await getMcpToolCatalog();
    return catalog.map((entry) => entry.name);
}

export async function callCatalogTool(
    name: string,
    args: Record<string, unknown> = {},
): Promise<CatalogToolCallResult> {
    try {
        const client = await getCatalogClient();
        const result = await client.callTool({ name, arguments: args });
        const textParts: string[] = [];
        const images: CatalogToolImage[] = [];
        for (const block of (result.content ?? []) as Array<Record<string, unknown>>) {
            if (block.type === "text" && typeof block.text === "string") {
                textParts.push(block.text);
            }
            else if (block.type === "image" && typeof block.data === "string") {
                images.push({
                    data: block.data,
                    mimeType: typeof block.mimeType === "string" ? block.mimeType : "image/png",
                });
            }
        }
        const text = textParts.join("\n\n") || (images.length > 0 ? `Returned ${images.length} image(s).` : "(no output)");
        return {
            text,
            images,
            isError: Boolean(result.isError),
        };
    }
    catch (err) {
        return {
            text: err instanceof Error ? err.message : String(err),
            images: [],
            isError: true,
        };
    }
}
