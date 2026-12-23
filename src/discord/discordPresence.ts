import { DISCORD_API_BASE, DISCORD_CLIENT_ID, PRESENCE_GAME_BUTTON_LABEL, DISCORD_HTTP_TIMEOUT_MS, DISCORD_LARGE_IMAGE_KEY, type PresencePlatform, PRESENCE_IDLE_TIMEOUT_MS, PRESENCE_KEEPALIVE_MS, PRESENCE_LARGE_TEXT, PRESENCE_NAME, PRESENCE_STATE, PRESENCE_THROTTLE_MS, discordOAuthConfigured, } from "./config.js";
import { presenceLogoImage, within } from "./app-assets.js";
import { getGameIconUrl } from "./game-icon.js";
import { getValidLink, refreshLink } from "./oauth.js";
import { getRpcSettings, getRpcSettingsVersion, updateRpcSettings } from "./settings.js";
import { getLink, saveLink, tokenStorageAvailable, type DiscordLink } from "./token-store.js";

// Cloud Rich Presence ("VoidHub RPC") via Discord headless sessions.
//
// The server holds the user's `sdk.social_layer_presence` bearer token and
// sets their activity over HTTP, so no Discord client or local RPC is needed.
//
//   POST /users/@me/headless-sessions          { activities: [...], token? } -> { token, activities }
//   POST /users/@me/headless-sessions/delete   { token }
//
// Every public function here is fire-and-forget: it never throws and never
// makes the caller wait on Discord.

const HEADLESS_SESSION_PATH = "/users/@me/headless-sessions";
const HEADLESS_SESSION_DELETE_PATH = "/users/@me/headless-sessions/delete";
const HEARTBEAT_INTERVAL_MS = 30_000;
const REJECTION_COOLDOWN_MS = 30 * 60_000;
const MAX_RETRY_AFTER_MS = 5 * 60_000;

export interface PresenceActivity {
    name: string;
    type: 0;
    platform: PresencePlatform;
    application_id?: string;
    details: string;
    state: string;
    timestamps: { start: number };
    assets: { large_image: string; large_text: string; small_image?: string; small_text?: string };
    buttons?: { label: string; url: string }[];
}

/** The Roblox game the active client is in, if any. */
export interface PresenceGame {
    placeId: number;
    placeName: string;
    executor?: string | null;
    clientCount?: number;
}

interface UserPresenceState {
    sessionStart: number;
    lastActivityAt: number;
    lastPushAt: number;
    details: string;
    stateLine: string;
    game: PresenceGame | null;
    /** details + stateLine + placeId + settingsVersion of the last successful push. */
    pushedKey: string | null;
    timer: NodeJS.Timeout | null;
    inflight: boolean;
    /** The push currently talking to Discord, so a clear can wait for it. */
    inflightPromise?: Promise<unknown> | null;
    lastErrorLogAt: number;
    lastError?: string | null;
    lastErrorAt?: number | null;
    lastSuccessAt?: number | null;
    pushCount: number;
    rateLimitUntil?: number;
    /** Last MCP tool call (0 = none yet). */
    lastToolAt?: number;
    /** Details text from the last tool call (e.g. "🛠️ Building a script"). */
    toolDetails?: string;
    /** Work stage of the last tool call, used to show "Finished a script". */
    lastStage?: PresenceStage | null;
    /** Status set by the AI or user with discord-status / UI, and when it expires. */
    customDetails?: string | null;
    customState?: string | null;
    customUntil?: number;
    /** The activity exactly as Discord echoed it back on the last successful push. */
    lastSaved?: unknown;
}

interface LastErrorRecord {
    message: string;
    at: number;
}

const states = new Map<string, UserPresenceState>();
const lastErrors = new Map<string, LastErrorRecord>();
let heartbeat: NodeJS.Timeout | null = null;
// Temporary cooldowns if Discord rejects buttons / external icons / logo URLs.
// Recover automatically after REJECTION_COOLDOWN_MS instead of locking out forever.
let buttonsRejectedUntil = 0;
let gameIconsRejectedUntil = 0;
let logoUrlRejectedUntil = 0;

