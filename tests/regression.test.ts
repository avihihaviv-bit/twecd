import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { OptimizationId, RestorableItem } from '../shared/types';

// Pretend Windows + feed benchmark results from a queue (no real game here).
let fpsQueue: number[] = [];
vi.mock('../electron/services/exec', async (orig) => ({ ...(await orig<object>()), isWin: true }));
vi.mock('../electron/services/benchmark', () => ({
  runBenchmark: async () => { const f = fpsQueue.shift() ?? null; return { avgFps: f, low1: f === null ? null : f * 0.6, low01: null, frameTimeStdMs: null }; },
}));

const { ExperimentsLab, revertExperiments, revertDef, LIVE_REVERT } = await import('../electron/services/experiments');
const { JsonStore } = await import('../electron/services/store');
const { ExpRunSchema, ExpKeepSchema } = await import('../electron/validation');

function fakeOpt(initial: OptimizationId[]) {
  const applied = new Set(initial);
  const calls = { restore: [] as OptimizationId[][], apply: [] as OptimizationId[][] };
  return {
    calls, applied,
    restorable: (): RestorableItem[] => [...applied].map((id) => ({ id, title: id, detail: '' })),
    restore: async (ids?: OptimizationId[]) => { calls.restore.push(ids ?? []); (ids ?? []).forEach((i) => applied.delete(i)); return (ids ?? []).map((id) => ({ id, title: id, status: 'success' as const, message: '' })); },
    apply: async (req: { ids: OptimizationId[] }) => { calls.apply.push(req.ids); req.ids.forEach((i) => applied.add(i)); return { results: req.ids.map((id) => ({ id, title: id, status: 'success' as const, message: '' })), backupSaved: true, restorePoint: null }; },
  };
}
const hub = (running: boolean) => ({ latest: { fortnite: { running, pid: running ? 4242 : null } } }) as never;
let dir = '';
const lab = (opt: ReturnType<typeof fakeOpt>, running = true) => new ExperimentsLab(new JsonStore(dir, 'exp.json', { states: {}, originals: {} }), hub(running), () => null, () => undefined, () => undefined, opt);
const noop = () => undefined;

beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'twecd-rf-')); fpsQueue = []; });

describe('Regression Finder: experiment list', () => {
  it('creates one test per applied TWECD change, live ones automatic, restart ones guided', () => {
    const defs = revertExperiments([{ id: 'power-plan-high', title: '', detail: '' }, { id: 'hags-on', title: '', detail: '' }, { id: 'fortnite-max-fps', title: '', detail: '' }]);
    expect(defs.map((d) => d.id)).toEqual(['revert:all', 'revert:power-plan-high', 'revert:fortnite-max-fps', 'revert:hags-on']);
    expect(revertDef('revert:power-plan-high').kind).toBe('software');
    expect(revertDef('revert:hags-on').kind).toBe('guided');
    expect(revertDef('revert:fortnite-max-fps').restart).toBe(true);
  });
  it('nothing applied -> no tests (TWECD is not the cause)', () => expect(revertExperiments([])).toEqual([]));
  it('IPC accepts only known revert ids', () => {
    expect(ExpRunSchema.parse({ id: 'revert:power-plan-high', phase: 'A' }).id).toBe('revert:power-plan-high');
    expect(ExpRunSchema.parse({ id: 'revert:all', phase: 'B' }).id).toBe('revert:all');
    expect(() => ExpRunSchema.parse({ id: 'revert:disable-defender', phase: 'A' })).toThrow();
    expect(() => ExpRunSchema.parse({ id: 'revert:clean-temp-files', phase: 'A' })).toThrow();
    expect(() => ExpKeepSchema.parse({ id: 'revert:power-plan-high', keep: true })).toThrow();
  });
  it('live set never includes security or Windows Update items', () => expect(LIVE_REVERT.join(' ')).not.toMatch(/defender|firewall|update/i));
});

