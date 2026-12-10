import type { ApplyItemResult, ApplyRequest, ApplyResult, BenchmarkResult, CpuTopology, ExpDef, ExpId, ExpProgress, ExpRun, ExpState, ExpVerdict, OptimizationId, RestorableItem, RevertExpId, AddExpId } from '../../shared/types';
import { TITLES } from './optimizer';
import { isWin, run } from './exec';
import type { MonitorHub } from './monitor';
import { runBenchmark } from './benchmark';
import { JsonStore } from './store';

/**
 * Experiments Lab: tests candidates that help on some PCs and not on others, on THIS PC,
 * with repeated runs and a noise-aware verdict. Nothing here promises a number.
 */
export const EXPERIMENTS: ExpDef[] = [
  {
    id: 'pcore-affinity', name: 'Fortnite on P-cores only', kind: 'software', risk: 'low', restart: false,
    what: 'Pins Fortnite to the 6 Performance cores (12 threads) of the i5-14600K so the game never lands on the slower E-cores. Same Windows API Task Manager uses; no game files or memory are touched. Lasts until Fortnite closes.',
    applyStep: 'TWECD applies it automatically.', revertStep: 'TWECD restores the original core mask automatically.',
  },
  {
    id: 'priority-high', name: 'Fortnite priority: High', kind: 'software', risk: 'low', restart: false,
    what: 'Gives Fortnite a higher CPU priority than background apps. Same Windows API Task Manager uses. Lasts until Fortnite closes.',
    applyStep: 'TWECD applies it automatically.', revertStep: 'TWECD restores the original priority automatically.',
  },
  {
    id: 'fn-mesh-low', name: 'Fortnite Meshes: Low (Performance mode)', kind: 'guided', risk: 'none', restart: false,
    what: 'In Performance mode, Meshes = High loads full-detail models (more draw calls = more CPU work per frame). Low uses the simpler models. On a CPU-bound PC this is one of the few in-game settings that can move FPS.',
    applyStep: 'Fortnite: Settings > Video > Graphics Quality > Meshes: Low. Apply, go back to the same spot.', revertStep: 'Set Meshes back to what it was (Medium/High).',
  },
  {
    id: 'fn-replays-off', name: 'Fortnite replay recording: Off', kind: 'guided', risk: 'none', restart: false,
    what: 'Fortnite can record replays of every match in the background, which costs CPU time and disk writes during play. Turning it off has no downside unless you watch your replays.',
    applyStep: 'Fortnite: Settings > Game > Replays: turn off "Record Replays" (and "Record Large Team Game Replays" / Creative replays if shown). Go back to the same spot.', revertStep: 'Turn replay recording back on if you use replays.',
  },
  {
    id: 'fn-predownload', name: 'Pre-download Streamed Assets: On', kind: 'guided', risk: 'none', restart: true,
    what: 'Without it, Fortnite downloads cosmetics and textures while you play, which causes hitches the first time things appear (1% lows, not average FPS). Uses some disk space. Best judged in real matches: compare 1% low of 2-3 matches before and after with "Record every match".',
    applyStep: 'Fortnite: Settings > Video (Advanced Graphics) > Pre-download Streamed Assets: On. Wait until the download finishes, restart Fortnite, same spot, run phase B.', revertStep: 'Turn it Off to get the disk space back.',
  },
  {
    id: 'nv-power-max', name: 'NVIDIA: Prefer maximum performance (Fortnite)', kind: 'guided', risk: 'none', restart: false,
    what: 'At 500+ FPS the GPU is only partly busy and the driver may lower its clocks between frames, which adds frame-time spikes. This keeps the RTX 5060 at full clocks only while Fortnite runs (slightly more power and heat).',
    applyStep: 'NVIDIA Control Panel > Manage 3D settings > Program Settings > Fortnite > Power management mode: Prefer maximum performance > Apply. Restart Fortnite, same spot, run phase B.', revertStep: 'Set Power management mode back to "Use global setting (Normal)".',
  },
  {
    id: 'nv-shader-cache', name: 'NVIDIA shader cache: Unlimited', kind: 'guided', risk: 'none', restart: true,
    what: 'A too-small shader cache makes Fortnite recompile shaders, which shows up as stutter (1% lows) after updates. Unlimited only uses disk space. The first match after the change rebuilds the cache, so measure from the second launch.',
    applyStep: 'NVIDIA Control Panel > Manage 3D settings > Global Settings > Shader Cache Size: Unlimited > Apply. Launch Fortnite twice (first launch rebuilds the cache), same spot, run phase B.', revertStep: 'Set Shader Cache Size back to Driver Default.',
  },
  {
    id: 'view-distance-near', name: 'View Distance: Near', kind: 'guided', risk: 'none', restart: false,
    what: 'Less to draw far away means less CPU work per frame. Players still render at every distance; buildings and terrain far away appear later.',
    applyStep: 'In Fortnite: Settings > Video > View Distance > Near. Apply, then return to the same spot.', revertStep: 'Set View Distance back to what it was (Far or Medium).',
  },
  {
    id: 'reflex-off', name: 'NVIDIA Reflex: Off', kind: 'guided', risk: 'none', restart: false,
    what: 'Reflex lowers input latency by keeping the render queue short, which can cost a little peak FPS. This measures how much FPS it costs on your PC so you can choose latency or FPS.',
    applyStep: 'In Fortnite: Settings > Video > NVIDIA Reflex Low Latency > Off. Apply, return to the same spot.', revertStep: 'Set NVIDIA Reflex back to On + Boost (recommended for competitive play).',
  },
  {
    id: 'memory-integrity-off', name: 'Memory Integrity: Off', kind: 'guided', risk: 'medium', restart: true,
    what: 'Microsoft says Memory Integrity can lower gaming performance. It is a security feature against malicious drivers: turning it off is your decision.',
    applyStep: 'Windows Security > Device security > Core isolation > Memory integrity: Off. Restart the PC, open TWECD and Fortnite, same spot, then run phase B.', revertStep: 'Turn Memory integrity back On and restart (recommended unless the gain is worth it to you).',
  },
  {
    id: 'ecores-off', name: 'E-cores off (BIOS)', kind: 'guided', risk: 'low', restart: true,
    what: 'Some players get higher 1% lows in Fortnite with the E-cores disabled. Other apps lose multi-thread performance. BIOS change, fully reversible.',
    applyStep: 'Restart > DEL > F2 (Advanced) > Tweaker > Advanced CPU Settings > Active E-Cores: 0 (or "Disabled"). F10 save. Open TWECD and Fortnite, same spot, run phase B.', revertStep: 'Same menu: Active E-Cores back to "All"/Auto.',
  },
  {
    id: 'ht-off', name: 'Hyper-Threading off (BIOS)', kind: 'guided', risk: 'low', restart: true,
    what: 'Some CPU-bound games run slightly smoother with Hyper-Threading off. Other apps lose multi-thread performance. BIOS change, fully reversible.',
    applyStep: 'Restart > DEL > F2 > Tweaker > Advanced CPU Settings > Hyper-Threading Technology: Disabled. F10 save. Open TWECD and Fortnite, same spot, run phase B.', revertStep: 'Same menu: Hyper-Threading Technology back to Enabled.',
  },
];

