import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { getRoutingClientId, resolveTargetClient } from "../../../bridge/handlers/shared/registry.js";
import { toolTextResponse } from "../../factory.js";
import { maxOutputCharsSchema } from "../../schemas.js";
import path from "node:path";
import fs from "node:fs/promises";
import { DATA_DIR } from "../../../shared/data-dir.js";
import {
    classifyFeatures, extractCodes, fandomCandidateHosts, renderResearchReport, usefulCategories, wikiMatchesGame,
    type GameDetails, type SourceText,
} from "./insights.js";

/**
 * research-game: builds a "feature map" of a Roblox game by browsing public
 * sources — the Roblox game page, Bing web search across multiple sites
 * (wikis, guides, official pages), and Fandom wiki APIs — so the connected
 * AI gets a ready-made list of what there is to do in the game instead of
 * the user having to supply features by hand.
 *
 * All lookups are server-side (plain HTTP, no client required). When a
 * Roblox client is connected, the active client's place is used by default.
 */

interface SearchResult {
    title: string;
    url: string;
    host: string;
    snippet: string;
}

interface WikiPage {
    title: string;
    extract: string;
}

/** A game-specific script listing from ScriptBlox (scriptblox.com). */
export interface ScriptBloxScript {
    id: string;
    title: string;
    slug: string;
    gameName: string;
    gameId: number;
    views: number;
    verified: boolean;
    isPatched: boolean;
    featureLines?: string[];
}

const FETCH_TIMEOUT_MS = 10_000;
const MAX_BING_RESULTS = 8;
const MAX_WIKI_PAGES = 3;
const WIKI_EXTRACT_CHARS = 6000;
const BING_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36";

/** Fetch a URL as text with a timeout; returns null on any failure. */
async function fetchText(url: string, init: RequestInit = {}, timeoutMs: number = FETCH_TIMEOUT_MS): Promise<string | null> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
        const response = await fetch(url, {
            ...init,
            redirect: "follow",
            signal: controller.signal,
            headers: { "User-Agent": BING_UA, ...(init.headers ?? {}) },
        });
        if (!response.ok)
            return null;
        return await response.text();
    }
    catch {
        return null;
    }
    finally {
        clearTimeout(timer);
    }
}

/** Look up the universeId for a Roblox placeId. Returns null on failure. */
export async function resolveUniverseId(placeId: number): Promise<number | null> {
    const text = await fetchText(`https://apis.roblox.com/universes/v1/places/${placeId}/universe`);
    if (!text)
        return null;
    try {
        const parsed = JSON.parse(text) as { universeId?: unknown };
        return typeof parsed.universeId === "number" ? parsed.universeId : null;
    }
    catch {
        return null;
    }
}

/** Get the universe's canonical game name and root place from the public games API. */
export async function fetchUniverseInfo(universeId: number): Promise<{ name: string; rootPlaceId: number } | null> {
    const text = await fetchText(`https://games.roblox.com/v1/games?universeIds=${universeId}`);
    if (!text)
        return null;
    try {
        const parsed = JSON.parse(text) as { data?: { name?: unknown; rootPlaceId?: unknown }[] };
        const entry = parsed.data?.[0];
        const name = entry?.name;
        const rootPlaceId = entry?.rootPlaceId;
        if (typeof name === "string" && name.trim().length > 0 && typeof rootPlaceId === "number")
            return { name: name.trim(), rootPlaceId };
        return null;
    }
    catch {
        return null;
    }
}

/** Get the game's display name from the public Roblox game page. */
export async function fetchGameNameFromPlace(placeId: number): Promise<string | null> {
    const html = await fetchText(`https://www.roblox.com/games/${placeId}/`);
    if (!html)
        return null;
    const ogTitle = html.match(/<meta[^>]*property="og:title"[^>]*content="([^"]+)"/);
    if (ogTitle?.[1]) {
        const name = decodeHtmlEntities(ogTitle[1]).trim();
        if (name)
            return name;
    }
    const title = html.match(/<title[^>]*>([^<]+)<\/title>/);
    if (title?.[1]) {
        // Page titles look like "Brookhaven RP - Roblox".
        const name = decodeHtmlEntities(title[1]).replace(/\s*-\s*Roblox\s*$/i, "").trim();
        if (name)
            return name;
    }
    return null;
}

/**
 * Decode a Bing redirect link of the form
 * https://www.bing.com/ck/a?...&u=a1aHR0cHM6... — the u parameter is
 * base64(url) with URL-safe alphabet and no padding. Returns null for
 * anything that does not decode to an http(s) URL.
 */
