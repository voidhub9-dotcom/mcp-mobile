import { type PresencePlatform } from "./config.js";
export interface PresenceActivity {
    name: string;
    type: 0;
    platform: PresencePlatform;
    application_id?: string;
    details: string;
    state: string;
    timestamps: {
        start: number;
    };
    assets: {
        large_image: string;
        large_text: string;
        small_image?: string;
        small_text?: string;
    };
    buttons?: {
        label: string;
        url: string;
    }[];
}
/** The Roblox game the active client is in, if any. */
export interface PresenceGame {
    placeId: number;
    placeName: string;
    executor?: string | null;
    clientCount?: number;
}
export declare function presenceEnabled(): boolean;
export declare function isPresencePaused(): boolean;
export interface BuildActivityOptions {
    includeButtons?: boolean;
    game?: PresenceGame | null;
    /** https URL of the game's icon; when set it becomes the big image. */
    gameIconUrl?: string | null;
    /** Art Asset key or https URL for the VoidHub logo. */
    logo?: string;
    /** Override the second line ("state"). */
    state?: string | null;
}
/** Title shown in bold: the Roblox game's name when in a game, else "VoidHub RPC". */
export declare function presenceTitle(game: PresenceGame | null | undefined): string;
/** Resolve the second ("state") line, expanding optional {executor} and {clients} tokens. */
export declare function resolveStateLine(customState?: string | null, game?: PresenceGame | null): string;
/** Up to two buttons (Discord's limit): "See Game Page" for the current game, then the configured VoidHub button. */
export declare function presenceButtons(game: PresenceGame | null | undefined): {
    label: string;
    url: string;
}[];
export declare function buildActivity(details: string, startMs: number, options?: BuildActivityOptions): PresenceActivity;
/** Shown under the title while a game is connected and no tool ran recently. */
export declare const IN_GAME_DETAILS = "Using VoidHub";
/** How long a tool's action text ("Making a script") stays before going back to IN_GAME_DETAILS. */
export declare const TOOL_ACTION_HOLD_MS: number;
/** Work stages the presence understands. "keep" tools (list-clients etc.) don't change the line. */
export type PresenceStage = "exploring" | "reading" | "spying" | "building" | "testing" | "fixing" | "anticheat" | "hopping" | "finished" | "other";
export declare const STAGE_TEXT: Record<PresenceStage, string>;
/** After building/testing goes quiet this long, show "Finished a script". */
export declare const FINISHED_AFTER_MS = 90000;
/** How long "Finished a script" stays up. */
export declare const FINISHED_HOLD_MS: number;
/** How long a status set with the discord-status tool stays up (unless replaced). */
export declare const CUSTOM_STATUS_MS: number;
export interface SetCustomStatusOptions {
    state?: string | null;
    durationMs?: number;
}
/**
 * Set (or clear, with null) the status line the AI or user chose with discord-status / UI.
 * It wins over automatic stages for durationMs (default CUSTOM_STATUS_MS) or until replaced.
 */
export declare function setCustomStatus(userKey: string, text: string | null, game: PresenceGame | null, opts?: SetCustomStatusOptions): {
    ok: boolean;
    reason?: string;
};
/** Pause or resume VoidHub RPC without unlinking Discord OAuth tokens. */
export declare function setPresencePaused(userKey: string, paused: boolean, game?: PresenceGame | null): Promise<void>;
/** Force an immediate schedule refresh (e.g. after the user saves settings in /auth/discord). */
export declare function refreshPresenceSettings(userKey: string, game?: PresenceGame | null): void;
/**
 * Record that `userKey` is doing `action` (an MCP tool ran) and push it, throttled.
 * Synchronous, never throws, never awaits the network.
 */
export declare function updateUserPresence(userKey: string, action: string, game?: PresenceGame | null, stage?: PresenceStage | null): void;
/**
 * A Roblox game is connected right now: start (or keep alive) the presence for it,
 * even if no tool has run. Called by the game watcher every few seconds.
 */
export declare function updateGamePresence(userKey: string, game: PresenceGame): void;
/** True if a tool ran within the last `ms`. */
export declare function toolUsedWithin(userKey: string, ms: number): boolean;
/**
 * Manual test (the "Send test presence" button): pushes immediately, bypassing
 * the throttle, and reports Discord's answer instead of only logging it.
 * The session then idles out like a normal one.
 */
export declare function sendTestPresence(userKey: string, details: string, game: PresenceGame | null): Promise<{
    ok: boolean;
    error?: string;
}>;
/** End the user's presence session now (idle timeout, unlink, pause, manual clear). Never throws. */
export declare function clearUserPresence(userKey: string): Promise<void>;
/**
 * On boot, end any headless session a previous server process left behind
 * (restarts/redeploys forget in-memory state, so it would otherwise stay on
 * Discord with nobody to clear it). Never throws.
 */
export declare function clearStaleSessionOnStartup(userKey: string): Promise<void>;
export interface PresenceStatusSnapshot {
    active: boolean;
    paused: boolean;
    pushInFlight: boolean;
    pushScheduled: boolean;
    details: string | null;
    state: string | null;
    stage: PresenceStage | null;
    customStatusActive: boolean;
    customUntil: number | null;
    game: PresenceGame | null;
    sessionStart: number | null;
    lastActivityAt: number | null;
    lastSuccessAt: number | null;
    pushCount: number;
    lastError: string | null;
    lastErrorAt: number | null;
    rateLimitUntil: number | null;
    lastSaved: unknown;
}
export declare function getPresenceStatus(userKey: string): PresenceStatusSnapshot;