// ---------- Regression Finder: did one of TWECD's own changes cost FPS on this PC? ----------
/** Changes that take effect while Fortnite keeps running: TWECD flips them back and forth itself. */
export const LIVE_REVERT: OptimizationId[] = ['power-plan-high', 'game-mode-on', 'game-capture-off', 'background-recording-off', 'fortnite-power-throttling-off', 'usb-selective-suspend-off', 'pcie-aspm-off', 'pointer-precision-off', 'delivery-optimization-p2p-off'];
/** Changes that only take effect after a restart: TWECD restores them, the user restarts, then measures. */
export const RESTART_REVERT: Partial<Record<OptimizationId, { before: string; after: string }>> = {
  'fortnite-max-fps': { before: 'Close Fortnite completely first (Fortnite must be closed to restore its settings file).', after: 'Start Fortnite again, go back to the same empty 1v1 spot, then click Phase B again.' },
  'fortnite-gpu-preference': { before: 'Nothing to do before.', after: 'Close and restart Fortnite (it reads this at launch), go back to the same spot, then click Phase B again.' },
  'windowed-optimizations-on': { before: 'Nothing to do before.', after: 'Close and restart Fortnite (it reads this at launch), go back to the same spot, then click Phase B again.' },
  'hags-on': { before: 'Nothing to do before.', after: 'Restart the PC (HAGS changes only after a restart), open TWECD and Fortnite, same spot, then click Phase B again.' },
  'visual-effects-performance': { before: 'Nothing to do before.', after: 'Sign out of Windows and back in, open TWECD and Fortnite, same spot, then click Phase B again.' },
};
export const isRevertId = (id: ExpId): id is RevertExpId => id.startsWith('revert:');
const revertTarget = (id: RevertExpId): OptimizationId | 'all' => id.slice('revert:'.length) as OptimizationId | 'all';
const revertable = (id: OptimizationId) => LIVE_REVERT.includes(id) || id in RESTART_REVERT;

