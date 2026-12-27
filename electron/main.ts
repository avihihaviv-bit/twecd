import { app, BrowserWindow, clipboard, dialog, ipcMain, screen, shell, type IpcMainInvokeEvent } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import { IPC } from '../shared/ipc';
import type { BenchmarkResult, BiosReport, ChangeLogEntry, SessionSummary, Settings, StaticInfo } from '../shared/types';
import { ApplySchema, CapSchema, ExpIdSchema, ExpKeepSchema, ExpRunSchema, ProfileSchema, RestoreSchema, BenchSchema, ExternalSchema, NetTestSchema, SettingsSchema, VisibleSchema } from './validation';
import { JsonStore } from './services/store';
import { MonitorHub } from './services/monitor';
import { PresentMonCapture } from './services/presentMon';
import { collectStaticInfo } from './services/staticInfo';
import { runScan } from './services/scan';
import { Optimizer, type Backup } from './services/optimizer';
import { getNetContext, runNetTest } from './services/network';
import { readFortniteConfig, applyFortniteCap, applyFortniteProfile, applyTune, isDx12, previewTune, FORTNITE_LAUNCH_URI } from './services/fortniteFiles';
import { PROFILES } from './services/fortniteConfig';
import { Updater } from './services/updater';
import { AutoMode } from './services/autoMode';
import { ExperimentsLab, type ExperimentsSaved } from './services/experiments';
import { plausibility, testRegions } from './services/regions';
import { findPingKillers } from './services/processCatalog';
import { closableCatalog, friendlyName, isClosable } from './services/processCatalog';
import { runBenchmark } from './services/benchmark';
import { isAdmin, listProcesses, listUserStartup, networkAdapters, vbsState, findOverlays } from './services/windows';
import { readHwinfo } from './services/hwinfo';
import { runBufferbloat } from './services/bufferbloat';
import { parseBar1TotalMB, rebarEnabled } from './services/nvidiaParse';
import { xmpActive } from './services/winProbe';
import { isWin, run } from './services/exec';
import { runBaseline } from './services/baseline';
import { buildReport } from './services/diagReport';
import { spawn } from 'node:child_process';
import { findCrosshairX, isCrosshairRunning } from './services/crosshair';
import { benchConditions, launchArgsReport, stabilityReport } from './services/perfAudit';
import { DEFAULT_GOALS } from '../shared/perf';

const DEV_URL = process.env.VITE_DEV_SERVER_URL;
const DEFAULT_SETTINGS: Settings = {
  presentMonPath: null,
  monitorIntervalMs: 1000,
  trackFortniteWhileMinimized: true,
  autoBoost: false,
  autoBoostApps: [],
  livePingHost: '1.1.1.1',
  autoCheckUpdates: true,
  nvidiaChecklist: [],
  autoMode: false,
  autoProfile: 'keep',
  autoLock: false,
  autoLockTarget: 500,
  expKeep: [],
  recordMatches: false,
  autoProfileChosen: false,
  goals: DEFAULT_GOALS,
  alwaysAdmin: true,
  crosshairPath: null,
  crosshairAuto: false,
  settingsVersion: 3,
  netTargets: [
    { label: 'Cloudflare DNS', host: '1.1.1.1' },
    { label: 'Google DNS', host: '8.8.8.8' },
    { label: 'Epic Games', host: 'epicgames.com' },
  ],
};

if (!app.requestSingleInstanceLock()) app.quit();

let win: BrowserWindow | null = null;
let staticInfo: StaticInfo | null = null;
let busy = { scan: false, net: false, bench: false };

const ud = () => app.getPath('userData');
const settingsStore = new JsonStore<Settings>(ud(), 'settings.json', DEFAULT_SETTINGS);
const lastSessionStore = new JsonStore<{ session: SessionSummary | null }>(ud(), 'last-match.json', { session: null });
const benchStore = new JsonStore<{ results: BenchmarkResult[] }>(ud(), 'benchmarks.json', { results: [] });
let settings = migrateSettings(settingsStore.read());

