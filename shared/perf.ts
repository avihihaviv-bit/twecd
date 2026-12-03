import type { BenchConditions, BenchmarkResult, FpsGoal, GoalEval, LaunchArg, StabilityReport } from './types';

// ---------------- FPS goals: compared only against REAL benchmark runs ----------------
export const DEFAULT_GOALS: FpsGoal[] = [
  { id: 'empty-1v1', label: 'Empty Creative 1v1: 650 FPS stable', scenario: '1v1', kind: 'avg', target: 650, stable: true },
  { id: 'br', label: 'Battle Royale: 400 FPS', scenario: 'battle-royale', kind: 'avg', target: 400, stable: false },
  { id: 'fight-peak', label: '1v1 build fights: 800+ FPS peaks', scenario: 'build-fight', kind: 'peak', target: 800, stable: false },
];

/** "Stable" = 1% low at least 75% of the target AND stability score at least 80. */
export const STABLE_LOW_RATIO = 0.75;
export const STABLE_SCORE = 80;

function limiterOf(r: BenchmarkResult): string {
  if (r.avgGpu === null) return 'GPU load not measured, so the limit cannot be identified.';
  if (r.avgGpu < 85) return `CPU / game engine: the GPU was only ${Math.round(r.avgGpu)}% busy, so it was waiting for the CPU. Lower graphics settings will not raise this much; single-core CPU speed, RAM latency and background load matter.`;
  if (r.avgGpu >= 95) return `GPU: ${Math.round(r.avgGpu)}% busy. Lower 3D resolution or graphics settings would raise FPS here.`;
  return `Mixed: GPU ${Math.round(r.avgGpu)}% busy, close to the CPU/GPU balance point.`;
}

export function evaluateGoal(goal: FpsGoal, results: BenchmarkResult[]): GoalEval {
  const run = [...results].filter((r) => r.scenario === goal.scenario && r.fortniteRunning && r.avgFps !== null).sort((a, b) => b.ts - a.ts)[0] ?? null;
  if (!run) return { goal, status: 'no-data', measured: null, low1: null, stableOk: null, pct: null, run: null, limiter: '', detail: 'No real benchmark of this scenario yet. Run one on the Benchmark page (Fortnite running, same scene).' };
  const measured = goal.kind === 'peak' ? run.maxFps : run.avgFps;
  if (measured === null) return { goal, status: 'no-data', measured: null, low1: run.low1, stableOk: null, pct: null, run: { id: run.id, ts: run.ts, label: run.label }, limiter: '', detail: 'This run has no peak-FPS data. Run the benchmark again.' };
  const stableOk = goal.stable ? (run.low1 !== null && run.low1 >= goal.target * STABLE_LOW_RATIO && (run.stabilityScore ?? 0) >= STABLE_SCORE) : null;
  const pct = (measured / goal.target) * 100;
  const reached = measured >= goal.target && stableOk !== false;
  const status: GoalEval['status'] = reached ? 'met' : pct >= 90 && stableOk !== false ? 'close' : 'not-met';
  const what = goal.kind === 'peak' ? 'peak' : 'average';
  let detail = `Measured ${what} ${Math.round(measured)} FPS (${Math.round(pct)}% of ${goal.target}).`;
  if (goal.stable) detail += stableOk ? ' Stable: yes.' : ` Not stable yet: 1% low ${run.low1 === null ? 'unknown' : Math.round(run.low1)} (needs ${Math.round(goal.target * STABLE_LOW_RATIO)}), stability score ${run.stabilityScore === null ? 'unknown' : Math.round(run.stabilityScore)} (needs ${STABLE_SCORE}).`;
  return { goal, status, measured, low1: run.low1, stableOk, pct, run: { id: run.id, ts: run.ts, label: run.label }, limiter: limiterOf(run), detail };
}

// ---------------- Fair before/after comparisons ----------------
const COND_LABELS: [keyof BenchConditions, string, boolean][] = [
  ['nvidiaDriver', 'NVIDIA driver', true], ['fortniteBuild', 'Fortnite version', true], ['powerPlan', 'Power plan', false],
  ['fortniteProfile', 'Fortnite settings profile', false], ['frameCap', 'Fortnite frame-rate limit', false], ['displayHz', 'Refresh rate', false], ['admin', 'FPS capture mode (admin)', false],
  ['hags', 'Hardware-accelerated GPU scheduling', false], ['appVersion', 'TWECD version', false],
];
/** What differs between two runs. `external` = changes TWECD did not make (driver/game update): the comparison is not fair. */
export function conditionsDiff(a: BenchmarkResult, b: BenchmarkResult): { changes: { field: string; a: string; b: string; external: boolean }[]; scenarioDiffers: boolean; fair: boolean } {
  const ca = a.conditions ?? null; const cb = b.conditions ?? null;
  const scenarioDiffers = (a.scenario ?? 'other') !== (b.scenario ?? 'other');
  const changes: { field: string; a: string; b: string; external: boolean }[] = [];
  if (ca && cb) for (const [k, label, ext] of COND_LABELS) {
    const x = ca[k]; const y = cb[k];
    if (x === null || y === null || x === undefined || y === undefined) continue;
    if (String(x) !== String(y)) changes.push({ field: label, a: String(x), b: String(y), external: ext });
  }
  return { changes, scenarioDiffers, fair: !scenarioDiffers && !changes.some((c) => c.external) };
}

