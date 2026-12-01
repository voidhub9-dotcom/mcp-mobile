// Measuring a feature with numbers: sample a value with the feature off, turn the
// feature on and keep sampling, turn it off and confirm it stopped. The logic is
// pure (clock and I/O are injected) so it can be tested without a game.

export interface Sample {
    t: number; // ms since the run started
    v: number;
}

export interface PhaseStats {
    seconds: number;
    samples: number;
    first: number | null;
    last: number | null;
    change: number | null;
    perMinute: number | null; // least-squares slope, robust to sampling jitter
}

export interface MeasureOptions {
    baselineSeconds: number;
    durationSeconds: number;
    settleSeconds: number;
    intervalSeconds: number;
}

export interface MeasureDeps {
    probe(): Promise<{ value?: number; error?: string }>;
    run(code: "enable" | "disable"): Promise<{ ok: boolean; error?: string }>;
    now(): number;
    sleep(ms: number): Promise<void>;
    progress?(message: string): void;
}

export interface MeasureResult {
    ok: boolean;
    error?: string;
    baseline?: PhaseStats;
    active?: PhaseStats;
    settle?: PhaseStats;
    gainPerMinute: number | null;
    stoppedAfterDisable: boolean | "n/a" | null;
    failedSamples: number;
    disableRan: boolean;
    samples: { phase: "baseline" | "active" | "settle"; t: number; v: number }[];
}

const MAX_CONSECUTIVE_PROBE_FAILURES = 3;

// Luau wrappers. Markers make the result easy to find in whatever string the
// connector serializes the returned value into.
export function wrapProbe(code: string): string {
    const body = /\breturn\b/.test(code) ? code : `return (${code})`;
    return `local __ok, __v = pcall(function() ${body}\nend) ` +
        `if not __ok then return "__MF_ERR__" .. tostring(__v) .. "__" end ` +
        `return "__MF__" .. tostring(tonumber(__v) or "nan") .. "__"`;
}

export function wrapAction(code: string): string {
    return `local __ok, __e = pcall(function() ${code}\nend) ` +
        `if not __ok then return "__MF_ERR__" .. tostring(__e) .. "__" end ` +
        `return "__MF_OK__"`;
}

