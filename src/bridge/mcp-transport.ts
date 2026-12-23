import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport, } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import crypto from "crypto";
import { SERVER_NAME } from "../config.js";
import { registerAllTools } from "../tools/index.js";
import { installPresenceToolHook } from "../discord/tool-hook.js";
import { installActivityToolHook } from "../tools/impl/task/activity-hook.js";
const SERVER_INFO = {
    name: SERVER_NAME,
    version: "2.0.0" as const,
    description: "Expose MCP tools for inspecting, executing Luau in, and interacting with connected Roblox game clients. Dashboard: http://localhost:16384/.",
};
export const SERVER_INSTRUCTIONS = [
        "Roblox executor MCP server with deep game understanding. Recommended workflow to keep results small and accurate:",
        "",
        "## Start here (saves you many calls)",
        "0. START EVERY JOB WITH task-begin. It is bookkeeping only (it touches nothing in the game), so call it before anything else, including orient: give it the concrete goal and an iteration budget. It starts the live AI Loop on the user's dashboard, makes every tool call you make appear there automatically, and gives you a hard stop so you converge instead of flailing. Then call orient: it returns the whole first look in one shot (game identity, executor capabilities, player state, detected systems, visible GUIs) plus any knowledge saved from earlier sessions and suggested next steps. Do NOT make separate get-game-info / get-player-state / find-game-systems / get-game-guis calls when orient already gave you that; only re-run an individual probe when you need that one section in full.",
        "",
        "0b. Run the job as a loop inside that task: each cycle Plan -> Act -> Observe -> Verify -> task-step, until the goal is verified (task-complete) or the budget is spent (stop and report). Only one task is active at a time: finish or abort it before beginning the next. Between steps, call task-report with one short sentence whenever you start something new or change direction (for example 'Reading the Shop module to find the buy remote') so the user can follow along in real time. Save confirmed findings with remember-game along the way.",
        "0c. If any tool answers 'STOPPED BY THE USER', the user pressed Stop on the dashboard. Stop immediately: make no more tool calls, do not call task-begin, tell the user you stopped, and wait for their next instruction.",
        "",
        "## Game Flow Discovery (after orient, before writing any automation script)",
        "1. get-game-info — only if you need more game/creator/server detail than orient showed.",
        "2. get-player-state — only if you need the live position/leaderstats/backpack again.",
        "3. find-game-systems — only to re-scan mechanics (quest, shop, collection, submit, teleport, npc, zone, currency, inventory, upgrade, pet, trading, leaderboard).",
        "4. get-game-guis — only to re-list ScreenGuis and their submit/claim/sell/teleport buttons.",
        "5. Call trace-game-activity (duration 5-10s) while the player performs one manual step of the game loop (e.g. collect an item, talk to an NPC, open a menu, submit a quest). The delta report shows exactly what changed: stats, tools, GUIs, data folders, position.",
        "6. Based on what changed, use script-grep or semantic-search-scripts to find the code responsible. Use remote-spy to capture live remote calls inline (or in background for long captures).",
        "7. Read the relevant scripts with get-script-content (use startLine/endLine) to understand how the game implements the flow.",
        "8. Write automation that replicates the flow, then call remember-game to save the systems, remotes, values and ordered flow you CONFIRMED (keyed to the game's placeId). The next session on this game — yours or another AI's — gets all of it back from orient/recall-game instead of re-discovering, so tasks finish much faster. Save findings as you confirm them, not only at the end.",
        "",
        "## General Rules",
        "9. For one client, pin-client locks every tool call to it (no silent switching). For many clients in one game, broadcast-execute / broadcast-get-data run and collect one script across the fleet. If multiple clients are connected and you are not pinning, call list-clients then set-active-client before anything else.",
        "10. Explore structure cheaply first: get-descendants-tree (summaryOnly) or search-instances with a tight selector and low limit; use inspect-instance for deep properties/attributes/tags/connections on a single instance, inspect-module for ModuleScript data tables / GC tables / closures, and watch-instance to capture live event streams on any container.",
        "11. Find code with script-grep (exact identifiers/regex) or semantic-search-scripts (behavior); then read just the relevant range with get-script-content (use startLine/endLine).",
        "12. Use get-data-by-code only for small, targeted value probes — prefer the specialized inspection tools above, fire-remote to test a single RemoteEvent/RemoteFunction with optional state-diff observation, and interact-world for 3D teleport/ProximityPrompt/ClickDetector/TouchInterest actions.",
        "13. After execute / execute-file, verify effects with a small get-console-output (low limit) or a targeted get-data-by-code probe.",
        "13a. To write a script that fires remotes, call map-remotes first: it lists every remote with the exact arguments the game itself passes, which function calls it and what handles it on the client, so you never guess names or payloads (use nameFilter to focus). BEFORE you run or hand over any script, call check-script on its full source: it catches infinite loops, remotes spammed every frame, mistyped names and syntax errors (compiled by the game itself). Fix what it reports, then run it again. Use forDelivery=true on the final pass.",
        "13b. To test a feature with numbers, call measure-feature once (probe = a number to read, enableCode, disableCode): it reads a baseline with the feature off, runs it on, then off again, and returns before/during/after rates per minute. Use it instead of many separate execute/get-data-by-code calls, then record the result with task-step.",
        "14. Keep tool outputs lean: prefer summaryOnly, filters, and low limits; only raise maxOutputChars when a single result truly needs it. Large/raw outputs degrade reasoning quality.",
        "15. For live remote spying, use remote-spy (default inline mode captures for a short window and returns full remote paths, methods, counts, and arguments directly; use summaryOnly=true to group noisy remotes, or mode=background for long captures uploaded to paste-void).",
        "16. For mobile clients, call get-client-capabilities to check which tools are supported on the connected executor.",
        "16b. Screenshots: if this MCP server runs in the cloud or on a phone (not on the same Windows PC as Roblox), screenshot-window CANNOT do an OS capture — use client-screenshot, which captures inside the game via the executor. Pass exportToPasteVoid=true to get back a shareable https image link (great for phones / when inline images don't render). If client-screenshot reports the executor has no screenshot function, tell the user to use an executor that supports screenshots or set getgenv().MCP_ScreenshotFn before loading the connector; do not keep retrying.",
        "17. When writing Luau code for execute/get-data-by-code, always use pcall() for any Roblox API call that may fail, and return compact results (not full instances). Use setthreadidentity(8) at the start of code that needs elevated permissions.",
        "18. When writing automation scripts, follow the observed game flow exactly: fire the same remotes in the same order, interact with the same UI elements, and verify each step before proceeding. Add waits (task.wait) between steps to let the server respond.",
        "19. Discord status (VoidHub RPC): call discord-status at milestones so the user's Discord shows progress, e.g. phase=building 'Building <game> auto-farm', phase=testing 'Testing auto-farm', phase=fixing 'Fixing teleport bug', phase=finished 'Finished auto-farm script'. Keep it short; no secrets.",
    ].join("\n");
