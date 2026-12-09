import { watch, type FSWatcher } from 'node:fs';
import { indexable } from './files.ts';

export interface WatchOptions {
  /** Quiet time before reindexing a burst of changes. */
  debounceMs?: number;
  onChange: (paths: string[]) => void;
  onError?: (e: Error) => void;
}

/**
 * Recursive watcher of a project (RF-M6-06). Collects the indexable paths that change and
 * reports them once things go quiet; the index then rehashes only those files.
 */
export function watchProject(root: string, o: WatchOptions): { close(): void } {
  const pending = new Set<string>();
  let timer: NodeJS.Timeout | undefined;
  let w: FSWatcher | undefined;
  const flush = () => {
    timer = undefined;
    const paths = [...pending];
    pending.clear();
    if (paths.length) o.onChange(paths);
  };
  try {
    w = watch(root, { recursive: true }, (_event, file) => {
      if (!file) return;
      const p = file.toString().replaceAll('\\', '/');
      if (!indexable(p)) return;
      pending.add(p);
      clearTimeout(timer);
      timer = setTimeout(flush, o.debounceMs ?? 500);
    });
    w.on('error', (e) => o.onError?.(e));
  } catch (e) {
    o.onError?.(e as Error);
  }
  return {
    close() {
      clearTimeout(timer);
      w?.close();
    },
  };
}
