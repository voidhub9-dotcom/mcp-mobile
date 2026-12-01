/**
 * research-game, part 2: turn raw public text about a game into an actionable
 * feature checklist.
 *
 * Every source (the game's own Roblox description, Fandom wiki pages and
 * category names, ScriptBlox feature lists, web snippets) is split into short
 * lines and sorted into game systems (currency, pets, rebirth, quests, ...).
 * The report then says, per system, what the sources claim and which in-game
 * tools to point at it. Nothing here is verified in the game: it is a lead
 * list, and the report says so.
 */

export type SourceKind = "roblox" | "wiki" | "scripts" | "web";

export interface SourceText {
    kind: SourceKind;
    /** Where the text came from (page title, script title, URL). */
    label: string;
    text: string;
}

export interface FeatureHit {
    line: string;
    sources: Set<SourceKind>;
    labels: Set<string>;
}

export interface SystemDef {
    id: string;
    title: string;
    pattern: RegExp;
    /** Keywords for find-game-systems / map-remotes nameFilter. */
    probe: string[];
}

/** Game systems in rough order of how often automation needs them. */
export const SYSTEMS: SystemDef[] = [
    { id: "farming", title: "Farming / grinding", pattern: /\b(farm(ing)?|grind(ing)?|collect(ing|s)?|harvest|mine|mining|chop|gather|clicks?|tap(ping)?|auto ?farm)\b/i, probe: ["collect", "farm", "click"] },
    { id: "currency", title: "Currency & economy", pattern: /\b(coins?|cash|money|gems?|gold|diamonds?|tokens?|bucks|credits|currency|sell(ing)?)\b/i, probe: ["sell", "coin", "cash"] },
    { id: "upgrades", title: "Upgrades & stats", pattern: /\b(upgrades?|level ?ups?|levels?|stats?|strength|speed|multiplier|boosts?|potions?)\b/i, probe: ["upgrade", "buy", "level"] },
    { id: "rebirth", title: "Rebirth / prestige", pattern: /\b(rebirths?|prestige|ascen(d|sion)|reset)\b/i, probe: ["rebirth", "prestige"] },
    { id: "pets", title: "Pets & companions", pattern: /\b(pets?|companions?|familiars?|mounts?)\b/i, probe: ["pet", "equip"] },
    { id: "eggs", title: "Eggs / gacha / crates", pattern: /\b(eggs?|hatch(ing)?|gacha|crates?|chests?|spin|roll(s|ing)?|lootbox|summon)\b/i, probe: ["hatch", "egg", "open", "roll"] },
    { id: "quests", title: "Quests & missions", pattern: /\b(quests?|missions?|tasks?|objectives?|daily|achievements?|npcs?)\b/i, probe: ["quest", "claim", "mission"] },
    { id: "combat", title: "Combat & enemies", pattern: /\b(combat|fight(ing)?|attack|damage|enemies|enemy|mobs?|bosses?|pvp|kill|weapons?|swords?|guns?|abilit(y|ies)|skills?)\b/i, probe: ["attack", "damage", "hit", "boss"] },
    { id: "zones", title: "Zones, worlds & teleports", pattern: /\b(zones?|worlds?|areas?|islands?|maps?|biomes?|dungeons?|realms?|teleport(s|ing)?|portals?|unlock)\b/i, probe: ["teleport", "zone", "world", "unlock"] },
    { id: "items", title: "Items, tools & inventory", pattern: /\b(items?|tools?|inventory|backpack|gear|equipment|armou?r|accessor(y|ies)|crafts?|crafting|recipes?)\b/i, probe: ["equip", "craft", "inventory"] },
    { id: "trading", title: "Trading & market", pattern: /\b(trad(e|ing)|market(place)?|auction|booth)\b/i, probe: ["trade"] },
    { id: "shop", title: "Shop, gamepasses & codes", pattern: /\b(shop|store|gamepass(es)?|game passes|robux|codes?|redeem|vip)\b/i, probe: ["purchase", "redeem", "code", "shop"] },
    { id: "events", title: "Events & limited content", pattern: /\b(events?|limited|seasonal|season|halloween|christmas|easter|summer|update)\b/i, probe: ["event"] },
    { id: "social", title: "Clans, teams & leaderboards", pattern: /\b(clans?|guilds?|teams?|parties|party|leaderboards?|rankings?|ranks?)\b/i, probe: ["clan", "team"] },
    { id: "idle", title: "AFK / idle / offline rewards", pattern: /\b(afk|idle|offline|rewards?|claim|playtime|gifts?)\b/i, probe: ["claim", "reward", "gift"] },
];

