import fs from "node:fs";
import path from "node:path";
import { writeJsonAtomic } from "../shared/atomic-json.js";
import { DISCORD_BUTTON_URL, DISCORD_PRESENCE_PLATFORM, DISCORD_SHOW_GAME_BUTTON, DISCORD_SHOW_GAME_ICON, DISCORD_TOKEN_STORE_PATH, PRESENCE_BUTTON_LABEL, PRESENCE_PLATFORMS, PRESENCE_STATE, } from "./config.js";
export function defaultRpcSettings() {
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
export function rpcSettingsPath() {
    return path.join(path.dirname(DISCORD_TOKEN_STORE_PATH), "discord-rpc-settings.json");
}
function cleanUrl(value, fallback) {
    if (typeof value !== "string")
        return fallback;
    const trimmed = value.trim();
    if (!trimmed)
        return "";
    if (/^https?:\/\//i.test(trimmed))
        return trimmed.slice(0, 512);
    return fallback;
}
function sanitizeSettings(raw, base) {
    const src = raw && typeof raw === "object" ? raw : {};
    const stateRaw = typeof src.stateText === "string" ? src.stateText.trim() : base.stateText;
    const labelRaw = typeof src.buttonLabel === "string" ? src.buttonLabel.trim() : base.buttonLabel;
    const platformRaw = typeof src.platform === "string" ? src.platform.trim().toLowerCase() : base.platform;
    const platform = PRESENCE_PLATFORMS.includes(platformRaw)
        ? platformRaw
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
let cachedSettings = null;
let settingsVersion = 0;
function loadFromDiskSync() {
    const defaults = defaultRpcSettings();
    try {
        const raw = fs.readFileSync(rpcSettingsPath(), "utf8");
        const parsed = JSON.parse(raw);
        return sanitizeSettings(parsed, defaults);
    }
    catch {
        return defaults;
    }
}
export function getRpcSettings() {
    if (!cachedSettings)
        cachedSettings = loadFromDiskSync();
    return { ...cachedSettings };
}
export function getRpcSettingsVersion() {
    return settingsVersion;
}
export async function updateRpcSettings(patch) {
    const current = getRpcSettings();
    const next = sanitizeSettings(patch, current);
    cachedSettings = next;
    settingsVersion += 1;
    try {
        await writeJsonAtomic(rpcSettingsPath(), next);
    }
    catch (err) {
        console.error(`[Discord] Failed to save RPC settings: ${err.message}`);
    }
    return { ...next };
}
export async function resetRpcSettings() {
    const next = defaultRpcSettings();
    cachedSettings = next;
    settingsVersion += 1;
    try {
        await writeJsonAtomic(rpcSettingsPath(), next);
    }
    catch (err) {
        console.error(`[Discord] Failed to reset RPC settings: ${err.message}`);
    }
    return { ...next };
}
