import type {
  MemoryFact,
  MemoryHit,
  MemorySection,
  MemoryStats,
  MethodResult,
  SectionUsage,
} from '@radome/protocol';
import { Mark, fmtTokens } from '@radome/ui';
import { Suspense, lazy, useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import type { DaemonClient } from './daemon-client.ts';
import { readersLine } from './usage-text.ts';

// React Flow and ELK load the first time a section's relations are drawn.
const MemoryGraph = lazy(() => import('./MemoryGraph.tsx').then((m) => ({ default: m.MemoryGraph })));

type Outline = MethodResult<'memory.outline'>;
type Graph = MethodResult<'memory.graph'>;
type Mode = 'search' | 'index' | 'usage';

/**
 * MEMORIA view (RF-M6-08, ADR-0017): search the project's memory as an agent would, browse its
 * index, or see what was read most; read a section with who analysed it and a graph of how it
 * relates to the rest; and look after the facts (approve, edit or forget them). The header shows
 * what the index holds and what it has served.
 */
export function MemoryView({ client, sessionId }: { client: DaemonClient; sessionId: string }) {
  const [stats, setStats] = useState<MemoryStats | undefined>();
  const [facts, setFacts] = useState<MemoryFact[]>([]);
  const [mode, setMode] = useState<Mode>('search');
  const [query, setQuery] = useState('');
  const [hits, setHits] = useState<MemoryHit[] | undefined>();
  const [searchInfo, setSearchInfo] = useState('');
  const [outline, setOutline] = useState<Outline | undefined>();
  const [file, setFile] = useState<string | undefined>();
  const [filter, setFilter] = useState('');
  const [usage, setUsage] = useState<SectionUsage[] | undefined>();
  const [section, setSection] = useState<MemorySection | undefined>();
  const [graph, setGraph] = useState<Graph | undefined>();
  const [editing, setEditing] = useState<{ id: string; text: string; evidence: string } | undefined>();
  const [error, setError] = useState<string | undefined>();
  const [missing, setMissing] = useState<string | undefined>();
  const [tick, setTick] = useState(0);
  const timer = useRef<number | undefined>(undefined);

  const refresh = useCallback(() => {
    client
      .call('memory.stats', { sessionId })
      .then((s) => {
        setStats(s);
        setMissing(undefined);
      })
      .catch((e: Error) => setMissing(e.message));
    client
      .call('memory.recall', { sessionId, limit: 50 })
      .then((r) => setFacts(r.facts))
      .catch(() => undefined);
    setTick((n) => n + 1);
  }, [client, sessionId]);

  useEffect(() => {
    refresh();
    return client.on('rad.event', (e) => {
      if (e.type !== 'memory.indexed' && e.type !== 'memory.fact' && e.type !== 'memory.query') return;
      clearTimeout(timer.current);
      timer.current = window.setTimeout(refresh, 400);
    });
  }, [client, refresh]);
  useEffect(() => () => clearTimeout(timer.current), []);

  // The index and the most read, when shown and as the memory changes.
  useEffect(() => {
    if (mode !== 'index') return;
    client
      .call('memory.outline', { sessionId, ...(file ? { path: file } : {}) })
      .then(setOutline)
      .catch((e: Error) => setError(e.message));
  }, [client, sessionId, mode, file, tick]);
  useEffect(() => {
    if (mode !== 'usage') return;
    client
      .call('memory.usage', { sessionId, limit: 60 })
      .then((r) => setUsage(r.sections))
      .catch((e: Error) => setError(e.message));
  }, [client, sessionId, mode, tick]);
  // The open section's relations and readers follow the memory too.
  const ref = section?.ref;
  useEffect(() => {
    if (!ref) return;
    let live = true;
    client
      .call('memory.graph', { sessionId, ref })
      .then((g) => live && setGraph(g))
      .catch(() => live && setGraph(undefined));
    return () => {
      live = false;
    };
  }, [client, sessionId, ref, tick]);

  const search = (q: string) => {
    setError(undefined);
    if (!q.trim()) return;
    client
      .call('memory.search', { sessionId, query: q, k: 12 })
      .then((r) => {
        setHits(r.hits);
        setSearchInfo(`${r.mode === 'hybrid' ? 'híbrida' : 'léxica'} · ${r.ms.toFixed(1)} ms`);
      })
      .catch((e: Error) => setError(e.message));
  };

  const open = (r: string) => {
    setError(undefined);
    setGraph(undefined);
    client
      .call('memory.read', { sessionId, ref: r })
      .then((x) => setSection(x.section))
      .catch((e: Error) => setError(e.message));
  };

  const act = (method: 'memory.promote' | 'memory.forget', id: string) =>
    client
      .call(method, { sessionId, id })
      .then(refresh)
      .catch((e: Error) => setError(e.message));
  const save = () => {
    if (!editing) return;
    client
      .call('memory.edit', { sessionId, id: editing.id, fact: editing.text, evidence: editing.evidence })
      .then(() => {
        setEditing(undefined);
        refresh();
      })
      .catch((e: Error) => setError(e.message));
  };

  if (missing)
    return (
      <div className="notice">
        <p>Esta sesión no tiene memoria de proyecto.</p>
        <p className="mut">{missing}</p>
      </div>
    );

  const sectionButton = (h: { ref: string }, body: ReactNode) => (
    <button type="button" className={section?.ref === h.ref ? 'on' : ''} onClick={() => open(h.ref)}>
      {body}
    </button>
  );
  const centerUsage = graph?.usage.find((u) => u.ref === section?.ref);
  const files = (outline?.files ?? []).filter(
    (f) => !filter || f.path.toLowerCase().includes(filter.toLowerCase()),
  );

  return (
    <div className="memory-view">
      <header className="av-head mv-head">
        <b>MEMORIA</b>
        {stats ? (
          <span className="mut">
            {stats.sections} secciones · ~{fmtTokens(stats.corpusTokens)} tokens · mapa ~
            {fmtTokens(stats.mapTokens)} ·{' '}
            {stats.vectors === 'on'
              ? `vectores ${stats.embedded}/${stats.sections}`
              : stats.vectors === 'off'
                ? 'solo léxica'
                : 'vectores no disponibles'}{' '}
            · servidos ~{fmtTokens(stats.tokensServed)} · p95 {stats.p95Ms} ms
          </span>
        ) : (
          <span className="mut">indexando…</span>
        )}
      </header>
      <div className="mv-body">
        <section className="mv-search" aria-label="Explorar">
          <span className="dv-modes" role="group" aria-label="Cómo explorar">
            {(
              [
                ['search', 'BUSCAR'],
                ['index', 'ÍNDICE'],
                ['usage', 'MÁS LEÍDAS'],
              ] as const
            ).map(([m, label]) => (
              <button key={m} type="button" className={mode === m ? 'on' : ''} onClick={() => setMode(m)}>
                {label}
              </button>
            ))}
          </span>
          {mode === 'search' ? (
            <>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  search(query);
                }}
              >
                <input
                  className="mv-input"
                  value={query}
                  placeholder="Busca como lo haría un agente…"
                  aria-label="Consulta"
                  onChange={(e) => setQuery(e.target.value)}
                />
              </form>
              {searchInfo && hits ? (
                <p className="mut mv-mode">
                  {hits.length} secciones · búsqueda {searchInfo}
                </p>
              ) : null}
              <ol className="mv-hits">
                {(hits ?? []).map((h) => (
                  <li key={h.ref}>
                    {sectionButton(
                      h,
                      <>
                        <span className="mv-ref">{h.ref}</span>
                        <span className="mut"> ~{fmtTokens(h.tokens)} t</span>
                        {h.summary ? <span className="mv-sum">{h.summary}</span> : null}
                      </>,
                    )}
                  </li>
                ))}
              </ol>
              {hits && !hits.length ? (
                <p className="mut">Sin resultados: queda anotado como hueco de documentación.</p>
              ) : null}
              {stats?.gaps.length ? (
                <div className="mv-gaps">
                  <b>HUECOS</b>
                  {stats.gaps.map((g) => (
                    <button
                      key={g.query}
                      type="button"
                      className="chip"
                      onClick={() => (setQuery(g.query), search(g.query))}
                    >
                      {g.query}
                    </button>
                  ))}
                </div>
              ) : null}
            </>
          ) : mode === 'index' ? (
            file ? (
              <>
                <button type="button" className="btn mv-back" onClick={() => setFile(undefined)}>
                  ← {file}
                </button>
                <ol className="mv-hits">
                  {(outline?.sections ?? []).map((h) => (
                    <li key={h.ref}>
                      {sectionButton(
                        h,
                        <>
                          <span className="mv-ref">
                            {h.heading.split(' › ').slice(1).join(' › ') || h.title}
                          </span>
                          <span className="mut"> ~{fmtTokens(h.tokens)} t</span>
                          {h.summary ? <span className="mv-sum">{h.summary}</span> : null}
                        </>,
                      )}
                    </li>
                  ))}
                </ol>
              </>
            ) : (
              <>
                <input
                  className="mv-input"
                  value={filter}
                  placeholder="Filtra por ruta…"
                  aria-label="Filtro"
                  onChange={(e) => setFilter(e.target.value)}
                />
                <p className="mut mv-mode">
                  {files.length} ficheros indexados
                  {outline && files.length < outline.files.length ? ` de ${outline.files.length}` : ''}
                </p>
                <ol className="mv-hits">
                  {files.slice(0, 300).map((f) => (
                    <li key={f.path}>
                      <button type="button" onClick={() => setFile(f.path)}>
                        <span className="mv-ref">{f.path}</span>
                        <span className="mut">
                          {' '}
                          · {f.kind === 'doc'
                            ? 'documento'
                            : f.kind === 'symbol'
                              ? 'código'
                              : 'fichero'} · {f.sections} secc. · ~{fmtTokens(f.tokens)} t
                        </span>
                      </button>
                    </li>
                  ))}
                </ol>
              </>
            )
          ) : (
            <>
              <p className="mut mv-mode">
                Lo que la memoria sirvió entero (read_section), por quién y cuándo. Una búsqueda solo la
                muestra.
              </p>
              {usage && !usage.length ? <p className="mut">Nadie ha leído nada todavía.</p> : null}
              <ol className="mv-hits">
                {(usage ?? []).map((u) => (
                  <li key={u.ref}>
                    {sectionButton(
                      u,
                      <>
                        <span className="mv-ref">{u.ref}</span>
                        <span className="mut">
                          {' '}
                          · leída {u.reads} · vista {u.shown}
                        </span>
                        {u.reads ? <span className="mv-sum">{readersLine(u)}</span> : null}
                      </>,
                    )}
                  </li>
                ))}
              </ol>
            </>
          )}
        </section>
        <section className="mv-reader" aria-label="Sección">
          {error ? <p className="err">{error}</p> : null}
          {section ? (
            <>
              <p className="mv-heading">
                <b>{section.heading}</b>
                <span className="mut">
                  {' '}
                  · líneas {section.startLine}-{section.endLine} · ~{fmtTokens(section.tokens)} t
                </span>
              </p>
              <p className="mut mv-readers">
                {centerUsage?.reads
                  ? `Analizada por ${readersLine(centerUsage)}`
                  : 'Ningún agente la ha leído entera todavía.'}
              </p>
              {graph && (graph.links.length || graph.facts.length) ? (
                <Suspense fallback={<div className="mg-graph" />}>
                  <MemoryGraph n={graph} onOpen={open} />
                </Suspense>
              ) : null}
              <pre className="mv-text">{section.body}</pre>
            </>
          ) : (
            <p className="mut">
              Elige una sección para leerla, como haría read_section, y ver cómo se relaciona con el resto.
            </p>
          )}
        </section>
      </div>
      <footer className="mv-facts" aria-label="Hechos recordados">
        <b>HECHOS</b>
        {facts.length ? (
          <ul>
            {facts.map((f) =>
              editing?.id === f.id ? (
                <li key={f.id} className="mv-edit">
                  <span className="mut">{f.id}</span>
                  <input
                    className="mv-input"
                    value={editing.text}
                    aria-label="Hecho"
                    autoFocus
                    onChange={(e) => setEditing({ ...editing, text: e.target.value })}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') save();
                      if (e.key === 'Escape') setEditing(undefined);
                    }}
                  />
                  <input
                    className="mv-input mv-evidence"
                    value={editing.evidence}
                    placeholder="evidencia"
                    aria-label="Evidencia"
                    onChange={(e) => setEditing({ ...editing, evidence: e.target.value })}
                  />
                  <button className="btn" type="button" onClick={save}>
                    Guardar
                  </button>
                  <button className="btn" type="button" onClick={() => setEditing(undefined)}>
                    Cancelar
                  </button>
                </li>
              ) : (
                <li key={f.id}>
                  <Mark kind={f.scope === 'project' ? 'pass' : 'waiting'} />{' '}
                  <span className="mut">{f.id}</span> {f.text}
                  <span className="mut">
                    {' '}
                    · {f.scope === 'project' ? 'proyecto' : 'sesión'}
                    {f.agentRunId ? ` · ${f.agentRunId}` : ''}
                    {f.evidence ? ` · ${f.evidence}` : ''}
                  </span>
                  <span className="grow" />
                  {f.scope === 'session' ? (
                    <button className="btn" type="button" onClick={() => void act('memory.promote', f.id)}>
                      Aprobar
                    </button>
                  ) : null}
                  <button
                    className="btn"
                    type="button"
                    onClick={() => setEditing({ id: f.id, text: f.text, evidence: f.evidence ?? '' })}
                  >
                    Editar
                  </button>
                  <button className="btn" type="button" onClick={() => void act('memory.forget', f.id)}>
                    Olvidar
                  </button>
                </li>
              ),
            )}
          </ul>
        ) : (
          <span className="mut">
            {' '}
            Ningún hecho todavía. Los agentes con remember los guardan; tú, con rad memory remember.
          </span>
        )}
      </footer>
    </div>
  );
}
