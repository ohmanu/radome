/**
 * Web links (an issue, a MR in the forge, a CI run) open in the person's browser. The Tauri
 * webview ignores `target="_blank"`, so in the native window they go
 * through the `open_url` command (src-tauri/src/lib.rs).
 */

/** The URL to hand to the browser, or undefined for links that stay in the app. */
export function externalUrl(href: string | null | undefined): string | undefined {
  if (!href) return undefined;
  try {
    const u = new URL(href);
    return u.protocol === 'https:' || u.protocol === 'http:' || u.protocol === 'mailto:' ? u.href : undefined;
  } catch {
    return undefined;
  }
}

export async function openExternal(url: string): Promise<void> {
  if ('__TAURI_INTERNALS__' in window) {
    const { invoke } = await import('@tauri-apps/api/core');
    await invoke('open_url', { url });
  } else window.open(url, '_blank', 'noopener,noreferrer');
}

/** One listener for every link in the app; returns the way to remove it. */
export function handleExternalLinks(root: Document, onError: (e: Error) => void): () => void {
  const onClick = (e: MouseEvent) => {
    if (e.defaultPrevented || e.button !== 0) return;
    const a = (e.target as Element | null)?.closest?.('a[href]');
    const url = externalUrl(a?.getAttribute('href'));
    if (!url) return;
    e.preventDefault();
    openExternal(url).catch(onError);
  };
  root.addEventListener('click', onClick);
  return () => root.removeEventListener('click', onClick);
}
