import { useEffect, useState } from 'react';
import { CheckCircle2, FlaskConical, Loader2, MinusCircle, RotateCcw, SearchCheck, TrendingUp, XCircle } from 'lucide-react';
import type { ExpDef, ExpId, ExpProgress, ExpRun, ExpState } from '../../shared/types';
import { api, errMsg, fmt } from '../lib/api';
import { useApp } from '../lib/store';
import { Badge, Card, PageHeader } from '../components/ui';

const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);

/** A/B tests on this PC: 3 runs without the change, 3 with it; a verdict only when the difference beats run-to-run noise. */
export default function Experiments() {
  const { live, info } = useApp();
  const [defs, setDefs] = useState<ExpDef[]>([]);
  const [states, setStates] = useState<Record<string, ExpState>>({});
  const [running, setRunning] = useState<{ id: ExpId; phase: 'A' | 'B' } | null>(null);
  const [prog, setProg] = useState<ExpProgress | null>(null);
  const [msg, setMsg] = useState<Record<string, { ok: boolean; text: string }>>({});
  const load = () => api().expList().then((r) => { setDefs(r.defs); setStates(Object.fromEntries(r.states.map((s) => [s.id, s]))); });
  useEffect(() => { load(); return api().onExpProgress(setProg); }, []);
  const fnRunning = live?.fortnite.running ?? false;
  const fpsOk = !!live?.fps;

  const [queue, setQueue] = useState<{ i: number; n: number; name: string } | null>(null);
  const exec = async (d: ExpDef, phase: 'A' | 'B'): Promise<boolean> => {
    setRunning({ id: d.id, phase }); setProg(null); setMsg((m) => ({ ...m, [d.id]: undefined as never }));
    try { const st = await api().expRun({ id: d.id, phase }); setStates((s) => ({ ...s, [d.id]: st })); return true; }
    catch (e) { setMsg((m) => ({ ...m, [d.id]: { ok: false, text: errMsg(e) } })); return false; }
    finally { setRunning(null); setProg(null); }
  };
  const runPhase = async (d: ExpDef, phase: 'A' | 'B') => {
    const st = states[d.id];
    if (phase === 'B' && d.kind === 'guided') {
      const step = d.revert || d.add ? (st?.restored ? 'Your original value is active. Make sure you restarted as asked and are back in the same spot.' : d.applyStep) : d.applyStep;
      if (!confirm(`Before phase B:\n\n${step}\n\nClick OK to continue.`)) return;
    }
    await exec(d, phase);
    load();
  };
  const addDefs = defs.filter((d) => d.add);
  const revDefs = defs.filter((d) => d.revert);
  const labDefs = defs.filter((d) => !d.revert && !d.add);
  const liveRev = revDefs.filter((d) => d.kind === 'software' && d.id !== 'revert:all');
  const addTodo = addDefs.filter((d) => d.kind === 'software' && !states[d.id]?.verdict);
  const addGuided = addDefs.filter((d) => d.kind === 'guided');
  const runQueue = async (list: ExpDef[], text: string) => {
    if (!list.length || !confirm(`${text}\n\n${list.length} test${list.length > 1 ? 's' : ''}, about 2 minutes each (${list.length * 2} minutes total). Keep Fortnite open in the empty 1v1 map and stand still in the same spot the whole time.`)) return;
    for (let i = 0; i < list.length; i++) {
      setQueue({ i: i + 1, n: list.length, name: list[i].name });
      if (!(await exec(list[i], 'A')) || !(await exec(list[i], 'B'))) break;
    }
    setQueue(null); load();
  };
  const testAll = () => runQueue(liveRev, 'TWECD will test its own applied Windows changes one by one. Every change that does not cost FPS is put back automatically.');
  const findHelps = () => runQueue(addTodo, 'TWECD will add its safe Windows changes one at a time, measure each, and KEEP only the ones that measurably raise FPS or 1% lows on your PC. Everything else is removed again.');
  const helped = addDefs.filter((d) => states[d.id]?.verdict?.status === 'improved' && states[d.id]?.applied);
  const found = revDefs.filter((d) => d.id !== 'revert:all' && states[d.id]?.verdict?.status === 'improved' && states[d.id]?.restored);
  const keep = async (id: ExpId, k: boolean) => { const r = await api().expKeep({ id, keep: k }); setMsg((m) => ({ ...m, [id]: { ok: r.ok, text: r.message } })); load(); };
  const reset = async (id: ExpId) => { await api().expReset(id); load(); };

  const winners = labDefs.filter((d) => states[d.id]?.verdict?.status === 'improved');
  return (
    <div className="animate-fadeUp">
      <PageHeader title="EXPERIMENTS LAB" subtitle="The last few percent are different on every PC. Each experiment is measured on YOUR PC: 3 runs without the change, 3 runs with it, same spot. TWECD reports an improvement only when it is at least 3% AND clearly larger than the normal run-to-run variation. No promised numbers." />

      <div className="mb-6 grid grid-cols-[1fr_auto] items-center gap-4 rounded-2xl border border-purple/30 bg-purple/[0.06] p-4 text-sm text-[#d9c6f5]">
        <div><b className="text-white">How to test:</b> open Fortnite → an empty 1v1 / Creative map → stand still looking at the same spot (the most repeatable scene) → alt-tab and click "Phase A". Then phase B. Each phase takes about 1 minute (3 × 20 s); the game keeps running while TWECD measures.</div>
        <div className="flex flex-col items-end gap-1 text-xs">
          <Badge tone={fnRunning ? 'good' : 'muted'}>{fnRunning ? 'FORTNITE RUNNING' : 'FORTNITE NOT RUNNING'}</Badge>
          <Badge tone={fpsOk ? 'good' : 'warn'}>{fpsOk ? 'FPS CAPTURE OK' : info?.isAdmin ? 'WAITING FOR FPS' : 'FPS CAPTURE NEEDS ADMIN'}</Badge>
        </div>
      </div>

      {addDefs.length > 0 && (
        <Card className="mb-6" title={<span className="flex items-center gap-2"><TrendingUp size={15} className="text-neon" /> FIND WHAT HELPS ON YOUR PC</span>}>
          <p className="text-sm text-[#cfc3e3]">Starts from your PC as it is now and adds each safe TWECD Windows change <b className="text-white">one at a time</b>: A = without it, B = with it. It stays only if FPS or 1% lows are measurably better (at least 3%, beyond run-to-run noise). Ping and jitter are measured in the same runs and shown, never claimed.</p>
          <div className="mt-3 flex flex-wrap items-center gap-3">
            <button className="btn-primary" disabled={!!running || !fnRunning || addTodo.length === 0} onClick={findHelps}>{queue ? <Loader2 size={15} className="animate-spin" /> : null}FIND WHAT HELPS ({addTodo.length})</button>
            {queue && <span className="text-sm text-[#cfc3e3]">Testing {queue.i}/{queue.n}: <b className="text-white">{queue.name}</b>. Stay in the same spot.</span>}
            {!fnRunning && <span className="text-xs text-warn">Start Fortnite first (empty 1v1, stand still). Nothing is measured without the game running.</span>}
          </div>
          <div className="mt-3 grid grid-cols-3 gap-2 text-xs">
            {addDefs.map((d) => { const st = states[d.id]; const v = st?.verdict; return (
              <div key={d.id} className={`rounded-lg border px-3 py-2 ${v?.status === 'improved' && st?.applied ? 'border-neon/40 bg-neon/[0.05]' : 'border-line bg-panel2/60'}`}>
                <div className="font-semibold text-white">{d.name.replace(/^With: /, '')}</div>
                <div className="text-muted">{!v ? 'Not tested yet' : v.status === 'improved' && st?.applied ? `KEPT · ${v.detail}` : v.status === 'insufficient' ? 'Not enough data' : 'No gain: removed'}</div>
              </div>
            ); })}
          </div>
          {helped.length > 0 && <div className="mt-3 text-sm text-neon2"><CheckCircle2 size={14} className="mr-1 inline" />Kept on your PC: {helped.map((d) => d.name.replace(/^With: /, '')).join(', ')}</div>}
        </Card>
      )}

      <Card className="mb-6" title={<span className="flex items-center gap-2"><SearchCheck size={15} className="text-neon" /> REGRESSION FINDER: did one of TWECD's own changes cost you FPS?</span>}>
        <div className="space-y-2 text-sm text-[#cfc3e3]">
          <p>Closing TWECD does not undo the changes it made (power plan, Game Mode, HAGS, Fortnite settings…), so "same FPS with and without the app" does not rule them out. This tests each one on YOUR PC: <b className="text-white">A = with the change, B = your original value</b>. If B is clearly faster, the change stays undone and TWECD never re-applies it.</p>
          <p className="text-xs text-warn">Honest limit: TWECD cannot guarantee any FPS number (not 800, not 600). It can only find and remove what costs you FPS. On an i5-14600K the game engine itself is the main limit.</p>
        </div>
        {revDefs.length === 0 ? (
          <div className="mt-3 text-sm text-muted">No TWECD changes are applied on this PC right now, so TWECD is not the cause. Check the external changes below.</div>
        ) : (
          <div className="mt-3 flex flex-wrap items-center gap-3">
            <button className="btn-primary" disabled={!!running || !fnRunning || liveRev.length === 0} onClick={testAll}>{queue ? <Loader2 size={15} className="animate-spin" /> : null}TEST ALL, ONE BY ONE ({liveRev.length})</button>
            {queue && <span className="text-sm text-[#cfc3e3]">Testing {queue.i}/{queue.n}: <b className="text-white">{queue.name}</b>. Stay in the same spot.</span>}
            {!fnRunning && <span className="text-xs text-warn">Start Fortnite first (empty 1v1, stand still). Nothing is measured without the game running.</span>}
          </div>
        )}
        {found.length > 0 && <div className="mt-3 rounded-xl border border-bad/40 bg-bad/[0.05] p-3 text-sm"><XCircle size={14} className="mr-1 inline text-bad" /><b className="text-white">Found on your PC, now undone:</b> {found.map((d) => d.name.replace(/^Without: /, '')).join(', ')}</div>}
        <div className="mt-4 rounded-xl border border-line bg-panel2/60 p-3 text-xs text-[#cfc3e3]">
          <div className="label mb-1">External changes TWECD cannot undo (check these too)</div>
          <ul className="list-disc space-y-1 pl-4">
            <li>NVIDIA driver: <b className="text-white num">{info?.gpu.driver ?? 'unknown'}</b>. If FPS dropped after a driver update, install the previous driver (NVIDIA site → Drivers → older versions, clean install) and measure again with the Benchmark page.</li>
            <li>Fortnite updates change FPS by themselves (new season = new effects). Compare only runs from the same Fortnite version.</li>
            <li>Same scene matters: empty 1v1 standing still vs Reload/1v1v1 with players can differ 2–3×.</li>
          </ul>
        </div>
      </Card>

      {revDefs.length > 0 && <div className="mb-8 space-y-4">{revDefs.map((d, i) => renderDef(d, i))}</div>}
      {addDefs.some((d) => d.kind === 'software' && states[d.id]?.a.length) && <div className="mb-8 space-y-4">{addDefs.filter((d) => d.kind === 'software' && states[d.id]?.a.length).map((d, i) => renderDef(d, i))}</div>}
      {addGuided.length > 0 && (
        <>
          <div className="mb-2 font-display text-sm tracking-widest text-purple">CHANGES THAT NEED A RESTART (test them one by one)</div>
          <p className="mb-3 text-xs text-muted">HAGS only changes after a PC restart; the other two after restarting Fortnite. If your FPS dropped after restarting the PC, test HAGS first.</p>
          <div className="mb-8 space-y-4">{addGuided.map((d, i) => renderDef(d, i))}</div>
        </>
      )}
      <div className="mb-3 mt-2 font-display text-sm tracking-widest text-purple">EXPERIMENTS: extra changes to try</div>

      {winners.length > 0 && (
        <Card className="mb-6" title={`Proven on your PC · ${winners.length}`}>
          <div className="space-y-1 text-sm">{winners.map((d) => <div key={d.id}><CheckCircle2 size={14} className="mr-1 inline text-neon" /><b className="text-white">{d.name}</b> <span className="text-muted">{states[d.id]?.verdict?.detail}</span></div>)}</div>
        </Card>
      )}

      <div className="space-y-4">{labDefs.map((d, i) => renderDef(d, i))}</div>
    </div>
  );

  function renderDef(d: ExpDef, i: number) {
          const st = states[d.id];
          const busy = running?.id === d.id;
          const v = st?.verdict ?? null;
          return (
            <Card key={d.id} title={<span className="flex items-center gap-2"><FlaskConical size={14} className="text-purple" /> {i + 1}. {d.name}</span>}
              right={<div className="flex flex-wrap gap-2">
                <Badge tone={d.kind === 'software' ? 'info' : 'muted'}>{d.add ? 'AUTOMATIC' : d.revert ? (d.kind === 'software' ? 'AUTOMATIC' : 'NEEDS A RESTART') : d.kind === 'software' ? 'TWECD APPLIES IT' : 'YOU FLIP IT'}</Badge>
                <Badge tone={d.risk === 'none' ? 'good' : d.risk === 'low' ? 'info' : 'warn'}>RISK: {d.risk.toUpperCase()}</Badge>
                {d.restart && <Badge tone="info">RESTART</Badge>}
              </div>}>
              <p className="text-sm text-[#cfc3e3]">{d.what}</p>
              <div className="mt-2 grid grid-cols-2 gap-4 text-xs text-muted">
                <div><span className="label">Phase B change</span><div className="text-[#cfc3e3]">{d.applyStep}</div></div>
                <div><span className="label">Undo</span><div className="text-[#cfc3e3]">{d.revertStep}</div></div>
              </div>

              <div className="mt-4 grid grid-cols-[1fr_1fr_auto] items-stretch gap-3">
                <PhaseBox label={d.add ? 'A · your PC now' : d.revert ? "A · with TWECD's change" : 'A · without the change'} runs={st?.a ?? []} />
                <PhaseBox label={d.revert ? 'B · your original value' : 'B · with the change'} runs={st?.b ?? []} />
                <div className="flex w-[190px] flex-col gap-2">
                  <button className="btn-ghost" disabled={!!running || !fnRunning} onClick={() => runPhase(d, 'A')}>{busy && running?.phase === 'A' ? <Loader2 size={15} className="animate-spin" /> : null}Phase A (3 runs)</button>
                  <button className="btn-primary" disabled={!!running || !fnRunning || !(st?.a?.length)} onClick={() => runPhase(d, 'B')}>{busy && running?.phase === 'B' ? <Loader2 size={15} className="animate-spin" /> : null}Phase B (3 runs)</button>
                  {!!(st?.a.length || st?.b.length) && <button className="text-xs text-muted hover:text-white" onClick={() => reset(d.id)}><RotateCcw size={11} className="mr-1 inline" />Reset</button>}
                </div>
              </div>
              {busy && prog && <div className="mt-3"><div className="mb-1 flex justify-between text-xs text-muted"><span>{prog.countdown ? <b className="text-warn">Go back to Fortnite NOW (same spot): measuring starts in {prog.countdown} s. A beep marks each run.</b> : <>Phase {prog.phase}: run {prog.run}/{prog.runs}. Keep standing in the same spot.</>}</span><span className="num">{prog.elapsedSec}/{prog.durationSec}s</span></div><div className="h-2 overflow-hidden rounded-full bg-white/5"><div className="h-full bg-gradient-to-r from-purple to-neon transition-all" style={{ width: `${(((prog.run - 1) * prog.durationSec + prog.elapsedSec) / (prog.runs * prog.durationSec)) * 100}%` }} /></div></div>}
              {!fnRunning && !st?.a.length && <div className="mt-2 text-xs text-warn">Start Fortnite first. Nothing is measured without the game running.</div>}

              {v && (
                <div className={`mt-4 flex flex-wrap items-center gap-3 rounded-xl border p-3 text-sm ${v.status === 'improved' ? 'border-neon/40 bg-neon/[0.05]' : v.status === 'worse' ? 'border-bad/40 bg-bad/[0.05]' : 'border-line bg-panel2/60'}`}>
                  {v.status === 'improved' ? <CheckCircle2 className="text-neon" /> : v.status === 'worse' ? <XCircle className="text-bad" /> : <MinusCircle className="text-muted" />}
                  <div className="flex-1"><b className={v.status === 'improved' ? 'text-neon' : v.status === 'worse' ? 'text-bad' : 'text-white'}>{d.add ? (v.status === 'improved' ? 'HELPS: KEPT' : v.status === 'insufficient' ? 'NOT ENOUGH DATA' : 'NO GAIN: REMOVED') : d.revert && v.status === 'improved' ? 'FASTER WITHOUT IT' : d.revert && v.status !== 'insufficient' ? 'NOT THE CAUSE' : v.status === 'improved' ? 'IMPROVED' : v.status === 'worse' ? 'WORSE' : v.status === 'same' ? 'NO MEASURABLE DIFFERENCE' : 'NOT ENOUGH DATA'}</b> <span className="text-[#cfc3e3]">{v.detail}</span>
                    <div className="text-xs text-muted">{d.revert || d.add ? (st?.note ?? '') : d.kind === 'software' ? (v.status === 'improved' ? 'Applied to the running Fortnite. Tick "keep" to re-apply it on every launch.' : 'Reverted automatically.') : v.status === 'improved' ? 'Keep the change if the trade-off is worth it to you.' : `Undo it: ${d.revertStep}`}</div>
                  </div>
                  {v.status === 'improved' && d.kind === 'software' && !d.revert && !d.add && (
                    <label className="flex cursor-pointer items-center gap-2 text-sm"><input type="checkbox" className="accent-[#39FF14]" checked={!!st?.kept} onChange={(e) => keep(d.id, e.target.checked)} />Keep (apply every launch)</label>
                  )}
                </div>
              )}
              {st?.note && !v && <div className="mt-3 rounded-xl border border-purple/40 bg-purple/[0.06] p-3 text-sm text-[#d9c6f5]">{st.note}</div>}
              {msg[d.id] && <div className={`mt-2 text-sm ${msg[d.id].ok ? 'text-neon2' : 'text-bad'}`}>{msg[d.id].text}</div>}
            </Card>
          );
  }
}

function PhaseBox({ label, runs }: { label: string; runs: ExpRun[] }) {
  return (
    <div className="rounded-xl border border-line bg-panel2/60 p-3">
      <div className="label">{label}</div>
      {runs.length === 0 ? <div className="mt-2 text-sm text-[#6b5d85]">Not measured yet</div> : (
        <>
          <div className="num mt-1 text-2xl font-bold text-white">{fmt(mean(runs.map((r) => r.avgFps)))} <span className="text-sm font-normal text-muted">avg FPS</span></div>
          <div className="num text-xs text-[#cfc3e3]">1% low {fmt(mean(runs.map((r) => r.low1)))} · runs: {runs.map((r) => Math.round(r.avgFps)).join(' / ')}</div>
          {runs.some((r) => r.pingMs != null) && <div className="num text-xs text-muted">ping {fmt(mean(runs.filter((r) => r.pingMs != null).map((r) => r.pingMs!)))} ms · jitter {fmt(mean(runs.filter((r) => r.jitterMs != null).map((r) => r.jitterMs!)), 1)} ms</div>}
        </>
      )}
    </div>
  );
}
