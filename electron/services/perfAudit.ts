import fs from 'node:fs';
import path from 'node:path';
import type { BenchConditions, LaunchArgsReport, StabilityReport } from '../../shared/types';
import { classifyArg, parseLaunchArgs, parseStability, splitArgs } from '../../shared/perf';
import { isWin, run } from './exec';
import { activeSchemeGuid, listPowerSchemes, regQuery } from './windows';
import { readFortniteConfig } from './fortniteFiles';

/** Read-only: counts WHEA hardware errors, Fortnite crashes and unexpected shutdowns (last N days). */
export async function stabilityReport(days = 30): Promise<StabilityReport> {
  if (!isWin) return { ...parseStability('{}', days), available: false, verdict: 'unknown', message: 'Windows only: reads the Windows event log.' };
  const ms = days * 86400000;
  const ps = `$ErrorActionPreference='SilentlyContinue'; $s=(Get-Date).AddMilliseconds(-${ms});
$t={ param($e) @($e | ForEach-Object { [int64](([DateTimeOffset]$_.TimeCreated).ToUnixTimeMilliseconds()) }) };
$w=& $t (Get-WinEvent -FilterHashtable @{LogName='System';ProviderName='Microsoft-Windows-WHEA-Logger';StartTime=$s} -MaxEvents 500);
$c=& $t (Get-WinEvent -FilterHashtable @{LogName='Application';Id=1000,1001;StartTime=$s} -MaxEvents 2000 | Where-Object { $_.Message -match 'FortniteClient' });
$k=& $t (Get-WinEvent -FilterHashtable @{LogName='System';ProviderName='Microsoft-Windows-Kernel-Power';Id=41;StartTime=$s} -MaxEvents 500);
[pscustomobject]@{whea=$w;crash=$c;shutdown=$k} | ConvertTo-Json -Compress`;
  const r = await run('powershell', ['-NoProfile', '-NonInteractive', '-Command', ps], 45000);
  return parseStability(r.stdout.trim() || '{}', days);
}

/** Read-only: Fortnite's "Additional Command Line" from the Epic Games Launcher settings. */
export function launchArgsReport(): LaunchArgsReport {
  if (!isWin) return { found: false, path: null, raw: '', args: [], message: 'Windows only: reads the Epic Games Launcher settings.' };
  const base = path.join(process.env.LOCALAPPDATA ?? '', 'EpicGamesLauncher', 'Saved', 'Config');
  const candidates = ['Windows', 'WindowsEditor'].map((d) => path.join(base, d, 'GameUserSettings.ini'));
  for (const p of candidates) {
    let text: string;
    try { const buf = fs.readFileSync(p); text = buf[0] === 0xff && buf[1] === 0xfe ? buf.subarray(2).toString('utf16le') : buf.toString('utf8'); } catch { continue; }
    const raw = parseLaunchArgs(text) ?? '';
    const args = splitArgs(raw).map(classifyArg);
    const bad = args.filter((a) => a.status === 'harmful' || a.status === 'obsolete').length;
    return { found: true, path: p, raw, args, message: !args.length ? 'No extra launch arguments for Fortnite. Good: nothing overrides your in-game settings.' : bad ? `${bad} argument${bad > 1 ? 's' : ''} should be removed: Epic Games Launcher > Settings > Fortnite > Additional Command Line Arguments.` : 'No harmful launch arguments found.' };
  }
  return { found: false, path: null, raw: '', args: [], message: 'Epic Games Launcher settings file not found, so launch arguments could not be checked. Check by hand: Epic Games Launcher > Settings > Fortnite > Additional Command Line Arguments should normally be empty.' };
}

/** Snapshot of everything that can change FPS without TWECD: recorded with every benchmark. */
/** HAGS as Windows has it configured (takes effect after a restart). */
export async function hagsState(): Promise<string | null> {
  if (!isWin) return null;
  const v = await regQuery('HKLM\\SYSTEM\\CurrentControlSet\\Control\\GraphicsDrivers', 'HwSchMode');
  if (!v) return 'Windows default';
  const n = parseInt(v.data, 16);
  return n === 2 ? 'On' : n === 1 ? 'Off' : `value ${v.data}`;
}

export async function benchConditions(o: { driver: string | null; displayHz: number | null; admin: boolean | null; appVersion?: string | null }): Promise<BenchConditions> {
  let powerPlan: string | null = null;
  try { const g = await activeSchemeGuid(); powerPlan = (await listPowerSchemes()).find((s) => s.guid === g)?.name ?? g; } catch { /* unknown */ }
  let fortniteProfile: string | null = null; let frameCap: number | null = null;
  try { const f = readFortniteConfig(); fortniteProfile = f.found ? f.profile ?? 'custom' : null; frameCap = f.frameRateLimit ?? null; } catch { /* unknown */ }
  const hags = await hagsState().catch(() => null);
  return { appVersion: o.appVersion ?? null, hags, nvidiaDriver: o.driver, fortniteBuild: fortniteBuild(), powerPlan, fortniteProfile, frameCap, displayHz: o.displayHz, admin: o.admin };
}

export function fortniteBuild(): string | null {
  if (!isWin) return null;
  const dir = path.join(process.env.ProgramData ?? 'C:\\ProgramData', 'Epic', 'EpicGamesLauncher', 'Data', 'Manifests');
  try {
    for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.item'))) {
      try { const m = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')); if (m.AppName === 'Fortnite') return m.AppVersionString ?? null; } catch { /* skip */ }
    }
  } catch { /* launcher not installed */ }
  return null;
}
