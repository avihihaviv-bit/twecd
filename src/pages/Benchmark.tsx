import { useEffect, useMemo, useState } from 'react';
import { Loader2, Timer, Trash2 } from 'lucide-react';
import type { BenchScenario, BenchmarkProgress, BenchmarkResult } from '../../shared/types';
import { pickWinner, SCENARIOS } from '../lib/bench';
import { api, errMsg, fmt } from '../lib/api';
import { useApp } from '../lib/store';
import { Badge, Card, Empty, PageHeader } from '../components/ui';
import { LoadProfiles } from '../components/Report';
import { GoalsCard } from '../components/PerfAudit';
import { conditionsDiff } from '../../shared/perf';

type Row = { k: string; get: (r: BenchmarkResult) => number | null; d: number; unit: string; higherBetter: boolean };
const ROWS: Row[] = [
  { k: 'Average FPS', get: (r) => r.avgFps, d: 0, unit: '', higherBetter: true },
  { k: '1% Low FPS', get: (r) => r.low1, d: 0, unit: '', higherBetter: true },
  { k: '0.1% Low FPS', get: (r) => r.low01 ?? null, d: 0, unit: '', higherBetter: true },
  { k: 'Best second (max)', get: (r) => r.maxFps ?? null, d: 0, unit: '', higherBetter: true },
  { k: 'Worst second (min)', get: (r) => r.minFps ?? null, d: 0, unit: '', higherBetter: true },
  { k: 'Frame-time std dev', get: (r) => r.frameTimeStdMs, d: 2, unit: ' ms', higherBetter: false },
  { k: 'Stability score', get: (r) => r.stabilityScore, d: 0, unit: '', higherBetter: true },
  { k: 'Render latency (local)', get: (r) => r.displayLatencyMs ?? null, d: 1, unit: ' ms', higherBetter: false },
  { k: 'CPU utilization', get: (r) => r.avgCpu, d: 0, unit: '%', higherBetter: false },
  { k: 'CPU temperature', get: (r) => r.cpuTempAvg ?? null, d: 0, unit: ' °C', higherBetter: false },
  { k: 'GPU temperature', get: (r) => r.gpuTempAvg ?? null, d: 0, unit: ' °C', higherBetter: false },
  { k: 'CPU clock', get: (r) => r.cpuClockAvg ?? null, d: 0, unit: ' MHz', higherBetter: true },
  { k: 'GPU clock', get: (r) => r.gpuClockAvg ?? null, d: 0, unit: ' MHz', higherBetter: true },
  { k: 'GPU utilization', get: (r) => r.avgGpu, d: 0, unit: '%', higherBetter: true },
  { k: 'RAM used', get: (r) => r.avgRamMB / 1024, d: 2, unit: ' GB', higherBetter: false },
  { k: 'VRAM used', get: (r) => (r.avgVramMB === null ? null : r.avgVramMB / 1024), d: 2, unit: ' GB', higherBetter: false },
  { k: 'Ping', get: (r) => r.pingAvg, d: 1, unit: ' ms', higherBetter: false },
  { k: 'Jitter', get: (r) => r.jitter ?? null, d: 1, unit: ' ms', higherBetter: false },
  { k: 'Packet loss', get: (r) => r.packetLossPct, d: 0, unit: '%', higherBetter: false },
];
const PROFILE_NAMES: Record<string, string> = { ultra: 'Ultra FPS', 'high-fps': 'High FPS', competitive: 'Competitive', stability: 'Frame Time Stability', dx12: 'DirectX 12' };
const scen = (r: BenchmarkResult) => SCENARIOS.find((s) => s.id === r.scenario)?.name ?? 'Other';
const name = (r: BenchmarkResult) => `${scen(r)} · ${r.label}${r.profile ? ` · ${PROFILE_NAMES[r.profile] ?? r.profile}` : ''} · ${new Date(r.ts).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}`;

