import { t, type ThemeId } from '@radome/ui';
import { renderMarkdown, type RenderedDoc, type TocEntry } from '@radome/ui/markdown';
import { useEffect, useLayoutEffect, useState, type MouseEvent, type RefObject } from 'react';
import type { DaemonClient } from './daemon-client.ts';
import { docReaders, readersLine } from './usage-text.ts';
import { externalUrl } from './links.ts';

/**
 * A document of the project rendered (RF-M7-01): Markdown with its images and Mermaid
 * diagrams, or a task's YAML and JSON as highlighted code. Links to other documents ask
 * `onGo`; web links go to the browser (links.ts). The page on screen stays until the next one
 * is ready: no blank frame.
 */
export interface DocTarget {
  path: string;
  anchor: string;
  /** Another checkout than the session's (a task's worktree). */
  dir?: string | undefined;
}

export interface ShownInfo {
  path: string;
  mtime: string;
  toc: TocEntry[];
}

const DOC = /\.(md|markdown)$/i;
const READABLE = /\.(md|markdown|ya?ml|json)$/i;

/** `rel` seen from the document at `from` (both relative to the project, with `/`). */
export function resolveDocPath(from: string, rel: string): string {
  const base = rel.startsWith('/') ? [] : from.split('/').slice(0, -1);
  for (const seg of rel.replace(/^\/+/, '').split('/')) {
    if (seg === '..') base.pop();
    else if (seg && seg !== '.') base.push(seg);
  }
  return base.join('/');
}

/** `path#anchor` → its parts, with the anchor decoded. */
export function splitTarget(target: string): { path: string; anchor: string } {
  const i = target.indexOf('#');
  if (i < 0) return { path: target, anchor: '' };
  let anchor = target.slice(i + 1);
  try {
    anchor = decodeURIComponent(anchor);
  } catch {
    // keep it as written
  }
  return { path: target.slice(0, i), anchor };
}

/** YAML and JSON are shown as code; Markdown as it is. */
export function asMarkdown(path: string, text: string): string {
  if (DOC.test(path)) return text;
  const lang = /\.json$/i.test(path) ? 'json' : 'yaml';
  const fence = text.includes('```') ? '~~~~' : '```';
  return `${fence}${lang}\n${text.replace(/\s+$/, '')}\n${fence}\n`;
}

interface Shown extends RenderedDoc {
  path: string;
  mtime: string;
}