export function revertDef(id: RevertExpId): ExpDef {
  const t = revertTarget(id);
  if (t === 'all') return {
    id, revert: true, name: 'All live TWECD Windows changes at once', kind: 'software', risk: 'none', restart: false,
    what: 'Fastest first check: A = with every live TWECD Windows change, B = all of them back to your original values. If B is clearly faster, test them one by one below to find the one that costs FPS.',
    applyStep: 'TWECD restores your original values automatically.', revertStep: 'If B is not faster, TWECD re-applies its changes automatically.',
  };
  const r = RESTART_REVERT[t];
  return {
    id, revert: true, name: `Without: ${TITLES[t]}`, kind: r ? 'guided' : 'software', risk: 'none', restart: !!r,
    what: `Did this TWECD change lower FPS on YOUR PC? A = with it (as it is now), B = your original value. If B is clearly faster, it stays undone.`,
    applyStep: r ? `${r.before} Click Phase B: TWECD restores your original value. ${r.after}` : 'TWECD restores your original value automatically.',
    revertStep: r ? 'If it was not the cause, re-apply it any time from the Windows Optimization or Fortnite page.' : 'If it was not the cause, TWECD re-applies it automatically.',
  };
}

/** Revert experiments for everything TWECD currently has applied (plus any with saved results). */
export function revertExperiments(restorable: RestorableItem[], withState: ExpId[] = []): ExpDef[] {
  const ids = new Set<OptimizationId>(restorable.map((r) => r.id).filter(revertable));
  for (const e of withState) if (isRevertId(e)) { const t = revertTarget(e); if (t !== 'all' && revertable(t)) ids.add(t); }
  const out: ExpDef[] = [];
  if ([...ids].some((i) => LIVE_REVERT.includes(i)) || withState.includes('revert:all')) out.push(revertDef('revert:all'));
  const order = [...LIVE_REVERT, ...(Object.keys(RESTART_REVERT) as OptimizationId[])];
  for (const i of order) if (ids.has(i)) out.push(revertDef(`revert:${i}`));
  return out;
}

// ---------- Find what helps: add one TWECD change at a time, keep only measured winners ----------
export const isAddId = (id: ExpId): id is AddExpId => id.startsWith('add:');
const addTarget = (id: AddExpId) => id.slice('add:'.length) as OptimizationId;
/** Changes that only take effect after a restart (PC or Fortnite): tested with a guided step. */
export const ADD_RESTART: OptimizationId[] = ['hags-on', 'fortnite-gpu-preference', 'windowed-optimizations-on'];
export function addDef(id: AddExpId): ExpDef {
  const t = addTarget(id);
  const r = ADD_RESTART.includes(t) ? RESTART_REVERT[t] : undefined;
  return {
    id, add: true, name: `With: ${TITLES[t]}`, kind: r ? 'guided' : 'software', risk: 'none', restart: !!r,
    what: 'Does this TWECD change help on YOUR PC? A = your PC as it is now, B = with the change. It is kept only if FPS or 1% lows are measurably better; otherwise TWECD removes it again.',
    applyStep: r ? `Click Phase B: TWECD turns it on. ${r.after}` : 'TWECD applies it automatically for phase B.',
    revertStep: r ? 'If it does not measurably help, TWECD restores your original value (restart once more so it takes effect).' : 'If it does not measurably help, TWECD restores your original value automatically.',
  };
}
/** Live changes that are not applied and not proven harmful: candidates to add back and measure. */
export function addExperiments(restorable: RestorableItem[], harmful: OptimizationId[], withState: ExpId[] = []): ExpDef[] {
  const applied = new Set(restorable.map((r) => r.id));
  const tested = new Set(withState.filter(isAddId).map(addTarget));
  return [...LIVE_REVERT, ...ADD_RESTART].filter((i) => (!applied.has(i) || tested.has(i)) && !harmful.includes(i)).map((i) => addDef(`add:${i}`));
}

export interface RevertOptimizer {
  restorable(): RestorableItem[];
  restore(ids?: OptimizationId[]): Promise<ApplyItemResult[]>;
  apply(req: ApplyRequest): Promise<ApplyResult>;
}

// ---------- statistics ----------
const mean = (x: number[]) => x.reduce((a, b) => a + b, 0) / x.length;
const sd = (x: number[]) => { const m = mean(x); return Math.sqrt(x.reduce((s, v) => s + (v - m) ** 2, 0) / Math.max(1, x.length - 1)); };