const MAX_PER_SYSTEM = 8;

/** Split free text into short candidate lines (list items, sentences). */
export function candidateLines(text: string): string[] {
    const out: string[] = [];
    const seen = new Set<string>();
    for (const raw of text.split(/\r?\n|(?<=[.!?])\s+(?=[A-Z])/)) {
        const line = raw
            .replace(/^[\s\-*•·>#=]+/, "")
            .replace(/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}]/gu, "")
            .replace(/\s+/g, " ")
            .trim();
        if (line.length < 4 || line.length > 200)
            continue;
        if (/^(https?:|www\.)/i.test(line) || /^(discord|twitter|youtube|join|like|favorite|follow)\b/i.test(line))
            continue;
        const key = line.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
        if (!key || seen.has(key))
            continue;
        seen.add(key);
        out.push(line);
    }
    return out;
}

/** Specific systems are tried before generic ones ("hatch eggs to get pets" is about eggs). */
const CLASSIFY_ORDER = ["rebirth", "eggs", "trading", "shop", "quests", "pets", "combat", "zones", "upgrades", "items", "farming", "currency", "events", "social", "idle"];
const MAX_SYSTEMS_PER_LINE = 2;

/** Sort every source line into game systems, merging duplicates across sources. */
export function classifyFeatures(sources: SourceText[], gameName = ""): Map<string, FeatureHit[]> {
    const bySystem = new Map<string, Map<string, FeatureHit>>();
    const ordered = CLASSIFY_ORDER.map((id) => SYSTEMS.find((s) => s.id === id)!).filter(Boolean);
    // Words of the game's own name ("Mining Legends") say nothing about its systems.
    const nameWords = gameName.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 2);
    const stripName = (line: string): string => nameWords.reduce((acc, w) => acc.replace(new RegExp(`\\b${w}\\b`, "gi"), " "), line);
    for (const source of sources) {
        for (const line of candidateLines(source.text)) {
            const probe = stripName(line);
            let placed = 0;
            for (const system of ordered) {
                if (placed >= MAX_SYSTEMS_PER_LINE)
                    break;
                if (!system.pattern.test(probe))
                    continue;
                placed++;
                const hits = bySystem.get(system.id) ?? new Map<string, FeatureHit>();
                const key = line.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
                const hit = hits.get(key) ?? { line, sources: new Set<SourceKind>(), labels: new Set<string>() };
                hit.sources.add(source.kind);
                hit.labels.add(source.label);
                hits.set(key, hit);
                bySystem.set(system.id, hits);
            }
        }
    }
    const result = new Map<string, FeatureHit[]>();
    for (const system of SYSTEMS) {
        const hits = bySystem.get(system.id);
        if (!hits)
            continue;
        // Lines confirmed by several kinds of source first, then shorter (crisper) ones.
        const sorted = [...hits.values()].sort((a, b) => b.sources.size - a.sources.size || a.line.length - b.line.length);
        result.set(system.id, sorted.slice(0, MAX_PER_SYSTEM));
    }
    return result;
}