function buttonsAccepted(): boolean {
    return Date.now() >= buttonsRejectedUntil;
}

function gameIconsAccepted(): boolean {
    return Date.now() >= gameIconsRejectedUntil;
}

function logoUrlAccepted(): boolean {
    return Date.now() >= logoUrlRejectedUntil;
}

function stateKey(details: string, stateLine: string, game: PresenceGame | null): string {
    return `${details}|${stateLine}|${game?.placeId ?? ""}|v${getRpcSettingsVersion()}`;
}

export function presenceEnabled(): boolean {
    return discordOAuthConfigured() && tokenStorageAvailable();
}

export function isPresencePaused(): boolean {
    return getRpcSettings().paused;
}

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
export function presenceTitle(game: PresenceGame | null | undefined): string {
    return game?.placeName?.trim() ? truncate(game.placeName, 128) : PRESENCE_NAME;
}

/** Resolve the second ("state") line, expanding optional {executor} and {clients} tokens. */
export function resolveStateLine(customState?: string | null, game?: PresenceGame | null): string {
    const raw = (customState?.trim() || getRpcSettings().stateText || PRESENCE_STATE);
    const executor = game?.executor?.trim() || "Roblox";
    const clients = game?.clientCount && game.clientCount > 0 ? String(game.clientCount) : "1";
    const expanded = raw
        .replace(/\{executor\}/gi, executor)
        .replace(/\{clients\}/gi, clients);
    return truncate(expanded, 128);
}

/** Up to two buttons (Discord's limit): "See Game Page" for the current game, then the configured VoidHub button. */
export function presenceButtons(game: PresenceGame | null | undefined): { label: string; url: string }[] {
    const settings = getRpcSettings();
    const buttons: { label: string; url: string }[] = [];
    if (settings.showGameButton && game && game.placeId > 0)
        buttons.push({ label: PRESENCE_GAME_BUTTON_LABEL, url: `https://www.roblox.com/games/${game.placeId}` });
    if (settings.showVoidHubButton && settings.buttonUrl)
        buttons.push({ label: settings.buttonLabel || "Get VoidHub", url: settings.buttonUrl });
    return buttons.slice(0, 2);
}

export function buildActivity(details: string, startMs: number, options: BuildActivityOptions = {}): PresenceActivity {
    const settings = getRpcSettings();
    const includeButtons = options.includeButtons ?? buttonsAccepted();
    const activity: PresenceActivity = {
        name: presenceTitle(options.game),
        type: 0, // Playing
        platform: settings.platform,
        ...(DISCORD_CLIENT_ID ? { application_id: DISCORD_CLIENT_ID } : {}),
        details: truncate(details, 128),
        state: resolveStateLine(options.state, options.game),
        timestamps: { start: startMs },
        assets: { large_image: options.logo ?? DISCORD_LARGE_IMAGE_KEY, large_text: PRESENCE_LARGE_TEXT },
    };
    if (options.gameIconUrl) {
        activity.assets = {
            large_image: options.gameIconUrl,
            large_text: truncate(options.game?.placeName || "Roblox", 128),
            small_image: options.logo ?? DISCORD_LARGE_IMAGE_KEY,
            small_text: PRESENCE_LARGE_TEXT,
        };
    }
    const buttons = includeButtons ? presenceButtons(options.game) : [];
    if (buttons.length)
        activity.buttons = buttons;
    return activity;
}

function truncate(text: string, max: number): string {
    const clean = text.trim() || "Using VoidHub";
    return clean.length > max ? clean.slice(0, max - 1) + "…" : clean;
}

/** Shown under the title while a game is connected and no tool ran recently. */
export const IN_GAME_DETAILS = "Using VoidHub";
/** How long a tool's action text ("Making a script") stays before going back to IN_GAME_DETAILS. */
export const TOOL_ACTION_HOLD_MS = 2 * 60_000;

/** Work stages the presence understands. "keep" tools (list-clients etc.) don't change the line. */
export type PresenceStage = "exploring" | "reading" | "spying" | "building" | "testing" | "fixing" | "anticheat" | "hopping" | "finished" | "other";