export default function Benchmark({ embedded }: { embedded?: boolean }) {
  const { live, setBenchDoneAt } = useApp();
  const [list, setList] = useState<BenchmarkResult[]>([]);
  const [dur, setDur] = useState(60);
  const [scenario, setScenario] = useState<BenchScenario>('creative-freebuild');
  const [prog, setProg] = useState<BenchmarkProgress | null>(null);
  const [running, setRunning] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [aId, setA] = useState<string>(''); const [bId, setB] = useState<string>('');
  useEffect(() => { api().benchList().then(setList); return api().onBenchProgress(setProg); }, []);

  const run = async (label: string) => {
    setRunning(label); setErr(null); setProg({ elapsedSec: 0, durationSec: dur });
    try { const r = await api().benchRun({ label, durationSec: dur, pingHost: '1.1.1.1', scenario, startDelaySec: 10 }); if (r.avgFps !== null) setBenchDoneAt(Date.now()); else setErr(r.notes[0] ?? 'No FPS was measured. Fortnite must be running and on screen during the recording (go back to the game when the countdown starts).'); const l = await api().benchList(); setList(l); setA(l[1]?.id ?? ''); setB(l[0]?.id ?? ''); }
    catch (e) { setErr(errMsg(e)); } finally { setRunning(null); setProg(null); }
  };
  const A = useMemo(() => list.find((r) => r.id === aId) ?? list.find((r) => r.label === 'Before') ?? list[1], [list, aId]);
  const B = useMemo(() => list.find((r) => r.id === bId) ?? list[0], [list, bId]);

  return (
    <div className={embedded ? '' : 'animate-fadeUp'}>
      {embedded ? <h2 className="mb-4 font-display text-xl font-bold tracking-[0.08em] text-white">BENCHMARK & PROFILE COMPARISON</h2>
        : <PageHeader title="BENCHMARK" subtitle="Records real measurements for a fixed time." />}
      <p className="-mt-2 mb-5 max-w-4xl text-sm text-muted">For a fair comparison use the same Fortnite map and route (a Creative map is ideal), the same time of day, and Fortnite already loaded. TWECD shows the raw difference and never adjusts it. Each run records which Fortnite profile was active.</p>
      {!embedded && <GoalsCard />}
      <div className="grid grid-cols-[380px_1fr] gap-6">
        <Card title="Run">
          <ol className="mb-4 space-y-1 text-sm text-[#cfc3e3]">
            <li>1. Load the same scene in Fortnite.</li>
            <li>2. Run <b className="text-white">BEFORE</b> (or benchmark the current profile).</li>
            <li>3. Apply optimizations or switch profile in Fortnite Mode.</li>
            <li>4. Same scene again, run <b className="text-white">AFTER</b>.</li>
          </ol>
          <div className="mb-3"><div className="label mb-1.5">Scenario</div><div className="flex flex-wrap gap-1.5">{SCENARIOS.map((s) => <button key={s.id} onClick={() => setScenario(s.id)} className={`chip border ${scenario === s.id ? 'border-purple bg-purple/20 text-lilac' : 'border-line text-muted'}`} title={s.how}>{s.name}</button>)}</div><div className="mt-1.5 text-xs text-muted">{SCENARIOS.find((s) => s.id === scenario)?.how}</div></div>
          <div className="mb-4 flex items-center gap-2 text-sm"><span className="label">Duration</span>
            {[30, 60, 120].map((d) => <button key={d} onClick={() => setDur(d)} className={`chip border ${dur === d ? 'border-neon/50 text-neon' : 'border-line text-muted'}`}>{d}s</button>)}
          </div>
          {!live?.fortnite.running && <div className="mb-3 rounded-lg border border-warn/30 bg-warn/10 p-2 text-xs text-warn">Fortnite is not running: FPS will be Unavailable. CPU/GPU/RAM/Ping are still recorded.</div>}
          <div className="grid grid-cols-2 gap-3">
            <button className="btn-ghost py-3" disabled={!!running} onClick={() => run('Before')}>{running === 'Before' ? <Loader2 size={16} className="animate-spin" /> : <Timer size={16} />} BEFORE</button>
            <button className="btn-primary py-3" disabled={!!running} onClick={() => run('After')}>{running === 'After' ? <Loader2 size={16} className="animate-spin" /> : <Timer size={16} />} AFTER</button>
            <button className="btn-ghost col-span-2" disabled={!!running} onClick={() => run('Profile test')}>{running === 'Profile test' ? <Loader2 size={16} className="animate-spin" /> : <Timer size={16} />} BENCHMARK CURRENT PROFILE</button>
          </div>
          {prog && <div className="mt-4"><div className="mb-1 flex justify-between text-xs text-muted"><span>{prog.countdown ? <b className="text-warn">Go back to Fortnite NOW: recording starts in {prog.countdown} s (beep = start and end)</b> : 'Recording... stay in the game until the second beep'}</span><span className="num">{prog.elapsedSec}/{prog.durationSec}s</span></div><div className="h-2 overflow-hidden rounded-full bg-white/5"><div className="h-full bg-neon transition-all" style={{ width: `${(prog.elapsedSec / prog.durationSec) * 100}%` }} /></div></div>}
          {err && <div className="mt-3 text-sm text-bad">{err}</div>}
        </Card>

        <Card title="Comparison" right={list.length > 1 && (
          <div className="flex items-center gap-2 text-xs">
            <select id="bench-a" value={A?.id ?? ''} onChange={(e) => setA(e.target.value)} className="max-w-[260px] rounded-lg border border-line bg-black/40 px-2 py-1 text-white">{list.map((r) => <option key={r.id} value={r.id}>{name(r)}</option>)}</select>
            <span className="text-muted">vs</span>
            <select id="bench-b" value={B?.id ?? ''} onChange={(e) => setB(e.target.value)} className="max-w-[260px] rounded-lg border border-line bg-black/40 px-2 py-1 text-white">{list.map((r) => <option key={r.id} value={r.id}>{name(r)}</option>)}</select>
          </div>)}>
          {!A || !B || A.id === B.id ? <Empty>{list.length < 2 ? 'Run two benchmarks to compare them.' : 'Pick two different runs.'}</Empty> : (
            <>
              <table className="w-full text-sm">
                <thead><tr className="label text-left"><th className="pb-2">Metric</th><th>{A.label}{A.profile ? ` (${PROFILE_NAMES[A.profile] ?? A.profile})` : ''}</th><th>{B.label}{B.profile ? ` (${PROFILE_NAMES[B.profile] ?? B.profile})` : ''}</th><th>Change</th></tr></thead>
                <tbody>{ROWS.map((row) => {
                  const a = row.get(A); const b = row.get(B);
                  const delta = a !== null && b !== null ? b - a : null;
                  const pct = delta !== null && a ? (delta / a) * 100 : null;
                  const better = delta === null || Math.abs(delta) < 1e-9 ? null : (delta > 0) === row.higherBetter;
                  return (
                    <tr key={row.k} className="border-t border-line/60">
                      <td className="py-2 font-semibold text-white">{row.k}</td>
                      <td className={`num ${a === null ? 'text-xs text-[#6b5d85]' : ''}`}>{fmt(a, row.d, row.unit)}</td>
                      <td className={`num ${b === null ? 'text-xs text-[#6b5d85]' : ''}`}>{fmt(b, row.d, row.unit)}</td>
                      <td className={`num ${better === null ? 'text-muted' : better ? 'text-neon' : 'text-bad'}`}>{delta === null ? '-' : `${delta > 0 ? '+' : ''}${delta.toFixed(row.d)}${row.unit}${pct !== null && Number.isFinite(pct) ? ` (${pct > 0 ? '+' : ''}${pct.toFixed(0)}%)` : ''}`}</td>
                    </tr>
                  );
                })}</tbody>
              </table>
              {A.fortniteRunning !== B.fortniteRunning && <div className="mt-3 text-xs text-warn">These two runs were not made under comparable conditions (Fortnite running in only one of them).</div>}
              <Fairness a={A} b={B} />
            </>
          )}
        </Card>
      </div>

      <Card className="mt-6" title="Is TWECD slowing my game down? (2-run check)">
        <div className="text-sm text-[#cfc3e3]">Same scene, same duration: run <b className="text-white">BEFORE</b> with TWECD on screen, then alt-tab back into Fortnite and run <b className="text-white">AFTER</b>, or minimize TWECD for that run (the benchmark keeps recording). Compare the two above. From v1.9.1 TWECD switches to a light mode automatically while you are in the game: no WMI queries, no HWiNFO polling, ping every 5 s, no screen updates.</div>
      </Card>

      <Winner list={list} />

      {B && B.loads?.length > 0 && <Card className="mt-6" title={`Scene-load breakdown · ${name(B)}`}><LoadProfiles loads={B.loads} /></Card>}

      <Card className="mt-6" title="History" right={list.length > 0 && <button className="btn-ghost !py-1 text-xs" onClick={async () => { if (confirm('Delete all benchmark results?')) { await api().benchClear(); setList([]); } }}><Trash2 size={13} /> Clear</button>}>
        {list.length === 0 ? <Empty>Results are stored locally on this PC.</Empty> : (
          <div className="space-y-2">{list.map((r) => (
            <div key={r.id} className="flex flex-wrap items-center gap-4 rounded-lg border border-line bg-panel2/60 px-3 py-2 text-sm">
              <Badge tone={/after/i.test(r.label) ? 'good' : 'muted'}>{r.label.toUpperCase()}</Badge>
              {r.profile && <Badge tone="info">{PROFILE_NAMES[r.profile] ?? r.profile}</Badge>}
              <span className="text-muted">{new Date(r.ts).toLocaleString()}</span><span>{r.durationSec}s</span>
              <span className="num">FPS {fmt(r.avgFps)}</span><span className="num">1% {fmt(r.low1)}</span><span className="num">Max {fmt(r.maxFps ?? null)}</span><span className="num">Ping {fmt(r.pingAvg, 1, ' ms')}</span>
              {r.notes.map((n) => <span key={n} className="text-xs text-warn">{n}</span>)}
            </div>
          ))}</div>
        )}
      </Card>
    </div>
  );
}

