import type { AgentProcess, Launcher, LaunchOptions } from './runner.ts';
import type { Signal } from './types.ts';

/**
 * Fake engine for tests: records every launch and lets the test play signals into it,
 * exactly as an engine's JSONL would arrive.
 */
export class FakeEngine {
  readonly runs: FakeRun[] = [];
  readonly launcher: Launcher = (o) => {
    const run = new FakeRun(o);
    this.runs.push(run);
    return run;
  };
  get last(): FakeRun {
    const r = this.runs.at(-1);
    if (!r) throw new Error('no runs');
    return r;
  }
}

export class FakeRun implements AgentProcess {
  readonly opts: LaunchOptions;
  readonly pid = 777;
  stopped = false;
  readonly finished: Promise<void>;
  private resolve!: () => void;
  private over = false;

  constructor(opts: LaunchOptions) {
    this.opts = opts;
    this.finished = new Promise((r) => (this.resolve = r));
  }

  /** Play signals; a final done/error ends the run. */
  play(...signals: Signal[]): void {
    for (const s of signals) {
      if (this.over || this.stopped) return;
      this.opts.onSignal(s);
      if (s.kind === 'done' || s.kind === 'error') this.end();
    }
  }

  stop(): void {
    this.stopped = true;
    this.end();
  }

  private end() {
    this.over = true;
    this.resolve();
  }
}