/** Welch's t statistic for B vs A (positive = B higher). */
export function welchT(a: number[], b: number[]): number {
  const va = sd(a) ** 2 / a.length; const vb = sd(b) ** 2 / b.length;
  const d = mean(b) - mean(a);
  const se = Math.sqrt(va + vb);
  if (se === 0) return d === 0 ? 0 : d > 0 ? Infinity : -Infinity;
  return d / se;
}

/** One metric: "improved"/"worse" only when the change is both ≥ 3% AND clearly beyond run-to-run noise (|t| ≥ 2.5). */
export function compareMetric(a: number[], b: number[]): { status: 'improved' | 'worse' | 'same' | 'insufficient'; gainPct: number | null; t: number | null } {
  if (a.length < 2 || b.length < 2) return { status: 'insufficient', gainPct: null, t: null };
  const gainPct = ((mean(b) - mean(a)) / mean(a)) * 100;
  const t = welchT(a, b);
  if (gainPct >= 3 && t >= 2.5) return { status: 'improved', gainPct, t };
  if (gainPct <= -3 && t <= -2.5) return { status: 'worse', gainPct, t };
  return { status: 'same', gainPct, t };
}

export function verdict(a: ExpRun[], b: ExpRun[]): ExpVerdict {
  const avg = compareMetric(a.map((r) => r.avgFps), b.map((r) => r.avgFps));
  const low = compareMetric(a.map((r) => r.low1), b.map((r) => r.low1));
  if (avg.status === 'insufficient' || low.status === 'insufficient') return { status: 'insufficient', avgGainPct: null, low1GainPct: null, detail: 'Needs at least 2 runs with and 2 without the change.' };
  const s = [avg.status, low.status];
  const status: ExpVerdict['status'] = s.includes('improved') && !s.includes('worse') ? 'improved' : s.includes('worse') && !s.includes('improved') ? 'worse' : 'same';
  const f = (x: number | null) => (x === null ? '-' : `${x > 0 ? '+' : ''}${x.toFixed(1)}%`);
  const detail = status === 'improved' ? `Measured gain beyond run-to-run noise: average ${f(avg.gainPct)}, 1% low ${f(low.gainPct)}.`
    : status === 'worse' ? `Measured loss: average ${f(avg.gainPct)}, 1% low ${f(low.gainPct)}.`
    : `No measurable difference: average ${f(avg.gainPct)}, 1% low ${f(low.gainPct)} are within normal run-to-run variation.`;
  return { status, avgGainPct: avg.gainPct, low1GainPct: low.gainPct, detail };
}

/** Affinity mask covering the P-core threads, or null when the layout is unknown (e.g. Hyper-Threading already off). */
export function pcoreMask(topo: CpuTopology | null): number | null {
  if (!topo || topo.pCoreThreads.length === 0 || topo.eCoreThreads.length === 0) return null;
  const max = Math.max(...topo.pCoreThreads);
  if (max >= 31) return null;
  return topo.pCoreThreads.reduce((m, i) => m | (1 << i), 0) >>> 0;
}

/** PowerShell script for one process operation. PID and mask are validated integers, never raw strings. */
export function processScript(pid: number, op: { kind: 'read' } | { kind: 'affinity'; mask: number } | { kind: 'priority'; value: 'High' | 'Normal' | 'AboveNormal' | 'BelowNormal' | 'Idle' | 'RealTime' }): string {
  if (!Number.isInteger(pid) || pid <= 4 || pid > 0x7fffffff) throw new Error('Invalid process id');
  const head = `$ErrorActionPreference='Stop'; try { $p = Get-Process -Id ${pid}; `;
  const tail = ` } catch { 'ERR:' + $_.Exception.Message }`;
  if (op.kind === 'read') return `${head}'OK:' + [int64]$p.ProcessorAffinity + '|' + $p.PriorityClass${tail}`;
  if (op.kind === 'affinity') {
    if (!Number.isInteger(op.mask) || op.mask <= 0 || op.mask > 0xffffffff) throw new Error('Invalid mask');
    return `${head}$p.ProcessorAffinity = [IntPtr]${op.mask}; 'OK:' + [int64]$p.ProcessorAffinity${tail}`;
  }
  if (op.value === 'RealTime') throw new Error('RealTime priority is never used');
  return `${head}$p.PriorityClass = '${op.value}'; 'OK:' + $p.PriorityClass${tail}`;
}

async function ps(script: string): Promise<{ ok: boolean; out: string }> {
  const r = await run('powershell', ['-NoProfile', '-NonInteractive', '-Command', script], 15000);
  const out = r.stdout.trim();
  return { ok: out.startsWith('OK:'), out: out.replace(/^(OK|ERR):/, '') };
}

