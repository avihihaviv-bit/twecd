import { describe, expect, it } from 'vitest';
import { buildReport } from '../electron/services/diagReport';

const base = {
  version: '1.17.0', info: null, settings: { autoMode: false, autoLock: false, autoBoost: false, recordMatches: false, expKeep: [] } as never,
  restorable: [], fortnite: { found: true, path: 'C:\\Users\\Avi\\AppData\\x.ini', settings: [{ key: 'PreferredFeatureLevel', label: 'Rendering Mode', current: 'DX12', recommended: 'Performance', ok: false, note: '' }], notes: [], frameRateLimit: 0, profile: null },
  hags: 'On', powerPlan: 'Balanced', bios: null, stability: null, launch: null, live: null, session: null,
  benches: [{ id: '1', label: 'x', ts: 0, scenario: '1v1', avgFps: 512, low1: 300, maxFps: 600, avgCpu: 40, avgGpu: 60, pingAvg: 20, pingHost: '192.168.1.1' }] as never, harmful: [],
};
describe('Support report', () => {
  it('contains the key facts', () => {
    const t = buildReport(base);
    expect(t).toMatch(/\[X\] Rendering Mode: DX12/);
    expect(t).toMatch(/HAGS: On/);
    expect(t).toMatch(/1v1 "x" avg 512 1% 300 max 600/);
  });
  it('strips the home folder and IP addresses', () => {
    const t = buildReport({ ...base, launch: { found: true, path: null, raw: '-connect 10.0.0.5 C:\\Users\\Avi\\x', args: [], message: '' } }, 'C:\\Users\\Avi');
    expect(t).not.toMatch(/Avi/); expect(t).not.toMatch(/10\.0\.0\.5/); expect(t).toMatch(/<ip>/);
  });
  it('says plainly when nothing was measured', () => expect(buildReport(base)).toMatch(/no match recorded yet/));
  it('separates "no FPS captured" from "no match"', () => expect(buildReport({ ...base, session: { durationSec: 600, endedAt: null, avgFps: null, fpsSamples: 0 } as never })).toMatch(/match in progress: 10 min, 0 FPS samples: no FPS was captured/));
});