export const STAGE_TEXT: Record<PresenceStage, string> = {
    exploring: "🔍 Exploring the game",
    reading: "📜 Reading game scripts",
    spying: "📡 Spying on remotes",
    building: "🛠️ Building a script",
    testing: "🧪 Testing features",
    fixing: "🐞 Fixing a bug",
    anticheat: "🛡️ Checking anti-cheat",
    hopping: "🌍 Hopping servers",
    finished: "✅ Finished a script",
    other: "⚙️ Working in Roblox",
};

/** After building/testing goes quiet this long, show "Finished a script". */
export const FINISHED_AFTER_MS = 90_000;
/** How long "Finished a script" stays up. */
export const FINISHED_HOLD_MS = 15 * 60_000;
/** How long a status set with the discord-status tool stays up (unless replaced). */
export const CUSTOM_STATUS_MS = 10 * 60_000;

/** The details line right now, from the AI's custom status, recent tool stage, or the plain in-game line. */
function currentDetails(st: UserPresenceState, now: number): string {
    if (st.customDetails && (st.customUntil ?? 0) > now)
        return st.customDetails;
    const since = st.lastToolAt ? now - st.lastToolAt : Infinity;
    const workStage = st.lastStage === "building" || st.lastStage === "testing" || st.lastStage === "fixing";
    if (workStage && since >= FINISHED_AFTER_MS && since < FINISHED_HOLD_MS)
        return STAGE_TEXT.finished;
    if (since < TOOL_ACTION_HOLD_MS && st.toolDetails)
        return st.toolDetails;
    return IN_GAME_DETAILS;
}

function currentStateLine(st: UserPresenceState, now: number): string {
    const customState = (st.customUntil ?? 0) > now ? st.customState : null;
    return resolveStateLine(customState, st.game);
}

function touch(userKey: string, game: PresenceGame | null, details: string | null, fromTool: boolean, stage: PresenceStage | null = null): void {
    try {
        if (!presenceEnabled() || isPresencePaused())
            return;
        const now = Date.now();
        let st = states.get(userKey);
        if (!st) {
            st = {
                sessionStart: now,
                lastActivityAt: now,
                lastPushAt: 0,
                details: details ?? IN_GAME_DETAILS,
                stateLine: resolveStateLine(null, game),
                game,
                pushedKey: null,
                timer: null,
                inflight: false,
                lastErrorLogAt: 0,
                pushCount: 0,
                lastToolAt: 0,
            };
            states.set(userKey, st);
        }
        st.lastActivityAt = now;
        if (fromTool) {
            st.lastToolAt = now;
            if (details)
                st.toolDetails = details;
            if (stage)
                st.lastStage = stage;
            st.game = game ?? st.game;
        }
        else {
            st.game = game;
        }
        st.details = currentDetails(st, now);
        st.stateLine = currentStateLine(st, now);
        ensureHeartbeat();
        schedulePush(userKey, st, false);
    }
    catch (err) {
        console.error("[Discord] presence update failed:", (err as Error).message);
    }
}

export interface SetCustomStatusOptions {
    state?: string | null;
    durationMs?: number;
}

/**
 * Set (or clear, with null) the status line the AI or user chose with discord-status / UI.
 * It wins over automatic stages for durationMs (default CUSTOM_STATUS_MS) or until replaced.
 */
export function setCustomStatus(userKey: string, text: string | null, game: PresenceGame | null, opts: SetCustomStatusOptions = {}): { ok: boolean; reason?: string } {
    if (!presenceEnabled())
        return { ok: false, reason: "Discord isn't configured on this server." };
    if (isPresencePaused())
        return { ok: false, reason: "Discord RPC is currently paused. Resume it first." };
    const now = Date.now();
    touch(userKey, game, null, false);
    const st = states.get(userKey);
    if (!st)
        return { ok: false, reason: "Presence is not running." };
    const durationMs = Number.isFinite(opts.durationMs)
        ? Math.min(60 * 60_000, Math.max(60_000, Number(opts.durationMs)))
        : CUSTOM_STATUS_MS;
    st.customDetails = text ? truncate(text, 128) : null;
    st.customState = text && opts.state?.trim() ? truncate(opts.state, 128) : null;
    st.customUntil = text ? now + durationMs : 0;
    st.lastToolAt = now;
    st.details = currentDetails(st, now);
    st.stateLine = currentStateLine(st, now);
    schedulePush(userKey, st, false);
    return { ok: true };
}

