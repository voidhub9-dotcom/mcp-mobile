import type { IncomingMessage, ServerResponse } from "http";
import { readBody } from "../../../body.js";
import { within, previewLogoUrl } from "../../../../discord/app-assets.js";
import {
    DEFAULT_DISCORD_USER_KEY,
    DISCORD_CLIENT_ID,
    DISCORD_CLIENT_SECRET,
    DISCORD_REDIRECT_URI,
    PRESENCE_IDLE_TIMEOUT_MS,
    PRESENCE_LARGE_TEXT,
    PRESENCE_PLATFORMS,
    TOKEN_ENCRYPTION_KEY,
    TOKEN_STORE_PERSISTENT,
    type PresencePlatform,
} from "../../../../discord/config.js";
import {
    clearUserPresence,
    getPresenceStatus,
    presenceButtons,
    presenceTitle,
    refreshPresenceSettings,
    resolveStateLine,
    setCustomStatus,
    setPresencePaused,
    STAGE_TEXT,
} from "../../../../discord/discordPresence.js";
import { getGameIconUrl } from "../../../../discord/game-icon.js";
import {
    authRequired,
    authorize,
    clearAuthCookie,
    escapeHtml,
    hasValidAuthCookie,
    icon,
    LOGO_SVG,
    parseForm,
    redirect,
    sendJson,
    sendPage,
    serverTokenMatches,
    setAuthCookie,
    toast,
    wantsJson,
    type Tone,
} from "../../../../discord/http.js";
import { createAuthorizeUrl } from "../../../../discord/oauth.js";
import { getRpcSettings, resetRpcSettings, updateRpcSettings } from "../../../../discord/settings.js";
import { getLink, tokenStorageAvailable } from "../../../../discord/token-store.js";
import { currentGame } from "../../../../discord/tool-hook.js";

// GET  /auth/discord            VoidHub RPC page: sign in (once per device), live preview, custom status, pause/resume, settings
// GET  /auth/discord?start=1    Redirect straight to Discord's authorize screen (when authorized)
// POST /auth/discord            action=login | link | logout | pause | resume | clear | status_set | status_clear | settings | settings_reset

const PHASE_OPTIONS: { value: string; label: string; emoji: string }[] = [
    { value: "", label: "No emoji", emoji: "" },
    { value: "exploring", label: "🔍 Exploring", emoji: "🔍" },
    { value: "reading", label: "📜 Reading", emoji: "📜" },
    { value: "spying", label: "📡 Spying", emoji: "📡" },
    { value: "building", label: "🛠️ Building", emoji: "🛠️" },
    { value: "testing", label: "🧪 Testing", emoji: "🧪" },
    { value: "fixing", label: "🐞 Fixing", emoji: "🐞" },
    { value: "anticheat", label: "🛡️ Anti-cheat", emoji: "🛡️" },
    { value: "hopping", label: "🌍 Hopping", emoji: "🌍" },
    { value: "finished", label: "✅ Finished", emoji: "✅" },
];

function missingConfig(): string[] {
    const missing: string[] = [];
    if (!DISCORD_CLIENT_ID)
        missing.push("DISCORD_CLIENT_ID");
    if (!DISCORD_CLIENT_SECRET)
        missing.push("DISCORD_CLIENT_SECRET");
    if (!DISCORD_REDIRECT_URI)
        missing.push("DISCORD_REDIRECT_URI");
    if (!TOKEN_ENCRYPTION_KEY || !tokenStorageAvailable())
        missing.push("TOKEN_ENCRYPTION_KEY");
    return missing;
}

function inferCallbackUrl(req: IncomingMessage): string {
    const protoRaw = String(req.headers["x-forwarded-proto"] || "").split(",")[0].trim();
    const proto = protoRaw || ((req.socket as { encrypted?: boolean }).encrypted ? "https" : "http");
    const host = String(req.headers["x-forwarded-host"] || req.headers.host || "localhost:16384").split(",")[0].trim();
    return `${proto}://${host}/auth/discord/callback`;
}

