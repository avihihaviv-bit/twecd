import { useState } from 'react';
import { ClipboardCheck, ClipboardCopy, Loader2 } from 'lucide-react';
import { api, errMsg } from '../lib/api';

/** One click: copies a full text report (PC, settings, Fortnite file, last match, benchmarks) to paste to support. */
export function ReportCard() {
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<{ file: string | null; lines: number } | null>(null);
  const [err, setErr] = useState('');
  const go = async () => {
    setBusy(true); setErr(''); setDone(null);
    try { const r = await api().diagReport(); setDone({ file: r.file, lines: r.text.split('\n').length }); } catch (e) { setErr(errMsg(e)); } finally { setBusy(false); }
  };
  return (
    <section className="card mb-6 flex flex-wrap items-center gap-4 border-neon/30 p-4">
      {done ? <ClipboardCheck size={24} className="text-neon" /> : <ClipboardCopy size={24} className="text-neon" />}
      <div className="min-w-[280px] flex-1 text-sm text-[#cfc3e3]">
        <b className="text-white">FPS lower than you expect?</b> Copy a full report (your PC, Windows/NVIDIA/Fortnite settings, last match and benchmarks) and paste it to support. Best right after playing a match or running a benchmark. No name, file paths or IP addresses are included.
        {done && <div className="mt-1 text-neon2">Copied ({done.lines} lines). Paste it in the chat with Ctrl+V.{done.file ? ' Also saved on your Desktop as TWECD-report.txt.' : ''}</div>}
        {err && <div className="mt-1 text-bad">{err}</div>}
      </div>
      <button className="btn-primary" disabled={busy} onClick={go}>{busy ? <Loader2 size={15} className="animate-spin" /> : null}COPY REPORT</button>
    </section>
  );
}
