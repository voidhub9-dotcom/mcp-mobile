import { DEFAULT_DISCORD_USER_KEY } from "./config.js";
import { getActiveClients, getRoutingClientId, resolveTargetClient } from "../bridge/handlers/shared/registry.js";
import { STAGE_TEXT, clearStaleSessionOnStartup, clearUserPresence, getPresenceStatus, isPresencePaused, presenceEnabled, updateGamePresence, updateUserPresence } from "./discordPresence.js";
import { getRpcSettings } from "./settings.js";
// Maps MCP tool names to a work stage; the stage decides the "details" line on Discord.
// Tools mapped to "keep" (housekeeping) leave the current line alone.
const STAGE_BY_TOOL = {
    "execute": "building",
    "execute-file": "building",
    "broadcast-execute": "building",
    "get-data-by-code": "testing",
    "broadcast-get-data": "testing",
    "get-console-output": "testing",
    "measure-feature": "testing",
    "check-script": "testing",
    "map-remotes": "reading",
    "click-button": "testing",
    "type-text-box": "testing",
    "interact-world": "testing",
    "get-ai-script-context": "reading",
    "get-script-content": "reading",
    "inspect-module": "reading",
    "script-grep": "reading",
    "semantic-search-scripts": "reading",
    "remote-spy": "spying",
    "fire-remote": "testing",
    "decrypt-remote": "spying",
    "scan-anticheat": "anticheat",
    "anticheat-bypass": "anticheat",
    "get-game-info": "exploring",
    "get-player-state": "exploring",
    "get-game-guis": "exploring",
    "search-instances": "exploring",
    "get-descendants-tree": "exploring",
    "inspect-instance": "exploring",
    "watch-instance": "exploring",
    "find-game-systems": "exploring",
    "trace-game-activity": "exploring",
    "research-game": "exploring",
    "orient": "exploring",
    "describe-screen": "exploring",
    "recall-game": "exploring",
    "remember-game": "keep",
    "task-begin": "keep",
    "task-step": "keep",
    "task-report": "keep",
    "task-status": "keep",
    "task-complete": "finished",
    "task-abort": "keep",
    "client-screenshot": "exploring",
    "screenshot-window": "exploring",
    "list-roblox-windows": "keep",
    "server-hop": "hopping",
    "list-clients": "keep",
    "set-active-client": "keep",
    "pin-client": "keep",
    "unpin-client": "keep",
    "get-client-capabilities": "keep",
    "get-connector-health": "keep",
    "get-loadstring": "keep",
    "get-session-alerts": "keep",
    "create-diagnostic-snapshot": "keep",
    "anti-afk": "keep",
    "phone-shell": "keep",
    "discord-status": "keep",
};
export function stageForTool(toolName) {
    return STAGE_BY_TOOL[toolName] ?? "other";
}
/** The details line a tool call shows (kept for callers/tests). */
export function actionForTool(toolName) {
    const stage = stageForTool(toolName);
    return stage === "keep" ? STAGE_TEXT.other : STAGE_TEXT[stage];
}
/**
 * Stricter than the registry's 45s "active" grace: a polling client that hasn't
 * checked in for 20s (it polls every few seconds) has left the game, so the
 * Discord status clears quickly instead of lingering.
 */
const PRESENCE_CLIENT_FRESH_MS = 20_000;
function inGameNow(c) {
    if (c.transport !== "http")
        return true; // WebSocket clients: the registry already tracks the socket
    return Boolean(c.pendingPollResolve) || Date.now() - c.lastHttpPoll < PRESENCE_CLIENT_FRESH_MS;
}
/** The game the pinned/active Roblox client is in, or null (no client, Termux shell, unknown place). */
export function currentGame() {
    try {
        const liveGameClients = getActiveClients().filter((c) => c.placeId > 0 && inGameNow(c));
        // Prefer the pinned/active client; skip non-game clients (e.g. the Termux shell, placeId 0).
        let client = resolveTargetClient(getRoutingClientId());
        if (!client || !(client.placeId > 0) || !inGameNow(client))
            client = liveGameClients.sort((a, b) => b.lastRegistrationAt - a.lastRegistrationAt)[0] ?? null;
        if (!client)
            return null;
        return {
            placeId: client.placeId,
            placeName: client.placeName || "Roblox",
            ...(client.executor ? { executor: client.executor } : {}),
            ...(liveGameClients.length > 0 ? { clientCount: liveGameClients.length } : {}),
        };
    }
    catch {
        return null;
    }
}
/**
 * Wrap `server.registerTool` so every tool handler first fires a presence
 * update. Must run before tools are registered. The hook is synchronous and
 * swallows all errors, so tool execution is never delayed or failed by Discord.
 */