function notConfigured(req: IncomingMessage, res: ServerResponse): boolean {
    const missing = missingConfig();
    if (missing.length === 0)
        return false;
    const callbackUrl = inferCallbackUrl(req);
    const checks: { name: string; ok: boolean }[] = [
        { name: "DISCORD_CLIENT_ID", ok: Boolean(DISCORD_CLIENT_ID) },
        { name: "DISCORD_CLIENT_SECRET", ok: Boolean(DISCORD_CLIENT_SECRET) },
        { name: "DISCORD_REDIRECT_URI", ok: Boolean(DISCORD_REDIRECT_URI) },
        { name: "TOKEN_ENCRYPTION_KEY", ok: Boolean(TOKEN_ENCRYPTION_KEY && tokenStorageAvailable()) },
    ];
    const grid = `<div class="env-grid">${checks.map((c) => `<div class="env-item ${c.ok ? "ok" : "miss"}">${icon(c.ok ? "check" : "x", 14)}<span>${c.name}</span></div>`).join("")}</div>`;
    const copyScript = `document.querySelectorAll('[data-copy]').forEach(function(b){b.addEventListener('click',function(){var v=b.getAttribute('data-copy');if(!v||!navigator.clipboard)return;navigator.clipboard.writeText(v).then(function(){var orig=b.textContent;b.textContent='Copied!';setTimeout(function(){b.textContent=orig;},1500);});});});`;
    sendPage(res, 503, {
        title: "Setup VoidHub RPC",
        body: `<section class="hero"><div class="badge error">${icon("alert", 28)}</div><h1>Discord isn't set up yet</h1><p class="lead">Add the missing environment variables below and restart/redeploy to enable <b>VoidHub RPC</b>.</p></section>
<section class="card"><div class="caps">Required variables</div>${grid}</section>
<section class="card"><div class="caps">Your callback URL</div><p class="small">Paste this exact URL into Discord Developer Portal → <b>OAuth2 → Redirects</b> and set it as <code>DISCORD_REDIRECT_URI</code>.</p><div class="copy-box"><code>${escapeHtml(callbackUrl)}</code><button class="copy-btn" type="button" data-copy="${escapeHtml(callbackUrl)}">Copy</button></div></section>
<section class="card"><div class="caps">Quick setup</div><ol class="steps">
<li><span class="n">1</span><span>Create an app in the <a href="https://discord.com/developers/applications" target="_blank" rel="noopener noreferrer">Discord Developer Portal</a> and enable <b>Discord Social SDK → Getting Started</b></span></li>
<li><span class="n">2</span><span>Add the callback URL above under <b>OAuth2 → Redirects</b> and copy Client ID + Client Secret</span></li>
<li><span class="n">3</span><span>Set <code>DISCORD_CLIENT_ID</code>, <code>DISCORD_CLIENT_SECRET</code>, <code>DISCORD_REDIRECT_URI</code>, and a 64-hex <code>TOKEN_ENCRYPTION_KEY</code> in your host Variables</span></li>
</ol></section>
<a class="btn primary" href="/auth/discord">${icon("refresh")}Reload status</a>`,
        script: copyScript,
    });
    return true;
}

function startDiscord(res: ServerResponse): void {
    const { url } = createAuthorizeUrl(DEFAULT_DISCORD_USER_KEY);
    res.writeHead(302, { Location: url, "Cache-Control": "no-store" });
    res.end();
}

const FLASH: Record<string, { tone: Tone; html: string }> = {
    linked: { tone: "ok", html: "<b>Discord linked.</b> Tap <b>Send test presence</b> to try it." },
    tested: { tone: "ok", html: "<b>Test sent.</b> Check your Discord profile. Buttons only show to other people." },
    unlinked: { tone: "info", html: "<b>Discord unlinked.</b> Tokens were revoked and deleted." },
    signedout: { tone: "info", html: "Signed out on this device." },
    paused: { tone: "info", html: "<b>VoidHub RPC paused.</b> Your status is hidden on Discord until you resume." },
    resumed: { tone: "ok", html: "<b>VoidHub RPC resumed.</b> Your Discord status will update automatically." },
    cleared: { tone: "info", html: "<b>Presence cleared.</b> Your current Discord session was ended." },
    status_set: { tone: "ok", html: "<b>Custom status updated.</b> Discord will show it on the next push." },
    status_cleared: { tone: "info", html: "<b>Back to automatic status.</b> Tool stages now control the status line." },
    saved: { tone: "ok", html: "<b>RPC settings saved.</b> Changes apply right away." },
    reset: { tone: "info", html: "<b>RPC settings reset</b> to server defaults." },
};

