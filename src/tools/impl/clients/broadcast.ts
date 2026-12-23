import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import crypto from "crypto";
import { WebSocket } from "ws";
import { z } from "zod";
import { getInstanceRole, getRelaySocket, GetResponseOfIdFromClient, sendToClientsAndCollect, sendToClientsFireAndForget, } from "../../../bridge/handlers/shared/communication.js";
import { resolveClientGroup } from "../../../bridge/handlers/shared/registry.js";
import { threadIdentityPreamble, toolTextResponse } from "../../factory.js";
import { maxOutputCharsSchema, threadContextSchema } from "../../schemas.js";
import { NO_CLIENT_ERROR } from "../../errors.js";

interface GroupMember {
    clientId: string;
    label: string;
    placeId?: number;
}
interface ResolvedGroup {
    members: GroupMember[];
    unmatched: string[];
    error?: string;
}

const UUID_RE = /([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})/;

// Parse the plain-text client list the relay returns so the secondary can build a
// target group without a local registry. Lines look like:
//   "PIN <uuid> | user @ place (place=123 job=... ws...)"
function parseClientListText(text: string): GroupMember[] {
    const members: GroupMember[] = [];
    for (const line of text.split("\n")) {
        const idMatch = UUID_RE.exec(line);
        if (!idMatch)
            continue;
        const placeMatch = /place=(\d+)/.exec(line);
        members.push({
            clientId: idMatch[1],
            label: line.replace(/^(PIN |\*\s+|\s+)/, "").trim(),
            placeId: placeMatch ? Number(placeMatch[1]) : undefined,
        });
    }
    return members;
}

async function resolveGroupForRole(clientIds: string[] | undefined, sameGame: boolean): Promise<ResolvedGroup> {
    if (getInstanceRole() === "secondary") {
        const socket = getRelaySocket();
        if (!socket || socket.readyState !== WebSocket.OPEN)
            return { members: [], unmatched: [], error: "No relay connection to the primary." };
        const id = crypto.randomUUID();
        socket.send(JSON.stringify({ id, type: "list-clients" }));
        const response = await GetResponseOfIdFromClient(id);
        if (!response?.output)
            return { members: [], unmatched: [], error: response?.error ?? "Failed to list clients from primary." };
        let all = parseClientListText(response.output);
        // Reference place for sameGame = the pinned/active line (PIN or *).
        let referencePlaceId: number | undefined;
        for (const line of response.output.split("\n")) {
            if (/^(PIN |\*)/.test(line)) {
                const pm = /place=(\d+)/.exec(line);
                if (pm)
                    referencePlaceId = Number(pm[1]);
                break;
            }
        }
        const unmatched: string[] = [];
        if (clientIds && clientIds.length > 0) {
            const byId = new Map(all.map((m) => [m.clientId, m]));
            const picked: GroupMember[] = [];
            for (const raw of clientIds) {
                const trimmed = raw.trim();
                const exact = byId.get(trimmed);
                const prefix = exact ? undefined : all.filter((m) => m.clientId.startsWith(trimmed));
                if (exact)
                    picked.push(exact);
                else if (prefix && prefix.length === 1)
                    picked.push(prefix[0]!);
                else
                    unmatched.push(raw);
            }
            all = picked;
        }
        if (sameGame && referencePlaceId === undefined && all.length > 0) {
            // No pin/active marker: use the most common place among candidates.
            const counts = new Map<number, number>();
            for (const m of all)
                if (m.placeId !== undefined)
                    counts.set(m.placeId, (counts.get(m.placeId) ?? 0) + 1);
            let bestN = -1;
            for (const [place, n] of counts)
                if (n > bestN) {
                    bestN = n;
                    referencePlaceId = place;
                }
        }
        if (sameGame && referencePlaceId !== undefined)
            all = all.filter((m) => m.placeId === referencePlaceId);
        return { members: all, unmatched };
    }
    const { clients, unmatched } = resolveClientGroup({ clientIds, sameGame });
    return {
        members: clients.map((c) => ({
            clientId: c.clientId,
            placeId: c.placeId,
            label: `${c.clientId} | ${c.username ?? "?"} @ ${c.placeName ?? c.placeId}`,
        })),
        unmatched,
    };
}

const clientIdsSchema = z
    .array(z.string())
    .describe("Specific client IDs (or unique prefixes) to target. Omit to target ALL connected clients. Use list-clients to get IDs.")
    .optional();
