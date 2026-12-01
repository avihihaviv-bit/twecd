import type { ApplyItemResult, BaselineResult, Settings } from '../../shared/types';

/** Every automatic TWECD behaviour that re-applies changes by itself. Baseline turns all of them off. */
export const AUTO_SWITCHES: { key: keyof Settings; label: string; isOn: (s: Settings) => boolean }[] = [
  { key: 'autoMode', label: 'Auto Mode (re-applied Windows changes after every match)', isOn: (s) => s.autoMode },
  { key: 'autoLock', label: 'Auto FPS lock', isOn: (s) => s.autoLock },
  { key: 'autoBoost', label: 'Auto-Boost (closed apps when Fortnite started)', isOn: (s) => s.autoBoost },
  { key: 'recordMatches', label: 'Record every match (FPS capture during play)', isOn: (s) => s.recordMatches },
  { key: 'expKeep', label: 'Kept experiments (P-core affinity / priority on every launch)', isOn: (s) => s.expKeep.length > 0 },
  { key: 'autoProfileChosen', label: 'Auto Mode Fortnite profile', isOn: (s) => s.autoProfileChosen || s.autoProfile !== 'keep' },
];
export const BASELINE_SETTINGS: Partial<Settings> = { autoMode: false, autoLock: false, autoBoost: false, recordMatches: false, expKeep: [], autoProfileChosen: false, autoProfile: 'keep' };

/** Returns the PC to its state before TWECD: everything automatic off, every saved original restored. */
export async function runBaseline(d: {
  fortniteRunning: () => boolean;
  settings: () => Settings;
  saveSettings: (s: Settings) => void;
  restore: () => Promise<ApplyItemResult[]>;
  unkeepExperiments: (ids: Settings['expKeep']) => void;
  note: (action: string, detail: string) => void;
}): Promise<BaselineResult> {
  if (d.fortniteRunning()) throw new Error('Close Fortnite first: its settings file can only be restored while the game is closed.');
  const s = d.settings();
  const settingsOff = AUTO_SWITCHES.filter((x) => x.isOn(s)).map((x) => x.label);
  d.unkeepExperiments(s.expKeep);
  d.saveSettings({ ...s, ...BASELINE_SETTINGS }); // first, so nothing re-applies while restoring
  const results = await d.restore();
  const ok = results.filter((r) => r.status === 'success').length;
  d.note('Back to my original PC', `${settingsOff.length} automatic feature(s) turned off, ${ok}/${results.length} setting(s) restored.`);
  return { results, settingsOff };
}