/**
 * v1.10.1: older versions saved autoLock=true and autoProfile=high-fps into every user's settings file,
 * so changing the defaults never reached existing users. Reset both once, so Auto Mode never caps FPS
 * or overrides Fortnite settings unless the user chooses it again.
 */
function migrateSettings(s: Settings): Settings {
  // Check the raw file: read() fills missing fields from DEFAULT_SETTINGS, which already carry the new version.
  const raw = settingsStore.readRaw() as Partial<Settings> | null;
  const v = raw?.settingsVersion ?? 1;
  if (!raw || v >= 3) return s;
  let m: Settings = { ...s, settingsVersion: 3, goals: DEFAULT_GOALS }; // v3: the user's own FPS goals
  if (v < 2) m = { ...m, autoLock: false, autoProfile: 'keep', autoProfileChosen: false, recordMatches: false };
  try { settingsStore.write(m); } catch { /* keep in memory */ }
  return m;
}

const pmPath = () => PresentMonCapture.resolve(settings.presentMonPath, process.resourcesPath ?? '');
const hub = new MonitorHub({
  intervalMs: () => settings.monitorIntervalMs,
  trackWhileHidden: () => settings.trackFortniteWhileMinimized,
  baseClockMHz: () => staticInfo?.cpu.baseClockMHz ?? null,
  presentMonPath: pmPath,
  emit: (m) => win?.webContents.send(IPC.metrics, m),
  onFortniteStart: (pid) => {
    void runAutoBoost();
    if (settings.crosshairAuto) setTimeout(() => void launchCrosshair('Fortnite started'), 5000);
    // Proven + kept software experiments: re-apply once the game process has settled.
    if (settings.expKeep.length) setTimeout(() => void lab.applyKept(pid, settings.expKeep), 20000);
  },
  onFortniteStop: () => {
    // Keep the finished match on disk: the in-memory summary is lost when TWECD restarts.
    const last = hub.getSession().last;
    if (last && last.fpsSamples > 0) { try { lastSessionStore.write({ session: last }); } catch { /* keep in memory */ } }
    void autoMode.run('after match');
  },
  pingHost: () => settings.livePingHost,
  isDx12: () => isDx12(),
  recordMatches: () => settings.recordMatches,
});
const updater = new Updater((s) => win?.webContents.send(IPC.updateStatus, s));
let autoMode: AutoMode;
const optimizer = new Optimizer(
  new JsonStore<Backup>(ud(), 'backup.json', { createdAt: 0 }),
  new JsonStore<{ entries: ChangeLogEntry[] }>(ud(), 'changelog.json', { entries: [] }),
  path.join(ud(), 'fortnite-backup'),
  () => hub.latest?.fortnite.running ?? false,
  async () => staticInfo?.isAdmin ?? (await isAdmin()),
);
const lab = new ExperimentsLab(
  new JsonStore<ExperimentsSaved>(ud(), 'experiments.json', { states: {}, originals: {} }),
  hub,
  () => staticInfo?.cpu.topology ?? null,
  (r) => { const s = benchStore.read(); s.results.unshift(r); s.results = s.results.slice(0, 80); benchStore.write(s); },
  (a, d) => optimizer.note(a, d),
  optimizer,
);
lab.cue = () => shell.beep();
autoMode = new AutoMode(optimizer, () => settings, () => hub.latest?.fortnite.running ?? false, () => hub.getSession().last, path.join(ud(), 'fortnite-backup'), (s) => win?.webContents.send(IPC.autoStatus, s), () => staticInfo?.display?.currentHz ?? null, () => lab.harmful());

/** Auto-Boost: when Fortnite starts, close ONLY the apps the user ticked in Settings (never system or anti-cheat). */
async function runAutoBoost() {
  if (!settings.autoBoost || settings.autoBoostApps.length === 0) return;
  const wanted = new Set(settings.autoBoostApps.map((n) => n.toLowerCase()));
  const procs = await listProcesses(false);
  const closed = new Set<string>();
  for (const p of procs) {
    if (!wanted.has(p.name.toLowerCase()) || !isClosable(p.name)) continue;
    try { process.kill(p.pid); closed.add(friendlyName(p.name)); } catch { /* already gone or protected */ }
  }
  if (closed.size) optimizer.note('Auto-Boost (Fortnite started)', `Closed: ${[...closed].join(', ')}`);
}

