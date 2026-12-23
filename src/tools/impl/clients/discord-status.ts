import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { DEFAULT_DISCORD_USER_KEY, discordOAuthConfigured } from "../../../discord/config.js";
import {
    STAGE_TEXT,
    getPresenceStatus,
    presenceEnabled,
    setCustomStatus,
    setPresencePaused,
} from "../../../discord/discordPresence.js";
import { getRpcSettings } from "../../../discord/settings.js";
import { getLink, tokenStorageAvailable } from "../../../discord/token-store.js";
import { currentGame } from "../../../discord/tool-hook.js";
import { toolTextResponse } from "../../factory.js";

const PHASE_EMOJI: Record<string, string> = {
    exploring: "🔍",
    reading: "📜",
    spying: "📡",
    building: "🛠️",
    testing: "🧪",
    fixing: "🐞",
    anticheat: "🛡️",
    hopping: "🌍",
    finished: "✅",
};

export default function register(server: McpServer): void {
    server.registerTool("discord-status", {
        title: "Control VoidHub Discord Rich Presence",
        description:
            "Controls VoidHub RPC (Discord Rich Presence): set a custom status line/second line with optional phase emoji, inspect current RPC status & errors, clear custom status back to automatic stages, or pause/resume Discord presence without unlinking. " +
            "Call at milestones (e.g. phase='building' 'Building Pet Sim auto-farm', phase='testing', phase='fixing', phase='finished'). Keep text short (~60 chars) and never include secrets or tokens.",
        inputSchema: z.object({
            action: z
                .enum(["set", "clear", "status", "pause", "resume"])
                .optional()
                .default("set")
                .describe("'set': show custom status; 'clear': return to automatic stages; 'status': inspect RPC state/link/errors; 'pause': hide presence without unlinking; 'resume': re-enable presence."),
            status: z
                .string()
                .max(100)
                .optional()
                .describe("Top details line, e.g. 'Building Pet Sim auto-farm'."),
            state: z
                .string()
                .max(100)
                .optional()
                .describe("Optional second line override (defaults to configured state, e.g. 'Connected via VoidHub MCP')."),
            phase: z
                .enum(["exploring", "reading", "spying", "building", "testing", "fixing", "anticheat", "hopping", "finished"])
                .optional()
                .describe("Adds a matching emoji: exploring 🔍, reading 📜, spying 📡, building 🛠️, testing 🧪, fixing 🐞, anticheat 🛡️, hopping 🌍, finished ✅."),
            durationMinutes: z
                .number()
                .min(1)
                .max(60)
                .optional()
                .default(10)
                .describe("How long the custom status stays up before returning to automatic stages (1-60 min, default 10)."),
        }),
    }, async ({ action, status, state, phase, durationMinutes }) => {
        if (action === "status") {
            const link = await getLink(DEFAULT_DISCORD_USER_KEY);
            const presence = getPresenceStatus(DEFAULT_DISCORD_USER_KEY);
            const settings = getRpcSettings();
            const game = presence.game ?? currentGame();
            const lines = [
                `VoidHub RPC status:`,
                `- Configured: ${discordOAuthConfigured() ? "yes" : "no"} (token storage: ${tokenStorageAvailable() ? "ready" : "missing TOKEN_ENCRYPTION_KEY"})`,
                `- Linked: ${link ? `yes (${link.discordUsername || link.discordUserId || "Discord account"})` : "no"}`,
                `- State: ${settings.paused ? "paused" : presence.active ? "live" : "idle"}`,
                `- Game: ${game ? `${game.placeName} (placeId=${game.placeId})` : "none connected"}`,
                `- Details: ${presence.details ?? "(idle)"}`,
                `- Second line: ${presence.state ?? settings.stateText}`,
                `- Platform: ${settings.platform} | Game icon: ${settings.showGameIcon ? "on" : "off"} | Auto game presence: ${settings.autoGamePresence ? "on" : "off"}`,
                `- Pushes this session: ${presence.pushCount}${presence.lastSuccessAt ? ` (last ok: ${new Date(presence.lastSuccessAt).toISOString()})` : ""}`,
            ];
            if (presence.lastError) {
                lines.push(`- Last error: ${presence.lastError}`);
            }
            return toolTextResponse(lines.join("\n"));
        }

        if (action === "pause") {
            if (!presenceEnabled())
                return toolTextResponse("Not changed: Discord isn't configured on this server.", {}, true);
            await setPresencePaused(DEFAULT_DISCORD_USER_KEY, true);
            return toolTextResponse("VoidHub RPC paused and hidden from Discord. Use action='resume' (or the /auth/discord page) to turn it back on.");
        }

        if (action === "resume") {
            if (!presenceEnabled())
                return toolTextResponse("Not changed: Discord isn't configured on this server.", {}, true);
            const game = currentGame();
            await setPresencePaused(DEFAULT_DISCORD_USER_KEY, false, game);
            return toolTextResponse(
                game
                    ? `VoidHub RPC resumed for ${game.placeName}.`
                    : "VoidHub RPC resumed. It will go live when a game connects or tools run.",
            );
        }

        if (action === "clear") {
            const r = setCustomStatus(DEFAULT_DISCORD_USER_KEY, null, currentGame());
            return toolTextResponse(r.ok ? "Discord status back to automatic." : `Not changed: ${r.reason}`, {}, !r.ok);
        }

        const base = (status ?? "").trim() || (phase ? STAGE_TEXT[phase].replace(/^\S+\s/, "") : "");
        if (!base)
            return toolTextResponse("Give a `status` (or at least a `phase`).", {}, true);
        const text = phase && !/^\p{Extended_Pictographic}/u.test(base) ? `${PHASE_EMOJI[phase]} ${base}` : base;
        const durationMs = Math.min(60, Math.max(1, Number.isFinite(durationMinutes) ? durationMinutes : 10)) * 60_000;
        const r = setCustomStatus(DEFAULT_DISCORD_USER_KEY, text, currentGame(), {
            state: state?.trim() || null,
            durationMs,
        });
        if (!r.ok)
            return toolTextResponse(`Not shown: ${r.reason}`, {}, true);
        const link = await getLink(DEFAULT_DISCORD_USER_KEY);
        const stateNote = state?.trim() ? ` | state: "${state.trim()}"` : "";
        return toolTextResponse(
            `Discord status set to "${text}"${stateNote} (${Math.round(durationMs / 60_000)}m)${link ? "" : " (it shows once a Discord account is linked at /auth/discord)"}.`,
        );
    });
}