/** Pause or resume VoidHub RPC without unlinking Discord OAuth tokens. */
export async function setPresencePaused(userKey: string, paused: boolean, game: PresenceGame | null = null): Promise<void> {
    await updateRpcSettings({ paused });
    if (paused) {
        await clearUserPresence(userKey);
    }
    else if (game && presenceEnabled()) {
        touch(userKey, game, null, false);
    }
}

/** Force an immediate schedule refresh (e.g. after the user saves settings in /auth/discord). */
export function refreshPresenceSettings(userKey: string, game: PresenceGame | null = null): void {
    const st = states.get(userKey);
    if (!presenceEnabled() || isPresencePaused())
        return;
    // Allow retrying previously rejected optional visuals/buttons after explicit user setting change.
    buttonsRejectedUntil = 0;
    gameIconsRejectedUntil = 0;
    logoUrlRejectedUntil = 0;
    if (st) {
        const now = Date.now();
        if (game)
            st.game = game;
        st.details = currentDetails(st, now);
        st.stateLine = currentStateLine(st, now);
        schedulePush(userKey, st, true);
    }
    else if (game && getRpcSettings().autoGamePresence) {
        touch(userKey, game, null, false);
    }
}

/**
 * Record that `userKey` is doing `action` (an MCP tool ran) and push it, throttled.
 * Synchronous, never throws, never awaits the network.
 */
export function updateUserPresence(userKey: string, action: string, game: PresenceGame | null = null, stage: PresenceStage | null = null): void {
    touch(userKey, game, action, true, stage);
}

/**
 * A Roblox game is connected right now: start (or keep alive) the presence for it,
 * even if no tool has run. Called by the game watcher every few seconds.
 */
export function updateGamePresence(userKey: string, game: PresenceGame): void {
    touch(userKey, game, null, false);
}

/** True if a tool ran within the last `ms`. */
export function toolUsedWithin(userKey: string, ms: number): boolean {
    const t = states.get(userKey)?.lastToolAt ?? 0;
    return t > 0 && Date.now() - t < ms;
}

function schedulePush(userKey: string, st: UserPresenceState, force: boolean): void {
    if (st.timer || st.inflight)
        return; // the pending push will pick up the latest details
    const now = Date.now();
    if (!force && stateKey(st.details, st.stateLine, st.game) === st.pushedKey && now - st.lastPushAt < PRESENCE_KEEPALIVE_MS)
        return;
    // Respect both the 15s throttle and any Discord 429 Retry-After backoff.
    const throttleWait = Math.min(PRESENCE_THROTTLE_MS, Math.max(0, st.lastPushAt + PRESENCE_THROTTLE_MS - now));
    const rateLimitWait = st.rateLimitUntil ? Math.min(MAX_RETRY_AFTER_MS, Math.max(0, st.rateLimitUntil - now)) : 0;
    const wait = Math.max(throttleWait, rateLimitWait);
    st.timer = setTimeout(() => {
        st.timer = null;
        void runPush(userKey, st);
    }, wait);
    st.timer.unref?.();
}