function Winner({ list }: { list: BenchmarkResult[] }) {
  const rows = SCENARIOS.map((sc) => ({ sc, w: pickWinner(list.filter((r) => (r.scenario ?? 'other') === sc.id)) })).filter((x) => x.w.candidates.length > 0);
  return (
    <Card className="mt-6" title="Which profile wins? (measured, per scenario)">
      {rows.length === 0 ? <Empty>Benchmark the same scenario with two different Fortnite profiles (for example Performance "High FPS" vs "DirectX 12"). TWECD picks the winner from your measurements only: highest 1% low first, then average FPS.</Empty> : (
        <div className="space-y-3">{rows.map(({ sc, w }) => (
          <div key={sc.id} className="rounded-xl border border-line bg-panel2/60 p-3 text-sm">
            <div className="flex flex-wrap items-center gap-2"><b className="text-white">{sc.name}</b>{w.winner ? <Badge tone="good">WINNER: {PROFILE_NAMES[w.winner.profile ?? ''] ?? w.winner.profile ?? 'custom'}</Badge> : <Badge tone="muted">NEEDS 2+ PROFILES</Badge>}<span className="text-muted">{w.reason}</span></div>
            <div className="mt-2 flex flex-wrap gap-3">{w.candidates.map((c) => <span key={c.id} className="num rounded-lg border border-line px-2 py-1 text-xs text-[#cfc3e3]">{PROFILE_NAMES[c.profile ?? ''] ?? c.profile ?? 'custom'}: avg {fmt(c.avgFps)} · 1% {fmt(c.low1)}</span>)}</div>
          </div>
        ))}</div>
      )}
    </Card>
  );
}

