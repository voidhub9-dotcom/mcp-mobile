import type { ScriptInput } from "../script/remote-map.js";

// Practice drills: a small generated fake game (client scripts, remotes, decoys)
// plus an exercise on it. Everything the grader needs comes from the generator's
// own parameters, so the right answer never depends on re-parsing its output.

export type DrillKind = "find" | "order" | "fix" | "write";
export const DRILL_KINDS: DrillKind[] = ["find", "order", "fix", "write"];

export type Defect = "freeze" | "spam" | "typoService" | "typoGlobal" | "leak" | "invoke";

export interface DrillTruth {
    collectRemote: string;
    collectPath: string;
    remoteFolder: string;
    openRemote: string;
    sellRemote: string;
    shopRemote: string;
    eventRemote: string;
    itemsFolder: string;
    payloadPattern: string; // regex source, matched against args with whitespace removed
    payloadExample: string;
    defects: Defect[];
}

export interface Drill {
    kind: DrillKind;
    seed: number;
    title: string;
    brief: string;
    answerFormat: string;
    scripts: ScriptInput[];
    startingCode?: string;
    truth: DrillTruth;
}

function mulberry32(seed: number): () => number {
    let a = seed >>> 0;
    return () => {
        a = (a + 0x6d2b79f5) >>> 0;
        let t = a;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

const THEMES = [
    { item: "Coin", folder: "Coins" },
    { item: "Gem", folder: "Gems" },
    { item: "Crate", folder: "Crates" },
    { item: "Orb", folder: "Orbs" },
];
const REMOTE_FOLDERS = ["Remotes", "Events", "Net"];
const COLLECT = ["Collect", "Pickup", "GrabItem", "ClaimDrop"];
const SELL = ["Submit", "SellAll", "CashIn"];
const OPEN = ["OpenShop", "BeginSell", "StartTrade"];
const EVENT = ["ItemSpawned", "DropAdded", "SpawnNotice"];
const SHOP = ["BuyItem", "Purchase", "BuyTool"];
const STATS = ["StatsChanged", "TotalUpdated"];
const DECOY = ["OldCollect", "LegacySell", "DebugGive"];
const VARS = ["item", "drop", "target", "obj"];

const PAYLOADS: { text: (v: string) => string; pattern: string }[] = [
    { text: (v) => `${v}.Name, true`, pattern: "^\\w+\\.Name,true$" },
    { text: (v) => `${v}.Name`, pattern: "^\\w+\\.Name$" },
    { text: (v) => `${v}:GetAttribute("Id")`, pattern: "^\\w+:GetAttribute\\([\"']Id[\"']\\)$" },
    { text: (v) => `${v}.Name, ${v}.Position`, pattern: "^\\w+\\.Name,\\w+\\.Position$" },
];

export function buildDrill(kind: DrillKind, seed: number): Drill {
    const rng = mulberry32(seed * 2654435761 + kind.length * 97);
    const pick = <T>(xs: T[]): T => xs[Math.floor(rng() * xs.length)]!;
    const theme = pick(THEMES);
    const folder = pick(REMOTE_FOLDERS);
    const collect = pick(COLLECT);
    const sell = pick(SELL);
    const open = pick(OPEN);
    const evt = pick(EVENT);
    const shop = pick(SHOP);
    const stats = pick(STATS);
    const decoy = pick(DECOY);
    const v = pick(VARS);
    const style = Math.floor(rng() * 3);
    const payload = pick(PAYLOADS);

    const access = (name: string): string => style === 0
        ? `${folder}.${name}`
        : style === 1
            ? `game.ReplicatedStorage.${folder}.${name}`
            : `game:GetService("ReplicatedStorage"):WaitForChild("${folder}"):WaitForChild("${name}")`;
    const header = style === 0
        ? `local ReplicatedStorage = game:GetService("ReplicatedStorage")\nlocal ${folder} = ReplicatedStorage:WaitForChild("${folder}")`
        : "";

    const controller = [
        header,
        `local Players = game:GetService("Players")`,
        `local player = Players.LocalPlayer`,
        ``,
        `local legacy = "${folder}.${decoy}:FireServer(1)"`,
        ``,
        `local function fire(remote, ...)`,
        `    remote:FireServer(...)`,
        `end`,
        ``,
        `local function collectNearest(${v})`,
        `    ${access(collect)}:FireServer(${payload.text(v)})`,
        `end`,
        ``,
        `${access(evt)}.OnClientEvent:Connect(function(${v}Id, position)`,
        `    collectNearest(workspace.${theme.folder}[${v}Id])`,
        `end)`,
    ].filter((l, i) => !(i === 0 && l === "")).join("\n");

    const sellController = [
        header,
        `local button = script.Parent:WaitForChild("SellButton")`,
        ``,
        `local function sell()`,
        `    ${access(open)}:FireServer()`,
        `    task.wait(0.3)`,
        `    ${access(sell)}:FireServer()`,
        `end`,
        ``,
        `button.Activated:Connect(sell)`,
    ].filter((l, i) => !(i === 0 && l === "")).join("\n");

    const hud = [
        header,
        `local label = script.Parent:WaitForChild("Total")`,
        `${access(stats)}.OnClientEvent:Connect(function(total, delta)`,
        `    label.Text = tostring(total)`,
        `end)`,
    ].filter((l, i) => !(i === 0 && l === "")).join("\n");

    const scripts: ScriptInput[] = [
        { path: `ReplicatedStorage.Controllers.${theme.item}Controller`, source: controller },
        { path: "StarterPlayer.StarterPlayerScripts.SellController", source: sellController },
        { path: "StarterPlayer.StarterPlayerScripts.Hud", source: hud },
    ];

    // fix drills: pick the defects
    const defects: Defect[] = [];
    if (kind === "fix") {
        defects.push(rng() < 0.5 ? "freeze" : "spam");
        const extras: Defect[] = ["typoService", "typoGlobal", "leak", "invoke"];
        while (defects.length < 3) {
            const d = pick(extras);
            if (!defects.includes(d))
                defects.push(d);
        }
    }
    const waitLine = defects.includes("freeze") ? "" : defects.includes("spam") ? "    task.wait()" : "    task.wait(0.2)";
    const startingCode = kind === "fix"
        ? [
            `local Players = game:GetService("${defects.includes("typoService") ? "Playrs" : "Players"}")`,
            `local ReplicatedStorage = game:GetService("ReplicatedStorage")`,
            `local ${folder} = ReplicatedStorage:WaitForChild("${folder}")`,
            `local items = ${defects.includes("typoGlobal") ? "workpsace" : "workspace"}:WaitForChild("${theme.folder}")`,
            `local Hub = { Running = true }`,
            defects.includes("leak") ? `Players.PlayerRemoving:Connect(function() end)` : "",
            defects.includes("invoke") ? `local bought = ${folder}.${shop}:InvokeServer("Sword", 1)` : "",
            ``,
            `while true do`,
            `    for _, ${v} in ipairs(items:GetChildren()) do`,
            `        ${folder}.${collect}:FireServer(${payload.text(v)})`,
            `    end`,
            waitLine,
            `end`,
        ].filter((l) => l !== "").join("\n")
        : undefined;

    const truth: DrillTruth = {
        collectRemote: collect,
        collectPath: `ReplicatedStorage.${folder}.${collect}`,
        remoteFolder: folder,
        openRemote: open,
        sellRemote: sell,
        shopRemote: shop,
        eventRemote: evt,
        itemsFolder: theme.folder,
        payloadPattern: payload.pattern,
        payloadExample: payload.text(v),
        defects,
    };

    const base = { kind, seed, scripts, startingCode, truth };
    switch (kind) {
        case "find":
            return {
                ...base,
                title: `Find how this game collects ${theme.item}s`,
                brief: `A small game's client scripts are below. Work out which remote collects a ${theme.item} and EXACTLY what the game passes to it. One script mentions other remotes only in a comment and a string, and one helper fires through a variable: those are not the answer. You may call map-remotes with practiceSession set to this session to do it the way you would in a real game.`,
                answerFormat: "Reply with two lines:\nremote: <the remote's name>\nargs: <the arguments exactly as the game writes them, e.g. foo.Name, true>",
            };
        case "order":
            return {
                ...base,
                title: `What must happen before the ${theme.item}s can be sold?`,
                brief: `In this game the sell flow needs a remote fired BEFORE the final sell remote. Read the scripts and find which remote has to be fired first.`,
                answerFormat: "Reply with one line:\nremote: <the name of the remote that must be fired first>",
            };
        case "fix":
            return {
                ...base,
                title: "Fix this auto-collect script",
                brief: `This script was written for the game below but it has bugs. Find and fix every one without changing what it does: it must still fire the same remote with the same payload. It must also be stoppable (not a bare \`while true\`). Use check-script on your version before you submit.`,
                answerFormat: "Submit the full corrected script as `answer`.",
            };
        case "write":
            return {
                ...base,
                title: `Write an auto-collect script for this ${theme.item} game`,
                brief: `Write a complete auto-collect script for the game below. Loop over the items in workspace.${theme.folder}, fire the game's real collect remote with the game's real payload for each item, no faster than once every 0.15s. It must be stoppable: loop on a flag, and define an \`Unload\` function that stops it and disconnects anything it connected. No comments. Discover the remote and payload from the scripts, run check-script on your script, then submit.`,
                answerFormat: "Submit the full script as `answer`.",
            };
    }
}

export function referenceSolution(drill: Drill): string {
    const t = drill.truth;
    const v = "item";
    const payload = t.payloadExample.replace(/\b(item|drop|target|obj)\b/g, v);
    switch (drill.kind) {
        case "find":
            return `remote: ${t.collectRemote}\nargs: ${t.payloadExample}`;
        case "order":
            return `remote: ${t.openRemote}`;
        case "fix":
        case "write":
            return [
                `local Hub = { Running = true, Conns = {} }`,
                `local Remote = game:GetService("ReplicatedStorage"):WaitForChild("${t.remoteFolder}"):WaitForChild("${t.collectRemote}")`,
                `local items = workspace:WaitForChild("${t.itemsFolder}")`,
                `task.spawn(function()`,
                `    while Hub.Running do`,
                `        for _, ${v} in ipairs(items:GetChildren()) do`,
                `            pcall(function() Remote:FireServer(${payload}) end)`,
                `        end`,
                `        task.wait(0.2)`,
                `    end`,
                `end)`,
                `function Hub.Unload()`,
                `    Hub.Running = false`,
                `    for _, c in ipairs(Hub.Conns) do pcall(function() c:Disconnect() end) end`,
                `end`,
                `return Hub`,
            ].join("\n");
    }
}
