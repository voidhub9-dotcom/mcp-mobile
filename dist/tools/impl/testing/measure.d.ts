export interface Sample {
    t: number;
    v: number;
}
export interface PhaseStats {
    seconds: number;
    samples: number;
    first: number | null;
    last: number | null;
    change: number | null;
    perMinute: number | null;
}
export interface MeasureOptions {
    baselineSeconds: number;
    durationSeconds: number;
    settleSeconds: number;
    intervalSeconds: number;
}
export interface MeasureDeps {
    probe(): Promise<{
        value?: number;
        error?: string;
    }>;
    run(code: "enable" | "disable"): Promise<{
        ok: boolean;
        error?: string;
    }>;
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
    samples: {
        phase: "baseline" | "active" | "settle";
        t: number;
        v: number;
    }[];
}
export declare function wrapProbe(code: string): string;
export declare function wrapAction(code: string): string;
export declare function parseProbeOutput(text: string): {
    value?: number;
    error?: string;
};
export declare function parseActionOutput(text: string): {
    ok: boolean;
    error?: string;
};
export declare function slopePerMinute(samples: Sample[]): number | null;
export declare function phaseStats(samples: Sample[]): PhaseStats;
export declare function runMeasurement(opts: MeasureOptions, deps: MeasureDeps): Promise<MeasureResult>;
export declare function formatMeasurement(result: MeasureResult, probeCode: string): string;