/** Warns when A and B differ in something other than the change being tested. */
function Fairness({ a, b }: { a: BenchmarkResult; b: BenchmarkResult }) {
  const d = conditionsDiff(a, b);
  if (!a.conditions || !b.conditions) return <div className="mt-3 text-xs text-muted">Test conditions (driver, Fortnite version, power plan, profile) are recorded from v1.12.0 on; older runs cannot be checked for fairness.</div>;
  if (d.fair && d.changes.length === 0) return <div className="mt-3 text-xs text-neon2">Fair comparison: same scenario, NVIDIA driver, Fortnite version, power plan and Fortnite settings.</div>;
  return (
    <div className={`mt-3 rounded-xl border p-3 text-xs ${d.fair ? 'border-purple/40 bg-purple/[0.05] text-[#d9c6f5]' : 'border-bad/40 bg-bad/[0.05] text-[#f3c2c2]'}`}>
      <b className={d.fair ? 'text-white' : 'text-bad'}>{d.fair ? (d.changes.length === 1 ? 'One variable changed (good):' : `${d.changes.length} variables changed: the difference cannot be credited to one of them.`) : 'NOT A FAIR COMPARISON:'}</b>
      {d.scenarioDiffers && <div>Different scenarios: compare runs of the same map and route only.</div>}
      {d.changes.map((c) => <div key={c.field}>{c.field}: <span className="num">{c.a}</span> → <span className="num">{c.b}</span>{c.external ? ' (not a TWECD change: a driver or game update changes FPS by itself)' : ''}</div>)}
    </div>
  );
}