/** Likely Fandom subdomains for a game name ("Pet Simulator 99!" -> petsimulator99, pet-simulator-99, ...). */
export function fandomCandidateHosts(name: string): string[] {
    const base = name
        .replace(/\[[^\]]*\]|\([^)]*\)/g, " ") // "[UPDATE] Game (Beta)" -> "Game"
        .replace(/[^\p{L}\p{N}\s'-]/gu, " ")
        .toLowerCase()
        .trim();
    const words = base.replace(/'/g, "").split(/[\s-]+/).filter(Boolean);
    if (words.length === 0)
        return [];
    const joined = words.join("");
    const hyphen = words.join("-");
    const slugs = [joined, hyphen, `${joined}-roblox`, `${hyphen}-roblox`, `roblox-${hyphen}`];
    if (words.length > 2)
        slugs.push(words.slice(0, 2).join(""), words.slice(0, 2).join("-"));
    return [...new Set(slugs)]
        .filter((s) => /^[a-z0-9][a-z0-9-]{1,60}$/.test(s))
        .map((s) => `${s}.fandom.com`);
}

/** Does a wiki's site name belong to this game? */
export function wikiMatchesGame(siteName: string, gameName: string): boolean {
    const tokens = (s: string): string[] => s.toLowerCase().replace(/[^a-z0-9 ]+/g, " ").split(/\s+/).filter((t) => t.length > 2 && !["wiki", "the", "roblox", "fandom"].includes(t));
    const site = new Set(tokens(siteName));
    const game = tokens(gameName);
    if (game.length === 0 || site.size === 0)
        return false;
    const hits = game.filter((t) => site.has(t)).length;
    return hits >= Math.min(2, game.length);
}

/** Wiki categories worth showing: content groups, not maintenance categories. */
export function usefulCategories(categories: { name: string; size: number }[], limit = 20): { name: string; size: number }[] {
    const noise = /(stub|templates?|images?|files?|videos?|candidates|deletion|maintenance|disambiguation|navigation|infobox|browse|community|blog|users?|admin|pages? (with|using)|hidden|policy|help|sandbox|cleanup|redirects?|articles?|archived?)/i;
    return categories
        .filter((c) => c.size >= 2 && !noise.test(c.name))
        .sort((a, b) => b.size - a.size)
        .slice(0, limit);
}

/** Redeem codes from a "Codes" page: list items that start with a code-shaped token. */
export function extractCodes(text: string, limit = 15): string[] {
    const codes: string[] = [];
    for (const raw of text.split(/\r?\n/)) {
        const line = raw.replace(/^[\s\-*•]+/, "").trim();
        const m = /^([A-Za-z0-9_!]{4,30})\s*(?:[-–—:(]|$)/.exec(line);
        if (!m)
            continue;
        const code = m[1]!;
        // Codes mix letters with digits or are all caps; plain words are prose.
        if (!/\d/.test(code) && code !== code.toUpperCase())
            continue;
        if (/^(CODE|CODES|ACTIVE|EXPIRED|REWARD|REWARDS|NOTE)$/i.test(code))
            continue;
        if (!codes.includes(code))
            codes.push(code);
        if (codes.length >= limit)
            break;
    }
    return codes;
}

export interface GameDetails {
    name: string;
    universeId?: number | null;
    placeId?: number;
    rootPlaceId?: number | null;
    description?: string;
    genre?: string;
    creator?: string;
    visits?: number;
    playing?: number;
    updated?: string;
}

export interface ResearchReportInput {
    game: GameDetails;
    systems: Map<string, FeatureHit[]>;
    wiki?: { host: string; siteName: string; categories: { name: string; size: number }[]; pages: string[] };
    scripts: { title: string; slug: string; views: number; patched: boolean; features: string[] }[];
    codes: { code: string; page: string }[];
    web: { title: string; url: string; host: string }[];
    focus?: string;
    notes: string[];
}

const SOURCE_TAG: Record<SourceKind, string> = { roblox: "game page", wiki: "wiki", scripts: "scripts", web: "web" };

function shortNumber(n: number): string {
    if (n >= 1e9)
        return `${(n / 1e9).toFixed(1)}B`;
    if (n >= 1e6)
        return `${(n / 1e6).toFixed(1)}M`;
    if (n >= 1e3)
        return `${(n / 1e3).toFixed(1)}K`;
    return String(n);
}

export function renderResearchReport(input: ResearchReportInput): string {
    const { game, systems, wiki, scripts, codes, web, focus, notes } = input;
    const out: string[] = [];
    out.push(`# ${game.name}: feature research`);
    const facts = [
        game.placeId ? `place ${game.placeId}` : null,
        game.universeId ? `universe ${game.universeId}` : null,
        game.genre && game.genre !== "All" ? game.genre : null,
        game.creator ? `by ${game.creator}` : null,
        game.visits ? `${shortNumber(game.visits)} visits` : null,
        game.playing ? `${shortNumber(game.playing)} playing` : null,
        game.updated ? `updated ${game.updated.slice(0, 10)}` : null,
    ].filter(Boolean);
    if (facts.length)
        out.push(facts.join(" · "));
    out.push("");
    out.push("Leads from public sources, NOT verified in-game. Confirm each system with the in-game tools listed under it before writing automation.");
    if (focus)
        out.push(`Focus: ${focus}`);

    const order = SYSTEMS.filter((s) => systems.has(s.id));
    const focused = focus
        ? order.filter((s) => s.id.includes(focus.toLowerCase()) || s.title.toLowerCase().includes(focus.toLowerCase()) || systems.get(s.id)!.some((h) => h.line.toLowerCase().includes(focus.toLowerCase())))
        : order;
    out.push("");
    out.push("## Systems found");
    if (focused.length === 0)
        out.push("- (no system matched in the sources)");
    else
        out.push(focused.map((s) => `${s.title} (${systems.get(s.id)!.length})`).join(" · "));

    for (const system of focused) {
        out.push("");
        out.push(`### ${system.title}`);
        for (const hit of systems.get(system.id)!) {
            const tags = [...hit.sources].map((k) => SOURCE_TAG[k]).join(", ");
            out.push(`- ${hit.line}  [${tags}]`);
        }
        out.push(`  Verify in game: find-game-systems, then map-remotes nameFilter=${JSON.stringify(system.probe[0])}${system.probe.length > 1 ? ` (also: ${system.probe.slice(1).join(", ")})` : ""}`);
    }

    if (scripts.length > 0) {
        out.push("");
        out.push("## What public scripts automate (ScriptBlox)");
        out.push("These are features other script authors found worth automating: strong hints at the game loop.");
        for (const s of scripts) {
            out.push(`- ${s.title} (${shortNumber(s.views)} views${s.patched ? ", patched" : ""}) https://scriptblox.com/script/${s.slug}`);
            if (s.features.length)
                out.push(`  ${s.features.slice(0, 12).join(" · ")}`);
        }
    }

    if (codes.length > 0) {
        out.push("");
        out.push("## Possible redeem codes (from the wiki; may be expired)");
        out.push(codes.map((c) => c.code).join(", "));
    }

    if (wiki) {
        out.push("");
        out.push(`## Wiki: ${wiki.siteName} (https://${wiki.host})`);
        if (wiki.categories.length)
            out.push(`Content groups: ${wiki.categories.map((c) => `${c.name} (${c.size})`).join(", ")}`);
        if (wiki.pages.length)
            out.push(`Pages read: ${wiki.pages.join(", ")}`);
    }

    if (game.description) {
        out.push("");
        out.push("## Game description (Roblox)");
        out.push(game.description.length > 1200 ? `${game.description.slice(0, 1200)}…` : game.description);
    }

    if (web.length > 0) {
        out.push("");
        out.push("## Other sources");
        for (const w of web.slice(0, 6))
            out.push(`- ${w.title} (${w.host}) ${w.url}`);
    }

    if (notes.length > 0) {
        out.push("");
        out.push("## Research notes");
        for (const n of notes)
            out.push(`- ${n}`);
    }

    out.push("");
    out.push("## Next steps");
    out.push("1. find-game-systems and get-game-guis to see which of these systems exist in the live game.");
    out.push("2. map-remotes with the nameFilter shown under the system you want: it gives the exact remote and arguments.");
    out.push("3. trace-game-activity while doing the action once by hand, then remember-game what you confirmed.");
    return out.join("\n");
}