function trusted(e: IpcMainInvokeEvent): boolean {
  const url = e.senderFrame?.url ?? '';
  return DEV_URL ? url.startsWith(DEV_URL) : url.startsWith('file://');
}

/** Registers a handler that rejects untrusted senders and validates its input before running. */
function handle<T>(channel: string, schema: { parse: (v: unknown) => T } | null, fn: (arg: T, e: IpcMainInvokeEvent) => unknown) {
  ipcMain.handle(channel, async (e, raw) => {
    if (!trusted(e)) throw new Error('Untrusted sender');
    const arg = schema ? schema.parse(raw) : (undefined as T);
    return fn(arg, e);
  });
}

function createWindow() {
  win = new BrowserWindow({
    width: 1600, height: 950, minWidth: 1350, minHeight: 800, show: false, backgroundColor: '#050706',
    title: 'TWECD GAMING BOOSTER - ULTRA WIDE EXTREME EDITION',
    titleBarStyle: 'hidden',
    titleBarOverlay: { color: '#050706', symbolColor: '#39FF14', height: 38 },
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true, webSecurity: true, spellcheck: false },
  });
  win.removeMenu();
  win.once('ready-to-show', () => {
    // Use the ultra-wide default, but never exceed the screen's work area.
    const wa = screen.getDisplayMatching(win!.getBounds()).workAreaSize;
    if (wa.width < 1600 || wa.height < 950) win!.maximize();
    win?.show();
  });
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (ev, url) => { if (!(DEV_URL && url.startsWith(DEV_URL))) ev.preventDefault(); });
  win.on('minimize', () => hub.setVisible(false));
  win.on('hide', () => hub.setVisible(false));
  win.on('restore', () => hub.setVisible(true));
  win.on('show', () => hub.setVisible(true));
  win.on('focus', () => hub.setFocused(true));
  win.on('blur', () => hub.setFocused(false));
  win.on('closed', () => { win = null; });
  if (DEV_URL) void win.loadURL(DEV_URL); else void win.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));
}