// ---------------- Stability evidence from the Windows event log ----------------
interface RawEvents { whea?: number[]; crash?: number[]; shutdown?: number[] }
const summary = (xs: number[] | undefined) => ({ count: xs?.length ?? 0, last: xs?.length ? Math.max(...xs) : null });
/** Input: JSON {whea:[epochMs...], crash:[...], shutdown:[...]} produced by the read-only PowerShell query. */
export function parseStability(json: string, days = 30): StabilityReport {
  let raw: RawEvents;
  try { raw = JSON.parse(json || '{}') as RawEvents; } catch { return { available: false, days, whea: summary([]), fortniteCrashes: summary([]), unexpectedShutdowns: summary([]), verdict: 'unknown', message: 'Could not read the Windows event log.' }; }
  const nums = (x: unknown) => (Array.isArray(x) ? x : x === undefined || x === null ? [] : [x]).map(Number).filter((n) => Number.isFinite(n) && n > 0);
  const whea = summary(nums(raw.whea)); const crash = summary(nums(raw.crash)); const sd = summary(nums(raw.shutdown));
  let verdict: StabilityReport['verdict'] = 'ok';
  let message = `No hardware errors, Fortnite crashes or unexpected shutdowns logged in the last ${days} days.`;
  if (whea.count > 0) { verdict = 'bad'; message = `${whea.count} hardware error${whea.count > 1 ? 's' : ''} (WHEA) logged. Common causes: unstable XMP/RAM, CPU undervolt or overclock. Test: run Windows Memory Diagnostic, or set XMP off for a day and compare. TWECD never changes BIOS settings.`; }
  else if (crash.count > 0 || sd.count > 0) { verdict = 'warn'; message = `${crash.count} Fortnite crash${crash.count === 1 ? '' : 'es'} and ${sd.count} unexpected shutdown${sd.count === 1 ? '' : 's'}, but no hardware errors. Often a driver or game issue; if it repeats, test RAM stability (Windows Memory Diagnostic).`; }
  return { available: true, days, whea, fortniteCrashes: crash, unexpectedShutdowns: sd, verdict, message };
}

// ---------------- Fortnite launch arguments (Epic Launcher) ----------------
const KNOWN_ARGS: { re: RegExp; status: LaunchArg['status']; why: string }[] = [
  { re: /^-(dx11|d3d11)$/i, status: 'harmful', why: 'Forces DirectX 11. Performance Mode already uses its own renderer; this can override your chosen rendering mode. Remove it.' },
  { re: /^-(dx12|d3d12)$/i, status: 'harmful', why: 'Forces DirectX 12, overriding Performance Mode, which is usually faster on a CPU-bound PC. Remove it unless you chose DX12 on purpose.' },
  { re: /^-useallavailablecores$/i, status: 'obsolete', why: 'Old Unreal Engine 4 tweak. Fortnite already uses all cores; it does nothing useful now and can make thread scheduling worse.' },
  { re: /^-notexturestreaming$/i, status: 'harmful', why: 'Loads all textures into VRAM at once. On an 8 GB card this can cause stutters and longer loading. Remove it.' },
  { re: /^-(limitfps|maxfps|fps)=?\d*$/i, status: 'obsolete', why: 'Not a Fortnite option. Set the frame-rate limit in Fortnite\'s own settings instead.' },
  { re: /^-(high|malloc=system|nomansky|nosplash)$/i, status: 'obsolete', why: 'Old placebo tweak with no measurable effect in current Fortnite.' },
  { re: /^-(nothreadtimeout|norhithread|onethread)$/i, status: 'harmful', why: 'Disables engine threading features and can lower FPS or cause instability. Remove it.' },
  { re: /^-(fullscreen|windowed|resx=\d+|resy=\d+)$/i, status: 'ok', why: 'Display-mode argument. Harmless, but Fortnite\'s own settings are the better place for this.' },
];
export function classifyArg(arg: string): LaunchArg {
  const k = KNOWN_ARGS.find((x) => x.re.test(arg));
  return k ? { arg, status: k.status, why: k.why } : { arg, status: 'unknown', why: 'Not a known Fortnite argument. If you do not know why it is there, remove it and benchmark.' };
}
/** Finds Fortnite's "Additional Command Line" in the Epic Launcher's GameUserSettings.ini. */
export function parseLaunchArgs(ini: string): string | null {
  let section = ''; let found: string | null = null; let anyFound: string | null = null;
  for (const line of ini.split(/\r?\n/)) {
    const sec = line.match(/^\s*\[(.+)\]\s*$/); if (sec) { section = sec[1]; continue; }
    const m = line.match(/^\s*AdditionalCommandLine\s*=\s*(.*)$/i);
    if (!m) continue;
    if (/fortnite/i.test(section)) found = m[1].trim(); else if (anyFound === null && m[1].trim()) anyFound = m[1].trim();
  }
  return found ?? anyFound;
}
export function splitArgs(raw: string): string[] { return (raw.match(/"[^"]*"|\S+/g) ?? []).map((x) => x.replace(/^"|"$/g, '')).filter(Boolean); }
