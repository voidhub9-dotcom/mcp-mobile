import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import crypto from "crypto";
import { z } from "zod";
import { GetResponseOfIdFromClient, SendArbitraryDataToClient } from "../../../bridge/handlers/shared/communication.js";
import { getRoutingClientId, resolveTargetClient } from "../../../bridge/handlers/shared/registry.js";
import { toolTextResponse } from "../../factory.js";
import { maxOutputCharsSchema } from "../../schemas.js";
import { formatKnowledge, isKnowledgeEmpty, readKnowledge } from "../knowledge/store.js";
import { formatTask, readActiveTask } from "../task/store.js";

// One round-trip per probe, run together, so the model gets a full briefing from
// a single tool call instead of 5-8 sequential ones.
async function probe(type: string, timeoutMs: number): Promise<string> {
    const id = crypto.randomUUID();
    const dispatch = SendArbitraryDataToClient(type, {}, id, getRoutingClientId());
    if (dispatch === null)
        return "[no client]";
    if (dispatch === "INVALID_CLIENT")
        return "[invalid/inactive client]";
    const response = await GetResponseOfIdFromClient(id, timeoutMs);
    if (!response || response.output === undefined)
        return `[failed: ${response?.error ?? "no response"}]`;
    return response.output;
}

// Every job should start with task-begin. orient shows where that stands, so an
// AI that skipped it is told right away instead of working untracked.
async function taskSection(): Promise<string> {
    const task = await readActiveTask();
    if (task && task.status === "running")
        return "== TASK ==\n" + formatTask(task, 3);
    return "== TASK ==\nNo task is running. Call task-begin first (goal + iteration budget) so this work is tracked, shows live on the dashboard's AI Loop tab, and has a hard stop. Then continue below.";
}

export default function register(server: McpServer): void {
    server.registerTool("orient", {
        title: "Orient: one-shot game briefing",
        description: "Call task-begin first, then this. Get a complete first-look briefing of the connected game in ONE call: identity (place/job/executor + executor capabilities), player state, detected game systems, and visible GUIs — plus any knowledge saved earlier with remember-game, and suggested next steps. Call this FIRST on any new task instead of making separate get-game-info / get-player-state / find-game-systems / get-game-guis calls. With no client connected, pass placeId to read only the saved knowledge.",
        inputSchema: z.object({
            placeId: z.number().describe("placeId for offline knowledge recall when no client is connected. Normally omit — the active/pinned client's game is used.").optional(),
            maxOutputChars: maxOutputCharsSchema,
        }),
    }, async ({ placeId, maxOutputChars }) => {
        const target = resolveTargetClient(getRoutingClientId());

        // No client: fall back to saved-knowledge recall if a placeId is known.
        if (!target) {
            const pid = placeId;
            if (pid === undefined || !(pid > 0))
                return toolTextResponse("No Roblox client connected. Connect/pin a client to orient on a live game, or pass placeId to recall saved knowledge.", {}, true);
            const k = await readKnowledge(pid);
            const offline = k ? formatKnowledge(k) : `No client connected and no saved knowledge for place ${pid}.`;
            return toolTextResponse(`${await taskSection()}\n\n${offline}`, { maxOutputChars });
        }

        const resolvedPlaceId = target.placeId;
        const identityLines = [
            `Client: ${target.clientId} | ${target.username ?? "?"}`,
            `Place: ${target.placeName ?? "?"} (placeId=${resolvedPlaceId}, jobId=${target.jobId ?? "?"})`,
            `Transport: ${target.transport}${target.mobile ? ` | mobile executor=${target.executor ?? "?"}/${target.platform ?? "?"}` : ""}`,
        ];
        if (target.capabilities && Object.keys(target.capabilities).length > 0) {
            const available = Object.entries(target.capabilities).filter(([, v]) => v).map(([k]) => k);
            const missing = Object.entries(target.capabilities).filter(([, v]) => !v).map(([k]) => k);
            identityLines.push(`Executor capabilities present: ${available.length > 0 ? available.join(", ") : "(none reported)"}`);
            if (missing.length > 0)
                identityLines.push(`Capabilities missing: ${missing.join(", ")}`);
        }

        const [gameInfo, playerState, systems, guis, saved] = await Promise.all([
            probe("get-game-info", 20000),
            probe("get-player-state", 20000),
            probe("find-game-systems", 30000),
            probe("get-game-guis", 25000),
            readKnowledge(resolvedPlaceId),
        ]);

        const sections: string[] = [];
        sections.push(await taskSection());
        sections.push("== IDENTITY ==\n" + identityLines.join("\n"));
        if (saved && !isKnowledgeEmpty(saved))
            sections.push("== SAVED KNOWLEDGE (from earlier sessions) ==\n" + formatKnowledge(saved));
        sections.push("== GAME INFO ==\n" + gameInfo);
        sections.push("== PLAYER STATE ==\n" + playerState);
        sections.push("== DETECTED SYSTEMS ==\n" + systems);
        sections.push("== VISIBLE GUIS ==\n" + guis);
        sections.push(
            "== SUGGESTED NEXT STEPS ==\n" +
            "1. Perform ONE manual step of the target loop while running trace-game-activity (5-10s) to see exactly what changes.\n" +
            "2. script-grep / semantic-search-scripts for the code behind that change; remote-spy to catch the remotes it fires.\n" +
            "3. get-script-content (line range) on the responsible script to confirm the flow.\n" +
            "4. Build the automation, verify each step, then call remember-game to save the systems/remotes/values/flow you confirmed so the next session starts from here.\n" +
            "5. If you will inject hooks, run scan-anticheat first."
        );

        return toolTextResponse(sections.join("\n\n"), {
            maxOutputChars,
            truncationHint: "Re-run individual probes (get-player-state, find-game-systems, get-game-guis) for the section you need in full, or raise maxOutputChars.",
        });
    });
}
