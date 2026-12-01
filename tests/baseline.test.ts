import { describe, expect, it } from 'vitest';
import type { Settings } from '../shared/types';
import { runBaseline } from '../electron/services/baseline';
import { AutoMode } from '../electron/services/autoMode';

const on = { autoMode: true, autoLock: true, autoLockTarget: 500, autoBoost: true, recordMatches: true, expKeep: ['pcore-affinity'], autoProfile: 'high-fps', autoProfileChosen: true } as unknown as Settings;
function deps(running = false) {
  let s = { ...on };
  const calls = { restore: 0, unkeep: [] as string[] };
  return {
    calls, get: () => s,
    d: {
      fortniteRunning: () => running, settings: () => s, saveSettings: (n: Settings) => { s = n; },
      restore: async () => { calls.restore++; return [{ id: 'power-plan-high' as const, title: 'Power plan', status: 'success' as const, message: 'ok' }]; },
      unkeepExperiments: (ids: string[]) => { calls.unkeep.push(...ids); }, note: () => undefined,
    },
  };
}

describe('Back to my original PC', () => {
  it('turns every automatic feature off and restores everything', async () => {
    const x = deps();
    const r = await runBaseline(x.d as never);
    const s = x.get();
    expect([s.autoMode, s.autoLock, s.autoBoost, s.recordMatches, s.autoProfileChosen]).toEqual([false, false, false, false, false]);
    expect(s.expKeep).toEqual([]); expect(s.autoProfile).toBe('keep');
    expect(x.calls.restore).toBe(1); expect(x.calls.unkeep).toEqual(['pcore-affinity']);
    expect(r.settingsOff.length).toBe(6); expect(r.results).toHaveLength(1);
  });
  it('refuses while Fortnite runs and changes nothing', async () => {
    const x = deps(true);
    await expect(runBaseline(x.d as never)).rejects.toThrow(/Close Fortnite/);
    expect(x.get().autoMode).toBe(true); expect(x.calls.restore).toBe(0);
  });
  it('afterwards Auto Mode applies nothing (changes stay undone)', async () => {
    const x = deps(); await runBaseline(x.d as never);
    let applied = 0;
    const opt = { apply: async () => { applied++; return { results: [], backupSaved: true, restorePoint: null }; }, note: () => undefined } as never;
    await new AutoMode(opt, x.get, () => false, () => null, '/nonexistent', () => undefined).run('after match');
    expect(applied).toBe(0);
  });
});
