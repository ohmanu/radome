import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mergeAgents } from './agent-list.ts';
import { pollWhileSeen } from './poll.ts';
import type { AgentRun } from '@radome/protocol';

let target: EventTarget;
beforeEach(() => {
  vi.useFakeTimers();
  target = new EventTarget();
  vi.stubGlobal('window', target);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('pollWhileSeen', () => {
  it('stops asking while the window is minimized and catches up on return', async () => {
    let minimized = false;
    const load = vi.fn(async () => undefined);
    const stop = pollWhileSeen(load, 1000, async () => minimized);
    await vi.advanceTimersByTimeAsync(2000);
    expect(load).toHaveBeenCalledTimes(3);
    minimized = true;
    await vi.advanceTimersByTimeAsync(5000);
    expect(load).toHaveBeenCalledTimes(3);
    minimized = false;
    target.dispatchEvent(new Event('focus'));
    await vi.advanceTimersByTimeAsync(0);
    expect(load).toHaveBeenCalledTimes(4);
    // Focus alone, with nothing skipped, asks nothing.
    target.dispatchEvent(new Event('focus'));
    await vi.advanceTimersByTimeAsync(0);
    expect(load).toHaveBeenCalledTimes(4);
    stop();
    await vi.advanceTimersByTimeAsync(5000);
    expect(load).toHaveBeenCalledTimes(4);
  });

  it('never overlaps a slow load, and a failed one does not stop it', async () => {
    let done: (() => void) | undefined;
    const load = vi.fn(() => new Promise<void>((r) => (done = r)));
    const stop = pollWhileSeen(load, 1000, async () => false);
    await vi.advanceTimersByTimeAsync(3500);
    expect(load).toHaveBeenCalledTimes(1);
    load.mockImplementation(async () => Promise.reject(new Error('sin conexión')));
    done!();
    await vi.advanceTimersByTimeAsync(2000);
    expect(load).toHaveBeenCalledTimes(3);
    stop();
  });
});

describe('mergeAgents', () => {
  const a = (id: string, startedAt: string, text = '') => ({ id, startedAt, text }) as AgentRun;
  it('replaces the changed ones, adds the new ones in order and keeps the rest as they were', () => {
    const list = [a('b-1', '1'), a('b-2', '2')];
    const out = mergeAgents(list, [a('b-3', '3'), a('b-1', '1', 'hola')]);
    expect(out.map((x) => `${x.id}${x.text}`)).toEqual(['b-1hola', 'b-2', 'b-3']);
    expect(out[1]).toBe(list[1]);
  });
});
