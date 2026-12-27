/** The native window is minimized. The page cannot tell: WebView2 keeps it `visible`. */
export async function windowMinimized(): Promise<boolean> {
  if (document.visibilityState === 'hidden') return true;
  if (!('__TAURI_INTERNALS__' in window)) return false;
  const { getCurrentWindow } = await import('@tauri-apps/api/window');
  return getCurrentWindow()
    .isMinimized()
    .catch(() => false);
}

/**
 * Call `load` now and every `everyMs` while there is a window to see it in, one at a time. Coming
 * back to the window after a pause loads at once. Returns how to stop.
 */
export function pollWhileSeen(
  load: () => Promise<unknown>,
  everyMs: number,
  unseen: () => Promise<boolean> = windowMinimized,
): () => void {
  let stopped = false;
  let busy = false;
  let skipped = false;
  const run = async (first = false) => {
    if (busy || stopped) return;
    busy = true;
    try {
      skipped = !first && (await unseen());
      if (!skipped && !stopped) await load();
    } catch {
      /* the next round tries again */
    } finally {
      busy = false;
    }
  };
  const back = () => void (skipped && run());
  void run(true);
  const timer = setInterval(() => void run(), everyMs);
  window.addEventListener('focus', back);
  return () => {
    stopped = true;
    clearInterval(timer);
    window.removeEventListener('focus', back);
  };
}
