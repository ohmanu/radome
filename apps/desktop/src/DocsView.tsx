import type { DocEntry, MemoryHit } from '@radome/protocol';
import type { ThemeId } from '@radome/ui';
import { renderMarkdown, type RenderedDoc } from '@radome/ui/markdown';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type MouseEvent } from 'react';
import type { DaemonClient } from './daemon-client.ts';
import { externalUrl } from './links.ts';

/**
 * DOCS view (M7, RF-M7-01/04): the project's Markdown rendered, with its index, links between
 * documents, images, Mermaid diagrams and the memory's search. `rad docs <ruta>` opens a
 * document here (event `doc.opened`).
 */

/** The last document `rad docs` asked for, per session: the tab may mount after the event. */
const asked = new Map<string, string>();
export function trackDocs(client: DaemonClient): () => void {
  return client.on('rad.event', (e) => {
    if (e.type === 'doc.opened') asked.set(e.sessionId, e.path);
  });
}

const DOC = /\.(md|markdown)$/i;
const memoKey = (sessionId: string) => `radome.docs.${sessionId}`;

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

interface Shown extends RenderedDoc {
  path: string;
  mtime: string;
}

export function DocsView({
  client,
  sessionId,
  theme,
}: {
  client: DaemonClient;
  sessionId: string;
  theme: ThemeId;
}) {
  const [docs, setDocs] = useState<DocEntry[] | undefined>();
  const [filter, setFilter] = useState('');
  const [hits, setHits] = useState<MemoryHit[] | undefined>();
  const [target, setTarget] = useState<{ path: string; anchor: string } | undefined>();
  const [back, setBack] = useState<{ path: string; anchor: string }[]>([]);
  const [shown, setShown] = useState<Shown | undefined>();
  const [error, setError] = useState<string | undefined>();
  const [note, setNote] = useState<string | undefined>();
  const [reload, setReload] = useState(0);
  const article = useRef<HTMLElement>(null);

  const go = useCallback((path: string, anchor = '', remember = true) => {
    setNote(undefined);
    setTarget((cur) => {
      if (remember && cur && cur.path !== path) setBack((b) => [...b.slice(-49), cur]);
      return { path, anchor };
    });
  }, []);

  // The list, and where to start: what rad docs asked for, the last one read, the README.
  useEffect(() => {
    let live = true;
    client
      .call('docs.list', { sessionId })
      .then((r) => {
        if (!live) return;
        setDocs(r.docs);
        setTarget((cur) => {
          if (cur) return cur;
          const want = asked.get(sessionId) ?? localStorage.getItem(memoKey(sessionId));
          const first =
            r.docs.find((d) => d.path === want) ??
            r.docs.find((d) => /^readme\.md$/i.test(d.path)) ??
            r.docs[0];
          return first ? { path: first.path, anchor: '' } : undefined;
        });
      })
      .catch((e: Error) => live && setError(e.message));
    return () => {
      live = false;
    };
  }, [client, sessionId, reload]);

  // rad docs <ruta> while the tab is open.
  useEffect(
    () =>
      client.on('rad.event', (e) => {
        if (e.type === 'doc.opened' && e.sessionId === sessionId) go(e.path);
      }),
    [client, sessionId, go],
  );

  // Read and render. The page on screen stays until the next one is ready: no blank frame.
  useEffect(() => {
    if (!target) return;
    let live = true;
    client
      .call('docs.read', { sessionId, path: target.path })
      .then(async (r) => {
        const out = await renderMarkdown(r.text, {
          theme: theme === 'radome-eink-hc' ? 'contrast' : 'light',
        });
        if (!live) return;
        setShown({ ...out, path: r.path, mtime: r.mtime });
        setError(undefined);
        localStorage.setItem(memoKey(sessionId), r.path);
      })
      .catch((e: Error) => live && setError(e.message));
    return () => {
      live = false;
    };
  }, [client, sessionId, target?.path, theme, reload]);

  // Once on screen: images from the project, diagrams, and the anchor asked for.
  useLayoutEffect(() => {
    const el = article.current;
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
        .call('docs.asset', { sessionId, path: resolveDocPath(shown.path, splitTarget(src).path) })
        .then((a) => {
          if (!live) return;
          if (anchor) img.addEventListener('load', place, { once: true });
          img.src = a.url;
        })
        .catch(() => live && (img.alt = `${img.alt} (no se pudo cargar ${src})`));
    }
    if (!place()) el.scrollTop = 0;
    if (shown.diagrams) void drawDiagrams(el, () => live).then(() => live && anchor && place());
    return () => {
      live = false;
    };
    // The anchor is applied when the document changes; same-page anchors scroll on click.
  }, [shown]);

  const scrollTo = (id: string) =>
    article.current?.querySelector(`[id="${CSS.escape(id)}"]`)?.scrollIntoView({ block: 'start' });

  const onLink = (e: MouseEvent<HTMLElement>) => {
    const a = (e.target as Element).closest('a[href]');
    const href = a?.getAttribute('href');
    if (!href || !shown || externalUrl(href)) return; // web links: the browser (links.ts)
    e.preventDefault();
    const t = splitTarget(href);
    if (!t.path) return scrollTo(t.anchor);
    const path = resolveDocPath(shown.path, t.path);
    if (DOC.test(path)) return go(path, t.anchor);
    setNote(`${path} no es un documento Markdown: ábrelo desde una terminal.`);
  };

  const search = (q: string) => {
    if (!q.trim()) return setHits(undefined);
    client
      .call('memory.search', { sessionId, query: q, k: 15, kind: 'doc' })
      .then((r) => setHits(r.hits))
      .catch((e: Error) => setNote(`búsqueda en la memoria: ${e.message}`));
  };

  const groups = useMemo(() => {
    const f = filter.trim().toLowerCase();
    const list = (docs ?? []).filter(
      (d) => !f || d.path.toLowerCase().includes(f) || d.title.toLowerCase().includes(f),
    );
    const by = new Map<string, DocEntry[]>();
    for (const d of list) {
      const dir = d.path.includes('/') ? d.path.slice(0, d.path.lastIndexOf('/')) : '';
      by.set(dir, [...(by.get(dir) ?? []), d]);
    }
    // The project's root first, then its folders; RADOME's own (.radome/…) and other hidden ones last.
    const rank = (dir: string) => (dir === '' ? 0 : dir.startsWith('.') ? 2 : 1);
    return [...by.entries()].sort(([a], [b]) => rank(a) - rank(b) || a.localeCompare(b));
  }, [docs, filter]);

  const toc = shown?.toc.filter((t) => t.depth >= 2 && t.depth <= 3) ?? [];

  return (
    <div className="docs-view">
      <header className="av-head">
        <b>DOCS</b>
        <button
          type="button"
          className="btn"
          disabled={!back.length}
          title="Volver al documento anterior"
          onClick={() => {
            const prev = back.at(-1);
            if (!prev) return;
            setBack((b) => b.slice(0, -1));
            go(prev.path, prev.anchor, false);
          }}
        >
          ← Atrás
        </button>
        <span className="mut dv-path">
          {shown ? `${shown.path} · ${new Date(shown.mtime).toLocaleString()}` : (target?.path ?? '')}
        </span>
        <button type="button" className="btn" onClick={() => setReload((n) => n + 1)}>
          Recargar
        </button>
      </header>
      <div className="dv-body">
        <nav className="dv-files" aria-label="Documentos">
          <input
            className="mv-input"
            placeholder="Filtrar · Intro busca en la memoria"
            value={filter}
            onChange={(e) => {
              setFilter(e.target.value);
              if (!e.target.value) setHits(undefined);
            }}
            onKeyDown={(e) => e.key === 'Enter' && search(filter)}
          />
          {hits && (
            <section>
              <h4>EN LA MEMORIA</h4>
              {hits.length ? (
                <ul className="mv-hits">
                  {hits.map((h) => (
                    <li key={h.ref}>
                      <button type="button" onClick={() => go(h.path, h.anchor)} title={h.summary}>
                        <span className="mv-ref">{h.heading}</span>
                        <span className="mv-sum">{h.summary}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="mut">Sin resultados.</p>
              )}
            </section>
          )}
          {docs === undefined && !error ? <p className="mut">cargando…</p> : null}
          {docs?.length === 0 ? <p className="mut">Este proyecto no tiene documentos Markdown.</p> : null}
          {groups.map(([dir, list]) => (
            <section key={dir}>
              <h4>{dir || '/'}</h4>
              <ul>
                {list.map((d) => (
                  <li key={d.path}>
                    <button
                      type="button"
                      className={d.path === shown?.path ? 'on' : ''}
                      title={d.path}
                      onClick={() => go(d.path)}
                    >
                      {d.title}
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </nav>
        <article className="dv-doc" ref={article} onClick={onLink}>
          {error ? <p className="rail-err">{error}</p> : note ? <p className="dv-note">{note}</p> : null}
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
        <nav className="dv-toc" aria-label="Índice del documento">
          {toc.length ? <h4>ÍNDICE</h4> : null}
          <ul>
            {toc.map((t) => (
              <li key={t.id} className={`d${t.depth}`}>
                <button type="button" onClick={() => scrollTo(t.id)}>
                  {t.text}
                </button>
              </li>
            ))}
          </ul>
        </nav>
      </div>
    </div>
  );
}

let diagramSeq = 0;

/** Mermaid, drawn in the theme's ink and paper. A broken diagram shows its source and why. */
async function drawDiagrams(root: HTMLElement, live: () => boolean) {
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
