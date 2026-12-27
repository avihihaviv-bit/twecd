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

import { addCpuSnapshot, topCpu } from '../electron/services/monitor';
describe('Who uses the CPU during a match', () => {
  it('groups by name, ignores Fortnite and Idle, ranks by average', () => {
    const acc = new Map();
    addCpuSnapshot(acc, [{ name: 'FortniteClient-Win64-Shipping.exe', cpuPercent: 40 }, { name: 'Idle', cpuPercent: 20 }, { name: 'chrome.exe', cpuPercent: 6 }, { name: 'chrome.exe', cpuPercent: 4 }, { name: 'MsMpEng.exe', cpuPercent: 2 }]);
    addCpuSnapshot(acc, [{ name: 'chrome.exe', cpuPercent: 2 }, { name: 'MsMpEng.exe', cpuPercent: 30 }]);
    const t = topCpu(acc, 2);
    expect(t.map((x) => x.name)).toEqual(['MsMpEng.exe', 'chrome.exe']);
    expect(t[0]).toEqual({ name: 'MsMpEng.exe', avgPct: 16, maxPct: 30 });
    expect(t[1].avgPct).toBe(6);
  });
  it('report lists them', () => {
    const t = buildReport({ ...base, session: { startedAt: 0, durationSec: 600, endedAt: 1, avgFps: 255, low1: null, maxFps: 410, minFps: 1, stabilityScore: null, loads: [], diagnosis: [], fpsSamples: 900, topCpu: [{ name: 'MsMpEng.exe', avgPct: 16, maxPct: 30 }] } as never });
    expect(t).toMatch(/MsMpEng\.exe 16\.0\/30/);
  });
});

import { findOverlays } from '../electron/services/windows';
describe('Report: memory and background recorders', () => {
  it('lists top memory by app and the recorders running', () => {
    const procs = [{ name: 'chrome.exe', memMB: 3000 }, { name: 'chrome.exe', memMB: 2120 }, { name: 'MedalEncoder.exe', memMB: 400 }, { name: 'SteelSeriesCaptureSvc.exe', memMB: 300 }];
    const t = buildReport({ ...base, procs, recorders: findOverlays(procs) });
    expect(t).toMatch(/Top memory now: chrome\.exe 5\.0 GB/);
    expect(t).toMatch(/Background recorders \/ overlays now: MedalEncoder\.exe, SteelSeriesCaptureSvc\.exe/);
  });
});
