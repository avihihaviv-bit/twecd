import { useState } from 'react';
import { CheckCircle2, History, Loader2, XCircle } from 'lucide-react';
import type { BaselineResult } from '../../shared/types';
import { api, errMsg } from '../lib/api';
import { useApp } from '../lib/store';

/** One click back to the PC as it was before TWECD, and it stays that way (nothing automatic re-applies). */
export function BaselineCard({ onBenchmark, onLab }: { onBenchmark: () => void; onLab?: () => void }) {
  const { live } = useApp();
  const fn = live?.fortnite.running ?? false;
  const [busy, setBusy] = useState(false);
  const [res, setRes] = useState<BaselineResult | null>(null);
  const [err, setErr] = useState('');
  const go = async () => {
    if (!confirm('BACK TO MY ORIGINAL PC\n\nTWECD will:\n• turn off Auto Mode, Auto FPS lock, Auto-Boost, Record every match and kept experiments (so nothing comes back by itself)\n• restore every Windows setting it changed to your original value\n• restore your original Fortnite settings file\n\nYour own Fortnite keybinds/sensitivity in that file come back as they were before TWECD. Continue?')) return;
    setBusy(true); setErr(''); setRes(null);
    try { setRes(await api().baseline()); window.dispatchEvent(new Event('twecd:settings')); } catch (e) { setErr(errMsg(e)); } finally { setBusy(false); }
  };
  return (
    <section className="card mb-6 border-purple/40 p-5">
      <div className="flex flex-wrap items-center gap-4">
        <History size={28} className="text-purple" />
        <div className="min-w-[280px] flex-1">
          <div className="font-display text-lg font-bold tracking-wider text-white">FPS LOWER THAN BEFORE TWECD?</div>
          <div className="text-sm text-[#cfc3e3]">Put your PC back exactly as it was before TWECD (when you measured 600-700 in empty 1v1), and keep it that way. Then add back only what a measurement proves helps.</div>
        </div>
        <button className="btn-primary" disabled={busy || fn} onClick={go}>{busy ? <Loader2 size={16} className="animate-spin" /> : null}BACK TO MY ORIGINAL PC</button>
      </div>
      {fn && <div className="mt-2 text-xs text-warn">Close Fortnite first (its settings file can only be restored while the game is closed).</div>}
      {err && <div className="mt-3 text-sm text-bad">{err}</div>}
      {res && (
        <div className="mt-4 space-y-1 text-sm">
          {res.settingsOff.map((s) => <div key={s}><CheckCircle2 size={14} className="mr-1 inline text-neon" />Turned off: {s}</div>)}
          {res.results.map((r) => <div key={r.id + r.title}>{r.status === 'success' ? <CheckCircle2 size={14} className="mr-1 inline text-neon" /> : <XCircle size={14} className="mr-1 inline text-bad" />}<b className="text-white">{r.title}</b> <span className="text-muted">{r.message}</span></div>)}
          {!res.results.length && !res.settingsOff.length && <div className="text-muted">Nothing to undo: TWECD has no changes active on this PC.</div>}
          <div className="mt-3 rounded-xl border border-neon/30 bg-neon/[0.05] p-3 text-[#d9f5d0]">
            <b className="text-white">Next, in this order:</b>
            <ol className="mt-1 list-decimal space-y-0.5 pl-5">
              <li><b className="text-white">Restart the PC</b> (HAGS and visual effects only go back after a restart).</li>
              <li>Fortnite → empty 1v1 → stand still → <button className="underline hover:text-white" onClick={onBenchmark}>Benchmark "1v1"</button>: your clean baseline.</li>
              <li>If FPS was higher <i>before</i> the restart, HAGS may be the reason: test it in Experiments Lab → "With: Turn on Hardware-accelerated GPU scheduling" (needs one restart).</li>
              <li>Experiments Lab → <button className="underline hover:text-white" onClick={onLab}>FIND WHAT HELPS</button>: TWECD adds each change back one at a time and keeps only measured winners.</li>
            </ol>
          </div>
        </div>
      )}
    </section>
  );
}
