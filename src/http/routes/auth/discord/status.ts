import type { IncomingMessage, ServerResponse } from "http";
import { DEFAULT_DISCORD_USER_KEY, TOKEN_STORE_PERSISTENT, discordOAuthConfigured } from "../../../../discord/config.js";
import { getPresenceStatus, presenceButtons, presenceEnabled, presenceTitle, resolveStateLine } from "../../../../discord/discordPresence.js";
import { authorize, sendJson } from "../../../../discord/http.js";
import { getRpcSettings } from "../../../../discord/settings.js";
import { getLink, tokenStorageAvailable } from "../../../../discord/token-store.js";
import { currentGame } from "../../../../discord/tool-hook.js";

// GET /auth/discord/status  (Authorization: Bearer <MCP_AUTH_TOKEN>, or the remembered-device cookie)

export async function GET(req: IncomingMessage, res: ServerResponse): Promise<void> {
    if (!authorize(req, res)) {
        sendJson(res, 401, { error: "unauthorized" });
        return;
    }
    const link = await getLink(DEFAULT_DISCORD_USER_KEY);
    const presence = getPresenceStatus(DEFAULT_DISCORD_USER_KEY);
    const settings = getRpcSettings();
    const game = presence.game ?? currentGame();
    sendJson(res, 200, {
        configured: discordOAuthConfigured(),
        tokenStorage: tokenStorageAvailable(),
        tokenStorePersistent: TOKEN_STORE_PERSISTENT,
        enabled: presenceEnabled(),
        paused: settings.paused,
        linked: Boolean(link),
        discordUserId: link?.discordUserId ?? null,
        discordUsername: link?.discordUsername ?? null,
        tokenExpiresAt: link ? new Date(link.expiresAt).toISOString() : null,
        settings,
        preview: {
            title: presenceTitle(game),
            details: presence.details ?? "Using VoidHub",
            state: presence.state ?? resolveStateLine(null, game),
            game,
            buttons: presenceButtons(game),
        },
        presence,
    });
}