const PRIORITIES = ['Normal', 'AboveNormal', 'BelowNormal', 'High', 'Idle'] as const;

// ---------- the lab ----------
interface Saved { states: Partial<Record<ExpId, ExpState>>; originals: Partial<Record<ExpId, { pid: number; value: string }>>; reverted?: Partial<Record<ExpId, OptimizationId[]>> }

export class ExperimentsLab {
  private busy = false;
  /** Sound cue at the start/end of each measured run (the player is in the game, not looking at TWECD). */
  cue: (() => void) | undefined;
  startDelaySec = 10;
  constructor(
    private store: JsonStore<Saved>,
    private hub: MonitorHub,
    private topology: () => CpuTopology | null,
    private saveBench: (r: BenchmarkResult) => void,
    private log: (action: string, detail: string) => void,
    private opt: RevertOptimizer | null = null,
  ) {}

  private defs(): ExpDef[] {
    const s = this.store.read();
    const ids = Object.keys(s.states) as ExpId[];
    const restorable = this.opt ? this.opt.restorable() : [];
    // A change TWECD just kept after an add: test belongs to "find what helps", not to the regression list.
    const keptAdds = new Set(ids.filter(isAddId).filter((i) => s.states[i]?.applied).map(addTarget));
    const rev = this.opt ? revertExperiments(restorable.filter((r) => !keptAdds.has(r.id)), ids.filter((i) => !isAddId(i))) : [];
    const add = this.opt && isWin ? addExperiments(restorable, this.harmful(), ids) : [];
    return [...add, ...rev, ...EXPERIMENTS];
  }
  private def(id: ExpId): ExpDef { return isAddId(id) ? addDef(id) : isRevertId(id) ? revertDef(id) : EXPERIMENTS.find((e) => e.id === id)!; }

  /** Find what helps: A = without the change, B = with it; kept only on a measured improvement. */
  private async runAdd(id: AddExpId, phase: 'A' | 'B', onProgress: (p: ExpProgress) => void, runs: number, seconds: number): Promise<ExpState> {
    if (!this.opt) throw new Error('Not available.');
    if (!isWin) throw new Error('Windows only: there are no Windows settings to test on this system.');
    const t = addTarget(id); const opt = this.opt;
    const guided = ADD_RESTART.includes(t);
    const isApplied = () => opt.restorable().some((r) => r.id === t);
    const remove = async () => { if (isApplied()) { const r = await opt.restore([t]); if (r.some((x) => x.status !== 'success')) throw new Error(`Could not restore your original value: ${r.map((x) => x.message).join('; ')}`); } };
    // Restart-type change, phase B step 1: turn it on now; it is measured after the restart.
    if (guided && phase === 'B' && !this.blank(id).restored) {
      const st0 = this.blank(id);
      if (!st0.a.length) throw new Error('Run Phase A first (your PC as it is now).');
      this.busy = true;
      try {
        const r = await opt.apply({ ids: [t], skipRestorePoint: true });
        if (r.results[0]?.status !== 'success') throw new Error(`Could not apply it: ${r.results[0]?.message ?? 'unknown error'}`);
        st0.restored = true; st0.note = `Turned on. ${RESTART_REVERT[t]!.after}`;
        this.saveState(st0); this.log(`Find what helps: ${TITLES[t]}`, 'Turned on for phase B (restart needed).');
        return st0;
      } finally { this.busy = false; }
    }
    const pid = this.fortnitePid();
    if (!pid) throw new Error('Start Fortnite first, go to the empty 1v1 map and stand still in the same spot.');
    if (guided && phase === 'A' && isApplied()) throw new Error('It is on right now. Restore it (Restore & Backup page), restart as needed, then run Phase A so A is really "without".');
    this.busy = true;
    try {
      if (phase === 'A') await remove();
      else if (!guided) {
        if (!this.blank(id).a.length) throw new Error('Run Phase A first (your PC as it is now).');
        const r = await opt.apply({ ids: [t], skipRestorePoint: true });
        if (r.results[0]?.status !== 'success') throw new Error(`Could not apply it: ${r.results[0]?.message ?? 'unknown error'}`);
      }
      let results: ExpRun[];
      try { results = await this.measure(id, phase, onProgress, runs, seconds); }
      catch (e) { if (phase === 'B') await remove().catch(() => undefined); throw e; }
      const st = this.blank(id);
      if (phase === 'A') { st.a = results; st.b = []; st.verdict = null; st.applied = false; st.note = null; st.restored = false; }
      else {
        st.b = results; st.verdict = verdict(st.a, st.b); st.restored = false;
        const again = guided ? ` ${t === 'hags-on' ? 'Restart the PC' : 'Restart Fortnite'} once so your original value takes effect.` : '';
        if (st.verdict.status === 'improved') { st.applied = true; st.note = 'Measured gain on your PC: KEPT.'; }
        else { await remove(); st.applied = false; st.note = `No measurable gain on your PC: removed again (your original value is back).${again}`; }
        this.log(`Find what helps: ${TITLES[t]}`, `${st.verdict.detail} ${st.note}`);
      }
      this.saveState(st);
      return st;
    } finally { this.busy = false; }
  }