describe('Regression Finder: run logic', () => {
  it('faster WITHOUT the change -> stays restored, reported harmful, not re-applied', async () => {
    const opt = fakeOpt(['power-plan-high']); const l = lab(opt);
    fpsQueue = [500, 502, 501];
    await l.runPhase('revert:power-plan-high', 'A', noop, 3, 1);
    fpsQueue = [560, 562, 561];
    const st = await l.runPhase('revert:power-plan-high', 'B', noop, 3, 1);
    expect(st.verdict?.status).toBe('improved');
    expect(st.restored).toBe(true);
    expect(opt.calls.restore).toEqual([['power-plan-high']]);
    expect(opt.calls.apply).toEqual([]);
    expect(l.harmful()).toEqual(['power-plan-high']);
  });
  it('no difference -> TWECD change is re-applied', async () => {
    const opt = fakeOpt(['game-mode-on']); const l = lab(opt);
    fpsQueue = [500, 502, 501];
    await l.runPhase('revert:game-mode-on', 'A', noop, 3, 1);
    fpsQueue = [501, 500, 502];
    const st = await l.runPhase('revert:game-mode-on', 'B', noop, 3, 1);
    expect(st.verdict?.status).toBe('same');
    expect(opt.calls.apply).toEqual([['game-mode-on']]);
    expect(opt.applied.has('game-mode-on')).toBe(true);
    expect(l.harmful()).toEqual([]);
  });
  it('failed measurement in phase B puts the change back', async () => {
    const opt = fakeOpt(['game-mode-on']); const l = lab(opt);
    fpsQueue = [500, 502, 501];
    await l.runPhase('revert:game-mode-on', 'A', noop, 3, 1);
    fpsQueue = []; // no FPS measured
    await expect(l.runPhase('revert:game-mode-on', 'B', noop, 3, 1)).rejects.toThrow(/not measured/);
    expect(opt.applied.has('game-mode-on')).toBe(true);
  });
  it('Fortnite not running -> nothing changed, nothing measured', async () => {
    const opt = fakeOpt(['game-mode-on']); const l = lab(opt, false);
    await expect(l.runPhase('revert:game-mode-on', 'A', noop, 3, 1)).rejects.toThrow(/Start Fortnite/);
    expect(opt.calls.restore).toEqual([]); expect(opt.calls.apply).toEqual([]);
  });
  it('restart-type change: phase B first restores and asks for a restart, then measures', async () => {
    const opt = fakeOpt(['hags-on']); const l = lab(opt);
    fpsQueue = [500, 502, 501];
    await l.runPhase('revert:hags-on', 'A', noop, 3, 1);
    const step1 = await l.runPhase('revert:hags-on', 'B', noop, 3, 1);
    expect(step1.restored).toBe(true); expect(step1.note).toMatch(/Restart the PC/); expect(step1.b).toEqual([]);
    fpsQueue = [500, 501, 502];
    const step2 = await l.runPhase('revert:hags-on', 'B', noop, 3, 1);
    expect(step2.verdict?.status).toBe('same');
    expect(opt.calls.apply).toEqual([]); // re-applying HAGS needs a restart: left to the user
  });
});