const EYE_SCRIPT = `document.querySelectorAll('[data-eye]').forEach(function(b){b.addEventListener('click',function(){var i=document.getElementById(b.getAttribute('data-eye'));if(!i)return;var show=i.type==='password';i.type=show?'text':'password';b.setAttribute('aria-pressed',String(show));b.setAttribute('aria-label',show?'Hide token':'Show token');});});`;

const LIVE_DASHBOARD_SCRIPT = `(function(){
function fmt(startMs){if(!startMs)return '00:00 elapsed';var s=Math.max(0,Math.floor((Date.now()-startMs)/1000));var mm=String(Math.floor(s/60)%60).padStart(2,'0');var ss=String(s%60).padStart(2,'0');var hh=Math.floor(s/3600);return (hh?hh+':':'')+mm+':'+ss+' elapsed';}
var timeEl=document.getElementById('rpcElapsed');
var startMs=Number(timeEl&&timeEl.getAttribute('data-start')||0)||0;
setInterval(function(){if(timeEl&&startMs>0){timeEl.textContent=fmt(startMs);}},1000);
function refresh(){
  fetch('/auth/discord/status',{credentials:'same-origin',headers:{Accept:'application/json'}}).then(function(r){return r.ok?r.json():null;}).then(function(d){
    if(!d||!d.presence)return;
    var p=d.presence,pv=d.preview||{};
    var pill=document.getElementById('rpcPill');
    var dot=document.getElementById('rpcAvatarDot');
    var caps=document.getElementById('rpcCaps');
    var title=document.getElementById('rpcTitle');
    var det=document.getElementById('rpcDetails');
    var st=document.getElementById('rpcState');
    var liveChip=document.getElementById('rpcLiveChip');
    var gameChip=document.getElementById('rpcGameChip');
    startMs=p.active&&p.sessionStart?p.sessionStart:0;
    if(timeEl)timeEl.textContent=fmt(startMs);
    if(pill){
      if(d.paused){pill.className='pill paused';pill.textContent='Paused';}
      else if(p.active){pill.className='pill';pill.textContent='Live';}
      else if(d.linked){pill.className='pill off';pill.textContent='Idle';}
    }
    if(dot){dot.className='on'+(d.paused?' paused':p.active?'':' idle');}
    if(caps){caps.textContent=d.paused?'Paused · hidden':p.active?'Playing':'Playing · preview';}
    if(title&&pv.title)title.textContent=pv.title;
    if(det&&pv.details)det.textContent=pv.details;
    if(st&&pv.state)st.textContent=pv.state;
    if(liveChip){
      liveChip.className='chip '+(d.paused?'warn':p.active?'on':'off');
      var sp=liveChip.querySelector('span');if(sp)sp.textContent=d.paused?'RPC paused':p.active?'Presence live':'Presence idle';
    }
    if(gameChip){
      var g=pv.game;
      gameChip.className='chip wide '+(g?'on':'off');
      var gsp=gameChip.querySelector('span');if(gsp)gsp.textContent=g?g.placeName:'No game connected';
    }
  }).catch(function(){});
}
setInterval(refresh,5000);
})();`;

/** Only same-site paths ("/", "/auth/discord", ...) are allowed as a post-login destination. */
function safeNext(value: string | null | undefined): string {
    return typeof value === "string" && /^\/(?![/\\])[^\s]*$/.test(value) ? value : "/auth/discord";
}