export function DocReader({
  client,
  sessionId,
  theme,
  target,
  reload = 0,
  articleRef,
  onGo,
  onShown,
}: {
  client: DaemonClient;
  sessionId: string;
  theme: ThemeId;
  target: DocTarget | undefined;
  reload?: number;
  articleRef: RefObject<HTMLElement | null>;
  onGo: (t: DocTarget) => void;
  onShown?: (info: ShownInfo) => void;
}) {
  const [shown, setShown] = useState<Shown | undefined>();
  const [error, setError] = useState<string | undefined>();
  const [note, setNote] = useState<string | undefined>();
  /** Who analysed this document through the memory, and when (RF-M7-05). */
  const [analysed, setAnalysed] = useState('');
  const scope = target?.dir ? { dir: target.dir } : { sessionId };

  useEffect(() => {
    setNote(undefined);
    if (!target) return;
    let live = true;
    client
      .call('docs.read', { ...scope, path: target.path })
      .then(async (r) => {
        const out = await renderMarkdown(asMarkdown(r.path, r.text), {
          theme: theme === 'radome-eink-hc' ? 'contrast' : 'light',
        });
        if (!live) return;
        setShown({ ...out, path: r.path, mtime: r.mtime });
        setError(undefined);
        onShown?.({ path: r.path, mtime: r.mtime, toc: out.toc });
        client
          .call('memory.usage', { ...scope, path: r.path })
          .then((u) => live && setAnalysed(readersLine(docReaders(u.sections))))
          .catch(() => live && setAnalysed(''));
      })
      .catch((e: Error) => live && setError(e.message));
    return () => {
      live = false;
    };
    // `scope` and `onShown` follow the target; reading again on their identity would loop.
  }, [client, sessionId, target?.dir, target?.path, theme, reload]);

  // Once on screen: images from the project, diagrams, and the anchor asked for.
  useLayoutEffect(() => {
    const el = articleRef.current;
    if (!el || !shown) return;
    let live = true;
    const anchor = target?.path === shown.path ? target.anchor : '';
    // Diagrams and images grow the page above the anchor: place it again once they are in.
    const place = () => {
      const at = anchor ? el.querySelector(`[id="${CSS.escape(anchor)}"]`) : null;
      if (at) at.scrollIntoView({ block: 'start' });
      return !!at;
    };
    for (const img of el.querySelectorAll('img')) {
      const src = img.getAttribute('src') ?? '';
      if (!src || externalUrl(src) || src.startsWith('data:')) continue;
      img.removeAttribute('src');
      client
        .call('docs.asset', { ...scope, path: resolveDocPath(shown.path, splitTarget(src).path) })
        .then((a) => {
          if (!live) return;
          if (anchor) img.addEventListener('load', place, { once: true });
          img.src = a.url;
        })
        .catch(() => live && (img.alt = `${img.alt} (${t('no se pudo cargar {src}', { src })})`));
    }
    if (!place()) el.scrollTop = 0;
    if (shown.diagrams) void drawDiagrams(el, () => live).then(() => live && anchor && place());
    return () => {
      live = false;
    };
    // The anchor is applied when the document changes; same-page anchors scroll on click.
  }, [shown]);

  const onLink = (e: MouseEvent<HTMLElement>) => {
    const a = (e.target as Element).closest('a[href]');
    const href = a?.getAttribute('href');
    if (!href || !shown || externalUrl(href)) return; // web links: the browser (links.ts)
    e.preventDefault();
    const tg = splitTarget(href);
    if (!tg.path)
      return articleRef.current
        ?.querySelector(`[id="${CSS.escape(tg.anchor)}"]`)
        ?.scrollIntoView({ block: 'start' });
    const path = resolveDocPath(shown.path, tg.path);
    if (READABLE.test(path)) return onGo({ path, anchor: tg.anchor, dir: target?.dir });
    setNote(t('{path} no es un documento: ábrelo desde una terminal.', { path }));
  };

  return (
    <article className="dv-doc" ref={articleRef} onClick={onLink}>
      {error ? <p className="rail-err">{error}</p> : note ? <p className="dv-note">{note}</p> : null}
      {analysed ? <p className="dv-analysed">{t('Analizado por {readers}', { readers: analysed })}</p> : null}
      {shown?.frontmatter ? (
        <dl className="dv-front">
          {Object.entries(shown.frontmatter).map(([k, v]) => (
            <div key={k}>
              <dt>{k}</dt>
              <dd>{typeof v === 'string' ? v : JSON.stringify(v)}</dd>
            </div>
          ))}
        </dl>
      ) : null}
      {shown ? <div className="md" dangerouslySetInnerHTML={{ __html: shown.html }} /> : null}
    </article>
  );
}

let diagramSeq = 0;

/** Mermaid, drawn in the theme's ink and paper. A broken diagram shows its source and why. */
export async function drawDiagrams(root: HTMLElement, live: () => boolean) {
  const { default: mermaid } = await import('mermaid');
  const css = getComputedStyle(document.documentElement);
  const v = (n: string) => css.getPropertyValue(n).trim();
  mermaid.initialize({
    startOnLoad: false,
    securityLevel: 'strict',
    theme: 'base',
    fontFamily: v('--mono'),
    themeVariables: {
      background: v('--paper'),
      primaryColor: v('--paper2'),
      primaryTextColor: v('--ink'),
      primaryBorderColor: v('--ink'),
      secondaryColor: v('--paper'),
      tertiaryColor: v('--paper'),
      lineColor: v('--ink'),
      textColor: v('--ink'),
      noteBkgColor: v('--paper2'),
      noteTextColor: v('--ink'),
    },
  });
  for (const el of root.querySelectorAll<HTMLElement>('div.mermaid:not([data-drawn])')) {
    if (!live()) return;
    const source = el.textContent ?? '';
    el.dataset['drawn'] = '1';
    try {
      const { svg } = await mermaid.render(`mermaid-${++diagramSeq}`, source);
      if (live()) el.innerHTML = svg;
    } catch (e) {
      el.classList.add('mermaid-err');
      el.textContent = `${source}\n\n✕ ${(e as Error).message}`;
    }
  }
}
