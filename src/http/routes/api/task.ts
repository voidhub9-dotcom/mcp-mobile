import type { IncomingMessage, ServerResponse } from "http";
import { readActiveTask } from "../../../tools/impl/task/store.js";

// Live view of the AI's current agent loop for the dashboard to poll.
export async function GET(_req: IncomingMessage, res: ServerResponse): Promise<void> {
    const task = await readActiveTask();
    res.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" });
    res.end(JSON.stringify({ task }));
}