function registerIpc() {
  handle(IPC.getStatic, null, async () => {
    if (!staticInfo) staticInfo = await collectStaticInfo(app.getVersion(), hub.gpu, pmPath());
    staticInfo.presentMon = { available: !!pmPath(), path: pmPath() };
    return staticInfo;
  });
  handle(IPC.setVisible, VisibleSchema, (v) => hub.setVisible(v && !win?.isMinimized()));
  handle(IPC.openExternal, ExternalSchema, (url) => shell.openExternal(url));
  handle(IPC.relaunchAdmin, null, () => relaunchAsAdmin());

  handle(IPC.scan, null, async (_a, e) => {
    if (busy.scan) throw new Error('A scan is already running');
    busy.scan = true;
    try {
      if (!staticInfo) staticInfo = await collectStaticInfo(app.getVersion(), hub.gpu, pmPath());
      return await runScan(staticInfo, hub, (s) => e.sender.send(IPC.scanStep, s));
    } finally { busy.scan = false; }
  });
  handle(IPC.apply, ApplySchema, (req) => optimizer.apply(req));
  handle(IPC.restore, RestoreSchema, (ids) => {
    // Restoring everything while Auto Mode is on would be undone after the next match: turn it off.
    if (!ids && settings.autoMode) { settings = { ...settings, autoMode: false }; settingsStore.write(settings); autoMode.status.enabled = false; }
    return optimizer.restore(ids ?? undefined);
  });
  handle(IPC.baseline, null, () => runBaseline({
    fortniteRunning: () => hub.latest?.fortnite.running ?? false,
    settings: () => settings,
    saveSettings: (s) => { settings = s; settingsStore.write(s); autoMode.status.enabled = false; hub.restart(); },
    restore: () => optimizer.restore(),
    unkeepExperiments: (ids) => ids.forEach((id) => lab.setKept(id, false)),
    note: (a, d) => optimizer.note(a, d),
  }));
  handle(IPC.restorable, null, () => optimizer.restorable());
  handle(IPC.startupList, null, () => listUserStartup());
  handle(IPC.changeLog, null, () => optimizer.changeLog());
  handle(IPC.hasBackup, null, () => optimizer.hasBackup());
  handle(IPC.processes, null, async () => (await listProcesses(false)).sort((a, b) => b.memMB - a.memMB).slice(0, 40));

  handle(IPC.netContext, null, () => getNetContext());
  handle(IPC.netTest, NetTestSchema, async (req, e) => {
    if (busy.net) throw new Error('A network test is already running');
    busy.net = true;
    try { return await runNetTest(req.targets, req.count, (p) => e.sender.send(IPC.netProgress, p)); } finally { busy.net = false; }
  });

  handle(IPC.fortniteConfig, null, () => readFortniteConfig());
  handle(IPC.fortniteLaunch, null, async () => {
    if (!isWin) return { ok: false, message: 'Fortnite launch is only available on Windows.' };
    try { await shell.openExternal(FORTNITE_LAUNCH_URI); return { ok: true, message: 'Launching Fortnite through the Epic Games Launcher...' }; }
    catch { return { ok: false, message: 'Epic Games Launcher not found. Install it from epicgames.com.' }; }
  });
  handle(IPC.sessionGet, null, () => hub.getSession());
  handle(IPC.fortniteSetCap, CapSchema, (cap) => {
    if (!isWin) return { ok: false, message: 'Only available on Windows.' };
    if (hub.latest?.fortnite.running) return { ok: false, message: 'Close Fortnite first: the game overwrites its settings file when it exits.' };
    const r = applyFortniteCap(path.join(ud(), 'fortnite-backup'), cap);
    if (r.ok) optimizer.note(cap === 0 ? 'Stable FPS Lock removed' : `Stable FPS Lock: ${cap} FPS`, r.message);
    return r;
  });
  handle(IPC.closableCatalog, null, () => closableCatalog());
  handle(IPC.fortniteProfiles, null, () => Object.values(PROFILES));
  handle(IPC.fortniteApplyProfile, ProfileSchema, (req) => {
    if (!isWin) return { ok: false, message: 'Only available on Windows.', changed: [] };
    if (hub.latest?.fortnite.running) return { ok: false, message: 'Close Fortnite first: the game overwrites its settings file when it exits.', changed: [] };
    const hz = staticInfo?.display?.currentHz ?? null;
    if (req.profile === 'stability' && req.cap && hz && req.cap < hz) return { ok: false, message: `The measured lock (${req.cap} FPS) is below your ${hz} Hz monitor, which would only make it less smooth. Use High FPS or Ultra FPS instead.`, changed: [] };
    const r = applyFortniteProfile(path.join(ud(), 'fortnite-backup'), req.profile, req.cap);
    if (r.ok && r.changed.length) optimizer.note(`Fortnite profile: ${PROFILES[req.profile].name}`, r.message);
    return r;
  });
  handle(IPC.updateCheck, null, () => updater.check());
  handle(IPC.updateDownload, null, () => updater.download());
  handle(IPC.updateInstall, null, () => updater.install());
  handle(IPC.updateGet, null, () => updater.status);
  handle(IPC.autoGet, null, () => ({ ...autoMode.status, enabled: settings.autoMode }));
  handle(IPC.autoRun, null, () => autoMode.run('manual'));
  handle(IPC.regionTest, null, async (_a, e) => {
    if (busy.net) throw new Error('A network test is already running');
    busy.net = true;
    try { const results = await testRegions(6, (d, t) => e.sender.send(IPC.regionProgress, { done: d, total: t })); return { results, ...plausibility(results) }; } finally { busy.net = false; }
  });
  handle(IPC.pingKillers, null, async () => findPingKillers(await listProcesses(false)));
  handle(IPC.optStatus, null, () => optimizer.status());
  handle(IPC.vbs, null, () => vbsState());
  handle(IPC.overlays, null, async () => findOverlays(await listProcesses(false)));
  handle(IPC.tuneGet, null, () => {
    const s = hub.getSession(); const sess = s.current ?? s.last;
    const d = sess?.diagnosis[0] ?? null;
    const kind = d && ['gpu', 'cpu', 'engine'].includes(d.kind) ? d.kind : null;
    return { kind, title: d?.title ?? null, evidence: d?.evidence ?? [], step: kind ? previewTune(kind) : null, samples: sess?.fpsSamples ?? 0 };
  });
  handle(IPC.tuneApply, null, () => {
    if (hub.latest?.fortnite.running) return { ok: false, message: 'Close Fortnite first: the game overwrites its settings file when it exits.', step: null };
    const s = hub.getSession(); const d = (s.current ?? s.last)?.diagnosis[0];
    if (!d || !['gpu', 'cpu', 'engine'].includes(d.kind)) return { ok: false, message: 'Play one match with FPS capture first so TWECD knows what limits your FPS.', step: null };
    const r = applyTune(path.join(ud(), 'fortnite-backup'), d.kind);
    if (r.ok && r.step) optimizer.note(`FPS Tuner (${d.kind}-bound)`, `${r.step.label} (was ${r.step.from ?? 'default'})`);
    return r;
  });
  handle(IPC.adapters, null, () => networkAdapters());
  handle(IPC.hwinfo, null, () => readHwinfo());
  handle(IPC.bufferbloat, null, async (_a, e) => {
    if (busy.net) throw new Error('A network test is already running');
    busy.net = true;
    try { return await runBufferbloat((phase, pct) => e.sender.send(IPC.bufferbloatProgress, { phase, pct })); } finally { busy.net = false; }
  });
  handle(IPC.stability, null, () => stabilityReport(30));
  handle(IPC.launchArgs, null, () => launchArgsReport());
  const biosReport = async (): Promise<BiosReport> => {
    if (!staticInfo) staticInfo = await collectStaticInfo(app.getVersion(), hub.gpu, pmPath());
    const pi = staticInfo.platformInfo; const mod = staticInfo.ram.modules[0];
    const q = isWin ? await run('nvidia-smi', ['-q', '-d', 'MEMORY'], 10000) : null;
    const bar1 = q ? parseBar1TotalMB(q.stdout) : null;
    const pq = isWin ? await run('nvidia-smi', ['--query-gpu=pcie.link.gen.current,pcie.link.gen.max,pcie.link.width.current,pcie.link.width.max', '--format=csv,noheader,nounits'], 10000) : null;
    const pn = pq?.code === 0 ? pq.stdout.trim().split(/\r?\n/)[0].split(',').map((x) => { const v = parseInt(x, 10); return Number.isFinite(v) ? v : null; }) : null;
    const conf = mod?.speedMHz ?? null; const rated = mod?.ratedMHz ?? null;
    return {
      board: pi?.board ?? null, boardRevision: pi?.boardRevision ?? null, biosVersion: pi?.biosVersion ?? null, biosDate: pi?.biosDate ?? null, microcode: pi?.microcode ?? null,
      ramConfiguredMHz: conf, ramRatedMHz: rated, xmp: xmpActive(mod?.type ?? null, conf, rated),
      bar1MB: bar1, rebar: rebarEnabled(bar1, staticInfo.gpu.vramTotalMB), cpuModel: staticInfo.cpu.model,
      pcie: pn && pn.length === 4 ? { genCur: pn[0], genMax: pn[1], widthCur: pn[2], widthMax: pn[3] } : null,
    };
  };
  handle(IPC.biosReport, null, biosReport);
  handle(IPC.crosshairGet, null, () => crosshairState());
  handle(IPC.crosshairLaunch, null, () => launchCrosshair('button'));
  handle(IPC.crosshairPick, null, async () => {
    if (win) {
      const r = await dialog.showOpenDialog(win, { title: 'Select Crosshair X (its program or its Desktop shortcut)', properties: ['openFile'], filters: [{ name: 'Program or shortcut', extensions: ['exe', 'lnk', 'url'] }] });
      if (!r.canceled && r.filePaths[0]) { settings = { ...settings, crosshairPath: r.filePaths[0] }; settingsStore.write(settings); }
    }
    return crosshairState();
  });
  handle(IPC.diagReport, null, async () => {
    const [bios, stability, cond] = await Promise.all([biosReport().catch(() => null), stabilityReport(30).catch(() => null), benchConditions({ driver: null, displayHz: null, admin: null }).catch(() => null)]);
    let fortnite = null; try { fortnite = readFortniteConfig(); } catch { /* none */ }
    const procs = await listProcesses(false).catch(() => []);
    const text = buildReport({
      version: app.getVersion(), info: staticInfo, settings, restorable: optimizer.restorable(), fortnite, hags: cond?.hags ?? null, powerPlan: cond?.powerPlan ?? null,
      bios, stability, launch: launchArgsReport(), live: hub.latest, session: hub.getSession().current ?? hub.getSession().last, benches: benchStore.read().results, harmful: lab.harmful(), procs, recorders: findOverlays(procs),
    }, app.getPath('home'));
    clipboard.writeText(text);
    let file: string | null = path.join(app.getPath('desktop'), 'TWECD-report.txt');
    try { fs.writeFileSync(file, text, 'utf8'); } catch { file = null; }
    return { text, file };
  });

  handle(IPC.benchRun, BenchSchema, async (req, e) => {
    if (busy.bench) throw new Error('A benchmark is already running');
    busy.bench = true;
    try {
      const r = await runBenchmark(req, hub, (p) => e.sender.send(IPC.benchProgress, p), () => shell.beep());
      r.conditions = await benchConditions({ driver: staticInfo?.gpu.driver ?? null, displayHz: staticInfo?.display?.currentHz ?? null, admin: staticInfo?.isAdmin ?? null, appVersion: app.getVersion() }).catch(() => null);
      const s = benchStore.read(); s.results.unshift(r); s.results = s.results.slice(0, 50); benchStore.write(s);
      return r;
    } finally { busy.bench = false; }
  });
  handle(IPC.benchList, null, () => benchStore.read().results);
  handle(IPC.benchClear, null, () => { benchStore.write({ results: [] }); return true; });

  // Experiments Lab
  handle(IPC.expList, null, () => lab.list());
  handle(IPC.expRun, ExpRunSchema, async (req, e) => {
    if (!staticInfo) staticInfo = await collectStaticInfo(app.getVersion(), hub.gpu, pmPath());
    return lab.runPhase(req.id, req.phase, (p) => e.sender.send(IPC.expProgress, p));
  });
  handle(IPC.expKeep, ExpKeepSchema, (req) => {
    const st = lab.setKept(req.id, req.keep);
    if (!st) return { ok: false, message: 'Only experiments with a measured improvement can be kept.' };
    const ids = new Set(settings.expKeep); if (req.keep) ids.add(req.id); else ids.delete(req.id);
    settings = { ...settings, expKeep: [...ids] }; settingsStore.write(settings);
    return { ok: true, message: req.keep ? 'Kept: applied automatically every time Fortnite starts.' : 'No longer applied automatically.' };
  });
  handle(IPC.expReset, ExpIdSchema, (id) => {
    lab.reset(id);
    settings = { ...settings, expKeep: settings.expKeep.filter((x) => x !== id) }; settingsStore.write(settings);
    return true;
  });

  handle(IPC.settingsGet, null, () => settings);
  handle(IPC.settingsSet, SettingsSchema, (patch) => {
    const prevInterval = settings.monitorIntervalMs;
    settings = { ...settings, ...patch };
    settingsStore.write(settings);
    if (patch.monitorIntervalMs && patch.monitorIntervalMs !== prevInterval) hub.restart();
    if (patch.recordMatches !== undefined) hub.restart();
    if (patch.autoMode === true || (settings.autoMode && (patch.autoProfile || patch.autoLock !== undefined || patch.autoLockTarget))) void autoMode.run(patch.autoMode ? 'turned on' : 'settings changed');
    return settings;
  });
  handle(IPC.pickPresentMon, null, async () => {
    if (!win) return settings;
    const r = await dialog.showOpenDialog(win, { title: 'Select PresentMon executable', properties: ['openFile'], filters: [{ name: 'PresentMon', extensions: ['exe'] }] });
    if (!r.canceled && r.filePaths[0]) { settings = { ...settings, presentMonPath: r.filePaths[0] }; settingsStore.write(settings); }
    return settings;
  });
}

