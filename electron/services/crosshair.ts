import fs from 'node:fs';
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

/** Finds Crosshair X in the Steam libraries. Returns null when it is not installed through Steam. */
export function findCrosshairX(): string | null {
  if (!isWin) return null;
  const steamRoots = [path.join(process.env['ProgramFiles(x86)'] ?? 'C:\\Program Files (x86)', 'Steam'), path.join(process.env.ProgramFiles ?? 'C:\\Program Files', 'Steam')];
  const libs = new Set<string>(steamRoots);
  for (const root of steamRoots) {
    try { parseLibraryFolders(fs.readFileSync(path.join(root, 'steamapps', 'libraryfolders.vdf'), 'utf8')).forEach((p) => libs.add(p)); } catch { /* no Steam here */ }
  }
  for (const lib of libs) {
    const dir = path.join(lib, 'steamapps', 'common', 'Crosshair X');
    try { const exe = pickCrosshairExe(fs.readdirSync(dir)); if (exe) return path.join(dir, exe); } catch { /* not in this library */ }
  }
  return null;
}

export async function isProcessRunning(exePath: string): Promise<boolean> {
  if (!isWin) return false;
  const name = path.basename(exePath);
  if (!/^[\w .()-]+\.exe$/i.test(name)) return false;
  const r = await run('tasklist', ['/fi', `IMAGENAME eq ${name}`, '/fo', 'csv', '/nh'], 8000);
  return r.stdout.toLowerCase().includes(`"${name.toLowerCase()}"`);
}
