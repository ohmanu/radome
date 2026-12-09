import type { MemoryFact, MemoryHit, MemorySection, MemoryStats } from '@radome/protocol';
import { Mark, fmtTokens } from '@radome/ui';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { DaemonClient } from './daemon-client.ts';

/**
 * MEMORIA view (RF-M6-08): search the project's memory as an agent would, read a section and
 * its neighbours, and look after the facts agents remembered (approve or forget them). The
 * header shows what the index holds and what it has served.
 */
export function MemoryView({ client, sessionId }: { client: DaemonClient; sessionId: string }) {
  const [stats, setStats] = useState<MemoryStats | undefined>();
  const [facts, setFacts] = useState<MemoryFact[]>([]);
  const [query, setQuery] = useState('');
  const [hits, setHits] = useState<MemoryHit[] | undefined>();
  const [mode, setMode] = useState('');
  const [section, setSection] = useState<MemorySection | undefined>();
  const [related, setRelated] = useState<MemoryHit[]>([]);
  const [error, setError] = useState<string | undefined>();
  const [missing, setMissing] = useState<string | undefined>();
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
  }, [client, sessionId]);

  useEffect(() => {
    refresh();
    return client.on('rad.event', (e) => {
      if (e.type !== 'memory.indexed' && e.type !== 'memory.fact' && e.type !== 'memory.query') return;
      clearTimeout(timer.current);
      timer.current = window.setTimeout(refresh, 400);
    });
  }, [client, refresh]);

  const search = (q: string) => {
    setError(undefined);
    if (!q.trim()) return;
    client
      .call('memory.search', { sessionId, query: q, k: 12 })
      .then((r) => {
        setHits(r.hits);
        setMode(`${r.mode === 'hybrid' ? 'híbrida' : 'léxica'} · ${r.ms.toFixed(1)} ms`);
      })
      .catch((e: Error) => setError(e.message));
  };

  const open = (ref: string) => {
    setError(undefined);
    client
      .call('memory.read', { sessionId, ref })
      .then((r) => setSection(r.section))
      .catch((e: Error) => setError(e.message));
    client
      .call('memory.related', { sessionId, ref })
      .then((r) => setRelated(r.hits))
      .catch(() => setRelated([]));
  };

  const act = (method: 'memory.promote' | 'memory.forget', id: string) =>
    client
      .call(method, { sessionId, id })
      .then(refresh)
      .catch((e: Error) => setError(e.message));

  if (missing)
    return (
      <div className="notice">
        <p>Esta sesión no tiene memoria de proyecto.</p>
        <p className="mut">{missing}</p>
      </div>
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
        <section className="mv-search" aria-label="Búsqueda">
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
          {mode && hits ? (
            <p className="mut mv-mode">
              {hits.length} secciones · búsqueda {mode}
            </p>
          ) : null}
          <ol className="mv-hits">
            {(hits ?? []).map((h) => (
              <li key={h.ref}>
                <button
                  type="button"
                  className={section?.ref === h.ref ? 'on' : ''}
                  onClick={() => open(h.ref)}
                >
                  <span className="mv-ref">{h.ref}</span>
                  <span className="mut"> ~{fmtTokens(h.tokens)} t</span>
                  {h.summary ? <span className="mv-sum">{h.summary}</span> : null}
                </button>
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
              <pre className="mv-text">{section.body}</pre>
              {related.length ? (
                <div className="mv-related">
                  <b>RELACIONADAS</b>
                  {related.map((h) => (
                    <button key={h.ref} type="button" className="chip" onClick={() => open(h.ref)}>
                      {h.ref}
                    </button>
                  ))}
                </div>
              ) : null}
            </>
          ) : (
            <p className="mut">Elige un resultado para leer la sección, como haría read_section.</p>
          )}
        </section>
      </div>
      <footer className="mv-facts" aria-label="Hechos recordados">
        <b>HECHOS</b>
        {facts.length ? (
          <ul>
            {facts.map((f) => (
              <li key={f.id}>
                <Mark kind={f.scope === 'project' ? 'pass' : 'waiting'} /> <span className="mut">{f.id}</span>{' '}
                {f.text}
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
                <button className="btn" type="button" onClick={() => void act('memory.forget', f.id)}>
                  Olvidar
                </button>
              </li>
            ))}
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