  private async measure(id: ExpId, phase: 'A' | 'B', onProgress: (p: ExpProgress) => void, runs: number, seconds: number): Promise<ExpRun[]> {
    const results: ExpRun[] = [];
    for (let i = 0; i < runs; i++) {
      const r = await runBenchmark({ label: `exp:${id}:${phase}`, durationSec: seconds, pingHost: '1.1.1.1', scenario: '1v1', startDelaySec: i === 0 ? this.startDelaySec : 0 }, this.hub, (p) => onProgress({ id, phase, run: i + 1, runs, elapsedSec: p.elapsedSec, durationSec: p.durationSec, countdown: p.countdown }), this.cue);
      this.saveBench(r);
      if (r.avgFps === null || r.low1 === null) throw new Error('FPS was not measured. Open TWECD as administrator (FPS capture) and keep Fortnite running.');
      results.push({ avgFps: r.avgFps, low1: r.low1, low01: r.low01 ?? null, stdMs: r.frameTimeStdMs, pingMs: r.pingAvg ?? null, jitterMs: r.jitter ?? null });
    }
    return results;
  }

  list(): { defs: ExpDef[]; states: ExpState[] } {
    const s = this.store.read(); const defs = this.defs();
    return { defs, states: defs.map((d) => s.states[d.id] ?? { id: d.id, a: [], b: [], verdict: null, applied: false, kept: false, updatedAt: null }) };
  }

  private saveState(st: ExpState) { st.updatedAt = Date.now(); const s = this.store.read(); s.states[st.id] = st; this.store.write(s); }
  private blank(id: ExpId): ExpState { return this.store.read().states[id] ?? { id, a: [], b: [], verdict: null, applied: false, kept: false, updatedAt: null }; }

  /** Restores the original values for a revert experiment; remembers what was restored so it can be re-applied. */
  private async revertRestore(id: RevertExpId): Promise<OptimizationId[]> {
    const opt = this.opt!; const t = revertTarget(id);
    const applied = new Set(opt.restorable().map((r) => r.id));
    const ids = t === 'all' ? LIVE_REVERT.filter((i) => applied.has(i)) : applied.has(t) ? [t] : [];
    if (!ids.length) throw new Error('This TWECD change is not applied right now, so there is nothing to compare. Run Phase A again to re-apply it first.');
    const res = await opt.restore(ids);
    const bad = res.filter((r) => r.status !== 'success');
    const done = res.filter((r) => r.status === 'success').map((r) => r.id);
    const s = this.store.read(); s.reverted ??= {}; s.reverted[id] = done; this.store.write(s);
    if (bad.length) {
      if (done.length) await opt.apply({ ids: done, skipRestorePoint: true });
      throw new Error(`Could not restore: ${bad.map((b) => `${b.title}: ${b.message}`).join('; ')}`);
    }
    return done;
  }

  /** Re-applies what a revert experiment restored (TWECD's change goes back on). */
  private async revertReapply(id: RevertExpId, liveOnly: boolean): Promise<string> {
    const s = this.store.read(); const ids = (s.reverted?.[id] ?? []).filter((i) => !liveOnly || LIVE_REVERT.includes(i));
    if (!ids.length) return '';
    const r = await this.opt!.apply({ ids, skipRestorePoint: true });
    const ok = r.results.filter((x) => x.status === 'success').map((x) => x.id);
    const s2 = this.store.read(); s2.reverted ??= {}; s2.reverted[id] = (s2.reverted[id] ?? []).filter((i) => !ok.includes(i)); this.store.write(s2);
    const fail = r.results.filter((x) => x.status !== 'success');
    return fail.length ? `Could not re-apply: ${fail.map((f) => f.title).join(', ')}.` : 'TWECD\'s change was re-applied.';
  }

  private fortnitePid(): number | null { return this.hub.latest?.fortnite.running ? this.hub.latest.fortnite.pid : null; }

