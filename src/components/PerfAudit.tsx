import { useEffect, useState } from 'react';
import { CheckCircle2, CircleAlert, Loader2, Target, XCircle } from 'lucide-react';
import type { BenchmarkResult, FpsGoal, LaunchArgsReport, StabilityReport } from '../../shared/types';
import { DEFAULT_GOALS, evaluateGoal, STABLE_LOW_RATIO, STABLE_SCORE } from '../../shared/perf';
import { api, errMsg } from '../lib/api';
import { useApp } from '../lib/store';
import { Badge, Card } from './ui';

/** FPS goals vs the latest REAL benchmark of each scenario. Never an estimate. */
export function GoalsCard({ onBenchmark }: { onBenchmark?: () => void }) {
  const { benchDoneAt } = useApp();
  const [goals, setGoals] = useState<FpsGoal[]>(DEFAULT_GOALS);
  const [runs, setRuns] = useState<BenchmarkResult[]>([]);
  const [edit, setEdit] = useState(false);
  useEffect(() => { api().settingsGet().then((s) => setGoals(s.goals?.length ? s.goals : DEFAULT_GOALS)).catch(() => undefined); }, []);
  useEffect(() => { api().benchList().then(setRuns).catch(() => undefined); }, [benchDoneAt]);
  const save = (g: FpsGoal[]) => { setGoals(g); void api().settingsSet({ goals: g }); };
  const evals = goals.map((g) => evaluateGoal(g, runs));
  const tone = (s: string) => (s === 'met' ? 'good' : s === 'close' ? 'info' : s === 'not-met' ? 'warn' : 'muted') as 'good' | 'info' | 'warn' | 'muted';
  return (
    <Card className="mb-6" title={<span className="flex items-center gap-2"><Target size={15} className="text-neon" /> YOUR FPS GOALS vs REAL MEASUREMENTS</span>}
      right={<button className="text-xs text-muted hover:text-white" onClick={() => setEdit(!edit)}>{edit ? 'Done' : 'Edit targets'}</button>}>
      <div className="grid grid-cols-3 gap-3">
        {evals.map((e, i) => (
          <div key={e.goal.id} className={`rounded-xl border p-3 ${e.status === 'met' ? 'border-neon/40 bg-neon/[0.04]' : 'border-line bg-panel2/60'}`}>
            <div className="flex items-start justify-between gap-2">
              <div className="text-sm font-semibold text-white">{e.goal.label}</div>
              <Badge tone={tone(e.status)}>{e.status === 'met' ? 'MET' : e.status === 'close' ? 'CLOSE' : e.status === 'not-met' ? 'NOT YET' : 'NOT MEASURED'}</Badge>
            </div>
            {edit && <label className="mt-2 flex items-center gap-2 text-xs text-muted">Target <input type="number" min={30} max={2000} value={e.goal.target} onChange={(ev) => { const v = Math.max(30, Math.min(2000, Math.round(Number(ev.target.value) || 0))); save(goals.map((g, j) => (j === i ? { ...g, target: v, label: g.label.replace(/\d{2,4}\+?/, `${v}${g.kind === 'peak' ? '+' : ''}`) } : g))); }} className="w-20 rounded border border-line bg-black/40 px-2 py-0.5 text-white" /></label>}
            {e.measured !== null ? (
              <>
                <div className="mt-2 flex items-baseline gap-2"><span className="num text-3xl font-bold text-white">{Math.round(e.measured)}</span><span className="text-sm text-muted">/ {e.goal.target} {e.goal.kind === 'peak' ? 'peak' : 'avg'} FPS</span></div>
                <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-white/5"><div className={`h-full ${e.status === 'met' ? 'bg-neon' : 'bg-purple'}`} style={{ width: `${Math.min(100, e.pct ?? 0)}%` }} /></div>
                <div className="mt-2 text-xs text-[#cfc3e3]">{e.detail}</div>
                <div className="mt-1 text-xs text-muted"><b className="text-white">Limit: </b>{e.limiter}</div>
              </>
            ) : <div className="mt-2 text-xs text-muted">{e.detail}</div>}
          </div>
        ))}
      </div>
      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs text-muted">
        <span>Targets, not promises. "Stable" = 1% low at least {Math.round(STABLE_LOW_RATIO * 100)}% of the target and stability score at least {STABLE_SCORE}. 1v1 alone uses the "1v1" benchmark scenario; 1v1v1 / Reload uses "Reload"; Battle Royale uses "Battle Royale".</span>
        {onBenchmark && <button className="btn-ghost !py-1.5 text-xs" onClick={onBenchmark}>Run a benchmark</button>}
      </div>
    </Card>
  );
}