const SERVER_OPTIONS = {
    instructions: SERVER_INSTRUCTIONS,
};
export function createMcpServer(): McpServer {
    const server = new McpServer(SERVER_INFO, SERVER_OPTIONS);
    installPresenceToolHook(server);
    installActivityToolHook(server);
    registerAllTools(server);
    return server;
}
interface McpSession {
    transport: StreamableHTTPServerTransport;
    server: McpServer;
    createdAt: number;
    lastUsed: number;
}
const sessions = new Map<string, McpSession>();
const SESSION_TTL_MS = 30 * 60 * 1000;
export function createSession(): McpSession {
    const transport = new StreamableHTTPServerTransport({
        sessionIdGenerator: () => crypto.randomUUID(),
        enableJsonResponse: true,
        onsessioninitialized: (sessionId: string) => {
            session.createdAt = Date.now();
            sessions.set(sessionId, session);
            cleanupStaleSessions();
            console.error(`[MCP] Session ${sessionId} created. Active sessions: ${sessions.size}`);
        },
    });
    const server = createMcpServer();
    const session: McpSession = {
        transport,
        server,
        createdAt: 0,
        lastUsed: Date.now(),
    };
    transport.onclose = () => {
        for (const [id, s] of sessions) {
            if (s === session) {
                sessions.delete(id);
                console.error(`[MCP] Session ${id} closed. Active: ${sessions.size}`);
                break;
            }
        }
    };
    server.connect(transport);
    return session;
}
export function getSession(sessionId: string): McpSession | undefined {
    const session = sessions.get(sessionId);
    if (session) {
        session.lastUsed = Date.now();
    }
    return session;
}
export function deleteSession(sessionId: string): boolean {
    const session = sessions.get(sessionId);
    if (!session)
        return false;
    session.transport.close();
    sessions.delete(sessionId);
    console.error(`[MCP] Session ${sessionId} deleted. Active: ${sessions.size}`);
    return true;
}
export function activeSessionCount(): number {
    return sessions.size;
}
function cleanupStaleSessions(): void {
    const now = Date.now();
    for (const [id, session] of sessions) {
        if (now - session.lastUsed > SESSION_TTL_MS) {
            session.transport.close();
            sessions.delete(id);
            console.error(`[MCP] Session ${id} expired (idle). Active: ${sessions.size}`);
        }
    }
}
setInterval(cleanupStaleSessions, 5 * 60 * 1000).unref();