app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });
/** Crosshair X: the user's own overlay app. TWECD only starts it; it never touches Fortnite. */
const crosshairExe = async (): Promise<string | null> => {
  const p = settings.crosshairPath;
  if (p && (p.startsWith('shell:AppsFolder\\') || fs.existsSync(p))) return p;
  const found = await findCrosshairX();
  if (found) { settings = { ...settings, crosshairPath: found }; settingsStore.write(settings); }
  return found;
};
async function crosshairState() {
  const p = await crosshairExe();
  return { path: p, found: !!p, running: await isCrosshairRunning(), auto: settings.crosshairAuto };
}
async function launchCrosshair(why: string): Promise<{ ok: boolean; message: string }> {
  const p = await crosshairExe();
  if (!p) return { ok: false, message: 'Crosshair X was not found. Click "Choose" and select Crosshair X (its program or its Desktop shortcut).' };
  if (await isCrosshairRunning()) return { ok: true, message: 'Crosshair X is already running.' };
  if (p.startsWith('shell:AppsFolder\\')) {
    try { spawn('explorer.exe', [p], { detached: true, stdio: 'ignore' }).unref(); } catch (e) { return { ok: false, message: `Could not start Crosshair X: ${e}` }; }
  } else {
    const err = await shell.openPath(p);
    if (err) return { ok: false, message: `Could not start Crosshair X: ${err}` };
  }
  optimizer.note('Crosshair X started', why);
  return { ok: true, message: 'Crosshair X started.' };
}

