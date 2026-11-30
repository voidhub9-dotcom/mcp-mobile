import type { IncomingMessage, ServerResponse } from "http";
import { getRoutingClientId, resolveTargetClient } from "../../../bridge/handlers/shared/registry.js";
import { readActiveTask } from "../../../tools/impl/task/store.js";
import { readKnowledge } from "../../../tools/impl/knowledge/store.js";

// Live view of the AI's current agent loop for the dashboard to poll: the task
// itself, the client it is driving, and what has been saved to that game's
// knowledge so far.
export async function GET(_req: IncomingMessage, res: ServerResponse): Promise<void> {
    const task = await readActiveTask();
    const target = resolveTargetClient(getRoutingClientId());
    const client = target ? { username: target.username, placeName: target.placeName, placeId: target.placeId } : null;

    const items: { k: string; v: string }[] = [];
    const placeId = task?.placeId ?? target?.placeId;
    if (placeId) {
        const knowledge = await readKnowledge(placeId);
        if (knowledge) {
            const take = (label: string, list: string[], n: number) => {
                for (const v of list.slice(-n))
                    items.push({ k: label, v });
            };
            take("note", knowledge.notes, 2);
            take("remote", knowledge.remotes, 2);
            take("value", knowledge.values, 1);
            take("system", knowledge.systems, 1);
        }
    }
    res.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" });
    res.end(JSON.stringify({ task, client, knowledge: items }));
}
