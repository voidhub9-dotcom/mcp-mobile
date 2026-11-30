import crypto from "crypto";
import { WebSocket } from "ws";
import { TOOL_RESPONSE_TIMEOUT } from "../../../config.js";
import { getActiveClients, getPinnedClientId, resolveTargetClient } from "./registry.js";
const MAX_PENDING_HTTP_COMMANDS = 100;
let instanceRole = "primary";
export function getInstanceRole() {
    return instanceRole;
}
export function setInstanceRole(role) {
    instanceRole = role;
}
export const httpResponseResolvers = new Map();
export const requestToClientId = new Map();
export const relayClients = new Set();
export const relayRequestOrigin = new Map();
let relaySocket = null;
export const secondaryResponseResolvers = new Map();
export function getRelaySocket() {
    return relaySocket;
}
export function setRelaySocket(ws) {
    relaySocket = ws;
}
export function resetPrimaryState() {
    httpResponseResolvers.clear();
    requestToClientId.clear();
    relayClients.clear();
    relayRequestOrigin.clear();
}
export function resetSecondaryState() {
    secondaryResponseResolvers.clear();
}
export function SendToClient(target, message) {
    if (target.transport === "ws" && target.ws && target.ws.readyState === WebSocket.OPEN) {
        target.ws.send(message);
    }
    else if (target.transport === "http") {
        if (target.pendingHttpCommands.length >= MAX_PENDING_HTTP_COMMANDS) {
            target.pendingHttpCommands.shift();
        }
        target.pendingHttpCommands.push(message);
        const waiter = target.pendingPollResolve;
        if (waiter) {
            target.pendingPollResolve = null;
            const batch = target.pendingHttpCommands;
            target.pendingHttpCommands = [];
            waiter(batch);
        }
    }
}
export function GetResponseOfIdFromClient(id, timeoutMs = TOOL_RESPONSE_TIMEOUT) {
    return new Promise((resolve) => {
        let settled = false;
        let timeout;
        const resolveOnce = (data) => {
            if (settled)
                return;
            settled = true;
            clearTimeout(timeout);
            resolve(data);
        };
        timeout = setTimeout(() => {
            if (instanceRole === "secondary") {
                secondaryResponseResolvers.delete(id);
            }
            else {
                httpResponseResolvers.delete(id);
            }
            resolveOnce({
                id,
                output: undefined,
                error: `Timed out waiting for response after ${timeoutMs}ms.`,
            });
        }, timeoutMs);
        if (instanceRole === "secondary") {
            secondaryResponseResolvers.set(id, resolveOnce);
            return;
        }
        httpResponseResolvers.set(id, resolveOnce);
    });
}
export function SendArbitraryDataToClient(type, data, id, clientId) {
    // A held pin is authoritative: never broadcast or fall back to another client
    // while pinned, even if a caller forgot to pass the routing client id.
    if (clientId === undefined) {
        const pinned = getPinnedClientId();
        if (pinned !== undefined)
            clientId = pinned;
    }
    if (instanceRole === "secondary") {
        if (!relaySocket || relaySocket.readyState !== WebSocket.OPEN)
            return null;
        const requestId = id ?? crypto.randomUUID();
        const message = {
            id: requestId,
            ...data,
            type,
            ...(clientId ? { targetClientId: clientId } : {}),
        };
        relaySocket.send(JSON.stringify(message));
        return requestId;
    }
    if (clientId !== undefined) {
        const target = resolveTargetClient(clientId);
        if (!target)
            return "INVALID_CLIENT";
        const requestId = id ?? crypto.randomUUID();
        const message = { id: requestId, ...data, type };
        requestToClientId.set(requestId, target.clientId);
        SendToClient(target, JSON.stringify(message));
        return requestId;
    }
    const activeClients = getActiveClients();
    if (activeClients.length === 0)
        return null;
    const requestId = id ?? crypto.randomUUID();
    const message = { id: requestId, ...data, type };
    for (const target of activeClients) {
        requestToClientId.set(requestId, target.clientId);
        SendToClient(target, JSON.stringify(message));
    }
    return requestId;
}
// Fan-out: send the same command to several clients, each with its own request id,
// and collect every client's response. Reuses the per-client dispatch + resolver
// plumbing so it works from both primary (local registry) and secondary (relay).
export async function sendToClientsAndCollect(type, data, clientIds, timeoutMs = TOOL_RESPONSE_TIMEOUT) {
    const dispatched = clientIds.map((clientId) => {
        const result = SendArbitraryDataToClient(type, data, undefined, clientId);
        if (result === null)
            return { clientId, requestId: null, dispatchError: "no-client" };
        if (result === "INVALID_CLIENT")
            return { clientId, requestId: null, dispatchError: "invalid-client" };
        return { clientId, requestId: result };
    });
    await Promise.all(dispatched.map(async (entry) => {
        if (entry.requestId === null)
            return;
        entry.response = await GetResponseOfIdFromClient(entry.requestId, timeoutMs);
    }));
    return dispatched;
}
// Fire-and-forget fan-out: dispatch to every client without awaiting a response.
export function sendToClientsFireAndForget(type, data, clientIds) {
    return clientIds.map((clientId) => {
        const result = SendArbitraryDataToClient(type, data, undefined, clientId);
        if (result === null)
            return { clientId, requestId: null, dispatchError: "no-client" };
        if (result === "INVALID_CLIENT")
            return { clientId, requestId: null, dispatchError: "invalid-client" };
        return { clientId, requestId: result };
    });
}
export function handleRobloxResponse(data) {
    if (!data.id)
        return;
    const originRelay = relayRequestOrigin.get(data.id);
    if (originRelay && originRelay.readyState === WebSocket.OPEN) {
        originRelay.send(JSON.stringify(data));
        relayRequestOrigin.delete(data.id);
        requestToClientId.delete(data.id);
        return;
    }
    relayRequestOrigin.delete(data.id);
    const resolver = httpResponseResolvers.get(data.id);
    if (resolver) {
        resolver(data);
        httpResponseResolvers.delete(data.id);
    }
    requestToClientId.delete(data.id);
}
