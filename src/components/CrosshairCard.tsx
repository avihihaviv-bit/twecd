import { useEffect, useState } from 'react';
import { Crosshair, FolderOpen, Loader2, Play } from 'lucide-react';
import type { CrosshairState } from '../../shared/types';
import { api, errMsg } from '../lib/api';
import { Badge } from './ui';

/** Start Crosshair X with one click, or automatically when Fortnite starts. */
export function CrosshairCard() {
  const [st, setSt] = useState<CrosshairState | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const load = () => api().crosshairGet().then(setSt).catch(() => undefined);
  useEffect(() => { load(); const t = setInterval(load, 15000); return () => clearInterval(t); }, []);
  const start = async () => { setBusy(true); setMsg(null); try { const r = await api().crosshairLaunch(); setMsg({ ok: r.ok, text: r.message }); } catch (e) { setMsg({ ok: false, text: errMsg(e) }); } finally { setBusy(false); setTimeout(load, 2500); } };
  const pick = async () => { try { setSt(await api().crosshairPick()); } catch (e) { setMsg({ ok: false, text: errMsg(e) }); } };
  const setAuto = async (v: boolean) => { await api().settingsSet({ crosshairAuto: v }); load(); };
  return (
    <section className="card mb-6 flex flex-wrap items-center gap-4 border-purple/30 p-4">
      <Crosshair size={24} className="text-neon" />
      <div className="min-w-[240px] flex-1">
        <div className="flex items-center gap-2"><b className="text-white">CROSSHAIR X</b>{st && <Badge tone={st.running ? 'good' : st.found ? 'muted' : 'warn'}>{st.running ? 'RUNNING' : st.found ? 'READY' : 'NOT FOUND'}</Badge>}</div>
        <div className="truncate text-xs text-muted" title={st?.path ?? ''}>{st?.path ?? 'Not found automatically. Click "Choose" once and select Crosshair X: its program, or the Crosshair X shortcut on your Desktop.'}</div>
        {msg && <div className={`mt-1 text-xs ${msg.ok ? 'text-neon2' : 'text-bad'}`}>{msg.text}</div>}
      </div>
      <label className="flex cursor-pointer items-center gap-2 text-sm"><input type="checkbox" className="accent-[#39FF14]" checked={!!st?.auto} disabled={!st?.found} onChange={(e) => setAuto(e.target.checked)} />Start automatically with Fortnite</label>
      <button className="btn-ghost !py-2 text-sm" onClick={pick}><FolderOpen size={14} /> Choose</button>
      <button className="btn-primary !py-2" disabled={busy || !st?.found || st.running} onClick={start}>{busy ? <Loader2 size={15} className="animate-spin" /> : <Play size={15} />}START CROSSHAIR X</button>
    </section>
  );
}