export function decodeBingRedirect(href: string): string | null {
    const match = href.match(/[?&]u=a1([A-Za-z0-9_-]+)/);
    if (!match?.[1])
        return null;
    try {
        const normalized = match[1].replace(/-/g, "+").replace(/_/g, "/");
        const padded = normalized + "=".repeat((4 - (normalized.length % 4)) % 4);
        const decoded = Buffer.from(padded, "base64").toString("utf-8");
        return /^https?:\/\//.test(decoded) ? decoded : null;
    }
    catch {
        return null;
    }
}

/** Strip HTML tags, scripts/styles, and collapse whitespace. */
function htmlToText(html: string): string {
    return decodeHtmlEntities(
        html
            .replace(/<(script|style)[\s\S]*?<\/\1>/gi, "")
            .replace(/<[^>]+>/g, " "),
    ).replace(/\s+/g, " ").trim();
}

/** Decode the handful of entities Bing uses in result markup. */
function decodeHtmlEntities(text: string): string {
    // Built from char codes so the entities survive file tooling verbatim.
    const AMP = String.fromCharCode(38);
    const replaceAll = (pattern: string, value: string) => text.split(pattern).join(value);
    text = text.replace(new RegExp(`${AMP}#x([0-9a-f]+);`, "gi"), (_, hex) => safeFromCodePoint(parseInt(hex, 16)));
    text = text.replace(new RegExp(`${AMP}#(\\d+);`, "g"), (_, dec) => safeFromCodePoint(Number(dec)));
    text = replaceAll(`${AMP}amp;`, AMP);
    text = replaceAll(`${AMP}lt;`, "<");
    text = replaceAll(`${AMP}gt;`, ">");
    text = replaceAll(`${AMP}quot;`, "\"");
    text = text.replace(new RegExp(`${AMP}#0?39;`, "g"), "'");
    text = replaceAll(`${AMP}nbsp;`, " ");
    text = text.replace(new RegExp(`${AMP}#0?183;`, "g"), "·");
    return text.replace(new RegExp(`${AMP}#0?8230;`, "g"), "…");
}

/** fromCodePoint that never throws (surrogate/invalid code points stay literal). */
function safeFromCodePoint(codePoint: number): string {
    try {
        return String.fromCodePoint(codePoint);
    }
    catch {
        return "";
    }
}

/** Strip emoji and other non-ASCII that breaks search engines; collapse whitespace. */
function sanitizeForSearch(name: string): string {
    return name
        .replace(/^\s*[\[(][^)\]]{1,12}[\])]\s*/, "") // leading update tags like "[UPD]" or "[2X]"
        .replace(/[^\x20-\x7E]/g, " ")
        .replace(/\s+/g, " ")
        .trim();
}

/**
 * Filter search results down to ones actually about this Roblox game.
 * Search engines relax obscure queries into generic matches (a search for
 * "Volleyball Legends" degrades into pages about the sport), so every kept
 * result must mention the game's distinctive name tokens, and single-token
 * names additionally need a Roblox context hint.
 */
export function filterRelevantResults(results: SearchResult[], gameName: string): SearchResult[] {
    const sanitized = sanitizeForSearch(gameName);
    const mainName = (sanitized.split(/[:·|]/)[0] || sanitized).trim();
    const tokens = [...new Set(mainName.toLowerCase().split(/[^a-z0-9]+/).filter((t) => t.length > 3))];
    const matchesTokens = (result: SearchResult) => {
        const haystack = `${result.title} ${result.snippet} ${result.host}`.toLowerCase();
        return tokens.length === 0 || tokens.every((t) => haystack.includes(t));
    };
    const tokenMatches = results.filter(matchesTokens);
    if (tokens.length > 1)
        return tokenMatches;
    // A single distinctive token (or none) matches far too much generic
    // content — require a Roblox or Fandom context hint to keep a result.
    return tokenMatches.filter((result) =>
        `${result.title} ${result.snippet}`.toLowerCase().includes("roblox")
        || result.host.includes("fandom.com")
        || result.host.includes("roblox"));
}

/**
 * Parse Bing SERP HTML into search results: one entry per
 * <li class="b_algo"> with an <h2><a href=...> title link and a
 * caption paragraph.
 */
