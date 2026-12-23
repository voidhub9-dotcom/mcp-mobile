import fs from "node:fs";
import path from "node:path";
import { writeJsonAtomic } from "../shared/atomic-json.js";
import {
    DISCORD_BUTTON_URL,
    DISCORD_PRESENCE_PLATFORM,
    DISCORD_SHOW_GAME_BUTTON,
    DISCORD_SHOW_GAME_ICON,
    DISCORD_TOKEN_STORE_PATH,
    PRESENCE_BUTTON_LABEL,
    PRESENCE_PLATFORMS,
    PRESENCE_STATE,
    type PresencePlatform,
} from "./config.js";

// Persistent user preferences for VoidHub RPC, stored right beside the encrypted
// token store (so attaching a Railway volume persists both tokens and settings).

export interface RpcSettings {
    /** When true, Discord presence is hidden and no pushes are sent without unlinking tokens. */
    paused: boolean;
    /** Second line shown under details. Supports optional {executor} and {clients} placeholders. */
    stateText: string;
    /** Show the current Roblox game's icon as the large image. */
    showGameIcon: boolean;
    /** Show the "See Game Page" button when connected to a Roblox game. */
    showGameButton: boolean;
    /** Show the secondary link button (default "Get VoidHub"). */
    showVoidHubButton: boolean;
    /** Secondary button label (max 32 chars per Discord). */
    buttonLabel: string;
    /** Secondary button URL (must be http(s)://). */
    buttonUrl: string;
    /** Platform field Discord requires for headless-session activities. */
    platform: PresencePlatform;
    /** Automatically show presence when a Roblox game connects (even without MCP tool calls). */
    autoGamePresence: boolean;
}

export function defaultRpcSettings(): RpcSettings {
    return {
        paused: false,
        stateText: PRESENCE_STATE,
        showGameIcon: DISCORD_SHOW_GAME_ICON,
        showGameButton: DISCORD_SHOW_GAME_BUTTON,
        showVoidHubButton: Boolean(DISCORD_BUTTON_URL),
        buttonLabel: PRESENCE_BUTTON_LABEL,
        buttonUrl: DISCORD_BUTTON_URL ?? "",
        platform: DISCORD_PRESENCE_PLATFORM,
        autoGamePresence: true,
    };
}

export function rpcSettingsPath(): string {
    return path.join(path.dirname(DISCORD_TOKEN_STORE_PATH), "discord-rpc-settings.json");
}

function cleanUrl(value: unknown, fallback: string): string {
    if (typeof value !== "string")
        return fallback;
    const trimmed = value.trim();
    if (!trimmed)
        return "";
    if (/^https?:\/\//i.test(trimmed))
        return trimmed.slice(0, 512);
    return fallback;
}

function sanitizeSettings(raw: Partial<RpcSettings> | null | undefined, base: RpcSettings): RpcSettings {
    const src = raw && typeof raw === "object" ? raw : {};
    const stateRaw = typeof src.stateText === "string" ? src.stateText.trim() : base.stateText;
    const labelRaw = typeof src.buttonLabel === "string" ? src.buttonLabel.trim() : base.buttonLabel;
    const platformRaw = typeof src.platform === "string" ? src.platform.trim().toLowerCase() : base.platform;
    const platform: PresencePlatform = (PRESENCE_PLATFORMS as readonly string[]).includes(platformRaw)
        ? (platformRaw as PresencePlatform)
        : base.platform;
    return {
        paused: typeof src.paused === "boolean" ? src.paused : base.paused,
        stateText: (stateRaw || PRESENCE_STATE).slice(0, 128),
        showGameIcon: typeof src.showGameIcon === "boolean" ? src.showGameIcon : base.showGameIcon,
        showGameButton: typeof src.showGameButton === "boolean" ? src.showGameButton : base.showGameButton,
        showVoidHubButton: typeof src.showVoidHubButton === "boolean" ? src.showVoidHubButton : base.showVoidHubButton,
        buttonLabel: (labelRaw || PRESENCE_BUTTON_LABEL).slice(0, 32),
        buttonUrl: cleanUrl(src.buttonUrl, base.buttonUrl),
        platform,
        autoGamePresence: typeof src.autoGamePresence === "boolean" ? src.autoGamePresence : base.autoGamePresence,
    };
}

let cachedSettings: RpcSettings | null = null;
let settingsVersion = 0;

function loadFromDiskSync(): RpcSettings {
    const defaults = defaultRpcSettings();
    try {
        const raw = fs.readFileSync(rpcSettingsPath(), "utf8");
        const parsed = JSON.parse(raw) as Partial<RpcSettings>;
        return sanitizeSettings(parsed, defaults);
    }
    catch {
        return defaults;
    }
}

export function getRpcSettings(): RpcSettings {
    if (!cachedSettings)
        cachedSettings = loadFromDiskSync();
    return { ...cachedSettings };
}

export function getRpcSettingsVersion(): number {
    return settingsVersion;
}

export async function updateRpcSettings(patch: Partial<RpcSettings>): Promise<RpcSettings> {
    const current = getRpcSettings();
    const next = sanitizeSettings(patch, current);
    cachedSettings = next;
    settingsVersion += 1;
    try {
        await writeJsonAtomic(rpcSettingsPath(), next);
    }
    catch (err) {
        console.error(`[Discord] Failed to save RPC settings: ${(err as Error).message}`);
    }
    return { ...next };
}

export async function resetRpcSettings(): Promise<RpcSettings> {
    const next = defaultRpcSettings();
    cachedSettings = next;
    settingsVersion += 1;
    try {
        await writeJsonAtomic(rpcSettingsPath(), next);
    }
    catch (err) {
        console.error(`[Discord] Failed to reset RPC settings: ${(err as Error).message}`);
    }
    return { ...next };
}
