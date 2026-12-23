import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { type PresenceGame, type PresenceStage } from "./discordPresence.js";
export declare function stageForTool(toolName: string): PresenceStage | "keep";
/** The details line a tool call shows (kept for callers/tests). */
export declare function actionForTool(toolName: string): string;
/** The game the pinned/active Roblox client is in, or null (no client, Termux shell, unknown place). */
export declare function currentGame(): PresenceGame | null;
/**
 * Wrap `server.registerTool` so every tool handler first fires a presence
 * update. Must run before tools are registered. The hook is synchronous and
 * swallows all errors, so tool execution is never delayed or failed by Discord.
 */
export declare function installPresenceToolHook(server: McpServer): void;
export declare function checkGamePresence(): void;
export declare function startGamePresenceWatcher(): void;
