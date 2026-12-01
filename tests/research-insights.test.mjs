import assert from "node:assert/strict";
import test from "node:test";
import {
    candidateLines, classifyFeatures, extractCodes, fandomCandidateHosts, renderResearchReport, usefulCategories, wikiMatchesGame,
} from "../dist/tools/impl/research/insights.js";
import { pickSystemPages } from "../dist/tools/impl/research/research-game.js";

const description = `🔥 Welcome to Mining Legends! 🔥
⛏️ Mine ores to earn Coins
- Hatch eggs to get powerful Pets
- Rebirth to multiply your earnings
Unlock new worlds and islands!
Join our Discord for codes!
Like and favorite the game!`;

test("candidateLines strips bullets and emoji, drops social spam", () => {
    const lines = candidateLines(description);
    assert.ok(lines.includes("Mine ores to earn Coins"));
    assert.ok(lines.includes("Hatch eggs to get powerful Pets"));
    assert.ok(!lines.some((l) => /discord|favorite/i.test(l)));
});

test("classifyFeatures sorts lines into systems and merges sources", () => {
    const systems = classifyFeatures([
        { kind: "roblox", label: "game description", text: description },
        { kind: "scripts", label: "Mining Legends Script", text: "Auto Farm\nAuto Rebirth\nAuto Hatch Eggs" },
        { kind: "wiki", label: "Main Page", text: "Rebirth to multiply your earnings" },
    ], "Mining Legends");
    assert.ok(!systems.get("farming").some((h) => /Welcome/.test(h.line)), "game-name words must not classify a line");
    assert.ok(systems.get("farming").some((h) => h.line === "Mine ores to earn Coins"));
    assert.ok(systems.get("eggs").some((h) => h.line === "Hatch eggs to get powerful Pets"));
    const rebirth = systems.get("rebirth");
    const merged = rebirth.find((h) => h.line === "Rebirth to multiply your earnings");
    assert.deepEqual([...merged.sources].sort(), ["roblox", "wiki"]);
    // Lines confirmed by more kinds of source come first.
    assert.equal(rebirth[0], merged);
    assert.ok(systems.get("zones").some((h) => /worlds/.test(h.line)));
});

test("fandomCandidateHosts builds likely wiki subdomains", () => {
    const hosts = fandomCandidateHosts("[UPDATE 5] Pet Simulator 99!");
    assert.ok(hosts.includes("petsimulator99.fandom.com"));
    assert.ok(hosts.includes("pet-simulator-99.fandom.com"));
    assert.ok(hosts.includes("petsimulator99-roblox.fandom.com"));
    assert.ok(!hosts.some((h) => /update/.test(h)));
    assert.deepEqual(fandomCandidateHosts("!!!"), []);
});

test("wikiMatchesGame needs the game's own name tokens", () => {
    assert.equal(wikiMatchesGame("Blade Ball Wiki", "Blade Ball"), true);
    assert.equal(wikiMatchesGame("Pet Simulator 99 Wiki", "Pet Simulator 99!"), true);
    assert.equal(wikiMatchesGame("Ball Wiki", "Blade Ball"), false);
    assert.equal(wikiMatchesGame("Roblox Wiki", "Blade Ball"), false);
});

test("usefulCategories drops maintenance categories and sorts by size", () => {
    const groups = usefulCategories([
        { name: "Pets", size: 54 }, { name: "Images", size: 900 }, { name: "Stubs", size: 30 },
        { name: "Worlds", size: 8 }, { name: "Templates", size: 40 }, { name: "Lonely", size: 1 },
    ]);
    assert.deepEqual(groups.map((g) => g.name), ["Pets", "Worlds"]);
});

test("extractCodes reads code-shaped list items only", () => {
    const codes = extractCodes(`Active codes
- RELEASE - 500 Gems
- UPDATE5: x2 Luck
- 100KLIKES (expired)
Codes are case sensitive.
- Thanks for playing`);
    assert.deepEqual(codes, ["RELEASE", "UPDATE5", "100KLIKES"]);
});

test("pickSystemPages starts at the main page and prefers codes and guides", () => {
    const pages = pickSystemPages(["Codes", "Pets", "Beginner's Guide", "Rebirths", "Some NPC", "Worlds"], "Mining Legends Wiki", 5);
    assert.deepEqual(pages, ["Mining Legends Wiki", "Codes", "Beginner's Guide", "Rebirths", "Pets"]);
});

test("renderResearchReport shows systems with verify hints, scripts, codes and notes", () => {
    const systems = classifyFeatures([{ kind: "roblox", label: "d", text: description }], "Mining Legends");
    const text = renderResearchReport({
        game: { name: "Mining Legends", placeId: 1, universeId: 2, visits: 12_500_000, genre: "Simulator" },
        systems,
        scripts: [{ title: "Mining Legends Auto Farm", slug: "x", views: 4200, patched: false, features: ["Auto Mine", "Auto Sell"] }],
        codes: [{ code: "RELEASE", page: "Codes" }],
        web: [],
        notes: ["No Fandom wiki found for this game."],
    });
    assert.match(text, /^# Mining Legends: feature research/);
    assert.match(text, /12\.5M visits/);
    assert.match(text, /NOT verified in-game/);
    assert.match(text, /### Eggs \/ gacha \/ crates\n- Hatch eggs to get powerful Pets  \[game page\]/);
    assert.match(text, /map-remotes nameFilter="hatch"/);
    assert.match(text, /Auto Mine · Auto Sell/);
    assert.match(text, /RELEASE/);
    assert.match(text, /No Fandom wiki found/);
});

test("renderResearchReport focus keeps only matching systems", () => {
    const systems = classifyFeatures([{ kind: "roblox", label: "d", text: description }]);
    const text = renderResearchReport({ game: { name: "G" }, systems, scripts: [], codes: [], web: [], focus: "rebirth", notes: [] });
    assert.match(text, /### Rebirth \/ prestige/);
    assert.doesNotMatch(text, /### Eggs/);
});
