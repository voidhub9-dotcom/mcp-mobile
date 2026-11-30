import crypto from "crypto";
import { WebSocket } from "ws";
import { HTTP_POLL_TIMEOUT } from "../../../config.js";
import type { ClientSessionAlert, RobloxClient } from "../../types.js";
import { clearScriptSourceIndex } from "./script-source-store.js";
import { clearDecompilerHealthForClient } from "../../../decompiler/health.js";
const clientRegistry: Map<string, RobloxClient> = new Map();
const wsToClientId: Map<WebSocket, string> = new Map();
export const HTTP_CLIENT_ACTIVE_GRACE_MS = Math.max(HTTP_POLL_TIMEOUT * 4, 45_000);
const HTTP_CLIENT_RETENTION_MS = Math.max(HTTP_CLIENT_ACTIVE_GRACE_MS * 4, 180_000);
let activeClientId: string | undefined = undefined;
let activeClientIsRemote = false;
// Pin: when set, EVERY tool call is routed to this client only. The server never
// silently falls back to another client (e.g. one in a different game) while a pin
// is held; if the pinned client is gone, calls fail loudly instead of switching.
let pinnedClientId: string | undefined = undefined;
let pinnedClientIsRemote = false;
function isClientActive(entry: RobloxClient): boolean {
    if (entry.transport === "ws") {
        return Boolean(entry.ws && entry.ws.readyState === WebSocket.OPEN);
    }
    if (entry.pendingPollResolve)
        return true;
    return Date.now() - entry.lastHttpPoll < HTTP_CLIENT_ACTIVE_GRACE_MS;
}
function removeClient(clientId: string, reason: string): void {
    const entry = clientRegistry.get(clientId);
    if (!entry)
        return;
    if (entry.ws)
        wsToClientId.delete(entry.ws);
    entry.pendingPollResolve?.([]);
    clientRegistry.delete(clientId);
    if (!activeClientIsRemote && activeClientId === clientId)
        activeClientId = undefined;
    clearScriptSourceIndex(clientId);
    clearDecompilerHealthForClient(clientId);
    console.error(`[Registry] Client ${reason}: ${clientId}`);
}
export function cleanupInactiveHttpClients(now = Date.now()): number {
    let removed = 0;
    for (const [clientId, entry] of clientRegistry) {
        if (entry.transport !== "http" || now - entry.lastHttpPoll < HTTP_CLIENT_RETENTION_MS)
            continue;
        removeClient(clientId, "expired");
        removed += 1;
    }
    return removed;
}
const cleanupTimer = setInterval(cleanupInactiveHttpClients, HTTP_POLL_TIMEOUT);
cleanupTimer.unref();
function findClientBySessionId(sessionId: string): RobloxClient | undefined {
    for (const entry of clientRegistry.values()) {
        if (entry.sessionId === sessionId)
            return entry;
    }
    return undefined;
}
function findUniqueClientByIdOrPrefix(clientId: string): RobloxClient | undefined {
    const normalized = clientId.trim();
    if (!normalized)
        return undefined;
    const exact = clientRegistry.get(normalized);
    if (exact)
        return exact;
    const matches = getActiveClients().filter((entry) => entry.clientId.startsWith(normalized));
    return matches.length === 1 ? matches[0] : undefined;
}
export function getActiveClientId(): string | undefined {
    if (!activeClientId)
        return undefined;
    if (activeClientIsRemote)
        return activeClientId;
    const active = clientRegistry.get(activeClientId);
    if (!active || !isClientActive(active)) {
        activeClientId = undefined;
        activeClientIsRemote = false;
        return undefined;
    }
    return activeClientId;
}
export function setActiveClientId(clientId: string, options: {
    remote?: boolean;
} = {}): void {
    activeClientId = clientId;
    activeClientIsRemote = options.remote === true;
}
export function setPinnedClientId(clientId: string, options: {
    remote?: boolean;
} = {}): void {
    pinnedClientId = clientId;
    pinnedClientIsRemote = options.remote === true;
    // Pinning also selects the client, so single-client tools agree with routing.
    activeClientId = clientId;
    activeClientIsRemote = options.remote === true;
}
export function clearPinnedClient(): string | undefined {
    const previous = pinnedClientId;
    pinnedClientId = undefined;
    pinnedClientIsRemote = false;
    return previous;
}
export function isClientPinned(): boolean {
    return pinnedClientId !== undefined;
}
// The pinned client id, if any. Returned even when the client is not currently
// active so callers can report "pinned client is gone" instead of routing elsewhere.
export function getPinnedClientId(): string | undefined {
    return pinnedClientId;
}
// Id that tool calls should route to: a held pin wins over the active selection.
export function getRoutingClientId(): string | undefined {
    if (pinnedClientId !== undefined)
        return pinnedClientId;
    return getActiveClientId();
}
export function resetRegistry(): void {
    for (const clientId of [...clientRegistry.keys()])
        removeClient(clientId, "reset");
    wsToClientId.clear();
    activeClientId = undefined;
    activeClientIsRemote = false;
    pinnedClientId = undefined;
    pinnedClientIsRemote = false;
}
export function registerClient(info: {
    username: string;
    userId: number;
    placeId: number;
    jobId: string;
    placeName: string;
    sessionId?: string;
    transport: "ws" | "http";
    ws?: WebSocket;
    mobile?: boolean;
    executor?: string;
    platform?: string;
    capabilities?: Record<string, boolean>;
}): string {
    const now = Date.now();
    const existing = info.sessionId ? findClientBySessionId(info.sessionId) : undefined;
    if (existing) {
        const sessionChanged = existing.placeId !== info.placeId || existing.jobId !== info.jobId;
        const previousSession = {
            placeId: existing.placeId,
            jobId: existing.jobId,
            placeName: existing.placeName,
        };
        if (existing.ws && existing.ws !== info.ws) {
            wsToClientId.delete(existing.ws);
            try {
                existing.ws.close();
            }
            catch {
            }
        }
        existing.pendingPollResolve?.([]);
        existing.username = info.username;
        existing.userId = info.userId;
        existing.placeId = info.placeId;
        existing.jobId = info.jobId;
        existing.placeName = info.placeName;
        existing.sessionId = info.sessionId;
        existing.transport = info.transport;
        existing.ws = info.ws;
        existing.lastRegistrationAt = now;
        existing.lastHttpPoll = now;
        existing.registrationCount += 1;
        existing.reconnectCount += 1;
        existing.pendingPollResolve = null;
        existing.mobile = info.mobile ?? existing.mobile;
        existing.executor = info.executor ?? existing.executor;
        existing.platform = info.platform ?? existing.platform;
        existing.capabilities = info.capabilities ?? existing.capabilities;
        if (sessionChanged) {
            const alert: ClientSessionAlert = {
                type: "session-change",
                detectedAt: now,
                previousPlaceId: previousSession.placeId,
                previousJobId: previousSession.jobId,
                previousPlaceName: previousSession.placeName,
                currentPlaceId: info.placeId,
                currentJobId: info.jobId,
                currentPlaceName: info.placeName,
            };
            existing.sessionChangeCount += 1;
            existing.sessionAlerts.push(alert);
            if (existing.sessionAlerts.length > 12)
                existing.sessionAlerts.shift();
            console.error(`[Registry] Session change detected for ${existing.clientId}: ${previousSession.jobId} -> ${info.jobId}`);
        }
        if (info.ws) {
            wsToClientId.set(info.ws, existing.clientId);
        }
        console.error(`[Registry] Client refreshed: ${existing.clientId} (${info.username} @ ${info.placeName}, ${info.transport})`);
        return existing.clientId;
    }
    const clientId = crypto.randomUUID();
    const entry: RobloxClient = {
        clientId,
        sessionId: info.sessionId,
        username: info.username,
        userId: info.userId,
        placeId: info.placeId,
        jobId: info.jobId,
        placeName: info.placeName,
        transport: info.transport,
        ws: info.ws,
        connectedAt: now,
        lastRegistrationAt: now,
        lastHttpPoll: now,
        registrationCount: 1,
        reconnectCount: 0,
        sessionChangeCount: 0,
        sessionAlerts: [],
        pendingHttpCommands: [],
        pendingPollResolve: null,
        mobile: info.mobile,
        executor: info.executor,
        platform: info.platform,
        capabilities: info.capabilities,
    };
    clientRegistry.set(clientId, entry);
    if (info.ws) {
        wsToClientId.set(info.ws, clientId);
    }
    console.error(`[Registry] Client registered: ${clientId} (${info.username} @ ${info.placeName}, ${info.transport})`);
    return clientId;
}
export function unregisterClient(clientId: string): void {
    removeClient(clientId, "unregistered");
}
export function getClientById(clientId: string): RobloxClient | undefined {
    return clientRegistry.get(clientId);
}
export function getClientMonitoring(client: RobloxClient, now = Date.now()): {
    connectedAt: number;
    lastRegistrationAt: number;
    lastSeenAt: number;
    sessionUptimeMs: number;
    idleMs: number;
    registrationCount: number;
    reconnectCount: number;
    sessionChangeCount: number;
    currentSessionActive: boolean;
    sessionAlerts: ClientSessionAlert[];
} {
    const lastSeenAt = Math.max(client.lastRegistrationAt, client.lastHttpPoll);
    return {
        connectedAt: client.connectedAt,
        lastRegistrationAt: client.lastRegistrationAt,
        lastSeenAt,
        sessionUptimeMs: Math.max(0, now - client.connectedAt),
        idleMs: Math.max(0, now - lastSeenAt),
        registrationCount: client.registrationCount,
        reconnectCount: client.reconnectCount,
        sessionChangeCount: client.sessionChangeCount,
        currentSessionActive: isClientActive(client),
        sessionAlerts: [...client.sessionAlerts],
    };
}
export function getClientIdByWs(ws: WebSocket): string | undefined {
    return wsToClientId.get(ws);
}
export function getActiveClients(): RobloxClient[] {
    const active: RobloxClient[] = [];
    for (const entry of clientRegistry.values()) {
        if (isClientActive(entry)) {
            active.push(entry);
        }
    }
    return active;
}
export function formatActiveClientListForTool(): string {
    const active = getActiveClients();
    if (active.length === 0) {
        return "No Roblox clients are currently connected.";
    }
    const selectedClientId = getActiveClientId();
    const lines = active
        .map((c) => {
        // Pin takes precedence in the marker so the AI sees what it is locked to.
        const marker = c.clientId === pinnedClientId ? "PIN " : c.clientId === selectedClientId ? "*   " : "    ";
        return (`${marker}${c.clientId} | ${c.username ?? "?"} @ ${c.placeName ?? c.placeId} ` +
            `(place=${c.placeId} job=${c.jobId} ${c.transport}` +
            (c.mobile ? ` mobile=${c.executor ?? "unknown"}/${c.platform ?? "unknown"}` : ``) +
            `)`);
    });
    if (pinnedClientId) {
        const pinnedLive = active.some((c) => c.clientId === pinnedClientId);
        lines.push(pinnedLive
            ? `\n[pinned to ${pinnedClientId} — all tool calls route here until unpin-client]`
            : `\n[pinned to ${pinnedClientId}, but that client is NOT currently connected — tool calls will fail until it reconnects or you unpin-client]`);
    }
    return lines.join("\n");
}
// Resolve a set of clients to fan a command out to. With explicit ids, each is
// matched (exact or unique prefix) and silently skipped if unknown/inactive; the
// caller is told which ids matched. Without ids, all active clients are used.
// sameGame restricts the result to clients sharing the reference client's placeId
// (the pinned/active client, else the most-populated place), so "all 10 in this
// game" never accidentally includes a client that is somewhere else.
export function resolveClientGroup(options: {
    clientIds?: string[];
    sameGame?: boolean;
} = {}): { clients: RobloxClient[]; referencePlaceId?: number; unmatched: string[] } {
    const unmatched: string[] = [];
    let clients: RobloxClient[];
    if (options.clientIds && options.clientIds.length > 0) {
        const seen = new Set<string>();
        clients = [];
        for (const raw of options.clientIds) {
            const entry = findUniqueClientByIdOrPrefix(raw);
            if (entry && isClientActive(entry) && !seen.has(entry.clientId)) {
                seen.add(entry.clientId);
                clients.push(entry);
            }
            else if (!entry || !isClientActive(entry)) {
                unmatched.push(raw);
            }
        }
    }
    else {
        clients = getActiveClients();
    }
    let referencePlaceId: number | undefined;
    if (options.sameGame) {
        const pinnedOrActive = getPinnedClientId() ?? getActiveClientId();
        const ref = pinnedOrActive ? clientRegistry.get(pinnedOrActive) : undefined;
        if (ref && isClientActive(ref)) {
            referencePlaceId = ref.placeId;
        }
        else {
            // Fall back to the most common placeId among the candidate clients.
            const counts = new Map<number, number>();
            for (const c of clients)
                counts.set(c.placeId, (counts.get(c.placeId) ?? 0) + 1);
            let best: number | undefined;
            let bestN = -1;
            for (const [place, n] of counts) {
                if (n > bestN) {
                    bestN = n;
                    best = place;
                }
            }
            referencePlaceId = best;
        }
        if (referencePlaceId !== undefined)
            clients = clients.filter((c) => c.placeId === referencePlaceId);
    }
    return { clients, referencePlaceId, unmatched };
}
export function resolveTargetClient(clientId?: string): RobloxClient | null {
    if (clientId) {
        const entry = findUniqueClientByIdOrPrefix(clientId);
        if (!entry)
            return null;
        if (!isClientActive(entry))
            return null;
        return entry;
    }
    const active = getActiveClients();
    if (active.length === 0)
        return null;
    const wsCl = active.filter((c) => c.transport === "ws");
    if (wsCl.length > 0)
        return wsCl[wsCl.length - 1]!;
    return active.sort((a, b) => b.lastHttpPoll - a.lastHttpPoll)[0]!;
}
