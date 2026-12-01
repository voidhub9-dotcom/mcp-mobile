import type { IncomingMessage, ServerResponse } from "http";
import { getRoutingClientId, resolveTargetClient } from "../../../bridge/handlers/shared/registry.js";
import { readJsonBody } from "../../body.js";
import { dataDirStatus } from "../../../shared/data-dir.js";
import { QUIET_AFTER_SEC, abortTask, clearTask, idleSeconds, readActiveTask } from "../../../tools/impl/task/store.js";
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
    // idleSec is computed on the server so the dashboard never trusts its own clock
    // to decide whether the AI is still working.
    res.end(JSON.stringify({
        task,
        client,
        knowledge: items,
        idleSec: task ? idleSeconds(task) : 0,
        quietAfterSec: QUIET_AFTER_SEC,
        data: (() => { const d = dataDirStatus(); return { persistent: d.persistent, onRailway: d.onRailway, writable: d.writable, warning: d.warning }; })(),
    }));
}

// Dashboard buttons. "stop" ends a running task and makes the AI's next tool call
// refuse; "clear" removes the task (and lifts a stop).
export async function POST(req: IncomingMessage, res: ServerResponse): Promise<void> {
    let action = "";
    try {
        action = String((await readJsonBody<{ action?: string }>(req)).action ?? "");
    }
    catch {
        action = "";
    }
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Content-Type", "application/json");
    if (action === "stop") {
        const task = await abortTask("user");
        res.writeHead(task ? 200 : 404);
        res.end(JSON.stringify(task ? { ok: true, task } : { ok: false, error: "No task to stop." }));
        return;
    }
    if (action === "clear") {
        const cleared = await clearTask();
        res.writeHead(200);
        res.end(JSON.stringify({ ok: true, cleared }));
        return;
    }
    res.writeHead(400);
    res.end(JSON.stringify({ ok: false, error: "Unknown action. Use 'stop' or 'clear'." }));
}