function loginPage(res: ServerResponse, status = 200, badToken = false, next = "/auth/discord"): void {
    sendPage(res, status, {
        title: "Sign in",
        hideBackLink: true,
        body: `<section class="hero"><span class="eyebrow">VoidHub MCP</span><h1>Sign in.</h1><p class="lead">Enter this server's <code>MCP_AUTH_TOKEN</code>. You only do this once on this device.</p></section>
${badToken ? toast("error", "<b>Wrong token.</b> Copy it exactly from Railway → Variables.") : ""}
<form class="card" method="post" action="/auth/discord"><input type="hidden" name="action" value="login"><input type="hidden" name="next" value="${escapeHtml(next)}">
<label class="label" for="tok">Server token</label>
<div class="input"><input id="tok" name="server_token" type="password" autocomplete="current-password" autocapitalize="off" autocorrect="off" spellcheck="false" required autofocus placeholder="Paste MCP_AUTH_TOKEN"><button class="eye" type="button" data-eye="tok" aria-label="Show token" aria-pressed="false">${icon("eye", 20)}</button></div>
<button class="btn primary" type="submit">Continue ${icon("arrow")}</button>
<div class="note">${icon("shield", 16)}Remembered for 30 days · secure cookie</div></form>
<p class="foot">Lost the token? It's in Railway → Variables.</p>`,
        script: EYE_SCRIPT,
    });
}

function fmtElapsed(startMs: number | null): string {
    if (!startMs)
        return "00:00 elapsed";
    const s = Math.max(0, Math.floor((Date.now() - startMs) / 1000));
    const mm = String(Math.floor(s / 60) % 60).padStart(2, "0");
    const ss = String(s % 60).padStart(2, "0");
    const hh = Math.floor(s / 3600);
    return `${hh ? `${hh}:` : ""}${mm}:${ss} elapsed`;
}

function fmtRelative(epochMs: number | null): string {
    if (!epochMs)
        return "never";
    const sec = Math.max(0, Math.floor((Date.now() - epochMs) / 1000));
    if (sec < 5)
        return "just now";
    if (sec < 60)
        return `${sec}s ago`;
    const min = Math.floor(sec / 60);
    if (min < 60)
        return `${min}m ago`;
    return `${Math.floor(min / 60)}h ago`;
}

function fmtTokenExpiry(expiresAt: number): string {
    const ms = expiresAt - Date.now();
    if (ms <= 0)
        return "refreshing on next push";
    const days = Math.floor(ms / 86_400_000);
    if (days >= 1)
        return `${days}d left (auto-refreshes)`;
    const hours = Math.max(1, Math.floor(ms / 3_600_000));
    return `${hours}h left (auto-refreshes)`;
}

