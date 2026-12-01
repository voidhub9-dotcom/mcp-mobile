import { type Block, type Tok, codeTokens, matchBlocks, matchBrackets, tokenize } from "./luau-lex.js";

// Heuristic static checks for Roblox exploit scripts. They encode the failure
// modes that actually bite: loops that freeze the game, remotes spammed every
// frame, mistyped names, unclean unload. Heuristic by design: it prefers missing
// a bug over crying wolf. The real compile check happens in the game itself.

export type Severity = "error" | "warn" | "info";
export interface Issue {
    id: string;
    severity: Severity;
    line: number;
    message: string;
    fix?: string;
}
export interface LintOptions {
    // Delivery rules: no comments, no persistence across teleports.
    forDelivery?: boolean;
}
export interface LintResult {
    issues: Issue[];
    stats: { lines: number; tokens: number; functions: number; loops: number };
}

const KNOWN_GLOBALS = new Set([
    "game", "workspace", "script", "plugin", "shared", "_G", "_VERSION", "Enum", "Instance", "Vector3", "Vector2", "Vector3int16", "Vector2int16",
    "CFrame", "Color3", "BrickColor", "UDim", "UDim2", "Rect", "Ray", "Region3", "Region3int16", "TweenInfo", "NumberRange", "NumberSequence",
    "NumberSequenceKeypoint", "ColorSequence", "ColorSequenceKeypoint", "Random", "DateTime", "Axes", "Faces", "PhysicalProperties",
    "OverlapParams", "RaycastParams", "Font", "SharedTable", "task", "math", "string", "table", "os", "coroutine", "utf8", "bit32", "buffer",
    "debug", "print", "warn", "error", "assert", "pcall", "xpcall", "select", "type", "typeof", "tostring", "tonumber", "pairs", "ipairs",
    "next", "rawget", "rawset", "rawequal", "rawlen", "setmetatable", "getmetatable", "unpack", "require", "loadstring", "newproxy", "tick",
    "time", "wait", "spawn", "delay", "elapsedTime", "version", "settings", "stats", "UserSettings", "collectgarbage", "gcinfo", "getfenv",
    "setfenv", "Drawing", "getgenv", "getrenv", "getreg", "getgc", "getinstances", "getnilinstances", "getscripts", "getloadedmodules",
    "getconnections", "firesignal", "fireclickdetector", "fireproximityprompt", "firetouchinterest", "hookfunction", "hookmetamethod",
    "newcclosure", "checkcaller", "clonefunction", "setthreadidentity", "getthreadidentity", "setidentity", "getidentity", "request",
    "http_request", "syn", "http", "identifyexecutor", "getexecutorname", "writefile", "readfile", "isfile", "delfile", "listfiles",
    "makefolder", "isfolder", "delfolder", "appendfile", "loadfile", "dofile", "setclipboard", "toclipboard", "queue_on_teleport",
    "decompile", "getcallingscript", "getnamecallmethod", "setnamecallmethod", "getrawmetatable", "setrawmetatable", "setreadonly",
    "isreadonly", "make_writeable", "getupvalue", "getupvalues", "setupvalue", "getconstants", "getconstant", "setconstant", "getprotos",
    "getproto", "getstack", "setstack", "islclosure", "iscclosure", "is_synapse_function", "cloneref", "compareinstances", "gethui",
    "gethiddenproperty", "sethiddenproperty", "getcustomasset", "getsynasset", "mouse1click", "mouse1press", "mouse1release", "mouse2click",
    "keypress", "keyrelease", "keyclick", "mousemoverel", "mousemoveabs", "mousescroll", "saveinstance", "rconsoleprint", "rconsoleclear",
    "rconsoleinput", "rconsolename", "getscriptbytecode", "getscripthash", "getscriptclosure", "getcallbackvalue", "debug", "lz4compress",
    "lz4decompress", "crypt", "base64", "base64encode", "base64decode", "WebSocket", "isrbxactive", "isgameactive", "setfpscap", "getfpscap",
    "setscriptable", "isscriptable", "getsenv", "getfunctionhash", "hookproperty", "replicatesignal", "firetouchtransmitter", "gethwid",
    "messagebox", "setrbxclipboard", "isluau", "iscclosure", "checkclosure", "validfgwindow", "getthreadcontext", "setthreadcontext",
]);