const { addExperiments } = await import('../electron/services/experiments');
describe('Find what helps (add one change at a time)', () => {
  it('offers only live changes that are not applied and not harmful', () => {
    const ids = addExperiments([{ id: 'power-plan-high', title: '', detail: '' }], ['game-mode-on']).map((d) => d.id);
    expect(ids).not.toContain('add:power-plan-high');
    expect(ids).not.toContain('add:game-mode-on');
    expect(ids).toContain('add:game-capture-off');
    expect(ids.every((i) => !/visual|fortnite-max-fps|clean-temp/.test(i))).toBe(true);
    expect(ids).toContain('add:hags-on'); // restart-type: offered as a guided test
  });
  it('IPC accepts only addable ids', () => {
    expect(ExpRunSchema.parse({ id: 'add:power-plan-high', phase: 'A' }).id).toBe('add:power-plan-high');
    expect(() => ExpRunSchema.parse({ id: 'add:clean-temp-files', phase: 'A' })).toThrow();
    expect(() => ExpRunSchema.parse({ id: 'add:disable-defender', phase: 'A' })).toThrow();
  });
  it('measured gain -> change stays applied', async () => {
    const opt = fakeOpt([]); const l = lab(opt);
    fpsQueue = [500, 502, 501]; await l.runPhase('add:power-plan-high', 'A', noop, 3, 1);
    fpsQueue = [560, 561, 562]; const st = await l.runPhase('add:power-plan-high', 'B', noop, 3, 1);
    expect(st.verdict?.status).toBe('improved'); expect(st.applied).toBe(true);
    expect(opt.applied.has('power-plan-high')).toBe(true); expect(opt.calls.restore).toEqual([]);
  });
  it('no gain -> removed again', async () => {
    const opt = fakeOpt([]); const l = lab(opt);
    fpsQueue = [500, 502, 501]; await l.runPhase('add:game-mode-on', 'A', noop, 3, 1);
    fpsQueue = [501, 500, 502]; const st = await l.runPhase('add:game-mode-on', 'B', noop, 3, 1);
    expect(st.verdict?.status).toBe('same'); expect(opt.applied.has('game-mode-on')).toBe(false);
  });
  it('failed measurement in B -> removed again', async () => {
    const opt = fakeOpt([]); const l = lab(opt);
    fpsQueue = [500, 502, 501]; await l.runPhase('add:game-mode-on', 'A', noop, 3, 1);
    fpsQueue = [];
    await expect(l.runPhase('add:game-mode-on', 'B', noop, 3, 1)).rejects.toThrow(/not measured/);
    expect(opt.applied.has('game-mode-on')).toBe(false);
  });
  it('phase A removes the change if it is on, so A is really "without"', async () => {
    const opt = fakeOpt(['game-mode-on']); const l = lab(opt);
    fpsQueue = [500, 502, 501]; await l.runPhase('add:game-mode-on', 'A', noop, 3, 1);
    expect(opt.applied.has('game-mode-on')).toBe(false);
  });
});

const { conditionsDiff } = await import('../shared/perf');
describe('Restart-type forward tests (HAGS)', () => {
  it('step 1 turns it on and asks for a restart without measuring; step 2 measures', async () => {
    const opt = fakeOpt([]); const l = lab(opt);
    fpsQueue = [500, 502, 501]; await l.runPhase('add:hags-on', 'A', noop, 3, 1);
    const s1 = await l.runPhase('add:hags-on', 'B', noop, 3, 1);
    expect(s1.restored).toBe(true); expect(s1.b).toEqual([]); expect(s1.note).toMatch(/Restart the PC/);
    expect(opt.applied.has('hags-on')).toBe(true);
    fpsQueue = [560, 562, 561]; const s2 = await l.runPhase('add:hags-on', 'B', noop, 3, 1);
    expect(s2.verdict?.status).toBe('improved'); expect(opt.applied.has('hags-on')).toBe(true);
  });
  it('no gain -> restored and tells to restart again', async () => {
    const opt = fakeOpt([]); const l = lab(opt);
    fpsQueue = [500, 502, 501]; await l.runPhase('add:hags-on', 'A', noop, 3, 1);
    await l.runPhase('add:hags-on', 'B', noop, 3, 1);
    fpsQueue = [501, 500, 502]; const s = await l.runPhase('add:hags-on', 'B', noop, 3, 1);
    expect(s.verdict?.status).toBe('same'); expect(opt.applied.has('hags-on')).toBe(false); expect(s.note).toMatch(/Restart the PC/);
  });
  it('schema accepts the restart-type ids', () => expect(ExpRunSchema.parse({ id: 'add:hags-on', phase: 'B' }).id).toBe('add:hags-on'));
  it('benchmark comparison shows a HAGS and version change', () => {
    const base = { nvidiaDriver: '621.01', fortniteBuild: 'x', powerPlan: 'p', fortniteProfile: null, frameCap: 0, displayHz: 320, admin: true };
    const r = (c: object) => ({ scenario: '1v1', conditions: { ...base, ...c } }) as never;
    const d = conditionsDiff(r({ hags: 'On', appVersion: '1.14.0' }), r({ hags: 'Windows default', appVersion: '1.15.0' }));
    expect(d.changes.map((c) => c.field)).toEqual(['Hardware-accelerated GPU scheduling', 'TWECD version']);
    expect(d.fair).toBe(true);
  });
});
