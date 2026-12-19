import type { Engine } from '@radome/protocol';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { barCells, contextLevel, type MarkKind } from './context.ts';
import { filterItems, moveIndex, type PaletteItem } from './palette.ts';
import { ENGINE_FILL, ENGINE_LABEL } from './tokens.ts';
import { t } from './i18n.ts';

const MARK_LABEL: Record<MarkKind, string> = {
  pass: t('correcto'),
  fail: t('fallo'),
  blocked: t('bloqueado'),
  running: t('en curso'),
  waiting: t('en espera'),
  active: t('activo'),
  idle: t('parado'),
};

/** State mark (§3): a square whose shape says the state; `label` is read by screen readers. */
export function Mark({ kind, label }: { kind: MarkKind; label?: string }) {
  return <i className={`mk ${kind}`} role="img" aria-label={label ?? MARK_LABEL[kind]} />;
}

/** Context bar of the HUD (§3): ink frame; solid, hatched or signal fill by threshold. */
export function ContextBar({ pct, cells = 10, label }: { pct: number; cells?: number; label?: string }) {
  const filled = barCells(pct, cells);
  return (
    <span
      className={`ctx-bar ${contextLevel(pct)}`}
      role="meter"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={pct}
      aria-label={label ?? t('contexto')}
    >
      {Array.from({ length: cells }, (_, i) => (
        <i key={i} className={i < filled ? 'on' : ''} />
      ))}
    </span>
  );
}

/** Engine insignia: told apart by fill (Claude solid, Codex dithered, Copilot outline). */
export function EngineBadge({ engine, model }: { engine: Engine; model?: string | undefined }) {
  return (
    <span className="engine" title={model ? `${ENGINE_LABEL[engine]} · ${model}` : ENGINE_LABEL[engine]}>
      <i className={`eb ${ENGINE_FILL[engine]}`} aria-hidden="true" />
      {ENGINE_LABEL[engine]}
      {model ? <span className="model">·{model}</span> : null}
    </span>
  );
}

export function Kbd({ keys }: { keys: string }) {
  return (
    <span className="kbd-group">
      {keys.split('+').map((k, i) => (
        <kbd key={i}>{k}</kbd>
      ))}
    </span>
  );
}

export interface Toast {
  id: string;
  mark: MarkKind;
  title: string;
  detail?: string;
  action?: { label: string; run: () => void };
}

/** Toasts appear with a partial refresh (inverted for a moment, then settled); no sliding. */
export function Toasts({ toasts, onDismiss }: { toasts: readonly Toast[]; onDismiss: (id: string) => void }) {
  return (
    <div className="toasts" role="status" aria-live="polite">
      {toasts.map((x) => (
        <div key={x.id} className={`toast ${x.mark}`}>
          <Mark kind={x.mark} />
          <div className="toast-body">
            <b>{x.title}</b>
            {x.detail ? <span>{x.detail}</span> : null}
          </div>
          {x.action ? (
            <button
              type="button"
              className="btn"
              onClick={() => {
                x.action!.run();
                onDismiss(x.id);
              }}
            >
              {x.action.label}
            </button>
          ) : null}
          <button type="button" className="x" aria-label={t('Descartar')} onClick={() => onDismiss(x.id)}>
            ✕
          </button>
        </div>
      ))}
    </div>
  );
}

/**
 * Command palette (RF-M0-06). ↑/↓ move, Intro runs, Esc closes; the items come grouped and
 * the query filters them with fuzzy matching.
 */
export function Palette<T extends PaletteItem>({
  items,
  onRun,
  onClose,
  placeholder = t('Comando, sesión o vista…'),
}: {
  items: readonly T[];
  onRun: (item: T) => void;
  onClose: () => void;
  placeholder?: string;
}) {
  const [query, setQuery] = useState('');
  const [index, setIndex] = useState(0);
  const list = useRef<HTMLUListElement>(null);
  const shown = useMemo(() => filterItems(items, query), [items, query]);
  const current = Math.min(index, Math.max(0, shown.length - 1));

  useEffect(() => {
    list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' });
  }, [current, shown]);

  const run = (item: T | undefined) => {
    if (!item) return;
    onClose();
    onRun(item);
  };

  let lastGroup = '';
  const rows: ReactNode[] = [];
  shown.forEach((item, i) => {
    if (!query && item.group !== lastGroup) {
      lastGroup = item.group;
      rows.push(
        <li key={`g:${item.group}`} className="pal-group" role="presentation">
          {item.group}
        </li>,
      );
    }
    rows.push(
      <li
        key={item.id}
        id={`pal-${i}`}
        role="option"
        aria-selected={i === current}
        className={i === current ? 'on' : ''}
        onMouseMove={() => setIndex(i)}
        onClick={() => run(item)}
      >
        <span className="pal-label">{item.label}</span>
        {item.hint ? <span className="pal-hint">{item.hint}</span> : null}
        {item.keys ? <Kbd keys={item.keys} /> : null}
      </li>,
    );
  });

  return (
    <div className="palette-veil" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="palette" role="dialog" aria-modal="true" aria-label={t('Paleta de comandos')}>
        <input
          autoFocus
          role="combobox"
          aria-expanded="true"
          aria-controls="pal-list"
          aria-activedescendant={shown.length ? `pal-${current}` : undefined}
          value={query}
          placeholder={placeholder}
          spellCheck={false}
          onChange={(e) => {
            setQuery(e.target.value);
            setIndex(0);
          }}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
              e.preventDefault();
              setIndex(moveIndex(current, e.key === 'ArrowDown' ? 1 : -1, shown.length));
            } else if (e.key === 'Enter') {
              e.preventDefault();
              run(shown[current]);
            } else if (e.key === 'Escape') {
              e.preventDefault();
              onClose();
            }
          }}
        />
        <ul id="pal-list" role="listbox" ref={list}>
          {rows.length ? rows : <li className="pal-empty">{t('Sin resultados')}</li>}
        </ul>
      </div>
    </div>
  );
}