/** Reopens TWECD elevated (UAC). The elevated copy gets --twecd-elevated so it never asks again in a loop. */
async function relaunchAsAdmin(): Promise<{ ok: boolean; message: string }> {
  if (!isWin || !app.isPackaged) return { ok: false, message: 'Only available in the installed Windows app.' };
  // Free the single-instance lock first, otherwise the elevated copy sees this one and exits immediately.
  app.releaseSingleInstanceLock();
  const exe = process.execPath.replace(/'/g, "''");
  // Waits for the UAC answer: exit 0 = elevated copy started, 1 = user clicked "No".
  const r = await run('powershell', ['-NoProfile', '-NonInteractive', '-Command', `try { Start-Process -FilePath '${exe}' -ArgumentList '--twecd-elevated' -Verb RunAs -ErrorAction Stop; exit 0 } catch { exit 1 }`], 120000);
  if (r.code !== 0) {
    app.requestSingleInstanceLock();
    return { ok: false, message: 'Administrator permission was not given, so TWECD keeps running normally. FPS capture needs it; click again and choose "Yes".' };
  }
  setTimeout(() => app.quit(), 300);
  return { ok: true, message: 'Reopening TWECD as administrator...' };
}

app.whenReady().then(async () => {
  // FPS capture needs administrator rights: start elevated automatically (once; "No" in UAC keeps it running normally).
  if (isWin && app.isPackaged && settings.alwaysAdmin && !process.argv.includes('--twecd-elevated')) {
    const admin = await isAdmin().catch(() => true);
    if (!admin && (await relaunchAsAdmin()).ok) return;
  }
  registerIpc();
  createWindow();
  hub.restoreLastSession(lastSessionStore.read().session);
  hub.start();
  if (settings.autoCheckUpdates) setTimeout(() => void updater.check(), 8000);
  if (settings.autoMode) setTimeout(() => void autoMode.run('startup'), 10000);
});
app.on('window-all-closed', () => { hub.shutdown(); app.quit(); });
app.on('web-contents-created', (_e, wc) => wc.on('will-attach-webview', (ev) => ev.preventDefault()));