const SERVICES = [
    "Players", "Workspace", "ReplicatedStorage", "ReplicatedFirst", "ServerStorage", "ServerScriptService", "StarterGui", "StarterPack",
    "StarterPlayer", "Lighting", "RunService", "UserInputService", "TweenService", "HttpService", "TeleportService", "MarketplaceService",
    "CollectionService", "Debris", "SoundService", "TextService", "ContextActionService", "GuiService", "VirtualUser", "VirtualInputManager",
    "CoreGui", "Stats", "PathfindingService", "PhysicsService", "ProximityPromptService", "Chat", "TextChatService", "MaterialService",
    "GroupService", "BadgeService", "PolicyService", "LocalizationService", "NetworkClient", "ScriptContext", "LogService", "AssetService",
    "ContentProvider", "Teams", "InsertService", "SocialService", "VoiceChatService", "AvatarEditorService", "UserService", "HapticService",
    "GamepadService", "NotificationService", "DataStoreService", "MessagingService", "Selection", "GuiService", "AnalyticsService",
];

// Calls known not to yield. A loop calling anything else might yield through it,
// so the "never yields" error is only raised when every call is one of these.
// Matching is receiver-aware: `someModule.tick()` is NOT the global `tick()`.
const GLOBAL_FUNCS = new Set([
    "print", "warn", "tostring", "tonumber", "pairs", "ipairs", "next", "type", "typeof", "select", "pcall", "xpcall", "unpack", "rawget",
    "rawset", "setmetatable", "getmetatable", "assert", "tick", "time", "getgenv", "isfile", "readfile", "writefile", "checkcaller",
    "fireclickdetector", "fireproximityprompt", "firetouchinterest", "firesignal",
]);
const LIB_RECEIVERS = new Set([
    "math", "string", "table", "Vector3", "Vector2", "CFrame", "Color3", "UDim2", "UDim", "Instance", "os", "bit32", "utf8", "Random",
    "Enum", "TweenInfo", "Ray", "Region3", "BrickColor", "NumberRange", "task",
]);
const LIB_MEMBERS = new Set([
    "insert", "remove", "concat", "sort", "find", "clear", "clone", "format", "sub", "gsub", "gmatch", "match", "lower", "upper", "len",
    "rep", "byte", "char", "floor", "ceil", "abs", "max", "min", "sqrt", "random", "clamp", "rad", "deg", "sin", "cos", "tan", "atan2",
    "new", "Angles", "lookAt", "fromEulerAnglesXYZ", "fromOrientation", "clock", "date", "unpack", "spawn", "defer", "delay", "cancel",
]);
const INSTANCE_METHODS = new Set([
    "FindFirstChild", "FindFirstChildOfClass", "FindFirstChildWhichIsA", "FindFirstAncestor", "FindFirstDescendant", "GetChildren",
    "GetDescendants", "IsA", "IsDescendantOf", "GetAttribute", "SetAttribute", "Connect", "connect", "Disconnect", "disconnect", "Destroy",
    "Clone", "FireServer", "MoveTo", "Move", "GetService", "GetFullName", "GetPivot", "PivotTo", "GetState", "ChangeState", "Raycast",
    "GetPlayers", "Lerp", "Dot", "Cross", "ClearAllChildren", "SetPrimaryPartCFrame", "TakeDamage", "Activate", "FindPartOnRay", "Kick",
]);

function isKnownNonYielding(toks: Tok[], i: number): boolean {
    const name = toks[i]!.v;
    const prev = toks[i - 1];
    const member = prev !== undefined && prev.t === "op" && (prev.v === "." || prev.v === ":");
    if (!member)
        return GLOBAL_FUNCS.has(name);
    if (INSTANCE_METHODS.has(name))
        return true;
    const receiver = toks[i - 2];
    return prev!.v === "." && receiver !== undefined && LIB_RECEIVERS.has(receiver.v) && LIB_MEMBERS.has(name);
}