export function parseBingResults(html: string): SearchResult[] {
    const results: SearchResult[] = [];
    const blocks = html.split('<li class="b_algo"');
    for (const block of blocks.slice(1)) {
        const link = block.match(/<h2[^>]*><a[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a><\/h2>/);
        if (!link?.[1] || !link[2])
            continue;
        // Bing entity-encodes & as & in hrefs; decode before parsing the redirect.
        const href = decodeHtmlEntities(link[1]);
        const url = decodeBingRedirect(href) ?? (/^https?:\/\//.test(href) ? href : null);
        if (!url)
            continue;
        const caption = block.match(/<p[^>]*class="b_lineclamp[^"]*"[^>]*>([\s\S]*?)<\/p>/);
        const snippet = caption?.[1] ? htmlToText(caption[1]).slice(0, 300) : "";
        const host = safeHost(url);
        results.push({
            title: htmlToText(link[2]).slice(0, 200),
            url,
            host,
            snippet,
        });
        if (results.length >= MAX_BING_RESULTS)
            break;
    }
    return results;
}

/** Run one Bing web search and return parsed results. */
export async function bingSearch(query: string): Promise<SearchResult[]> {
    const html = await fetchText(`https://www.bing.com/search?q=${encodeURIComponent(query)}&count=${MAX_BING_RESULTS}`);
    return html ? parseBingResults(html) : [];
}

/**
 * Parse DuckDuckGo's no-JS HTML endpoint (html.duckduckgo.com/html/).
 * Each result has <a class="result__a" href=...> for the title and
 * <a class="result__snippet" ...> for the caption. Hrefs may be direct
 * URLs or duckduckgo.com/l/?uddg=<encoded> redirects.
 */
export function parseDuckDuckGoResults(html: string): SearchResult[] {
    const results: SearchResult[] = [];
    const blocks = html.split(/class="result\b/).slice(1);
    for (const block of blocks) {
        if (results.length >= MAX_BING_RESULTS)
            break;
        const link = block.match(/<a[^>]*class="result__a"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/);
        if (!link?.[1] || !link[2])
            continue;
        const href = decodeHtmlEntities(link[1]);
        let url: string | null = null;
        const uddg = href.match(/[?&]uddg=([^&]+)/);
        if (uddg?.[1]) {
            try {
                url = decodeURIComponent(uddg[1]);
            }
            catch {
                url = null;
            }
        }
        else if (/^https?:\/\//.test(href)) {
            url = href;
        }
        if (!url || !/^https?:\/\//.test(url))
            continue;
        const snippetMatch = block.match(/<a[^>]*class="result__snippet"[^>]*>([\s\S]*?)<\/a>/);
        const snippet = snippetMatch?.[1] ? htmlToText(snippetMatch[1]).slice(0, 300) : "";
        results.push({
            title: htmlToText(link[2]).slice(0, 200),
            url,
            host: safeHost(url),
            snippet,
        });
    }
    return results;
}

/** Run one DuckDuckGo search via the no-JS HTML endpoint. */
export async function duckDuckGoSearch(query: string): Promise<SearchResult[]> {
    const html = await fetchText(`https://html.duckduckgo.com/html/?q=${encodeURIComponent(query)}`);
    return html ? parseDuckDuckGoResults(html) : [];
}

/**
 * Parse Mojeek result HTML. Each result is an
 * <a class="title" href="..."><h2>title</h2></a> with a <p class="s">
 * snippet nearby.
 */
export function parseMojeekResults(html: string): SearchResult[] {
    const results: SearchResult[] = [];
    const blocks = html.matchAll(/<a[^>]*class="title"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/g);
    for (const match of blocks) {
        if (results.length >= MAX_BING_RESULTS)
            break;
        const href = decodeHtmlEntities(match[1]);
        if (!/^https?:\/\//.test(href))
            continue;
        const titleMatch = match[2].match(/<h2[^>]*>([\s\S]*?)<\/h2>/);
        const title = titleMatch?.[1] ?? match[2];
        // The snippet paragraph follows the title link, outside the <a> tag.
        const after = html.slice((match.index ?? 0) + match[0].length, (match.index ?? 0) + match[0].length + 2000);
        const snippetMatch = after.match(/<p[^>]*class="s"[^>]*>([\s\S]*?)<\/p>/);
        const snippet = snippetMatch?.[1] ? htmlToText(snippetMatch[1]).slice(0, 300) : "";
        results.push({
            title: htmlToText(title).slice(0, 200),
            url: href,
            host: safeHost(href),
            snippet,
        });
    }
    return results;
}

/** Run one Mojeek search (bot-friendly independent index). */
export async function mojeekSearch(query: string): Promise<SearchResult[]> {
    const html = await fetchText(`https://www.mojeek.com/search?q=${encodeURIComponent(query)}`);
    return html ? parseMojeekResults(html) : [];
}

/**
 * Run one web search across providers (Bing, then DuckDuckGo, then Mojeek)
 * and return the first non-empty result set. Search engines routinely block
 * or challenge cloud and residential-phone hosts, so the fallback chain keeps
 * the tool working when any single provider refuses to serve results.
 */
export async function webSearch(query: string): Promise<SearchResult[]> {
    const providers: [string, () => Promise<SearchResult[]>][] = [
        ["bing", () => bingSearch(query)],
        ["duckduckgo", () => duckDuckGoSearch(query)],
        ["mojeek", () => mojeekSearch(query)],
    ];
    for (const [, search] of providers) {
        try {
            const results = await search();
            if (results.length > 0)
                return results;
        }
        catch {
            // provider failed — fall through to the next one
        }
    }
    return [];
}

/**
 * Search ScriptBlox (scriptblox.com) for scripts matching a query. Script
 * titles describe game features directly ("Auto Receive, Land Predictor,
 * Perfect Serve"), which makes them a compact feature map for games that
 * have no wiki or guide coverage.
 */
export async function scriptBloxSearch(query: string, max: number = 25): Promise<ScriptBloxScript[]> {
    const text = await fetchText(`https://scriptblox.com/api/script/search?q=${encodeURIComponent(query)}&max=${max}`);
    if (!text)
        return [];
    try {
        const parsed = JSON.parse(text) as { result?: { scripts?: unknown[] } };
        const scripts = parsed.result?.scripts ?? [];
        const out: ScriptBloxScript[] = [];
        for (const entry of scripts) {
            if (!entry || typeof entry !== "object")
                continue;
            const script = entry as Record<string, unknown>;
            const title = typeof script.title === "string" ? script.title : "";
            const slug = typeof script.slug === "string" ? script.slug : "";
            const id = typeof script._id === "string" ? script._id : "";
            if (!title || !slug || !id)
                continue;
            const game = (typeof script.game === "object" && script.game !== null ? script.game : {}) as Record<string, unknown>;
            out.push({
                id,
                title: title.slice(0, 200),
                slug,
                gameName: typeof game.name === "string" ? game.name : "",
                gameId: typeof game.gameId === "number" ? game.gameId : -1,
                views: typeof script.views === "number" ? script.views : 0,
                verified: script.verified === true,
                isPatched: script.isPatched === true,
            });
        }
        return out;
    }
    catch {
        return [];
    }
}

/**
 * Fetch a single script's posted feature list from the ScriptBlox detail API.
 * Posts describe their features as section headers plus "- " bullet lines,
 * e.g. "Auto Play\n- Auto Receive\n- Auto Set". Returns the cleaned lines.
 */
export async function fetchScriptBloxFeatures(scriptId: string): Promise<string[]> {
    const text = await fetchText(`https://scriptblox.com/api/script/${encodeURIComponent(scriptId)}`);
    if (!text)
        return [];
    try {
        const parsed = JSON.parse(text) as { script?: { features?: unknown } };
        const features = parsed.script?.features;
        if (typeof features !== "string" || features.trim().length === 0)
            return [];
        return features
            .split(/\r?\n/)
            .map((line) => line.trim())
            .filter((line) => line.length > 1 && line.length <= 200)
            .slice(0, 20);
    }
    catch {
        return [];
    }
}

/**
 * Keep only scripts that target this specific game: either an exact root
 * place match on ScriptBlox's game entry, or a full name-token match.
 * Universal hub scripts (gameId -1) are always dropped.
 */
export function filterScriptsForGame(
    scripts: ScriptBloxScript[],
    input: { gameName: string; rootPlaceId?: number | null },
): ScriptBloxScript[] {
    const sanitized = sanitizeForSearch(input.gameName);
    const mainName = (sanitized.split(/[:·|]/)[0] || sanitized).trim();
    const tokens = [...new Set(mainName.toLowerCase().split(/[^a-z0-9]+/).filter((t) => t.length > 3))];
    const matches = scripts.filter((script) => {
        if (script.gameId <= 0)
            return false;
        if (input.rootPlaceId && script.gameId === input.rootPlaceId)
            return true;
        if (tokens.length === 0)
            return false;
        const haystack = `${script.title} ${script.gameName}`.toLowerCase();
        return tokens.every((t) => haystack.includes(t));
    });
    // Most-viewed first, patched scripts last.
    matches.sort((a, b) => (a.isPatched === b.isPatched ? b.views - a.views : a.isPatched ? 1 : -1));
    return matches;
}

function safeHost(url: string): string {
    try {
        return new URL(url).host.toLowerCase();
    }
    catch {
        return "";
    }
}

/** Search a Fandom wiki via its MediaWiki API for pages matching a query. */
export async function fandomWikiSearch(host: string, query: string): Promise<{ title: string; pageid: number }[]> {
    const url = `https://${host}/api.php?action=query&list=search&format=json&srlimit=8&srsearch=${encodeURIComponent(query)}`;
    const text = await fetchText(url);
    if (!text)
        return [];
    try {
        const parsed = JSON.parse(text) as { query?: { search?: { title?: unknown; pageid?: unknown }[] } };
        return (parsed.query?.search ?? [])
            .filter((entry) => typeof entry.title === "string" && typeof entry.pageid === "number")
            .map((entry) => ({ title: entry.title as string, pageid: entry.pageid as number }));
    }
    catch {
        return [];
    }
}

/**
 * Fetch plain-text extracts for wiki pages via the MediaWiki API. Full-page
 * extracts come back one page per request, so pages are fetched in parallel.
 */
export async function fandomFetchExtracts(host: string, titles: string[]): Promise<WikiPage[]> {
    const one = async (title: string): Promise<WikiPage | null> => {
        const url = `https://${host}/api.php?action=query&prop=extracts&explaintext=1&exsectionformat=plain&format=json&redirects=1&titles=${encodeURIComponent(title)}`;
        const text = await fetchText(url, {}, 15_000);
        if (!text)
            return null;
        try {
            const parsed = JSON.parse(text) as { query?: { pages?: Record<string, { title?: unknown; extract?: unknown }> } };
            const page = Object.values(parsed.query?.pages ?? {})[0];
            if (!page || typeof page.extract !== "string" || page.extract.trim().length === 0)
                return null;
            return { title: String(page.title ?? title), extract: page.extract.slice(0, WIKI_EXTRACT_CHARS) };
        }
        catch {
            return null;
        }
    };
    const pages = await Promise.all(titles.slice(0, 8).map(one));
    return pages.filter((p): p is WikiPage => p !== null);
}

/** Site name and main page of a MediaWiki, or null when the host is not a wiki. */
export async function fandomSiteInfo(host: string): Promise<{ siteName: string; mainPage: string } | null> {
    const text = await fetchText(`https://${host}/api.php?action=query&meta=siteinfo&siprop=general&format=json`, {}, 8_000);
    if (!text)
        return null;
    try {
        const general = (JSON.parse(text) as { query?: { general?: { sitename?: unknown; mainpage?: unknown } } }).query?.general;
        if (!general || typeof general.sitename !== "string")
            return null;
        return { siteName: general.sitename, mainPage: typeof general.mainpage === "string" ? general.mainpage : "Main Page" };
    }
    catch {
        return null;
    }
}

/** Content categories of a wiki with their page counts. */
export async function fandomCategories(host: string): Promise<{ name: string; size: number }[]> {
    const text = await fetchText(`https://${host}/api.php?action=query&list=allcategories&acprop=size&acmin=2&aclimit=300&format=json`);
    if (!text)
        return [];
    try {
        const list = (JSON.parse(text) as { query?: { allcategories?: { "*"?: unknown; category?: unknown; size?: unknown; pages?: unknown }[] } }).query?.allcategories ?? [];
        return list
            .map((c) => ({ name: String(c["*"] ?? c.category ?? ""), size: Number(c.pages ?? c.size ?? 0) }))
            .filter((c) => c.name.length > 0 && Number.isFinite(c.size));
    }
    catch {
        return [];
    }
}

/** Page titles of a wiki (main namespace). */
export async function fandomAllPages(host: string): Promise<string[]> {
    const text = await fetchText(`https://${host}/api.php?action=query&list=allpages&apnamespace=0&apfilterredir=nonredirects&aplimit=500&format=json`);
    if (!text)
        return [];
    try {
        const list = (JSON.parse(text) as { query?: { allpages?: { title?: unknown }[] } }).query?.allpages ?? [];
        return list.map((p) => (typeof p.title === "string" ? p.title : "")).filter(Boolean);
    }
    catch {
        return [];
    }
}

/** Wiki pages that usually describe the game loop, best first. */
export function pickSystemPages(titles: string[], mainPage: string, limit = 6): string[] {
    const priority = [
        /^codes?$/i, /beginner|getting started|guide|tutorial|how to play/i, /gameplay|mechanics?/i,
        /currenc|coins?|gems?|money/i, /rebirth|prestige/i, /pets?$/i, /eggs?$/i, /quests?|missions?/i,
        /upgrades?/i, /worlds?|zones?|areas?|islands?|maps?/i, /game ?pass(es)?|shop/i, /trading/i, /events?/i,
    ];
    const picked: string[] = [mainPage];
    for (const rx of priority) {
        const match = titles.find((t) => rx.test(t) && !picked.includes(t));
        if (match)
            picked.push(match);
        if (picked.length >= limit)
            break;
    }
    return picked;
}

/** Full public details of a game from the games API. */
export async function fetchGameDetails(universeId: number): Promise<GameDetails | null> {
    const text = await fetchText(`https://games.roblox.com/v1/games?universeIds=${universeId}`);
    if (!text)
        return null;
    try {
        const entry = (JSON.parse(text) as { data?: Record<string, unknown>[] }).data?.[0];
        if (!entry || typeof entry.name !== "string")
            return null;
        const creator = entry.creator as { name?: unknown } | undefined;
        return {
            name: entry.name.trim(),
            universeId,
            rootPlaceId: typeof entry.rootPlaceId === "number" ? entry.rootPlaceId : null,
            description: typeof entry.description === "string" ? entry.description.trim() : undefined,
            genre: typeof entry.genre === "string" ? entry.genre : undefined,
            creator: creator && typeof creator.name === "string" ? creator.name : undefined,
            visits: typeof entry.visits === "number" ? entry.visits : undefined,
            playing: typeof entry.playing === "number" ? entry.playing : undefined,
            updated: typeof entry.updated === "string" ? entry.updated : undefined,
        };
    }
    catch {
        return null;
    }
}

/**
 * Pull feature-like bullet candidates out of a wiki extract: list items and
 * short lines that describe a game system, item, or mechanic.
 */
export function extractFeatureLines(extract: string, limit: number = 12): string[] {
    const features: string[] = [];
    const seen = new Set<string>();
    const lines = extract.split(/\r?\n/);
    for (let i = 0; i < lines.length && features.length < limit; i++) {
        const line = lines[i].trim();
        // Wiki list items and short descriptive sentences.
        if (!line || line.length < 12 || line.length > 220)
            continue;
        const isListItem = /^[-*•]/.test(line);
        const isHeading = /^(==+|Section)/.test(line);
        if (!isListItem && (isHeading || !/[a-z] [a-z]/.test(line)))
            continue;
        const clean = line.replace(/^[-*•]\s*/, "");
        const key = clean.toLowerCase();
        if (seen.has(key))
            continue;
        seen.add(key);
        features.push(clean);
    }
    return features;
}

/** Compile everything into the feature-map text returned by the tool. */
export function compileFeatureMap(input: {
    gameName: string;
    placeId?: number;
    universeId?: number | null;
    searchResults: SearchResult[];
    wikiHost?: string;
    wikiPages: WikiPage[];
    scripts?: ScriptBloxScript[];
}): string {
    const { gameName, placeId, universeId, searchResults, wikiHost, wikiPages, scripts } = input;
    const lines: string[] = [];
    lines.push(`# Feature Map: ${gameName}`);
    const identifiers = [
        ...(placeId ? [`place ${placeId}`] : []),
        ...(universeId ? [`universe ${universeId}`] : []),
    ].join(" · ");
    if (identifiers)
        lines.push(identifiers);
    lines.push("");
    lines.push("Use this map to plan what to do in the game. Each section cites its source.");
    lines.push("");

    if (scripts && scripts.length > 0) {
        lines.push("## Community script features (ScriptBlox)");
        lines.push("");
        lines.push("Script posts list what the game lets you do — the feature lists below are copied from each post.");
        for (const script of scripts.slice(0, 10)) {
            const flags = [
                script.verified ? "verified" : null,
                script.isPatched ? "patched" : null,
                `${script.views.toLocaleString("en-US")} views`,
            ].filter(Boolean).join(", ");
            lines.push(`- ${script.title} (${flags}) — https://scriptblox.com/script/${script.slug}`);
            for (const feature of script.featureLines ?? [])
                lines.push(`  ${feature.replace(/^[-*•]\s*/, "")}`);
        }
        lines.push("");
    }

    if (wikiPages.length > 0) {
        lines.push("## Wiki feature highlights");
        for (const page of wikiPages) {
            const features = extractFeatureLines(page.extract);
            if (features.length === 0)
                continue;
            lines.push("");
            lines.push(`### ${page.title}`);
            if (wikiHost)
                lines.push(`Source: https://${wikiHost}/wiki/${encodeURIComponent(page.title.replace(/ /g, "_"))}`);
            for (const feature of features)
                lines.push(`- ${feature}`);
        }
        lines.push("");
    }

    if (searchResults.length > 0) {
        lines.push("## Web sources");
        for (const result of searchResults) {
            if (result.host.endsWith("fandom.com"))
                continue; // already covered by the wiki section
            lines.push(`- [${result.title}](${result.url}) — ${result.host}`);
            if (result.snippet)
                lines.push(`  ${result.snippet}`);
        }
        lines.push("");
    }

    lines.push("## Suggested in-game next steps");
    lines.push("- find-game-systems / get-game-guis: enumerate the live systems and menus behind these features");
    lines.push("- decrypt-remote scan: find the remotes that implement them");
    lines.push("- get-ai-script-context: pull the relevant scripts for deeper analysis");
    return lines.join("\n");
}

const CACHE_DIR = path.join(DATA_DIR, "research-cache");
const CACHE_TTL_MS = 6 * 60 * 60 * 1000;

async function readCache(key: string): Promise<string | null> {
    try {
        const file = path.join(CACHE_DIR, `${key}.json`);
        const raw = JSON.parse(await fs.readFile(file, "utf8")) as { at: number; report: string };
        return Date.now() - raw.at < CACHE_TTL_MS ? raw.report : null;
    }
    catch {
        return null;
    }
}

async function writeCache(key: string, report: string): Promise<void> {
    try {
        await fs.mkdir(CACHE_DIR, { recursive: true });
        await fs.writeFile(path.join(CACHE_DIR, `${key}.json`), JSON.stringify({ at: Date.now(), report }));
    }
    catch {
        // cache is optional
    }
}

export default function register(server: McpServer): void {
    server.registerTool("research-game", {
        title: "Research a game's features across the web",
        description: "Researches a Roblox game from public sources and returns a feature checklist grouped by game system (farming, currency, upgrades, rebirth, pets, eggs, quests, combat, zones, items, trading, shop/codes, events, idle rewards). Sources: the game's own Roblox description and stats, its Fandom wiki (found automatically: main page, codes, guides, system pages, content categories), ScriptBlox feature lists of scripts for that game, and web search. Each line says which sources mention it, and each system lists the map-remotes nameFilter to verify it in game. Results are leads, not verified facts. Cached for 6 hours (refresh=true to bypass). Uses the active client's game by default; works without a client if placeId or gameName is given.",
        inputSchema: z.object({
            placeId: z.number().describe("Roblox placeId of the game. Defaults to the active client's game.").optional(),
            gameName: z.string().describe("Game name to search for. Optional when placeId or a client is available.").optional(),
            focus: z.string().describe("Only show systems matching this word, e.g. 'pets', 'rebirth', 'codes'.").optional(),
            refresh: z.boolean().describe("Ignore the 6-hour cache and research again.").optional(),
            maxOutputChars: maxOutputCharsSchema,
        }),
    }, async ({ placeId, gameName, focus, refresh, maxOutputChars }) => {
        let resolvedPlaceId = placeId;
        let name = gameName;
        if (resolvedPlaceId === undefined || !name) {
            const target = resolveTargetClient(getRoutingClientId());
            if (target) {
                if (resolvedPlaceId === undefined && target.placeId)
                    resolvedPlaceId = target.placeId;
                if (!name && target.placeName)
                    name = target.placeName;
            }
        }
        if (resolvedPlaceId === undefined && !name)
            return toolTextResponse("Provide a placeId or gameName, or connect a Roblox client so the active game can be used.", {}, true);

        const notes: string[] = [];
        let game: GameDetails | null = null;
        let universeId: number | null = null;
        if (resolvedPlaceId !== undefined) {
            universeId = await resolveUniverseId(resolvedPlaceId);
            if (universeId !== null)
                game = await fetchGameDetails(universeId);
            if (!game)
                notes.push("Roblox games API was unreachable; the game description and stats are missing.");
        }
        if (game)
            name = game.name;
        if (!name && resolvedPlaceId !== undefined)
            name = await fetchGameNameFromPlace(resolvedPlaceId) ?? undefined;
        if (!name)
            return toolTextResponse("Could not resolve the game name. Provide gameName explicitly.", {}, true);
        const details: GameDetails = { ...(game ?? { name }), name, placeId: resolvedPlaceId, universeId };

        const cacheKey = `${universeId ?? "name"}-${name.toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 60)}`;
        if (!refresh) {
            const cached = await readCache(cacheKey);
            if (cached) {
                const body = focus ? `${cached}\n\n(Cached report; focus is applied only on a fresh run: pass refresh=true.)` : `${cached}\n\n(Cached report from the last 6 hours; refresh=true to research again.)`;
                return toolTextResponse(body, { maxOutputChars });
            }
        }

        const searchName = sanitizeForSearch(name) || name;

        // Independent lookups run in parallel: ScriptBlox, web search, wiki discovery.
        const scriptsTask = (async () => {
            const candidates = await scriptBloxSearch(searchName);
            const matched = filterScriptsForGame(candidates, { gameName: name!, rootPlaceId: details.rootPlaceId ?? null });
            return Promise.all(matched.slice(0, 5).map(async (script) => ({ ...script, featureLines: await fetchScriptBloxFeatures(script.id) })));
        })();
        const webTask = (async () => {
            const seen = new Set<string>();
            const results: SearchResult[] = [];
            for (const query of [`${searchName} roblox wiki`, `${searchName} roblox guide how to play`]) {
                for (const r of await webSearch(query)) {
                    if (!seen.has(r.url)) {
                        seen.add(r.url);
                        results.push(r);
                    }
                }
                if (results.length >= MAX_BING_RESULTS)
                    break;
            }
            return filterRelevantResults(results, name!);
        })();
        const [gameScripts, web] = await Promise.all([scriptsTask, webTask]);

        // Wiki: hosts seen in search results first, then guessed fandom subdomains.
        const hosts = [...new Set([
            ...web.filter((r) => r.host.endsWith(".fandom.com")).map((r) => r.host),
            ...fandomCandidateHosts(name),
        ])].slice(0, 8);
        const infos = await Promise.all(hosts.map(async (host) => ({ host, info: await fandomSiteInfo(host) })));
        const wikiHit = infos.find((x) => x.info && wikiMatchesGame(x.info.siteName, name!));
        let wiki: { host: string; siteName: string; categories: { name: string; size: number }[]; pages: string[] } | undefined;
        const sources: SourceText[] = [];
        const codes: { code: string; page: string }[] = [];
        if (details.description)
            sources.push({ kind: "roblox", label: "game description", text: details.description });
        if (wikiHit && wikiHit.info) {
            const [categories, titles] = await Promise.all([fandomCategories(wikiHit.host), fandomAllPages(wikiHit.host)]);
            const pages = await fandomFetchExtracts(wikiHit.host, pickSystemPages(titles, wikiHit.info.mainPage));
            for (const page of pages) {
                sources.push({ kind: "wiki", label: page.title, text: page.extract });
                if (/codes?/i.test(page.title)) {
                    for (const code of extractCodes(page.extract))
                        codes.push({ code, page: page.title });
                }
            }
            const groups = usefulCategories(categories);
            // Category names are themselves features ("Pets (54)", "Swords (12)").
            sources.push({ kind: "wiki", label: "categories", text: groups.map((c) => `${c.name} (${c.size} pages)`).join("\n") });
            wiki = { host: wikiHit.host, siteName: wikiHit.info.siteName, categories: groups, pages: pages.map((p) => p.title) };
        }
        else
            notes.push("No Fandom wiki found for this game (checked search results and likely wiki addresses).");
        for (const script of gameScripts)
            sources.push({ kind: "scripts", label: script.title, text: [script.title, ...(script.featureLines ?? [])].join("\n") });
        for (const r of web) {
            if (r.snippet)
                sources.push({ kind: "web", label: r.url, text: r.snippet });
        }
        if (gameScripts.length === 0)
            notes.push("ScriptBlox had no scripts for this game (or was unreachable).");
        if (web.length === 0)
            notes.push("Web search returned nothing relevant (providers blocked or the game is too small).");

        if (sources.length === 0)
            return toolTextResponse(`Research found nothing for "${name}": ${notes.join(" ")} Explore in game instead: find-game-systems, get-game-guis, map-remotes.`, {}, true);

        const report = renderResearchReport({
            game: details,
            systems: classifyFeatures(sources, name),
            wiki,
            scripts: gameScripts.map((s) => ({ title: s.title, slug: s.slug, views: s.views, patched: s.isPatched, features: s.featureLines ?? [] })),
            codes,
            web: web.filter((r) => !r.host.endsWith(".fandom.com")).map((r) => ({ title: r.title, url: r.url, host: r.host })),
            focus,
            notes,
        });
        if (!focus)
            await writeCache(cacheKey, report);
        return toolTextResponse(report, { maxOutputChars, truncationHint: "Pass focus (e.g. 'pets') to see one system." });
    });
}
