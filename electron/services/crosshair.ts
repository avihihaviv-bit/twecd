import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { isWin, run } from './exec';

/** Steam library folders from libraryfolders.vdf ("path" entries, with escaped backslashes). */
export function parseLibraryFolders(vdf: string): string[] {
  const out: string[] = [];
  for (const m of vdf.matchAll(/"path"\s+"([^"]+)"/gi)) out.push(m[1].replace(/\\\\/g, '\\'));
  return out;
}

/** The Crosshair X executable among a folder's files (never an uninstaller or helper). */
export function pickCrosshairExe(files: string[]): string | null {
  const exes = files.filter((f) => /\.exe$/i.test(f) && !/unins|setup|crash|helper|update/i.test(f));
  return exes.find((f) => /^crosshair\s*x\.exe$/i.test(f)) ?? exes.find((f) => /crosshair/i.test(f)) ?? null;
}

/** A shortcut (.lnk Start Menu/Desktop, .url Steam) named like Crosshair X. */
export function pickCrosshairShortcut(files: string[]): string | null {
  return files.find((f) => /crosshair\s*x/i.test(f) && /\.(lnk|url)$/i.test(f) && !/unins/i.test(f)) ?? null;
}

/** Microsoft Store app id from `Get-StartApps` JSON output. */
export function parseStartApps(json: string): string | null {
  try {
    const raw = JSON.parse(json || '[]');
    const list: { Name?: string; AppID?: string }[] = Array.isArray(raw) ? raw : [raw];
    const hit = list.find((a) => /crosshair\s*x/i.test(a.Name ?? '') && /^[\w.!{}\\-]+$/.test(a.AppID ?? ''));
    return hit?.AppID ?? null;
  } catch { return null; }
}

async function steamRoots(): Promise<string[]> {
  const roots = [path.join(process.env['ProgramFiles(x86)'] ?? 'C:\\Program Files (x86)', 'Steam'), path.join(process.env.ProgramFiles ?? 'C:\\Program Files', 'Steam')];
  const r = await run('reg', ['query', 'HKCU\\Software\\Valve\\Steam', '/v', 'SteamPath'], 5000);
  const m = r.stdout.match(/SteamPath\s+REG_SZ\s+(.+)/i);
  if (m) roots.unshift(m[1].trim().replace(/\//g, '\\'));
  return roots;
}

/**
 * Finds Crosshair X however it was installed: Steam (any library), a Start Menu/Desktop shortcut,
 * or the Microsoft Store. Returns what to open: an .exe, a shortcut, or "shell:AppsFolder\<id>".
 */
export async function findCrosshairX(): Promise<string | null> {
  if (!isWin) return null;
  const roots = await steamRoots();
  const libs = new Set<string>(roots);
  for (const root of roots) {
    try { parseLibraryFolders(fs.readFileSync(path.join(root, 'steamapps', 'libraryfolders.vdf'), 'utf8')).forEach((p) => libs.add(p)); } catch { /* no Steam here */ }
  }
  for (const lib of libs) {
    const dir = path.join(lib, 'steamapps', 'common', 'Crosshair X');
    try { const exe = pickCrosshairExe(fs.readdirSync(dir)); if (exe) return path.join(dir, exe); } catch { /* not in this library */ }
  }
  const home = os.homedir();
  const shortcutDirs = [
    path.join(home, 'Desktop'), path.join(home, 'OneDrive', 'Desktop'), path.join(process.env.PUBLIC ?? 'C:\\Users\\Public', 'Desktop'),
    path.join(process.env.APPDATA ?? '', 'Microsoft', 'Windows', 'Start Menu', 'Programs'),
    path.join(process.env.APPDATA ?? '', 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Steam'),
    path.join(process.env.ProgramData ?? 'C:\\ProgramData', 'Microsoft', 'Windows', 'Start Menu', 'Programs'),
  ];
  for (const d of shortcutDirs) {
    try { const f = pickCrosshairShortcut(fs.readdirSync(d)); if (f) return path.join(d, f); } catch { /* folder absent */ }
  }
  const sa = await run('powershell', ['-NoProfile', '-NonInteractive', '-Command', "Get-StartApps | Where-Object { $_.Name -match 'crosshair' } | Select-Object Name, AppID | ConvertTo-Json -Compress"], 15000);
  const id = parseStartApps(sa.stdout.trim());
  return id ? `shell:AppsFolder\\${id}` : null;
}

/** Any running process whose image name contains "crosshair" (Steam, Store and standalone builds differ). */
export async function isCrosshairRunning(): Promise<boolean> {
  if (!isWin) return false;
  const r = await run('tasklist', ['/fo', 'csv', '/nh'], 8000);
  return /^"[^"]*crosshair[^"]*\.exe"/im.test(r.stdout);
}