const FRAME_SIGNALS = new Set(["Heartbeat", "RenderStepped", "Stepped", "PreRender", "PostSimulation", "PreSimulation", "PreAnimation"]);

function editDistance(a: string, b: string, max: number): number {
    if (Math.abs(a.length - b.length) > max)
        return max + 1;
    let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
    for (let i = 1; i <= a.length; i++) {
        const cur = [i];
        let rowMin = i;
        for (let j = 1; j <= b.length; j++) {
            const v = Math.min(prev[j]! + 1, cur[j - 1]! + 1, prev[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
            cur.push(v);
            if (v < rowMin)
                rowMin = v;
        }
        if (rowMin > max)
            return max + 1;
        prev = cur;
    }
    return prev[b.length]!;
}

function closest(name: string, candidates: Iterable<string>, max: number): string | null {
    let best: string | null = null;
    let bestD = max + 1;
    for (const c of candidates) {
        if (c === name || c.length < 5)
            continue;
        const d = editDistance(name, c, max);
        if (d < bestD) {
            bestD = d;
            best = c;
        }
    }
    return bestD <= max ? best : null;
}

const unquote = (s: string): string => s.replace(/^["'`]|["'`]$/g, "");

export function lintScript(src: string, options: LintOptions = {}): LintResult {
    const all = tokenize(src);
    const comments = all.filter((t) => t.t === "comment");
    const toks = all.filter((t) => t.t !== "comment");
    const { blocks, problems } = matchBlocks(toks);
    const brackets = matchBrackets(toks);
    const issues: Issue[] = [];
    const add = (id: string, severity: Severity, line: number, message: string, fix?: string) => issues.push({ id, severity, line, message, fix });

    const isOp = (i: number, v: string) => toks[i] !== undefined && toks[i]!.t === "op" && toks[i]!.v === v;
    const isMemberAccess = (i: number) => isOp(i - 1, ".") || isOp(i - 1, ":");
    const isCall = (i: number) => toks[i]!.t === "name" && isOp(i + 1, "(");

    // ---- structure ----
    for (const p of problems.slice(0, 5))
        add("L011", "error", p.line, `Unbalanced blocks: ${p.message}.`, "Fix the missing or extra `end`/`until`.");

    const functions = blocks.filter((b) => b.kind === "function");
    const loops = blocks.filter((b) => b.kind === "while" || b.kind === "repeat" || b.kind === "for");

    // ---- user functions and whether they yield (fixpoint over the call graph) ----
    const fnByName = new Map<string, Block[]>();
    for (const f of functions) {
        let name: string | null = null;
        let j = f.start - 1;
        if (isOp(j, "=") && toks[j - 1]?.t === "name")
            name = toks[j - 1]!.v;
        else {
            // function NAME(...) / function A.B:c(...)
            let k = f.start + 1;
            let last: string | null = null;
            while (toks[k] && (toks[k]!.t === "name" || isOp(k, ".") || isOp(k, ":"))) {
                if (toks[k]!.t === "name")
                    last = toks[k]!.v;
                k += 1;
            }
            name = last;
        }
        if (name) {
            const list = fnByName.get(name) ?? [];
            list.push(f);
            fnByName.set(name, list);
        }
    }

    function directYield(from: number, to: number): { any: boolean; allFrame: boolean } {
        let any = false;
        let allFrame = true;
        for (let i = from; i < to; i++) {
            const tk = toks[i]!;
            if (tk.t !== "name")
                continue;
            // task.wait(...), wait(...), and aliases such as `lib.taskLibrary.wait(...)`
            if (tk.v === "wait" && isOp(i + 1, "(")) {
                any = true;
                const empty = isOp(i + 2, ")");
                const zero = toks[i + 2]?.v === "0" && isOp(i + 3, ")");
                if (!(empty || zero))
                    allFrame = false;
            }
            else if (tk.v === "Wait" && isOp(i - 1, ":") && isOp(i + 1, "(")) {
                any = true;
                if (!(toks[i - 2] && FRAME_SIGNALS.has(toks[i - 2]!.v)))
                    allFrame = false;
            }
            else if (tk.v === "InvokeServer" && isMemberAccess(i)) {
                any = true;
                allFrame = false;
            }
            else if (tk.v === "yield" && isOp(i - 1, ".") && toks[i - 2]?.v === "coroutine") {
                any = true;
                allFrame = false;
            }
        }
        return { any, allFrame };
    }

    const yieldingFns = new Set<string>();
    {
        let changed = true;
        for (let round = 0; changed && round < 12; round++) {
            changed = false;
            for (const [name, list] of fnByName) {
                if (yieldingFns.has(name))
                    continue;
                for (const f of list) {
                    const end = f.end < 0 ? toks.length : f.end;
                    let yields = directYield(f.bodyStart, end).any;
                    if (!yields) {
                        for (let i = f.bodyStart; i < end && !yields; i++)
                            if (isCall(i) && yieldingFns.has(toks[i]!.v))
                                yields = true;
                    }
                    if (yields) {
                        yieldingFns.add(name);
                        changed = true;
                        break;
                    }
                }
            }
        }
    }

    // Tokens of a block's own level: excludes nested functions (for return/break
    // and yields-by-definition) and, for `break`, nested loops.
    function ownLevelIndexes(b: Block, forBreak: boolean): number[] {
        const end = b.end < 0 ? toks.length : b.end;
        const skip: [number, number][] = [];
        for (const inner of blocks) {
            if (inner === b || inner.start <= b.bodyStart - 1 || inner.start >= end)
                continue;
            const isFn = inner.kind === "function";
            const isLoop = inner.kind === "while" || inner.kind === "for" || inner.kind === "repeat";
            if (isFn || (forBreak && isLoop))
                skip.push([inner.start, inner.end < 0 ? end : inner.end]);
        }
        const out: number[] = [];
        for (let i = b.bodyStart; i < end; i++)
            if (!skip.some(([a, z]) => i >= a && i <= z))
                out.push(i);
        return out;
    }

    // `x = task.spawn(function() ... end)` keeps a handle that task.cancel can stop,
    // so a `while true` inside it is stoppable even without a break.
    function insideStoredThread(loop: Block): boolean {
        const around = functions
            .filter((f) => f.start < loop.start && loop.start < (f.end < 0 ? toks.length : f.end))
            .sort((x, y) => y.start - x.start);
        for (const f of around) {
            if (!(isOp(f.start - 1, "(") && toks[f.start - 2]?.t === "name" && ["spawn", "defer", "create", "wrap"].includes(toks[f.start - 2]!.v)))
                continue;
            let k = f.start - 2;
            while (isOp(k - 1, ".") && toks[k - 2]?.t === "name")
                k -= 2;
            if (isOp(k - 1, "="))
                return true;
        }
        return false;
    }

    // ---- loops ----
    for (const loop of loops) {
        const end = loop.end < 0 ? toks.length : loop.end;
        const line = toks[loop.start]!.line;
        let infinite = false;
        if (loop.kind === "while") {
            const doIdx = loop.bodyStart - 1;
            const cond = toks.slice(loop.start + 1, doIdx);
            infinite = cond.length === 1 && (cond[0]!.v === "true" || cond[0]!.v === "1");
        }
        else if (loop.kind === "repeat" && loop.end >= 0) {
            const after = toks[loop.end + 1];
            infinite = after?.v === "false";
        }
        const y = directYield(loop.bodyStart, end);
        let yields = y.any;
        const unknownCalls = new Set<string>();
        for (let i = loop.bodyStart; i < end; i++) {
            if (!isCall(i))
                continue;
            const nm = toks[i]!.v;
            if (yieldingFns.has(nm))
                yields = true;
            else if (!isKnownNonYielding(toks, i) && !fnByName.has(nm) && nm !== "wait" && nm !== "InvokeServer" && nm !== "Wait" && nm !== "yield")
                unknownCalls.add(nm);
        }
        const ownTokens = ownLevelIndexes(loop, true);
        const hasExit = ownTokens.some((i) => toks[i]!.t === "keyword" && (toks[i]!.v === "break" || toks[i]!.v === "return"))
            || ownLevelIndexes(loop, false).some((i) => toks[i]!.t === "keyword" && toks[i]!.v === "return");

        if (infinite && !yields) {
            if (unknownCalls.size === 0) {
                if (hasExit)
                    add("L001", "warn", line, "Busy loop: `while true` with no wait inside. It only ends when it hits a `break`, and until then it freezes the game.", "Add `task.wait()` (or a longer delay) inside the loop.");
                else
                    add("L001", "error", line, "Infinite loop that never yields: this will freeze the game.", "Add `task.wait(0.1)` (or similar) inside the loop.");
            }
        }
        else if (infinite && yields && !hasExit && loop.kind === "while" && !insideStoredThread(loop)) {
            add("L010", "warn", line, "`while true` has no `break` or `return`, so nothing can stop it on unload.", "Loop on a flag instead, e.g. `while Hub.Running do`, and set it false in Unload.");
        }

        if ((loop.kind === "while" || loop.kind === "repeat") && y.any && y.allFrame) {
            const fires: number[] = [];
            for (let i = loop.bodyStart; i < end; i++)
                if (toks[i]!.v === "FireServer" && isMemberAccess(i) && isOp(i + 1, "("))
                    fires.push(toks[i]!.line);
            if (fires.length > 0)
                add("L002", "warn", fires[0]!, "A remote is fired every frame (the loop only waits one frame). The server may kick or rate-limit this.", "Use a real cooldown such as `task.wait(0.15)` and confirm the action worked before firing again.");
        }
    }

    // ---- remote calls outside pcall ----
    {
        const protectedRanges: [number, number][] = [];
        for (let i = 0; i < toks.length; i++)
            if (toks[i]!.t === "name" && (toks[i]!.v === "pcall" || toks[i]!.v === "xpcall") && isOp(i + 1, "(")) {
                const close = brackets.get(i + 1);
                if (close !== undefined)
                    protectedRanges.push([i + 1, close]);
            }
        const invokes: number[] = [];
        const fires: number[] = [];
        for (let i = 0; i < toks.length; i++) {
            const tk = toks[i]!;
            if (tk.t !== "name" || !isMemberAccess(i) || !isOp(i + 1, "("))
                continue;
            if (tk.v !== "FireServer" && tk.v !== "InvokeServer")
                continue;
            if (protectedRanges.some(([a, z]) => i > a && i < z))
                continue;
            (tk.v === "InvokeServer" ? invokes : fires).push(tk.line);
        }
        const list = (xs: number[]) => xs.slice(0, 4).join(", ") + (xs.length > 4 ? ", ..." : "");
        if (invokes.length)
            add("L003", "warn", invokes[0]!, `${invokes.length} InvokeServer call(s) not wrapped in pcall (line ${list(invokes)}). If the server errors or never answers, the script breaks or hangs.`, "Wrap them: `local ok, result = pcall(function() return remote:InvokeServer(...) end)`.");
        if (fires.length >= 3)
            add("L003", "info", fires[0]!, `${fires.length} FireServer calls are not wrapped in pcall (lines ${list(fires)}).`, "Wrap repeated remote calls in pcall so one failure does not stop a farm loop.");
    }

    // ---- connections without disconnect ----
    {
        const connects: number[] = [];
        let disconnects = 0;
        for (let i = 0; i < toks.length; i++) {
            const tk = toks[i]!;
            if (tk.t !== "name" || !isMemberAccess(i) || !isOp(i + 1, "("))
                continue;
            if (tk.v === "Connect" || tk.v === "connect")
                connects.push(tk.line);
            else if (tk.v === "Disconnect" || tk.v === "disconnect")
                disconnects += 1;
        }
        if (connects.length > 0 && disconnects === 0)
            add("L005", "warn", connects[0]!, `${connects.length} :Connect() call(s) and no :Disconnect() anywhere, so unloading cannot clean them up.`, "Keep every connection in a list and disconnect them all in Unload.");
    }

    // ---- declared names, then likely typos of known globals ----
    {
        const declared = new Set<string>(["self"]);
        const braceStack: string[] = [];
        const keyIdx = new Set<number>();
        for (let i = 0; i < toks.length; i++) {
            const tk = toks[i]!;
            if (tk.t === "op") {
                if (tk.v === "{" || tk.v === "(" || tk.v === "[")
                    braceStack.push(tk.v);
                else if (tk.v === "}" || tk.v === ")" || tk.v === "]")
                    braceStack.pop();
            }
            if (tk.t === "name" && isOp(i + 1, "=") && braceStack[braceStack.length - 1] === "{" && !isMemberAccess(i))
                keyIdx.add(i);
            if (tk.t === "keyword" && tk.v === "local") {
                let k = i + 1;
                if (toks[k]?.v === "function") {
                    if (toks[k + 1]?.t === "name")
                        declared.add(toks[k + 1]!.v);
                }
                else
                    while (toks[k] && (toks[k]!.t === "name" || isOp(k, ",") || isOp(k, "<") || isOp(k, ">") || toks[k]!.v === "const" || toks[k]!.v === "close")) {
                        if (toks[k]!.t === "name" && toks[k]!.v !== "const" && toks[k]!.v !== "close")
                            declared.add(toks[k]!.v);
                        k += 1;
                    }
            }
            if (tk.t === "keyword" && tk.v === "function") {
                let k = i + 1;
                // function NAME(...) declares NAME only when it is a plain name
                if (toks[k]?.t === "name" && isOp(k + 1, "("))
                    declared.add(toks[k]!.v);
                while (toks[k] && !isOp(k, "("))
                    k += 1;
                const close = brackets.get(k);
                if (close !== undefined)
                    for (let p = k + 1; p < close; p++)
                        if (toks[p]!.t === "name")
                            declared.add(toks[p]!.v);
            }
            if (tk.t === "keyword" && tk.v === "for") {
                let k = i + 1;
                while (toks[k] && (toks[k]!.t === "name" || isOp(k, ","))) {
                    if (toks[k]!.t === "name")
                        declared.add(toks[k]!.v);
                    k += 1;
                }
            }
            // plain global assignment `foo = 1` declares foo
            if (tk.t === "name" && !isMemberAccess(i) && isOp(i + 1, "=") && !keyIdx.has(i))
                declared.add(tk.v);
        }
        const seen = new Set<string>();
        for (let i = 0; i < toks.length; i++) {
            const tk = toks[i]!;
            if (tk.t !== "name" || isMemberAccess(i) || keyIdx.has(i) || declared.has(tk.v) || KNOWN_GLOBALS.has(tk.v) || seen.has(tk.v))
                continue;
            const max = tk.v.length <= 6 ? 1 : 2;
            const guess = tk.v.length >= 5 ? closest(tk.v, KNOWN_GLOBALS, max) : null;
            if (guess) {
                seen.add(tk.v);
                add("L006", "warn", tk.line, `\`${tk.v}\` is never defined, but looks like a typo of \`${guess}\`.`, `Check the spelling: did you mean \`${guess}\`?`);
            }
        }
        // GetService("Playrs") and similar near misses
        for (let i = 0; i < toks.length; i++)
            if (toks[i]!.t === "name" && toks[i]!.v === "GetService" && isOp(i + 1, "(") && toks[i + 2]?.t === "string") {
                const svc = unquote(toks[i + 2]!.v);
                if (!SERVICES.includes(svc)) {
                    const guess = closest(svc, SERVICES, 2);
                    if (guess)
                        add("L007", "error", toks[i]!.line, `GetService("${svc}"): no such service. It will error at runtime.`, `Did you mean "${guess}"?`);
                }
            }
    }

    // ---- too many locals in one function ----
    {
        const topLevel: Block = { kind: "do", start: -1, bodyStart: 0, end: toks.length };
        const scopes = [topLevel, ...functions];
        const counts = new Map<Block, number>();
        for (let i = 0; i < toks.length; i++) {
            if (!(toks[i]!.t === "keyword" && toks[i]!.v === "local"))
                continue;
            let owner = topLevel;
            for (const f of functions) {
                const end = f.end < 0 ? toks.length : f.end;
                if (f.start < i && i < end && (owner === topLevel || f.start > owner.start))
                    owner = f;
            }
            counts.set(owner, (counts.get(owner) ?? 0) + 1);
        }
        for (const s of scopes) {
            const n = counts.get(s) ?? 0;
            if (n > 180)
                add("L008", "warn", s.start < 0 ? 1 : toks[s.start]!.line, `About ${n} \`local\` declarations in one function (Luau allows 200 at once).`, "Group state into tables (`local State = {}`) or wrap sections in `do ... end`.");
        }
    }

    // ---- delivery rules ----
    if (options.forDelivery) {
        if (comments.length > 0) {
            const lines = comments.slice(0, 4).map((c) => c.line).join(", ");
            add("L004", "warn", comments[0]!.line, `${comments.length} comment(s) (lines ${lines}${comments.length > 4 ? ", ..." : ""}). The delivered file must have no comments.`, "Strip comments before delivering.");
        }
        for (const tk of toks)
            if (tk.t === "name" && tk.v === "queue_on_teleport")
                add("L009", "error", tk.line, "`queue_on_teleport` makes the script persist across teleports, which is not allowed for delivery.", "Remove it unless the user explicitly asked for persistence.");
    }

    issues.sort((a, b) => a.line - b.line || a.id.localeCompare(b.id));
    return { issues, stats: { lines: src.split("\n").length, tokens: toks.length, functions: functions.length, loops: loops.length } };
}

export interface CompileOutcome {
    status: "ok" | "error" | "skipped";
    message?: string;
    line?: number;
}

export function formatReport(result: LintResult, compile: CompileOutcome, src: string): string {
    const errors = result.issues.filter((i) => i.severity === "error").length;
    const warns = result.issues.filter((i) => i.severity === "warn").length;
    const infos = result.issues.filter((i) => i.severity === "info").length;
    const out: string[] = [];
    const compileText = compile.status === "ok" ? "compiles in the game" : compile.status === "error" ? "COMPILE ERROR" : "compile check skipped";
    out.push(`check-script: ${errors} error(s), ${warns} warning(s), ${infos} note(s) | ${compileText}`);
    const srcLines = src.split("\n");
    if (compile.status === "error") {
        out.push("", `COMPILE ERROR (from the game's own Luau compiler): ${compile.message}`);
        if (compile.line && srcLines[compile.line - 1] !== undefined)
            out.push(`  line ${compile.line}: ${srcLines[compile.line - 1]!.trim().slice(0, 140)}`);
    }
    else if (compile.status === "skipped" && compile.message)
        out.push(`(${compile.message})`);
    if (result.issues.length === 0 && compile.status !== "error")
        out.push("", "No problems found by the static checks.");
    for (const i of result.issues) {
        out.push("", `${i.severity.toUpperCase().padEnd(5)} ${i.id}  line ${i.line}: ${i.message}`);
        if (i.fix)
            out.push(`       fix: ${i.fix}`);
    }
    out.push("", `Scanned ${result.stats.lines} lines, ${result.stats.functions} functions, ${result.stats.loops} loops.`);
    out.push("The static checks are heuristic and can miss bugs; they cannot tell whether remote names or payloads are right. Confirm those in the live game.");
    return out.join("\n");
}