  /** Applies a software experiment to the running Fortnite process; saves the original value first. */
  async applySoftware(id: ExpId, pid: number): Promise<{ ok: boolean; message: string }> {
    if (!isWin) return { ok: false, message: 'Windows only.' };
    const read = await ps(processScript(pid, { kind: 'read' }));
    if (!read.ok) return { ok: false, message: `Windows did not allow access to the Fortnite process (${read.out.slice(0, 120)}). Easy Anti-Cheat protects it on this system, so this experiment is not possible here.` };
    const [mask, prio] = read.out.split('|');
    const saved = this.store.read();
    if (id === 'pcore-affinity') {
      const m = pcoreMask(this.topology());
      if (m === null) return { ok: false, message: 'P-core layout unknown for this CPU (or Hyper-Threading is off), so TWECD will not guess a core mask.' };
      saved.originals[id] = { pid, value: mask }; this.store.write(saved);
      const r = await ps(processScript(pid, { kind: 'affinity', mask: m }));
      return r.ok ? { ok: true, message: `Fortnite pinned to P-core threads (mask 0x${m.toString(16).toUpperCase()}).` } : { ok: false, message: `Not allowed: ${r.out.slice(0, 160)}` };
    }
    if (id === 'priority-high') {
      saved.originals[id] = { pid, value: prio }; this.store.write(saved);
      const r = await ps(processScript(pid, { kind: 'priority', value: 'High' }));
      return r.ok ? { ok: true, message: 'Fortnite priority set to High.' } : { ok: false, message: `Not allowed: ${r.out.slice(0, 160)}` };
    }
    return { ok: false, message: 'Not a software experiment.' };
  }

  async revertSoftware(id: ExpId): Promise<void> {
    const saved = this.store.read(); const o = saved.originals[id];
    if (!o) return;
    const pid = this.fortnitePid();
    if (pid === o.pid) {
      if (id === 'pcore-affinity' && /^\d+$/.test(o.value)) await ps(processScript(pid, { kind: 'affinity', mask: Number(o.value) }));
      if (id === 'priority-high') { const v = PRIORITIES.find((p) => p === o.value) ?? 'Normal'; await ps(processScript(pid, { kind: 'priority', value: v })); }
    }
    delete saved.originals[id]; // a closed process needs no revert: the change ended with it
    this.store.write(saved);
  }