export function installPresenceToolHook(server) {
    const original = server.registerTool.bind(server);
    server.registerTool = (...args) => {
        const name = args[0];
        const cbIndex = args.length - 1;
        const cb = args[cbIndex];
        if (typeof name === "string" && typeof cb === "function") {
            const stage = stageForTool(name);
            args[cbIndex] = function (...cbArgs) {
                try {
                    if (stage === "keep") {
                        const game = currentGame();
                        if (game && getRpcSettings().autoGamePresence)
                            updateGamePresence(DEFAULT_DISCORD_USER_KEY, game);
                    }
                    else
                        updateUserPresence(DEFAULT_DISCORD_USER_KEY, STAGE_TEXT[stage], currentGame(), stage);
                }
                catch {
                    // never let presence affect the tool
                }
                const result = cb.apply(this, cbArgs);
                // A failed build/test call means the AI is now fixing something.
                if (stage === "building" || stage === "testing") {
                    Promise.resolve(result).then((r) => {
                        if (r && typeof r === "object" && r.isError)
                            updateUserPresence(DEFAULT_DISCORD_USER_KEY, STAGE_TEXT.fixing, currentGame(), "fixing");
                    }, () => updateUserPresence(DEFAULT_DISCORD_USER_KEY, STAGE_TEXT.fixing, currentGame(), "fixing")).catch(() => undefined);
                }
                return result;
            };
        }
        return original(...args);
    };
}
// ---- Game watcher ------------------------------------------------------------------
// Starts the Discord presence as soon as a Roblox client connects (no tool call
// needed), keeps it alive while the game stays connected, and clears it when the
// game goes away.
const GAME_WATCH_INTERVAL_MS = 5_000;
let watcher = null;
let lastPlaceId = null;
let missedChecks = 0;
export function checkGamePresence() {
    try {
        if (!presenceEnabled() || isPresencePaused() || !getRpcSettings().autoGamePresence)
            return;
        const game = currentGame();
        if (game) {
            missedChecks = 0;
            if (game.placeId !== lastPlaceId)
                console.error(`[Discord] Game connected: ${game.placeName} (${game.placeId}); updating presence.`);
            lastPlaceId = game.placeId;
            updateGamePresence(DEFAULT_DISCORD_USER_KEY, game);
            return;
        }
        // No game now. Wait one more check (5s) so a server hop / teleport that
        // reconnects quickly doesn't flicker the status, then clear it.
        if (lastPlaceId !== null) {
            missedChecks += 1;
            if (missedChecks >= 2) {
                lastPlaceId = null;
                missedChecks = 0;
                if (getPresenceStatus(DEFAULT_DISCORD_USER_KEY).active) {
                    console.error("[Discord] Game disconnected; clearing presence.");
                    void clearUserPresence(DEFAULT_DISCORD_USER_KEY);
                }
            }
        }
    }
    catch (err) {
        console.error("[Discord] Game watcher error:", err.message);
    }
}
export function startGamePresenceWatcher() {
    if (watcher || !presenceEnabled())
        return;
    void clearStaleSessionOnStartup(DEFAULT_DISCORD_USER_KEY);
    watcher = setInterval(checkGamePresence, GAME_WATCH_INTERVAL_MS);
    watcher.unref?.();
    console.error("[Discord] Watching for Roblox games to show VoidHub RPC automatically.");
}
