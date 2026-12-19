import type { DocEntry, MemoryHit } from '@radome/protocol';
import { t, type ThemeId } from '@radome/ui';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { DaemonClient } from './daemon-client.ts';
import { DocReader, type DocTarget, type ShownInfo } from './DocReader.tsx';
import { TaskBoard } from './TaskBoard.tsx';

export { resolveDocPath, splitTarget } from './DocReader.tsx';

/**
 * DOCS view (M7): the project's documents (RF-M7-01/04: rendered, with their index, links,
 * images, Mermaid and the memory's search) and its tasks (RF-M7-02/03: board, timeline,
 * artifacts and workflow drawn). `rad docs <ruta>` opens a document here (`doc.opened`).
 */

/** The last document `rad docs` asked for, per session: the tab may mount after the event. */
const asked = new Map<string, string>();
export function trackDocs(client: DaemonClient): () => void {
  return client.on('rad.event', (e) => {
    if (e.type !== 'doc.opened') return;
    asked.set(e.sessionId, e.path);
    // A tab that mounts later opens on the document, not on the board.
    localStorage.setItem(modeKey(e.sessionId), 'docs');
  });
}

const memoKey = (sessionId: string) => `radome.docs.${sessionId}`;
function modeKey(sessionId: string) {
  return `radome.docs.mode.${sessionId}`;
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
  const [mode, setModeState] = useState<'docs' | 'tasks'>(() =>
    localStorage.getItem(modeKey(sessionId)) === 'tasks' ? 'tasks' : 'docs',
  );
  const setMode = (m: 'docs' | 'tasks') => {
    localStorage.setItem(modeKey(sessionId), m);
    setModeState(m);
  };
  const [docs, setDocs] = useState<DocEntry[] | undefined>();
  const [filter, setFilter] = useState('');
  const [hits, setHits] = useState<MemoryHit[] | undefined>();
  const [target, setTarget] = useState<DocTarget | undefined>();
  const [back, setBack] = useState<DocTarget[]>([]);
  const [shown, setShown] = useState<ShownInfo | undefined>();
  const [error, setError] = useState<string | undefined>();
  const [reload, setReload] = useState(0);
  const article = useRef<HTMLElement>(null);

  const go = useCallback((t: DocTarget, remember = true) => {
    setTarget((cur) => {
      if (remember && cur && cur.path !== t.path) setBack((b) => [...b.slice(-49), cur]);
      return t;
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
        setError(undefined);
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
        if (e.type !== 'doc.opened' || e.sessionId !== sessionId) return;
        setMode('docs');
        go({ path: e.path, anchor: '' });
      }),
    [client, sessionId, go],
  );

  const onShown = useCallback(
    (info: ShownInfo) => {
      setShown(info);
      localStorage.setItem(memoKey(sessionId), info.path);
    },
    [sessionId],
  );

  const scrollTo = (id: string) =>
    article.current?.querySelector(`[id="${CSS.escape(id)}"]`)?.scrollIntoView({ block: 'start' });

  const search = (q: string) => {
    if (!q.trim()) return setHits(undefined);
    client
      .call('memory.search', { sessionId, query: q, k: 15, kind: 'doc' })
      .then((r) => setHits(r.hits))
      .catch((e: Error) => setError(`${t('búsqueda en la memoria')}: ${e.message}`));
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
        <span className="dv-modes" role="tablist" aria-label={t('Qué ver')}>
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'docs'}
            className={mode === 'docs' ? 'on' : ''}
            onClick={() => setMode('docs')}
          >
            {t('DOCUMENTOS')}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'tasks'}
            className={mode === 'tasks' ? 'on' : ''}
            onClick={() => setMode('tasks')}
          >
            {t('TAREAS')}
          </button>
        </span>
        {mode === 'docs' ? (
          <>
            <button
              type="button"
              className="btn"
              disabled={!back.length}
              title={t('Volver al documento anterior')}
              onClick={() => {
                const prev = back.at(-1);
                if (!prev) return;
                setBack((b) => b.slice(0, -1));
                go(prev, false);
              }}
            >
              ← {t('Atrás')}
            </button>
            <span className="mut dv-path">
              {shown ? `${shown.path} · ${new Date(shown.mtime).toLocaleString()}` : (target?.path ?? '')}
            </span>
            <button type="button" className="btn" onClick={() => setReload((n) => n + 1)}>
              {t('Recargar')}
            </button>
          </>
        ) : (
          <span className="mut dv-path">{t('tareas del repositorio en un workflow')}</span>
        )}
      </header>
      {mode === 'tasks' ? (
        <TaskBoard client={client} sessionId={sessionId} theme={theme} />
      ) : (
        <div className="dv-body">
          <nav className="dv-files" aria-label={t('Documentos')}>
            <input
              className="mv-input"
              placeholder={t('Filtrar · Intro busca en la memoria')}
              value={filter}
              onChange={(e) => {
                setFilter(e.target.value);
                if (!e.target.value) setHits(undefined);
              }}
              onKeyDown={(e) => e.key === 'Enter' && search(filter)}
            />
            {error ? <p className="rail-err">{error}</p> : null}
            {hits && (
              <section>
                <h4>{t('EN LA MEMORIA')}</h4>
                {hits.length ? (
                  <ul className="mv-hits">
                    {hits.map((h) => (
                      <li key={h.ref}>
                        <button
                          type="button"
                          onClick={() => go({ path: h.path, anchor: h.anchor })}
                          title={h.summary}
                        >
                          <span className="mv-ref">{h.heading}</span>
                          <span className="mv-sum">{h.summary}</span>
                        </button>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="mut">{t('Sin resultados.')}</p>
                )}
              </section>
            )}
            {docs === undefined && !error ? <p className="mut">{t('cargando…')}</p> : null}
            {docs?.length === 0 ? (
              <p className="mut">{t('Este proyecto no tiene documentos Markdown.')}</p>
            ) : null}
            {groups.map(([dir, list]) => (
              <section key={dir}>
                <h4>{dir || '/'}</h4>
                <ul>
                  {list.map((d) => (
                    <li key={d.path}>
                      <button
                        type="button"
                        className={d.path === shown?.path && !target?.dir ? 'on' : ''}
                        title={d.path}
                        onClick={() => go({ path: d.path, anchor: '' })}
                      >
                        {d.title}
                      </button>
                    </li>
                  ))}
                </ul>
              </section>
            ))}
          </nav>
          <DocReader
            client={client}
            sessionId={sessionId}
            theme={theme}
            target={target}
            reload={reload}
            articleRef={article}
            onGo={go}
            onShown={onShown}
          />
          <nav className="dv-toc" aria-label={t('Índice del documento')}>
            {toc.length ? <h4>{t('ÍNDICE')}</h4> : null}
            <ul>
              {toc.map((h) => (
                <li key={h.id} className={`d${h.depth}`}>
                  <button type="button" onClick={() => scrollTo(h.id)}>
                    {h.text}
                  </button>
                </li>
              ))}
            </ul>
          </nav>
        </div>
      )}
    </div>
  );
}