  /** Runs one phase (A = without the change, B = with it): `runs` × `seconds` real benchmarks in the same scene. */
  async runPhase(id: ExpId, phase: 'A' | 'B', onProgress: (p: ExpProgress) => void, runs = 3, seconds = 20): Promise<ExpState> {
    if (this.busy) throw new Error('An experiment is already running.');
    if (isAddId(id)) return this.runAdd(id, phase, onProgress, runs, seconds);
    const def = this.def(id);
    const rev = isRevertId(id) ? id : null;
    if (rev && !this.opt) throw new Error('Not available.');
    if (rev && !isWin) throw new Error('Windows only: there are no TWECD changes to test on this system.');
    // Restart-type revert, phase B, step 1: restore now (Fortnite may be closed), measure after the restart.
    if (rev && def.kind === 'guided' && phase === 'B' && !this.blank(id).restored) {
      const st0 = this.blank(id);
      if (!st0.a.length) throw new Error('Run Phase A first (with the change, as it is now).');
      this.busy = true;
      try {
        await this.revertRestore(rev);
        const r = RESTART_REVERT[revertTarget(rev) as OptimizationId]!;
        st0.restored = true; st0.note = `Your original value is restored. ${r.after}`;
        this.saveState(st0); this.log(`Regression test: ${def.name}`, 'Original value restored for phase B.');
        return st0;
      } finally { this.busy = false; }
    }
    const pid = this.fortnitePid();
    if (!pid) throw new Error('Start Fortnite first, go to the empty 1v1 map and stand still in the same spot.');
    this.busy = true;
    try {
      if (rev) {
        if (phase === 'A') {
          if (def.kind === 'software') {
            const m = await this.revertReapply(rev, true); if (m.startsWith('Could not')) throw new Error(m);
            const t = revertTarget(rev);
            if (t !== 'all' && !this.opt!.restorable().some((r) => r.id === t)) {
              const r = await this.opt!.apply({ ids: [t], skipRestorePoint: true });
              if (r.results[0]?.status !== 'success') throw new Error(`Could not apply it for Phase A: ${r.results[0]?.message ?? 'unknown error'}`);
            }
          } else if (this.blank(id).restored) throw new Error('Your original value is active right now. Re-apply TWECD\'s change first (Windows Optimization / Fortnite page), restart as needed, then run Phase A.');
          if (!this.opt!.restorable().some((r) => revertTarget(rev) === 'all' ? LIVE_REVERT.includes(r.id) : r.id === revertTarget(rev))) throw new Error('This TWECD change is not applied right now. Apply it first, then run Phase A.');
        } else if (def.kind === 'software') await this.revertRestore(rev);
      } else if (def.kind === 'software') {
        if (phase === 'A') await this.revertSoftware(id);
        else { const r = await this.applySoftware(id, pid); if (!r.ok) throw new Error(r.message); }
      }
      const results: ExpRun[] = [];
      for (let i = 0; i < runs; i++) {
        const r = await runBenchmark({ label: `exp:${id}:${phase}`, durationSec: seconds, pingHost: '1.1.1.1', scenario: '1v1', startDelaySec: i === 0 ? this.startDelaySec : 0 }, this.hub, (p) => onProgress({ id, phase, run: i + 1, runs, elapsedSec: p.elapsedSec, durationSec: p.durationSec, countdown: p.countdown }), this.cue);
        this.saveBench(r);
        if (r.avgFps === null || r.low1 === null) throw new Error('FPS was not measured. Open TWECD as administrator (FPS capture) and keep Fortnite running.');
        results.push({ avgFps: r.avgFps, low1: r.low1, low01: r.low01 ?? null, stdMs: r.frameTimeStdMs, pingMs: r.pingAvg ?? null, jitterMs: r.jitter ?? null });
      }
      const st = this.blank(id);
      if (phase === 'A') { st.a = results; st.b = []; st.verdict = null; st.applied = false; st.restored = false; st.note = null; }
      else {
        st.b = results; st.verdict = verdict(st.a, st.b);
        if (rev) {
          if (st.verdict.status === 'improved') {
            st.restored = true;
            st.note = rev === 'revert:all'
              ? `FPS is clearly higher with your original values (${st.verdict.detail}) They stay restored. Test the changes one by one below to find which one it was.`
              : `FOUND IT: this TWECD change lowered FPS on your PC. It stays undone (your original value is active). TWECD will not re-apply it.`;
          } else if (def.kind === 'software') {
            const m = await this.revertReapply(rev, true);
            st.restored = false; st.note = `Not the cause on your PC. ${m}`;
          } else {
            st.note = `Not the cause on your PC. Your original value is still active; you can re-apply TWECD's change from the Windows Optimization or Fortnite page.`;
          }
        } else if (def.kind === 'software') {
          if (st.verdict.status === 'improved') st.applied = true;
          else { await this.revertSoftware(id); st.applied = false; }
        }
        this.log(`${rev ? 'Regression test' : 'Experiment'}: ${def.name}`, `${st.verdict.detail}${st.note ? ` ${st.note}` : ''}`);
      }
      this.saveState(st);
      return st;
    } catch (e) {
      // A failed measurement in phase B of a live revert test must not leave the user's setup half-changed.
      if (rev && phase === 'B' && def.kind === 'software') await this.revertReapply(rev, true).catch(() => undefined);
      throw e;
    } finally { this.busy = false; }
  }

  /** TWECD changes proven to lower FPS on this PC: never re-applied automatically. */
  harmful(): OptimizationId[] {
    const s = this.store.read(); const out: OptimizationId[] = [];
    for (const [id, st] of Object.entries(s.states)) {
      if (!st || !isRevertId(id as ExpId) || id === 'revert:all') continue;
      if (st.verdict?.status === 'improved' && st.restored) out.push(revertTarget(id as RevertExpId) as OptimizationId);
    }
    return out;
  }

  setKept(id: ExpId, kept: boolean): ExpState | null {
    const s = this.store.read(); const st = s.states[id];
    if (!st || st.verdict?.status !== 'improved') return null;
    st.kept = kept; s.states[id] = st; this.store.write(s);
    return st;
  }

  reset(id: ExpId): void { const s = this.store.read(); delete s.states[id]; this.store.write(s); if (!isRevertId(id) && !isAddId(id)) void this.revertSoftware(id); }

  /** On each Fortnite launch, re-apply only software experiments that were proven AND that the user chose to keep. */
  async applyKept(pid: number, ids: ExpId[]): Promise<void> {
    for (const id of ids) {
      const st = this.store.read().states[id];
      if (st?.kept && st.verdict?.status === 'improved' && EXPERIMENTS.find((e) => e.id === id)?.kind === 'software') {
        const r = await this.applySoftware(id, pid);
        this.log(`Kept experiment on launch: ${id}`, r.message);
      }
    }
  }
}

export type { Saved as ExperimentsSaved };