const sameGameSchema = z
    .boolean()
    .describe("When true, only target clients in the same game (placeId) as the pinned/active client. Default true so a broadcast never leaks into a client that is in a different game.")
    .optional()
    .default(true);

export default function register(server: McpServer): void {
    server.registerTool("broadcast-execute", {
        title: "Execute code on many Roblox clients",
        description: "Run the same Luau on multiple connected clients at once (fire-and-forget, no per-client output). Use this to drive a fleet of clients through the same step while building/testing one script. Targets all clients by default; pass clientIds to pick a subset, or set sameGame=false to include clients in other games. Use broadcast-get-data when you need each client's returned value.",
        inputSchema: z.object({
            code: z.string().describe("The Luau to run on every targeted client. This tool does NOT return output; use broadcast-get-data to collect values."),
            clientIds: clientIdsSchema,
            sameGame: sameGameSchema,
            threadContext: threadContextSchema,
        }),
    }, async ({ code, clientIds, sameGame, threadContext }) => {
        const group = await resolveGroupForRole(clientIds, sameGame);
        if (group.error)
            return toolTextResponse(group.error, {}, true);
        if (group.members.length === 0)
            return NO_CLIENT_ERROR;
        const source = `${threadIdentityPreamble(threadContext)}\n${code}`;
        const results = sendToClientsFireAndForget("execute", { source }, group.members.map((m) => m.clientId));
        const dispatched = results.filter((r) => r.requestId !== null).length;
        const failed = results.length - dispatched;
        const lines = [`Scheduled on ${dispatched}/${group.members.length} client(s) in thread context ${threadContext}.`];
        if (failed > 0)
            lines.push(`${failed} client(s) could not be dispatched to.`);
        if (group.unmatched.length > 0)
            lines.push(`Unmatched/inactive ids skipped: ${group.unmatched.join(", ")}.`);
        for (const m of group.members)
            lines.push(`  -> ${m.label}`);
        return toolTextResponse(lines.join("\n"));
    });

    server.registerTool("broadcast-get-data", {
        title: "Run code on many clients and collect each result",
        description: "Run the same value-returning Luau on multiple connected clients and collect every client's result, labeled per client. Use this to test one script across a fleet and compare outputs side by side. The code MUST return values; do not JSON-encode them yourself. Targets all clients by default; pass clientIds for a subset or sameGame=false to include other games.",
        inputSchema: z.object({
            code: z.string().describe("Luau to run on each targeted client. MUST return one or more small values (never whole instances or large tables); the connector serializes them."),
            clientIds: clientIdsSchema,
            sameGame: sameGameSchema,
            threadContext: threadContextSchema,
            timeout: z.number().describe("Per-client timeout in ms (default 15000, max 120000).").optional().default(15000),
            maxOutputChars: maxOutputCharsSchema,
        }),
    }, async ({ code, clientIds, sameGame, threadContext, timeout, maxOutputChars }) => {
        const group = await resolveGroupForRole(clientIds, sameGame);
        if (group.error)
            return toolTextResponse(group.error, {}, true);
        if (group.members.length === 0)
            return NO_CLIENT_ERROR;
        const clampedTimeout = Math.min(Math.max(timeout, 1000), 120000);
        const source = `${threadIdentityPreamble(threadContext)}\n${code}`;
        const results = await sendToClientsAndCollect("get-data-by-code", { source }, group.members.map((m) => m.clientId), clampedTimeout);
        const labelById = new Map(group.members.map((m) => [m.clientId, m.label]));
        let ok = 0;
        const blocks = results.map((r) => {
            const label = labelById.get(r.clientId) ?? r.clientId;
            if (r.dispatchError)
                return `### ${label}\n[dispatch failed: ${r.dispatchError}]`;
            const resp = r.response;
            if (!resp || resp.output === undefined) {
                const err = resp?.error ?? "no response (timed out)";
                return `### ${label}\n[error: ${err}]`;
            }
            ok += 1;
            return `### ${label}\n${resp.output}`;
        });
        const header = `${ok}/${group.members.length} client(s) returned a value.` +
            (group.unmatched.length > 0 ? ` Unmatched/inactive ids skipped: ${group.unmatched.join(", ")}.` : "");
        return toolTextResponse([header, "", blocks.join("\n\n")].join("\n"), { maxOutputChars });
    });
}