// The connector serializes strings Lua-style, so quotes and newlines arrive escaped.
function cleanMessage(raw: string): string {
    return raw.replace(/\\"/g, '"').replace(/\\n/g, " ").replace(/\\\\/g, "\\").trim();
}

export function parseProbeOutput(text: string): { value?: number; error?: string } {
    const err = /__MF_ERR__([\s\S]*)__/.exec(text);
    if (err)
        return { error: cleanMessage(err[1]!) || "probe code raised an error" };
    const ok = /__MF__(-?[0-9.]+(?:[eE][+-]?[0-9]+)?|nan|inf|-inf)__/.exec(text);
    if (!ok)
        return { error: `could not read a number from the probe result: ${text.slice(0, 120)}` };
    if (ok[1] === "nan" || ok[1] === "inf" || ok[1] === "-inf")
        return { error: "the probe did not return a finite number (return a number such as a stat value)" };
    return { value: Number(ok[1]) };
}

export function parseActionOutput(text: string): { ok: boolean; error?: string } {
    const err = /__MF_ERR__([\s\S]*)__/.exec(text);
    if (err)
        return { ok: false, error: cleanMessage(err[1]!) || "code raised an error" };
    return /__MF_OK__/.test(text) ? { ok: true } : { ok: false, error: `unexpected result: ${text.slice(0, 120)}` };
}

// Least-squares slope of value over time, in units per minute.
export function slopePerMinute(samples: Sample[]): number | null {
    if (samples.length < 2)
        return null;
    const n = samples.length;
    const meanT = samples.reduce((a, s) => a + s.t, 0) / n;
    const meanV = samples.reduce((a, s) => a + s.v, 0) / n;
    let num = 0;
    let den = 0;
    for (const s of samples) {
        num += (s.t - meanT) * (s.v - meanV);
        den += (s.t - meanT) * (s.t - meanT);
    }
    if (den === 0)
        return null;
    return (num / den) * 60_000;
}

export function phaseStats(samples: Sample[]): PhaseStats {
    if (samples.length === 0)
        return { seconds: 0, samples: 0, first: null, last: null, change: null, perMinute: null };
    const first = samples[0]!;
    const last = samples[samples.length - 1]!;
    return {
        seconds: (last.t - first.t) / 1000,
        samples: samples.length,
        first: first.v,
        last: last.v,
        change: last.v - first.v,
        perMinute: slopePerMinute(samples),
    };
}

export async function runMeasurement(opts: MeasureOptions, deps: MeasureDeps): Promise<MeasureResult> {
    const start = deps.now();
    const all: MeasureResult["samples"] = [];
    let failed = 0;
    let consecutive = 0;
    let disableRan = false;
    const result: MeasureResult = { ok: false, gainPerMinute: null, stoppedAfterDisable: null, failedSamples: 0, disableRan: false, samples: all };

    async function collect(phase: "baseline" | "active" | "settle", seconds: number): Promise<Sample[] | { abort: string }> {
        const out: Sample[] = [];
        const phaseStart = deps.now();
        // At least two samples per phase so a rate can be computed.
        while (true) {
            const r = await deps.probe();
            const t = deps.now() - start;
            if (r.value !== undefined) {
                consecutive = 0;
                out.push({ t, v: r.value });
                all.push({ phase, t, v: r.value });
            }
            else {
                failed += 1;
                consecutive += 1;
                if (consecutive >= MAX_CONSECUTIVE_PROBE_FAILURES)
                    return { abort: `probe failed ${consecutive} times in a row: ${r.error ?? "unknown error"}` };
            }
            const elapsed = (deps.now() - phaseStart) / 1000;
            if (elapsed >= seconds && out.length >= 2)
                break;
            if (elapsed >= seconds * 3 + 15)
                return { abort: `could not get enough readings during the ${phase} phase` };
            await deps.sleep(opts.intervalSeconds * 1000);
        }
        return out;
    }

    let enabled = false;
    try {
        deps.progress?.("Reading the value before turning the feature on");
        const base = await collect("baseline", opts.baselineSeconds);
        if ("abort" in base) {
            result.error = base.abort;
            return result;
        }
        result.baseline = phaseStats(base);

        deps.progress?.("Turning the feature on");
        const en = await deps.run("enable");
        if (!en.ok) {
            result.error = `the enable code failed: ${en.error ?? "unknown error"}`;
            return result;
        }
        enabled = true;

        deps.progress?.("Feature is on, measuring");
        const act = await collect("active", opts.durationSeconds);
        if ("abort" in act) {
            result.error = act.abort;
            return result;
        }
        result.active = phaseStats(act);
    }
    finally {
        // Always turn the feature off again, even after an error.
        if (enabled || result.error) {
            const dis = await deps.run("disable").catch(() => ({ ok: false, error: "disable call threw" }));
            disableRan = dis.ok;
            if (!dis.ok && !result.error)
                result.error = `the disable code failed: ${dis.error ?? "unknown error"}. The feature may still be on.`;
        }
        result.disableRan = disableRan;
        result.failedSamples = failed;
    }
    if (result.error)
        return result;

    deps.progress?.("Feature is off, checking it stopped");
    const settle = await collect("settle", opts.settleSeconds);
    result.failedSamples = failed;
    if ("abort" in settle) {
        result.error = settle.abort;
        return result;
    }
    result.settle = phaseStats(settle);

    const b = result.baseline?.perMinute ?? null;
    const a = result.active?.perMinute ?? null;
    const s = result.settle?.perMinute ?? null;
    result.gainPerMinute = a !== null && b !== null ? a - b : null;
    if (a === null || s === null)
        result.stoppedAfterDisable = null;
    else if (Math.abs(a) < 1e-9)
        result.stoppedAfterDisable = "n/a";
    else
        result.stoppedAfterDisable = Math.abs(s) <= Math.abs(a) * 0.2;
    result.ok = true;
    return result;
}

const fmt = (n: number | null, digits = 1): string => (n === null ? "n/a" : (Math.abs(n) >= 1000 ? n.toFixed(0) : n.toFixed(digits)));
const sign = (n: number | null): string => (n === null ? "n/a" : (n > 0 ? "+" : "") + fmt(n));

function phaseLine(label: string, p: PhaseStats | undefined): string {
    if (!p)
        return `${label}: not measured`;
    return `${label} (${fmt(p.seconds)}s, ${p.samples} readings): ${fmt(p.first)} -> ${fmt(p.last)}  change ${sign(p.change)}  rate ${sign(p.perMinute)}/min`;
}

export function formatMeasurement(result: MeasureResult, probeCode: string): string {
    const lines: string[] = [];
    lines.push(`measure-feature: ${result.ok ? "done" : "FAILED"}`);
    lines.push(`value measured: ${probeCode.replace(/\s+/g, " ").slice(0, 90)}`);
    if (result.error)
        lines.push(`problem: ${result.error}`);
    lines.push(phaseLine("Before (feature off)", result.baseline));
    lines.push(phaseLine("During (feature on) ", result.active));
    lines.push(phaseLine("After  (feature off)", result.settle));
    if (result.ok) {
        lines.push(`Gain over baseline: ${sign(result.gainPerMinute)}/min`);
        const stop = result.stoppedAfterDisable;
        lines.push(`Stopped after turning it off: ${stop === "n/a" ? "can't tell (the value was not changing while on)" : stop === null ? "can't tell" : stop ? "yes" : "NO, the value kept changing"}`);
    }
    lines.push(`Failed readings: ${result.failedSamples}`);
    lines.push(`Disable code ran at the end: ${result.disableRan ? "yes" : "NO, the feature may still be on, check it manually"}`);
    lines.push("These are measurements, not a verdict. Judge pass or fail against the pass condition you set.");
    return lines.join("\n");
}
