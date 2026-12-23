import type { IncomingMessage, ServerResponse } from "http";
import { getMcpToolCatalog, TOOL_CATEGORIES } from "../../../tools/catalog.js";

export async function GET(_req: IncomingMessage, res: ServerResponse): Promise<void> {
    try {
        const tools = await getMcpToolCatalog();
        const activeCategories = TOOL_CATEGORIES.filter((cat) => tools.some((t) => t.category === cat));
        res.writeHead(200, {
            "Content-Type": "application/json",
            "Cache-Control": "no-store",
        });
        res.end(JSON.stringify({
            count: tools.length,
            categories: activeCategories,
            tools,
        }));
    }
    catch (err) {
        res.writeHead(500, { "Content-Type": "application/json" });
        res.end(JSON.stringify({
            error: `Failed to load MCP tool catalog: ${(err as Error).message || err}`,
        }));
    }
}