async function runPush(userKey: string, st: UserPresenceState): Promise<void> {
    if (states.get(userKey) !== st || isPresencePaused())
        return; // session ended or paused meanwhile
    st.inflight = true;
    const details = st.details;
    const stateLine = st.stateLine;
    const game = st.game;
    try {
        const pending = pushPresence(userKey, details, stateLine, st.sessionStart, game);
        st.inflightPromise = pending.catch(() => undefined);
        const saved = await pending;
        if (saved !== undefined) {
            st.lastSaved = saved;
            st.lastSuccessAt = Date.now();
            st.pushCount += 1;
            st.lastError = null;
            st.lastErrorAt = null;
            st.rateLimitUntil = 0;
            lastErrors.delete(userKey);
        }
        st.pushedKey = stateKey(details, stateLine, game);
    }
    catch (err) {
        const now = Date.now();
        const typedErr = err as Error & { retryAfterMs?: number };
        const message = typedErr.message || String(err);
        st.lastError = message;
        st.lastErrorAt = now;
        lastErrors.set(userKey, { message, at: now });
        if (typedErr.retryAfterMs && Number.isFinite(typedErr.retryAfterMs)) {
            st.rateLimitUntil = now + Math.min(MAX_RETRY_AFTER_MS, Math.max(PRESENCE_THROTTLE_MS, typedErr.retryAfterMs));
        }
        if (now - st.lastErrorLogAt > 60_000) {
            st.lastErrorLogAt = now;
            console.error(`[Discord] Presence update failed for "${userKey}": ${message}`);
        }
    }
    finally {
        st.inflight = false;
        st.inflightPromise = null;
        st.lastPushAt = Date.now(); // also on failure, so errors back off at the throttle rate
    }
    if (states.get(userKey) === st && !isPresencePaused() && stateKey(st.details, st.stateLine, st.game) !== st.pushedKey)
        schedulePush(userKey, st, false);
}