async function dashboard(res: ServerResponse, flash: string | null): Promise<void> {
    const link = await getLink(DEFAULT_DISCORD_USER_KEY);
    const presence = getPresenceStatus(DEFAULT_DISCORD_USER_KEY);
    const settings = getRpcSettings();
    const game = presence.game ?? currentGame();
    const [gameIcon, logo] = await Promise.all([
        game && settings.showGameIcon ? within(getGameIconUrl(game.placeId), 2500) : Promise.resolve(null),
        within(previewLogoUrl(), 2500),
    ]);

    const name = link?.discordUsername || (link ? "Discord account" : "Not linked yet");
    const initial = escapeHtml((link?.discordUsername || "V").trim().charAt(0).toUpperCase() || "V");
    const avatar = link?.discordAvatarUrl
        ? `<img src="${escapeHtml(link.discordAvatarUrl)}" alt="">`
        : initial;
    const sub = link
        ? (link.discordUserId ? `ID ${escapeHtml(link.discordUserId)}` : "Linked to VoidHub RPC")
        : "Link Discord to show your presence";

    // Activity art: game icon (big) + logo badge, or the logo alone.
    const bigTitle = gameIcon && game ? game.placeName : PRESENCE_LARGE_TEXT;
    let art: string;
    if (gameIcon) {
        art = `<div class="big" role="img" aria-label="${escapeHtml(bigTitle)}" title="${escapeHtml(bigTitle)}" style="background:#26262b url('${escapeHtml(gameIcon)}') center/cover"></div><span class="ring">${logo ? `<span class="bgimg" style="background-image:url('${escapeHtml(logo)}')"></span>` : LOGO_SVG(24)}</span>`;
    }
    else if (logo) {
        art = `<div class="big" role="img" aria-label="${escapeHtml(PRESENCE_LARGE_TEXT)}" title="${escapeHtml(PRESENCE_LARGE_TEXT)}" style="background:#26262b url('${escapeHtml(logo)}') center/cover"></div>`;
    }
    else {
        art = `<div class="big logo">${icon("game", 34)}</div>`;
    }

    const stateLine = presence.state ?? resolveStateLine(null, game);
    const dotClass = settings.paused ? " paused" : presence.active ? "" : " idle";
    const capsText = settings.paused ? "Paused · hidden" : presence.active ? "Playing" : "Playing · preview";

    const profile = `<section class="panel"><div class="dc" aria-label="Discord profile preview"><div class="banner"></div>
<div class="av">${avatar}<span id="rpcAvatarDot" class="on${dotClass}"></span></div>
<div class="body"><div class="names"><b>${escapeHtml(name)}</b><span>${sub}</span></div>
<div class="act"><div id="rpcCaps" class="caps">${capsText}</div>
<div class="row"><div class="art">${art}</div><div class="t"><b id="rpcTitle">${escapeHtml(presenceTitle(game))}</b><div id="rpcDetails">${escapeHtml(presence.details ?? "Using VoidHub")}</div><div id="rpcState" class="m">${escapeHtml(stateLine)}</div><div class="time">${icon("game", 13)}<span id="rpcElapsed" data-start="${presence.active && presence.sessionStart ? presence.sessionStart : 0}">${fmtElapsed(presence.active ? presence.sessionStart : null)}</span></div></div></div>
${presenceButtons(game).map((b) => `<a class="get" href="${escapeHtml(b.url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(b.label)}</a>`).join("")}</div></div></div></section>`;

    const chip = (ic: string, v: string, tone: "on" | "off" | "warn", extra = "") =>
        `<div class="chip ${tone}${extra}">${icon(ic, 18)}<span>${escapeHtml(v)}</span></div>`;
    const liveChipTone: "on" | "off" | "warn" = settings.paused ? "warn" : presence.active ? "on" : "off";
    const liveChipLabel = settings.paused ? "RPC paused" : presence.active ? "Presence live" : "Presence idle";
    const tiles = `<section class="chips">${chip(link ? "check" : "link", link ? "Discord linked" : "Not linked", link ? "on" : "off")}<div id="rpcLiveChip" class="chip ${liveChipTone}">${icon(settings.paused ? "pause" : "zap", 18)}<span>${escapeHtml(liveChipLabel)}</span></div><div id="rpcGameChip" class="chip wide ${game ? "on" : "off"}">${icon("game", 18)}<span>${escapeHtml(game ? game.placeName : "No game connected")}</span></div></section>`;

    const errorBanner = presence.lastError
        ? toast("error", `<b>Last Discord error (${fmtRelative(presence.lastErrorAt)}):</b> ${escapeHtml(presence.lastError)}`)
        : "";

    const customStatusCard = link
        ? `<form class="card" method="post" action="/auth/discord"><input type="hidden" name="action" value="status_set">
<div class="label">Quick custom status</div>
<div class="field"><div class="input"><select name="phase" aria-label="Phase emoji">${PHASE_OPTIONS.map((p) => `<option value="${p.value}">${escapeHtml(p.label)}</option>`).join("")}</select></div></div>
<div class="field"><div class="input"><input name="status_text" type="text" maxlength="100" placeholder="e.g. Building Pet Sim auto-farm" value="${presence.customStatusActive && presence.details ? escapeHtml(presence.details) : ""}"></div></div>
<div class="btn-row">
<button class="btn primary sm" type="submit">${icon("zap", 16)}Set status</button>
<button class="btn secondary sm" type="submit" name="action" value="status_clear">${icon("refresh", 16)}Back to auto</button>
</div>
<div class="field-hint">Overrides automatic tool stages for 10 minutes (or until cleared).</div></form>`
        : "";

    const settingsCard = `<details class="card saved"><summary class="label"><span>${icon("sliders", 16)} Customize Presence</span></summary>
<form method="post" action="/auth/discord" style="display:flex;flex-direction:column;gap:12px;margin-top:4px"><input type="hidden" name="action" value="settings">
<div class="field"><label class="label" for="rpcStateInput">Second line (State)</label><div class="input"><input id="rpcStateInput" name="stateText" type="text" maxlength="128" value="${escapeHtml(settings.stateText)}" placeholder="Connected via VoidHub MCP"></div><span class="field-hint">Tip: use <code>{executor}</code> or <code>{clients}</code> for dynamic info.</span></div>
<div class="field"><label class="label" for="rpcPlatform">Platform</label><div class="input"><select id="rpcPlatform" name="platform">${PRESENCE_PLATFORMS.map((p) => `<option value="${p}"${p === settings.platform ? " selected" : ""}>${p}</option>`).join("")}</select></div></div>
<div class="field"><label class="label" for="rpcBtnLabel">Second button label &amp; URL</label><div class="input"><input id="rpcBtnLabel" name="buttonLabel" type="text" maxlength="32" value="${escapeHtml(settings.buttonLabel)}" placeholder="Get VoidHub"></div><div class="input"><input name="buttonUrl" type="url" maxlength="512" value="${escapeHtml(settings.buttonUrl)}" placeholder="https://discord.gg/..."></div></div>
<div>
<label class="toggle-row"><span>Show Roblox game icon<small>Uses the current game thumbnail as the big art</small></span><input type="checkbox" name="showGameIcon" value="1"${settings.showGameIcon ? " checked" : ""}></label>
<label class="toggle-row"><span>Show "See Game Page" button<small>Links directly to the active Roblox game</small></span><input type="checkbox" name="showGameButton" value="1"${settings.showGameButton ? " checked" : ""}></label>
<label class="toggle-row"><span>Show second link button<small>Shows your custom/VoidHub button (visible to others)</small></span><input type="checkbox" name="showVoidHubButton" value="1"${settings.showVoidHubButton ? " checked" : ""}></label>
<label class="toggle-row"><span>Auto-show live game<small>Turns on RPC automatically as soon as Roblox connects</small></span><input type="checkbox" name="autoGamePresence" value="1"${settings.autoGamePresence ? " checked" : ""}></label>
</div>
<div class="btn-row">
<button class="btn primary sm" type="submit">${icon("check", 16)}Save settings</button>
<button class="btn secondary sm" type="submit" name="action" value="settings_reset">${icon("refresh", 16)}Defaults</button>
</div>
</form></details>`;

    const signOut = authRequired()
        ? `<form method="post" action="/auth/discord"><input type="hidden" name="action" value="logout"><button class="btn link" type="submit">${icon("logout", 16)}Sign out on this device</button></form>`
        : "";
    const pauseResumeBtn = settings.paused
        ? `<form method="post" action="/auth/discord"><input type="hidden" name="action" value="resume"><button class="btn primary" type="submit">${icon("play")}Resume VoidHub RPC</button></form>`
        : `<form method="post" action="/auth/discord"><input type="hidden" name="action" value="pause"><button class="btn warn" type="submit">${icon("pause")}Pause RPC (hide status)</button></form>`;
    const actions = link
        ? `<section class="sec"><h2>Controls.</h2><p>Test, pause, customize, or manage your Discord link.</p></section><section class="actions">
<form method="post" action="/auth/discord/test"><button class="btn primary" type="submit">${icon("zap")}Send test presence</button></form>
<div class="btn-row">${pauseResumeBtn}<form method="post" action="/auth/discord"><input type="hidden" name="action" value="clear"><button class="btn secondary" type="submit">${icon("x")}Clear now</button></form></div>
<div class="btn-row"><form method="post" action="/auth/discord"><input type="hidden" name="action" value="link"><button class="btn secondary sm" type="submit">${icon("refresh", 16)}Relink Discord</button></form>
<form method="post" action="/auth/discord/unlink"><button class="btn danger sm" type="submit">${icon("unlink", 16)}Unlink Discord</button></form></div>
${signOut}</section>`
        : `<section class="actions">
<form method="post" action="/auth/discord"><input type="hidden" name="action" value="link"><button class="btn primary" type="submit">${icon("link")}Link Discord</button></form>
${signOut}</section>`;

    const saved = presence.lastSaved
        ? `<details class="card saved"><summary class="label">What Discord saved</summary><p class="small">Exactly what Discord stored for your status on the last update. Buttons only show to <b>other people</b> on Discord, never on your own profile.</p><pre>${escapeHtml(JSON.stringify(presence.lastSaved, null, 2))}</pre></details>`
        : "";
    const volumeWarn = TOKEN_STORE_PERSISTENT ? "" : toast("error", "<b>Your Discord link is wiped on every redeploy.</b> In Railway, open your service → right-click → <b>Attach Volume</b>, set the mount path to <code>/data</code>, then link once more. After that it stays linked.");
    const meta = link
        ? `<div class="meta-row"><span>Token: ${escapeHtml(fmtTokenExpiry(link.expiresAt))}</span><span>·</span><span>Pushes: ${presence.pushCount}</span>${presence.lastSuccessAt ? `<span>·</span><span>Last push: ${escapeHtml(fmtRelative(presence.lastSuccessAt))}</span>` : ""}</div>`
        : "";
    const note = `<p class="foot">Updates while the AI uses tools · clears after ${Math.round(PRESENCE_IDLE_TIMEOUT_MS / 60_000)} idle minutes</p>`;
    const pill = settings.paused
        ? `<span id="rpcPill" class="pill paused">Paused</span>`
        : presence.active
            ? `<span id="rpcPill" class="pill">Live</span>`
            : link
                ? `<span id="rpcPill" class="pill off">Idle</span>`
                : "";
    sendPage(res, 200, {
        title: link ? "Dashboard" : "Link Discord",
        headerRight: pill,
        body: `<section class="hero"><span class="eyebrow">Discord Rich Presence</span><h1>${settings.paused ? "RPC paused." : link ? "You're live." : "Go live."}</h1><p class="lead">${settings.paused ? "Your account stays linked, but your Discord status is hidden until you resume." : link ? "Your Discord shows the game you're in and what the AI is building." : "Link Discord once. Your status follows every game automatically."}</p></section>`
            + volumeWarn
            + errorBanner
            + (flash && FLASH[flash] ? toast(FLASH[flash].tone, FLASH[flash].html) : "")
            + profile
            + tiles
            + customStatusCard
            + actions
            + settingsCard
            + saved
            + meta
            + note,
        script: LIVE_DASHBOARD_SCRIPT,
    });
}