/** Real evidence of hardware/RAM instability from the Windows event log (read-only). */
export function StabilityCard() {
  const [r, setR] = useState<StabilityReport | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const load = async () => { setBusy(true); setErr(''); try { setR(await api().stability()); } catch (e) { setErr(errMsg(e)); } finally { setBusy(false); } };
  useEffect(() => { void load(); }, []);
  const d = (t: number | null) => (t ? new Date(t).toLocaleDateString() : '-');
  return (
    <Card className="mb-6" title="System & RAM stability (Windows event log, last 30 days)"
      right={<div className="flex items-center gap-2">{r && <Badge tone={r.verdict === 'ok' ? 'good' : r.verdict === 'warn' ? 'warn' : r.verdict === 'bad' ? 'bad' : 'muted'}>{r.verdict === 'ok' ? 'STABLE' : r.verdict === 'warn' ? 'CHECK' : r.verdict === 'bad' ? 'HARDWARE ERRORS' : 'UNAVAILABLE'}</Badge>}<button className="text-xs text-muted hover:text-white" disabled={busy} onClick={load}>{busy ? <Loader2 size={12} className="inline animate-spin" /> : 'Re-check'}</button></div>}>
      {!r ? <div className="text-sm text-muted">{busy ? 'Reading the event log…' : err}</div> : (
        <>
          {r.available && (
            <div className="mb-3 grid grid-cols-3 gap-3">
              {[['Hardware errors (WHEA)', r.whea], ['Fortnite crashes', r.fortniteCrashes], ['Unexpected shutdowns', r.unexpectedShutdowns]].map(([k, v]) => (
                <div key={k as string} className="rounded-xl border border-line bg-panel2/60 p-3"><div className="label">{k as string}</div><div className="num mt-1 text-2xl font-bold text-white">{(v as { count: number }).count}</div><div className="text-xs text-muted">last: {d((v as { last: number | null }).last)}</div></div>
              ))}
            </div>
          )}
          <div className="flex items-start gap-2 text-sm text-[#cfc3e3]">{r.verdict === 'ok' ? <CheckCircle2 size={16} className="mt-0.5 shrink-0 text-neon" /> : r.verdict === 'bad' ? <XCircle size={16} className="mt-0.5 shrink-0 text-bad" /> : <CircleAlert size={16} className="mt-0.5 shrink-0 text-warn" />}{r.message}</div>
        </>
      )}
    </Card>
  );
}

/** Fortnite launch arguments from the Epic Games Launcher (read-only). */
export function LaunchArgsCard() {
  const [r, setR] = useState<LaunchArgsReport | null>(null);
  useEffect(() => { api().launchArgs().then(setR).catch(() => undefined); }, []);
  if (!r) return null;
  const bad = r.args.filter((a) => a.status === 'harmful' || a.status === 'obsolete');
  return (
    <Card className="mb-6" title="Fortnite launch arguments (Epic Games Launcher)" right={<Badge tone={!r.found ? 'muted' : bad.length ? 'warn' : 'good'}>{!r.found ? 'NOT CHECKED' : bad.length ? `${bad.length} TO REMOVE` : 'CLEAN'}</Badge>}>
      <div className="text-sm text-[#cfc3e3]">{r.message}</div>
      {r.args.length > 0 && (
        <div className="mt-3 space-y-1.5">{r.args.map((a, i) => (
          <div key={i} className="flex items-start gap-3 rounded-lg border border-line bg-panel2/60 px-3 py-2 text-sm">
            <code className="num shrink-0 text-white">{a.arg}</code>
            <Badge tone={a.status === 'harmful' ? 'bad' : a.status === 'obsolete' ? 'warn' : a.status === 'ok' ? 'good' : 'muted'}>{a.status.toUpperCase()}</Badge>
            <span className="text-xs text-muted">{a.why}</span>
          </div>
        ))}</div>
      )}
      <div className="mt-2 text-xs text-muted">TWECD only reads this; it never edits Epic Games Launcher settings. After removing an argument, restart Fortnite and benchmark the same scene to see the measured effect.</div>
    </Card>
  );
}