async function discordPost(path: string, accessToken: string, body: unknown): Promise<Response> {
    return fetch(`${DISCORD_API_BASE}${path}`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${accessToken}` },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(DISCORD_HTTP_TIMEOUT_MS),
    });
}

async function pushPresence(userKey: string, details: string, stateLine: string, sessionStart: number, game: PresenceGame | null): Promise<unknown> {
    let link = await getValidLink(userKey);
    if (!link)
        return undefined; // not linked (or token dead): silently skip
    const settings = getRpcSettings();
    let logo = logoUrlAccepted() ? ((await within(presenceLogoImage(), 3000)) ?? DISCORD_LARGE_IMAGE_KEY) : DISCORD_LARGE_IMAGE_KEY;
    const wantIcon = settings.showGameIcon && gameIconsAccepted() && game !== null;
    let gameIconUrl = wantIcon ? await getGameIconUrl(game.placeId) : null;
    let useToken = true;
    let refreshed = false;
    for (let attempt = 0; attempt < 5; attempt++) {
        const body: { activities: PresenceActivity[]; token?: string } = {
            activities: [buildActivity(details, sessionStart, { game, gameIconUrl, logo, state: stateLine })],
        };
        if (useToken && link.sessionToken)
            body.token = link.sessionToken;
        const resp = await discordPost(HEADLESS_SESSION_PATH, link.accessToken, body);
        if (resp.ok) {
            const data = (await resp.json().catch(() => ({}))) as { token?: string; activities?: unknown[] };
            if (data.token && data.token !== link.sessionToken)
                await saveIfStillLinked(userKey, link, { ...link, sessionToken: data.token });
            return Array.isArray(data.activities) ? data.activities[0] : data;
        }
        const text = await resp.text().catch(() => "");
        if (resp.status === 401 && !refreshed) {
            refreshed = true;
            const next = await refreshLink(userKey, link);
            if (!next)
                throw new Error("Discord rejected the token and refresh failed; re-link at /auth/discord.");
            link = next;
            continue;
        }
        if ((resp.status === 400 || resp.status === 404) && useToken && link.sessionToken) {
            // Stale/expired session token: start a fresh session.
            useToken = false;
            continue;
        }
        if (resp.status === 400 && gameIconUrl && /image|asset|url/i.test(text)) {
            gameIconsRejectedUntil = Date.now() + REJECTION_COOLDOWN_MS;
            gameIconUrl = null;
            console.error("[Discord] Discord rejected the game icon URL; using the VoidHub logo instead.");
            continue;
        }
        if (resp.status === 400 && /^https:/i.test(logo) && logo !== gameIconUrl && /image|asset|url/i.test(text)) {
            logoUrlRejectedUntil = Date.now() + REJECTION_COOLDOWN_MS;
            logo = DISCORD_LARGE_IMAGE_KEY;
            console.error("[Discord] Discord rejected the logo URL; upload the logo as an Art Asset named " + DISCORD_LARGE_IMAGE_KEY + ".");
            continue;
        }
        if (resp.status === 400 && buttonsAccepted() && /button/i.test(text)) {
            buttonsRejectedUntil = Date.now() + REJECTION_COOLDOWN_MS;
            console.error("[Discord] Discord rejected the presence button; continuing without it.");
            continue;
        }
        if (resp.status === 429) {
            const rawRetry = resp.headers.get("retry-after");
            const retrySeconds = rawRetry ? Number.parseFloat(rawRetry) : NaN;
            const err = new Error(`rate limited by Discord (retry after ${rawRetry ?? "?"}s)`) as Error & { retryAfterMs?: number };
            if (Number.isFinite(retrySeconds) && retrySeconds > 0)
                err.retryAfterMs = Math.ceil(retrySeconds * 1000);
            throw err;
        }
        throw new Error(`Discord returned ${resp.status}: ${text.slice(0, 300)}`);
    }
    return undefined;
}

/**
 * Manual test (the "Send test presence" button): pushes immediately, bypassing
 * the throttle, and reports Discord's answer instead of only logging it.
 * The session then idles out like a normal one.
 */
export async function sendTestPresence(userKey: string, details: string, game: PresenceGame | null): Promise<{ ok: boolean; error?: string }> {
    const now = Date.now();
    const stateLine = resolveStateLine(null, game);
    let st = states.get(userKey);
    if (!st) {
        st = { sessionStart: now, lastActivityAt: now, lastPushAt: 0, details, stateLine, game, pushedKey: null, timer: null, inflight: false, lastErrorLogAt: 0, pushCount: 0 };
        states.set(userKey, st);
    }
    if (st.timer) {
        clearTimeout(st.timer);
        st.timer = null;
    }
    st.lastActivityAt = now;
    st.details = details;
    st.stateLine = stateLine;
    st.game = game;
    ensureHeartbeat();
    st.inflight = true;
    try {
        if (!(await getValidLink(userKey)))
            return { ok: false, error: "No usable Discord token (not linked, or the refresh failed). Link again." };
        const pending = pushPresence(userKey, details, stateLine, st.sessionStart, game);
        st.inflightPromise = pending.catch(() => undefined);
        const saved = await pending;
        if (saved !== undefined) {
            st.lastSaved = saved;
            st.lastSuccessAt = Date.now();
            st.pushCount += 1;
            st.lastError = null;
            st.lastErrorAt = null;
            lastErrors.delete(userKey);
        }
        st.pushedKey = stateKey(details, stateLine, game);
        return { ok: true };
    }
    catch (err) {
        const message = (err as Error).message;
        st.lastError = message;
        st.lastErrorAt = Date.now();
        lastErrors.set(userKey, { message, at: Date.now() });
        return { ok: false, error: message };
    }
    finally {
        st.inflight = false;
        st.inflightPromise = null;
        st.lastPushAt = Date.now();
    }
}

/** Persist only if the user hasn't unlinked/relinked while a request was in flight. */
async function saveIfStillLinked(userKey: string, expected: DiscordLink, next: DiscordLink): Promise<void> {
    const current = await getLink(userKey);
    if (current && current.refreshToken === expected.refreshToken && current.linkedAt === expected.linkedAt)
        await saveLink(userKey, next);
}

async function deleteHeadlessSession(userKey: string, link: DiscordLink | null): Promise<void> {
    if (!link?.sessionToken)
        return;
    try {
        const resp = await discordPost(HEADLESS_SESSION_DELETE_PATH, link.accessToken, { token: link.sessionToken });
        if (!resp.ok && resp.status !== 404)
            console.error(`[Discord] Ending headless session for "${userKey}" returned ${resp.status}.`);
    }
    catch (err) {
        console.error(`[Discord] Ending headless session for "${userKey}" failed: ${(err as Error).message}`);
    }
}

/** End the user's presence session now (idle timeout, unlink, pause, manual clear). Never throws. */
export async function clearUserPresence(userKey: string): Promise<void> {
    const st = states.get(userKey);
    if (st?.timer)
        clearTimeout(st.timer);
    states.delete(userKey);
    try {
        // A push that was already on its way can create a session *after* we delete
        // it (that left statuses stuck on Discord). Wait for it, then delete.
        if (st?.inflightPromise)
            await st.inflightPromise;
        const link = (await getValidLink(userKey)) ?? (await getLink(userKey));
        await deleteHeadlessSession(userKey, link);
        if (link?.sessionToken)
            await saveIfStillLinked(userKey, link, { ...link, sessionToken: null });
    }
    catch (err) {
        console.error(`[Discord] clearUserPresence failed for "${userKey}": ${(err as Error).message}`);
    }
}

/**
 * On boot, end any headless session a previous server process left behind
 * (restarts/redeploys forget in-memory state, so it would otherwise stay on
 * Discord with nobody to clear it). Never throws.
 */
export async function clearStaleSessionOnStartup(userKey: string): Promise<void> {
    try {
        if (!presenceEnabled() || states.has(userKey))
            return;
        const link = await getLink(userKey);
        if (!link?.sessionToken)
            return;
        const fresh = (await getValidLink(userKey)) ?? link;
        await deleteHeadlessSession(userKey, fresh);
        await saveIfStillLinked(userKey, fresh, { ...fresh, sessionToken: null });
        console.error(`[Discord] Ended a leftover presence session from before the restart.`);
    }
    catch (err) {
        console.error(`[Discord] Startup cleanup failed: ${(err as Error).message}`);
    }
}

function ensureHeartbeat(): void {
    if (heartbeat)
        return;
    heartbeat = setInterval(() => {
        const now = Date.now();
        for (const [userKey, st] of states) {
            if (isPresencePaused()) {
                void clearUserPresence(userKey);
                continue;
            }
            if (now - st.lastActivityAt > PRESENCE_IDLE_TIMEOUT_MS) {
                console.error(`[Discord] "${userKey}" idle for ${Math.round(PRESENCE_IDLE_TIMEOUT_MS / 60_000)} min; clearing presence.`);
                void clearUserPresence(userKey);
            }
            else if (now - st.lastPushAt >= PRESENCE_KEEPALIVE_MS) {
                st.details = currentDetails(st, now);
                st.stateLine = currentStateLine(st, now);
                schedulePush(userKey, st, true);
            }
        }
        if (states.size === 0 && heartbeat) {
            clearInterval(heartbeat);
            heartbeat = null;
        }
    }, HEARTBEAT_INTERVAL_MS);
    heartbeat.unref?.();
}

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

export function getPresenceStatus(userKey: string): PresenceStatusSnapshot {
    const st = states.get(userKey);
    const err = lastErrors.get(userKey);
    const now = Date.now();
    const customActive = Boolean(st?.customDetails && (st.customUntil ?? 0) > now);
    return {
        active: Boolean(st),
        paused: isPresencePaused(),
        pushInFlight: Boolean(st?.inflight),
        pushScheduled: Boolean(st?.timer),
        details: st?.details ?? null,
        state: st?.stateLine ?? null,
        stage: st?.lastStage ?? null,
        customStatusActive: customActive,
        customUntil: customActive ? (st?.customUntil ?? null) : null,
        game: st?.game ?? null,
        sessionStart: st?.sessionStart ?? null,
        lastActivityAt: st?.lastActivityAt ?? null,
        lastSuccessAt: st?.lastSuccessAt ?? null,
        pushCount: st?.pushCount ?? 0,
        lastError: st?.lastError ?? err?.message ?? null,
        lastErrorAt: st?.lastErrorAt ?? err?.at ?? null,
        rateLimitUntil: st?.rateLimitUntil && st.rateLimitUntil > now ? st.rateLimitUntil : null,
        lastSaved: st?.lastSaved ?? null,
    };
}