export async function GET(req: IncomingMessage, res: ServerResponse, url: URL): Promise<void> {
    // Token sign-in only needs MCP_AUTH_TOKEN, NOT the Discord OAuth variables.
    const signedIn = !authRequired() || hasValidAuthCookie(req);
    if (!signedIn) {
        loginPage(res, 200, false, safeNext(url.searchParams.get("next")));
        return;
    }
    // Re-issue the cookie site-wide.
    if (authRequired())
        setAuthCookie(req, res);
    if (url.searchParams.has("next")) {
        redirect(res, safeNext(url.searchParams.get("next")));
        return;
    }
    if (url.searchParams.get("start") === "1") {
        if (notConfigured(req, res))
            return;
        startDiscord(res);
        return;
    }
    if (notConfigured(req, res))
        return;
    const flash = Object.keys(FLASH).find((k) => url.searchParams.has(k)) ?? null;
    await dashboard(res, flash);
}

export async function POST(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const json = wantsJson(req) || Boolean(req.headers.authorization);
    const form = parseForm(await readBody(req), req.headers["content-type"]);
    const action = form.action || "link";
    if (action === "logout") {
        clearAuthCookie(req, res);
        if (json)
            return sendJson(res, 200, { ok: true });
        redirect(res, "/auth/discord?signedout=1");
        return;
    }
    if (action === "login") {
        if (!authRequired()) {
            redirect(res, "/auth/discord");
            return;
        }
        if (!serverTokenMatches(form.server_token)) {
            loginPage(res, 401, true, safeNext(form.next));
            return;
        }
        setAuthCookie(req, res);
        redirect(res, safeNext(form.next));
        return;
    }
    if (!authorize(req, res, form.server_token)) {
        if (json)
            return sendJson(res, 401, { error: "unauthorized" });
        loginPage(res, 401, Boolean(form.server_token));
        return;
    }

    if (action === "pause") {
        await setPresencePaused(DEFAULT_DISCORD_USER_KEY, true);
        if (json)
            return sendJson(res, 200, { ok: true, paused: true });
        redirect(res, "/auth/discord?paused=1");
        return;
    }
    if (action === "resume") {
        await setPresencePaused(DEFAULT_DISCORD_USER_KEY, false, currentGame());
        if (json)
            return sendJson(res, 200, { ok: true, paused: false });
        redirect(res, "/auth/discord?resumed=1");
        return;
    }
    if (action === "clear") {
        await clearUserPresence(DEFAULT_DISCORD_USER_KEY);
        if (json)
            return sendJson(res, 200, { ok: true, cleared: true });
        redirect(res, "/auth/discord?cleared=1");
        return;
    }
    if (action === "status_clear") {
        const r = setCustomStatus(DEFAULT_DISCORD_USER_KEY, null, currentGame());
        if (json)
            return sendJson(res, r.ok ? 200 : 400, r);
        redirect(res, "/auth/discord?status_cleared=1");
        return;
    }
    if (action === "status_set") {
        const phase = form.phase || "";
        const phaseEntry = PHASE_OPTIONS.find((p) => p.value === phase);
        const rawText = (form.status_text || "").trim()
            || (phase && phase in STAGE_TEXT ? STAGE_TEXT[phase as keyof typeof STAGE_TEXT].replace(/^\S+\s/, "") : "");
        if (!rawText) {
            if (json)
                return sendJson(res, 400, { ok: false, error: "Provide status_text or phase." });
            redirect(res, "/auth/discord");
            return;
        }
        const text = phaseEntry?.emoji && !/^\p{Extended_Pictographic}/u.test(rawText)
            ? `${phaseEntry.emoji} ${rawText}`
            : rawText;
        const r = setCustomStatus(DEFAULT_DISCORD_USER_KEY, text, currentGame());
        if (json)
            return sendJson(res, r.ok ? 200 : 400, { ...r, text });
        redirect(res, "/auth/discord?status_set=1");
        return;
    }
    if (action === "settings") {
        const next = await updateRpcSettings({
            stateText: form.stateText,
            platform: form.platform as PresencePlatform,
            buttonLabel: form.buttonLabel,
            buttonUrl: form.buttonUrl,
            showGameIcon: form.showGameIcon === "1" || form.showGameIcon === "true",
            showGameButton: form.showGameButton === "1" || form.showGameButton === "true",
            showVoidHubButton: form.showVoidHubButton === "1" || form.showVoidHubButton === "true",
            autoGamePresence: form.autoGamePresence === "1" || form.autoGamePresence === "true",
        });
        refreshPresenceSettings(DEFAULT_DISCORD_USER_KEY, currentGame());
        if (json)
            return sendJson(res, 200, { ok: true, settings: next });
        redirect(res, "/auth/discord?saved=1");
        return;
    }
    if (action === "settings_reset") {
        const next = await resetRpcSettings();
        refreshPresenceSettings(DEFAULT_DISCORD_USER_KEY, currentGame());
        if (json)
            return sendJson(res, 200, { ok: true, settings: next });
        redirect(res, "/auth/discord?reset=1");
        return;
    }

    // action === "link" — starting Discord OAuth genuinely needs the OAuth config.
    if (notConfigured(req, res))
        return;
    startDiscord(res);
}
