import type { BenchmarkResult, BiosReport, FortniteConfigReport, LaunchArgsReport, LiveMetrics, RestorableItem, SessionSummary, Settings, StabilityReport, StaticInfo } from '../../shared/types';

export interface ReportInput {
  version: string; info: StaticInfo | null; settings: Settings; restorable: RestorableItem[];
  fortnite: FortniteConfigReport | null; hags: string | null; powerPlan: string | null;
  bios: BiosReport | null; stability: StabilityReport | null; launch: LaunchArgsReport | null;
  live: LiveMetrics | null; session: SessionSummary | null; benches: BenchmarkResult[]; harmful: string[];
  procs?: { name: string; memMB: number }[]; recorders?: { name: string; advice: string }[];
}

const r0 = (v: number | null | undefined) => (v === null || v === undefined || !Number.isFinite(v) ? '-' : String(Math.round(v)));

/** Plain-text report the user can paste to support. No user name, paths or network addresses. */
export function buildReport(i: ReportInput, home = ''): string {
  const L: string[] = [];
  const s = i.info;
  L.push(`TWECD REPORT v${i.version}  ${new Date().toISOString().slice(0, 16).replace('T', ' ')}`);
  L.push('', '== PC ==');
  L.push(`CPU: ${s?.cpu.model ?? '-'} (${s?.cpu.logicalCores ?? '-'} threads)  GPU: ${s?.gpu.name ?? '-'} driver ${s?.gpu.driver ?? '-'}`);
  L.push(`RAM: ${s ? Math.round(s.ram.totalMB / 1024) : '-'} GB @ ${s?.ram.modules[0]?.speedMHz ?? '-'} MT/s  XMP: ${i.bios?.xmp ?? '-'}  ReBAR: ${i.bios?.rebar ?? '-'}  BIOS: ${i.bios?.biosVersion ?? '-'} ${i.bios?.biosDate ?? ''}  microcode: ${i.bios?.microcode ? '0x' + i.bios.microcode.toString(16).toUpperCase() : '-'}`);
  L.push(`Display: ${s?.display?.currentHz ?? '-'} Hz  Admin: ${s?.isAdmin ?? '-'}  PresentMon: ${s?.presentMon.available ?? '-'}`);
  L.push(`Power plan: ${i.powerPlan ?? '-'}  HAGS: ${i.hags ?? '-'}`);
  L.push('', '== TWECD STATE ==');
  L.push(`Auto Mode: ${i.settings.autoMode}  Auto lock: ${i.settings.autoLock}  Auto-Boost: ${i.settings.autoBoost}  Record matches: ${i.settings.recordMatches}  Kept experiments: ${i.settings.expKeep.join(', ') || 'none'}`);
  L.push(`TWECD changes active now: ${i.restorable.map((r) => r.id).join(', ') || 'none'}`);
  L.push(`Proven harmful (kept off): ${i.harmful.join(', ') || 'none'}`);
  L.push('', '== FORTNITE SETTINGS FILE ==');
  if (!i.fortnite?.found) L.push('not found');
  else {
    L.push(`Profile: ${i.fortnite.profile ?? 'custom'}  Frame limit: ${i.fortnite.frameRateLimit ?? '-'}`);
    for (const x of i.fortnite.settings) L.push(`${x.ok === false ? '[X]' : x.ok ? '[ok]' : '[ ]'} ${x.label}: ${x.current ?? '-'}`);
  }
  L.push(`Launch args: ${i.launch?.found ? (i.launch.raw || 'none') : 'not checked'}`);
  L.push('', '== LIVE NOW ==');
  const lv = i.live;
  if (lv?.fortnite.running && !lv.fps) L.push('(Fortnite is minimized while you look at TWECD, so it renders no frames: FPS is measured only while the game is on screen. See LAST MATCH / BENCHMARKS.)');
  if (lv) L.push(`FPS capture status: ${lv.fpsStatus || '-'}`);
  L.push(lv ? `Fortnite: ${lv.fortnite.running}  FPS: ${r0(lv.fps?.fps)}  1%: ${r0(lv.fps?.low1)}  CPU ${r0(lv.cpu.usage)}% max core ${r0(Math.max(0, ...lv.cpu.perCore))}%  clock ${r0(lv.cpu.effectiveClockMHz)} MHz  temp ${r0(lv.cpu.tempC)}C  GPU ${r0(lv.gpu?.usage)}% ${r0(lv.gpu?.tempC)}C ${r0(lv.gpu?.clockMHz)} MHz  RAM ${r0(lv.ram.percent)}%${lv.hw ? `  pkg ${r0(lv.hw.packagePower)} W PL1 ${r0(lv.hw.pl1)} PL2 ${r0(lv.hw.pl2)} thermal-thr ${r0(lv.hw.thermalThrottle)} power-thr ${r0(lv.hw.powerThrottle)}` : ''}` : 'no data');
  if (i.procs?.length) {
    const mem = new Map<string, number>();
    for (const p of i.procs) mem.set(p.name, (mem.get(p.name) ?? 0) + p.memMB);
    const top = [...mem].sort((a, b) => b[1] - a[1]).slice(0, 8);
    L.push(`Top memory now: ${top.map(([n, mb]) => `${n} ${(mb / 1024).toFixed(1)} GB`).join(', ')}`);
  }
  L.push(`Background recorders / overlays now: ${i.recorders?.length ? i.recorders.map((r) => r.name).join(', ') : 'none'}`);
  L.push('', '== LAST MATCH ==');
  const se = i.session;
  if (!se) L.push(`no match recorded yet (Record every match: ${i.settings.recordMatches ? 'on: play one match until the end' : 'off'})`);
  else if (se.avgFps === null) L.push(`${se.endedAt ? 'match' : 'match in progress'}: ${Math.round(se.durationSec / 60)} min, ${se.fpsSamples} FPS samples: no FPS was captured (see FPS capture status above)`);
  else {
    L.push(`${new Date(se.startedAt).toISOString().slice(0, 16).replace('T', ' ')}  ${Math.round(se.durationSec / 60)} min  avg ${r0(se.avgFps)}  1% ${r0(se.low1)}  max ${r0(se.maxFps)}  min ${r0(se.minFps)}  stability ${r0(se.stabilityScore)}`);
    for (const l of se.loads) L.push(`  ${l.label}: ${l.seconds}s avg ${r0(l.avgFps)} CPU ${r0(l.avgCpu)}% GPU ${r0(l.avgGpu)}%`);
    const nl = se.loads.find((l) => l.id === 'normal'); const il = se.loads.find((l) => l.id === 'intense');
    if (nl?.avgFps && il?.avgFps && il.avgFps < nl.avgFps * 0.5 && (il.avgGpu ?? 0) < (nl.avgGpu ?? 0) && (il.avgCpu ?? 0) < (nl.avgCpu ?? 0))
      L.push('  stalls in fights: FPS falls while CPU AND GPU load also fall = the game is waiting (shader compiling, asset streaming from disk, or memory), not working harder');
    if (se.topCpu?.length) L.push(`  other CPU use during the match (avg / max % of the whole CPU): ${se.topCpu.map((p) => `${p.name} ${p.avgPct.toFixed(1)}/${Math.round(p.maxPct)}`).join(', ')}`);
    else L.push('  other CPU use: not sampled yet (needs TWECD v1.19.4+ and a match of 2+ minutes)');
    for (const d of se.diagnosis.slice(0, 3)) L.push(`  limit: ${d.title}${d.sharePct !== null ? ` (${Math.round(d.sharePct)}%)` : ''}`);
  }
  L.push('', '== BENCHMARKS (newest first) ==');
  if (!i.benches.length) L.push('none');
  for (const b of i.benches.slice(0, 8)) {
    const c = b.conditions;
    L.push(`${new Date(b.ts).toISOString().slice(0, 16).replace('T', ' ')} ${b.scenario ?? '-'} "${b.label}" avg ${r0(b.avgFps)} 1% ${r0(b.low1)} max ${r0(b.maxFps)} CPU ${r0(b.avgCpu)}% GPU ${r0(b.avgGpu)}% ping ${r0(b.pingAvg)}${c ? ` | v${c.appVersion ?? '-'} drv ${c.nvidiaDriver ?? '-'} fn ${c.fortniteBuild ?? '-'} plan ${c.powerPlan ?? '-'} HAGS ${c.hags ?? '-'} profile ${c.fortniteProfile ?? '-'}` : ''}`);
  }
  L.push('', '== STABILITY (30 days) ==');
  L.push(i.stability?.available ? `WHEA ${i.stability.whea.count}  Fortnite crashes ${i.stability.fortniteCrashes.count}  unexpected shutdowns ${i.stability.unexpectedShutdowns.count}` : 'not available');
  let text = L.join('\n');
  if (home) text = text.split(home).join('~');
  return text.replace(/\b\d{1,3}(\.\d{1,3}){3}\b/g, '<ip>');
}
