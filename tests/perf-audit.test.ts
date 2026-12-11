import { describe, expect, it } from 'vitest';
import type { BenchmarkResult, BenchConditions } from '../shared/types';
import { classifyArg, conditionsDiff, DEFAULT_GOALS, evaluateGoal, parseLaunchArgs, parseStability, splitArgs } from '../shared/perf';
import { pickWinner } from '../src/lib/bench';
import { SettingsSchema } from '../electron/validation';

const cond = (o: Partial<BenchConditions> = {}): BenchConditions => ({ nvidiaDriver: '621.01', fortniteBuild: '++Fortnite+Release-33.00', powerPlan: 'Ultimate', fortniteProfile: 'custom', frameCap: 0, displayHz: 320, admin: true, ...o });
let n = 0;
const run = (o: Partial<BenchmarkResult>): BenchmarkResult => ({
  id: String(++n), label: 'x', ts: n, durationSec: 60, fortniteRunning: true, profile: null, maxFps: null, minFps: null, jitter: null, loads: [],
  scenario: '1v1', avgFps: 600, low1: 450, frameTimeStdMs: null, stabilityScore: 85, avgCpu: 30, avgGpu: 60, avgRamMB: 0, avgVramMB: null,
  pingAvg: null, packetLossPct: null, pingHost: '', notes: [], conditions: cond(), ...o,
});
const empty = { id: 'e', label: 'e', scenario: '1v1' as const, kind: 'avg' as const, target: 650, stable: true };
const br = { id: 'b', label: 'b', scenario: 'battle-royale' as const, kind: 'avg' as const, target: 400, stable: false };
const peak = { id: 'fight-peak', label: 'peaks', scenario: 'build-fight' as const, kind: 'peak' as const, target: 800, stable: false };

describe('FPS goals use only real runs', () => {
  it('no run of that scenario -> not measured (no estimate)', () => {
    const e = evaluateGoal(empty, [run({ scenario: 'battle-royale' })]);
    expect(e.status).toBe('no-data'); expect(e.measured).toBeNull();
  });
  it('runs without Fortnite or without FPS are ignored', () => {
    expect(evaluateGoal(empty, [run({ fortniteRunning: false, avgFps: 900 })]).status).toBe('no-data');
    expect(evaluateGoal(empty, [run({ avgFps: null })]).status).toBe('no-data');
  });
  it('650 stable: average alone is not enough when 1% lows are poor', () => {
    const e = evaluateGoal(empty, [run({ avgFps: 670, low1: 300, stabilityScore: 70 })]);
    expect(e.status).toBe('not-met'); expect(e.stableOk).toBe(false);
  });
  it('650 stable met with good lows and stability', () => expect(evaluateGoal(empty, [run({ avgFps: 660, low1: 520, stabilityScore: 88 })]).status).toBe('met'));
  it('close = at least 90% of target', () => expect(evaluateGoal(br, [run({ scenario: 'battle-royale', avgFps: 370 })]).status).toBe('close'));
  it('peak goal uses max FPS and the newest run', () => {
    const e = evaluateGoal(peak, [run({ scenario: 'build-fight', maxFps: 820 }), run({ scenario: 'build-fight', maxFps: 700 })]);
    expect(e.measured).toBe(700); expect(e.status).toBe('not-met');
  });
  it('names a CPU limit when the GPU is waiting', () => expect(evaluateGoal(empty, [run({ avgGpu: 55 })]).limiter).toMatch(/CPU/));
  it('default goals are the user\'s targets (800 / 500 / 500)', () => expect(DEFAULT_GOALS.map((g) => [g.scenario, g.target, g.stable])).toEqual([['1v1', 800, true], ['battle-royale', 500, true], ['reload', 500, true]]));
  it('goals are validated in settings', () => {
    expect(SettingsSchema.parse({ goals: DEFAULT_GOALS }).goals).toHaveLength(3);
    expect(() => SettingsSchema.parse({ goals: [{ ...empty, target: 5 }] })).toThrow();
  });
});

describe('Fair before/after comparisons', () => {
  it('same conditions -> fair, no changes', () => expect(conditionsDiff(run({}), run({}))).toEqual({ changes: [], scenarioDiffers: false, fair: true }));
  it('one TWECD variable changed -> still fair, listed', () => {
    const d = conditionsDiff(run({}), run({ conditions: cond({ powerPlan: 'Balanced' }) }));
    expect(d.fair).toBe(true); expect(d.changes.map((c) => c.field)).toEqual(['Power plan']);
  });
  it('driver or Fortnite update -> NOT fair', () => {
    expect(conditionsDiff(run({}), run({ conditions: cond({ nvidiaDriver: '622.10' }) })).fair).toBe(false);
    expect(conditionsDiff(run({}), run({ conditions: cond({ fortniteBuild: '++Fortnite+Release-33.10' }) })).fair).toBe(false);
  });
  it('different scenario -> NOT fair', () => expect(conditionsDiff(run({}), run({ scenario: 'reload' })).fair).toBe(false));
  it('profile winner ignores runs from another driver', () => {
    const old = run({ profile: 'ultra', avgFps: 900, low1: 700, conditions: cond({ nvidiaDriver: '580.00' }) });
    const a = run({ profile: 'high-fps', avgFps: 600, low1: 450 });
    const b = run({ profile: 'competitive', avgFps: 610, low1: 470 });
    const w = pickWinner([old, a, b]);
    expect(w.candidates.map((c) => c.profile).sort()).toEqual(['competitive', 'high-fps']);
  });
});

describe('Stability evidence', () => {
  it('no events -> ok', () => expect(parseStability('{"whea":[],"crash":[],"shutdown":[]}').verdict).toBe('ok'));
  it('WHEA errors -> bad, suggests RAM/XMP test, never auto-fix', () => {
    const r = parseStability('{"whea":[1700000000000,1700000100000],"crash":[],"shutdown":null}');
    expect(r.verdict).toBe('bad'); expect(r.whea).toEqual({ count: 2, last: 1700000100000 }); expect(r.message).toMatch(/XMP/);
  });
  it('a single value (PowerShell unwraps 1-item arrays) is counted', () => expect(parseStability('{"crash":1700000000000}').fortniteCrashes.count).toBe(1));
  it('crashes without hardware errors -> warn', () => expect(parseStability('{"crash":[1700000000000]}').verdict).toBe('warn'));
  it('garbage -> unknown', () => expect(parseStability('not json').verdict).toBe('unknown'));
});

describe('Fortnite launch arguments', () => {
  const ini = '[Launcher]\nAdditionalCommandLine=\n[fn:4fe7:Fortnite]\nAdditionalCommandLine=-USEALLAVAILABLECORES -dx11 "-resx=1920"\n';
  it('finds the Fortnite section and splits args', () => {
    const raw = parseLaunchArgs(ini)!;
    expect(splitArgs(raw)).toEqual(['-USEALLAVAILABLECORES', '-dx11', '-resx=1920']);
  });
  it('classifies harmful / obsolete / ok / unknown', () => {
    expect(classifyArg('-dx11').status).toBe('harmful');
    expect(classifyArg('-USEALLAVAILABLECORES').status).toBe('obsolete');
    expect(classifyArg('-resx=1920').status).toBe('ok');
    expect(classifyArg('-weird').status).toBe('unknown');
  });
  it('empty or missing -> no args', () => {
    expect(parseLaunchArgs('[fn:Fortnite]\nAdditionalCommandLine=\n')).toBe('');
    expect(parseLaunchArgs('[x]\nfoo=1')).toBeNull();
  });
});
