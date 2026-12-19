/**
 * RNF-01 in the running app: how long startup, a session or tab switch, and a HUD update take,
 * measured until the frame after the change is painted. `window.radomePerf()` returns the
 * report; a measurement over budget is logged as a warning.
 */
export const BUDGET = { startup: 1500, switch: 100, hud: 500 } as const;
export type Metric = keyof typeof BUDGET;

export interface MetricReport {
  n: number;
  p50: number;
  p95: number;
  max: number;
  budget: number;
  ok: boolean;
}

const KEEP = 200;
const samples: Record<Metric, number[]> = { startup: [], switch: [], hud: [] };
const pending: Partial<Record<Metric, number>> = {};

/**
 * Starts a measurement. `restart` measures from the latest begin (a second click on another
 * session); without it the oldest unfinished one counts (the first event the HUD has not shown).
 */
export function begin(m: Metric, o: { at?: number; restart?: boolean } = {}) {
  const at = o.at ?? performance.now();
  if (o.restart || pending[m] === undefined) pending[m] = at;
}

/** Ends a measurement once the next frame is painted. Without a begin it does nothing. */
export function end(m: Metric, afterPaint: (f: () => void) => void = nextPaint) {
  const t = pending[m];
  if (t === undefined) return;
  delete pending[m];
  afterPaint(() => record(m, performance.now() - t));
}

/** A rAF runs before the paint; a task queued from it runs after. */
function nextPaint(f: () => void) {
  requestAnimationFrame(() => setTimeout(f, 0));
}

export function record(m: Metric, ms: number) {
  const s = samples[m];
  s.push(ms);
  if (s.length > KEEP) s.shift();
  if (ms > BUDGET[m]) console.warn(`RNF-01: ${m} tardó ${Math.round(ms)} ms (límite ${BUDGET[m]} ms)`);
}

const pct = (xs: number[], p: number) => {
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))] ?? 0;
};
const round = (x: number) => Math.round(x * 10) / 10;

export function perfReport(): Record<Metric, MetricReport> {
  const out = {} as Record<Metric, MetricReport>;
  for (const m of Object.keys(BUDGET) as Metric[]) {
    const s = samples[m];
    const p95 = pct(s, 95);
    out[m] = {
      n: s.length,
      p50: round(pct(s, 50)),
      p95: round(p95),
      max: round(s.length ? Math.max(...s) : 0),
      budget: BUDGET[m],
      ok: p95 <= BUDGET[m],
    };
  }
  return out;
}

/** For tests. */
export function resetPerf() {
  for (const m of Object.keys(BUDGET) as Metric[]) {
    samples[m].length = 0;
    delete pending[m];
  }
}

if (typeof window !== 'undefined')
  (window as unknown as { radomePerf: typeof perfReport }).radomePerf = perfReport;
