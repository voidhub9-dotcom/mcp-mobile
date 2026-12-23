import { type PresencePlatform } from "./config.js";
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
export declare function defaultRpcSettings(): RpcSettings;
export declare function rpcSettingsPath(): string;
export declare function getRpcSettings(): RpcSettings;
export declare function getRpcSettingsVersion(): number;
export declare function updateRpcSettings(patch: Partial<RpcSettings>): Promise<RpcSettings>;
export declare function resetRpcSettings(): Promise<RpcSettings>;
