import { afterEach, describe, expect, it, vi } from 'vitest';
import { begin, BUDGET, end, perfReport, record, resetPerf } from './perf.ts';

const now = vi.spyOn(performance, 'now');
const at = (ms: number) => now.mockReturnValue(ms);
const sync = (f: () => void) => f();

afterEach(() => resetPerf());

describe('RNF-01 measurements', () => {
  it('measures from the latest switch request when asked to restart', () => {
    at(100);
    begin('switch', { restart: true });
    at(150);
    begin('switch', { restart: true });
    at(180);
    end('switch', sync);
    expect(perfReport().switch).toMatchObject({ n: 1, p95: 30, ok: true });
  });

  it('measures the HUD from the oldest event it has not shown yet', () => {
    at(0);
    begin('hud');
    at(200);
    begin('hud');
    at(260);
    end('hud', sync);
    expect(perfReport().hud.p95).toBe(260);
  });

  it('ignores an end without a begin, so re-renders do not count', () => {
    end('switch', sync);
    end('hud', sync);
    expect(perfReport().switch.n).toBe(0);
  });

  it('flags a metric whose p95 is over budget, and warns about each slow one', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    for (let i = 0; i < 99; i++) record('switch', 20);
    record('switch', BUDGET.switch + 50);
    expect(perfReport().switch).toMatchObject({ ok: true, max: 150 });
    for (let i = 0; i < 5; i++) record('switch', BUDGET.switch + 50);
    expect(perfReport().switch.ok).toBe(false);
    expect(warn).toHaveBeenCalledTimes(6);
    warn.mockRestore();
  });
});
