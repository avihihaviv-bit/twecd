import { useEffect, useState } from 'react';
import { CheckCircle2, Gamepad2, Loader2, XCircle } from 'lucide-react';
import type { FortniteConfigReport } from '../../shared/types';
import { api, errMsg } from '../lib/api';
import { useApp } from '../lib/store';
import { Badge, Card } from './ui';

/**
 * Reads Fortnite's own settings file and shows what is NOT on the high-FPS setting right now.
 * Restoring "original" settings can bring back an old file (e.g. DirectX 12 instead of Performance mode).
 */
export function FortniteCheckCard() {
  const { live } = useApp();
  const fn = live?.fortnite.running ?? false;
  const [cfg, setCfg] = useState<FortniteConfigReport | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const load = () => api().fortniteConfig().then(setCfg).catch(() => undefined);
  useEffect(() => { load(); window.addEventListener('twecd:settings', load); return () => window.removeEventListener('twecd:settings', load); }, []);
  if (!cfg?.found) return null;
  const bad = cfg.settings.filter((s) => s.ok === false);
  const perf = cfg.settings.find((s) => s.key === 'PreferredFeatureLevel');
  const apply = async () => {
    if (!confirm('Apply Max FPS settings to Fortnite?\n\nPerformance rendering mode, unlimited FPS (your FPS lock is kept), VSync off, fullscreen, shadows/effects off, textures low.\nOnly Fortnite\'s settings file changes (your keybinds and sensitivity are untouched). It can be undone on the Restore page.')) return;
    setBusy(true); setMsg(null);
    try { const r = (await api().apply({ ids: ['fortnite-max-fps'], skipRestorePoint: true })).results[0]; setMsg({ ok: r.status !== 'failed', text: r.message }); await load(); }
    catch (e) { setMsg({ ok: false, text: errMsg(e) }); } finally { setBusy(false); }
  };
  return (
    <Card className="mb-6" title={<span className="flex items-center gap-2"><Gamepad2 size={15} className="text-neon" /> YOUR FORTNITE SETTINGS RIGHT NOW</span>}
      right={<Badge tone={bad.length ? 'warn' : 'good'}>{bad.length ? `${bad.length} COST FPS` : 'ALL ON HIGH-FPS SETTINGS'}</Badge>}>
      {perf?.ok === false && <div className="mb-3 rounded-xl border border-bad/40 bg-bad/[0.06] p-3 text-sm text-[#f3c2c2]">{perf.current?.includes('DX11') ? <><b className="text-bad">Your settings file still has the old DirectX 11 value.</b> Epic removed DX11 (v40.10), so Fortnite may pick another rendering mode by itself. Apply the fix below to write the current Performance mode value.</> : <><b className="text-bad">Rendering Mode is {perf.current}, not Performance.</b> On your PC this alone can cost 100+ FPS. This often happens after restoring an old settings file.</>}</div>}
      {bad.length === 0 ? <div className="flex items-center gap-2 text-sm text-[#cfc3e3]"><CheckCircle2 size={16} className="text-neon" />Every setting TWECD checks is already on the high-FPS value. The limit is not your Fortnite settings.</div> : (
        <div className="grid grid-cols-3 gap-2 text-xs">
          {bad.map((s) => <div key={s.key} className="rounded-lg border border-line bg-panel2/60 px-3 py-2"><XCircle size={12} className="mr-1 inline text-bad" /><b className="text-white">{s.label}</b>: {s.current} <span className="text-muted">→ {s.recommended}</span></div>)}
        </div>
      )}
      {bad.length > 0 && (
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <button className="btn-primary" disabled={busy || fn} onClick={apply}>{busy ? <Loader2 size={15} className="animate-spin" /> : null}FIX: APPLY MAX FPS SETTINGS</button>
          {fn && <span className="text-xs text-warn">Close Fortnite first (it overwrites its settings file when it exits).</span>}
          <span className="text-xs text-muted">Then benchmark "1v1" again to measure the difference.</span>
        </div>
      )}
      {msg && <div className={`mt-2 text-sm ${msg.ok ? 'text-neon2' : 'text-bad'}`}>{msg.text}</div>}
    </Card>
  );
}
