import type { AgentRun, Engine, Role } from '@radome/protocol';
import {
  DRESS,
  ENGINES,
  ENGINE_FILL,
  FILL_LABEL,
  type Frame,
  type Inks,
  OfficeScene,
  ROLES,
  SPOT_LABEL,
  SPRITE,
  activityOf,
  drawOffice,
  drawPixels,
  officeSize,
  skinPixels,
} from '@radome/viz-office';
import { useEffect, useMemo, useRef, useState } from 'react';
import { t } from '@radome/ui';

/** Walking speed: one tile per step. */
const STEP_MS = 180;
const INK_VARS = ['paper', 'paper2', 'ash', 'rule', 'graphite', 'ink', 'olive', 'navy', 'signal'] as const;

/** The theme's inks, so the office follows the e-ink and high-contrast themes. */
function themeInks(el: Element): Inks {
  const css = getComputedStyle(el);
  return Object.fromEntries(
    INK_VARS.map((k) => [k, css.getPropertyValue(`--${k}`).trim() || '#000']),
  ) as Inks;
}

const reducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

/**
 * Fill the room it has: drawn at the next whole number of device pixels per office pixel and
 * shown at the size that fits, with `image-rendering: pixelated` (at most one pixel in twenty
 * comes out a device pixel wider than its neighbours).
 */
function fit(canvas: HTMLCanvasElement, box: HTMLElement, w: number, h: number): number {
  const dpr = devicePixelRatio || 1;
  const pad = 24;
  const room = Math.max(
    0.25,
    Math.min(((box.clientWidth - pad) * dpr) / w, ((box.clientHeight - pad) * dpr) / h),
  );
  const k = Math.max(1, Math.ceil(room - 0.05));
  if (canvas.width !== w * k || canvas.height !== h * k) {
    canvas.width = w * k;
    canvas.height = h * k;
  }
  canvas.style.width = `${(w * room) / dpr}px`;
  canvas.style.height = `${(h * room) / dpr}px`;
  return k;
}

/**
 * `rad agents --graphic --cute` (RF-M5-04): the session's agents as people in a 16-bit office
 * seen from above. They sit and type at their desks, walk to the filing cabinet (memory), the
 * bookshelf (docs), the whiteboard (plan) or the test room (verification) when their tools take
 * them there, and show a mark when they think, wait, are blocked or failed. The list under it
 * says the same in words; the animation pauses, and stays still with `prefers-reduced-motion`.
 */
export function OfficeView({
  agents,
  selected,
  onSelect,
}: {
  agents: readonly AgentRun[];
  selected: string | undefined;
  onSelect: (id: string) => void;
}) {
  const scene = useRef(new OfficeScene());
  const canvas = useRef<HTMLCanvasElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const [paused, setPaused] = useState(() => localStorage.getItem('radome.office.paused') === '1');
  const [reduced, setReduced] = useState(reducedMotion);
  const still = paused || reduced;
  const selectedRef = useRef(selected);
  selectedRef.current = selected;

  const draw = () => {
    const c = canvas.current;
    if (!c || !box.current) return;
    const { w, h } = officeSize(scene.current.office);
    const k = fit(c, box.current, w, h);
    const pen = c.getContext('2d');
    if (!pen) return;
    pen.setTransform(k, 0, 0, k, 0, 0);
    pen.imageSmoothingEnabled = false;
    drawOffice(pen, scene.current, themeInks(c), { selected: selectedRef.current, t });
  };

  useEffect(() => {
    const m = matchMedia('(prefers-reduced-motion: reduce)');
    const on = () => setReduced(m.matches);
    m.addEventListener('change', on);
    return () => m.removeEventListener('change', on);
  }, []);

  // Synced while rendering, so the list beside the office names whoever has a desk.
  useMemo(() => scene.current.sync(agents), [agents]);
  useEffect(() => {
    if (still) scene.current.step(true);
    draw();
  }, [agents, still, selected]);

  useEffect(() => {
    if (still) return;
    const t = setInterval(() => {
      scene.current.step();
      draw();
    }, STEP_MS);
    return () => clearInterval(t);
  }, [still]);

  useEffect(() => {
    if (!box.current) return;
    const ro = new ResizeObserver(() => draw());
    ro.observe(box.current);
    return () => ro.disconnect();
  }, []);

  const pick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const { w, h } = officeSize(scene.current.office);
    const a = scene.current.actorAt(
      ((e.clientX - r.left) * w) / r.width,
      ((e.clientY - r.top) * h) / r.height,
    );
    if (a) onSelect(a.id);
  };

  const togglePause = () => {
    localStorage.setItem('radome.office.paused', paused ? '0' : '1');
    setPaused(!paused);
  };

  const present = agents.filter((a) => scene.current.actors.has(a.id));
  return (
    <div className="of-wrap">
      <div className="of-stage" ref={box}>
        <canvas
          ref={canvas}
          className="of-canvas"
          onClick={pick}
          role="img"
          aria-label={
            present.length === 1
              ? t('Oficina: 1 agente. La lista de al lado dice qué hace cada uno.')
              : t('Oficina: {n} agentes. La lista de al lado dice qué hace cada uno.', { n: present.length })
          }
        />
      </div>
      <aside className="of-side">
        <div className="of-tools">
          <button
            className="btn"
            type="button"
            onClick={togglePause}
            disabled={reduced}
            aria-pressed={paused}
          >
            {paused ? t('Reanudar animación') : t('Pausar animación')}
          </button>
          {reduced ? (
            <span className="mut">{t('sin animación: el sistema pide movimiento reducido')}</span>
          ) : null}
        </div>
        <ul className="of-legend" aria-label={t('Qué hace cada agente')} aria-live="polite">
          {present.map((a) => (
            <li key={a.id}>
              <button
                type="button"
                className={a.id === selected ? 'on' : ''}
                onClick={() => onSelect(a.id)}
                aria-current={a.id === selected}
              >
                <SkinSprite role={a.role} engine={a.engine} k={2} />
                <span>
                  <b>{a.id}</b> <span className="mut">{a.engine}</span>
                  <br />
                  {activityOf(a, t).label}
                </span>
              </button>
            </li>
          ))}
        </ul>
        {scene.current.overflow ? (
          <p className="mut">
            {t('+{n} fuera de la oficina: no caben más mesas.', { n: scene.current.overflow })}
          </p>
        ) : null}
        <p className="of-key mut">
          {(['memory', 'docs', 'plan', 'tests'] as const).map((s) => t(SPOT_LABEL[s])).join(' · ')}.{' '}
          {t('Marcas: … piensa, ? espera, ! bloqueado, II pausa, ✓ terminó, × falló.')}
        </p>
      </aside>
    </div>
  );
}

/** One skin, drawn with the theme's inks. */
export function SkinSprite({
  role,
  engine,
  frame = 'stand',
  k = 4,
}: {
  role: Role;
  engine: Engine;
  frame?: Frame;
  k?: number;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = ref.current;
    const pen = c?.getContext('2d');
    if (!c || !pen) return;
    const dpr = Math.max(1, Math.round(devicePixelRatio || 1));
    c.width = SPRITE * k * dpr;
    c.height = SPRITE * k * dpr;
    pen.clearRect(0, 0, c.width, c.height);
    drawPixels(pen, skinPixels(role, engine, frame), themeInks(c), 0, 0, k * dpr);
  }, [role, engine, frame, k]);
  return (
    <canvas
      ref={ref}
      className="of-sprite"
      style={{ width: SPRITE * k, height: SPRITE * k }}
      role="img"
      aria-label={t('{role} con {engine}: {insignia}, {fill}', {
        role,
        engine,
        insignia: t(DRESS[role].insignia),
        fill: t(FILL_LABEL[ENGINE_FILL[engine]]),
      })}
    />
  );
}

/** `rad agents --skins` (RF-M5-06): every role × engine, with the legend. */
export function SkinsGallery() {
  return (
    <div className="of-gallery">
      <table>
        <thead>
          <tr>
            <th>{t('ROL · INSIGNIA')}</th>
            {ENGINES.map((e) => (
              <th key={e}>
                {e.toUpperCase()}
                <span className="mut"> · {t(FILL_LABEL[ENGINE_FILL[e]])}</span>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {ROLES.map((r) => (
            <tr key={r}>
              <th scope="row">
                <b>{r}</b>
                <br />
                <span className="mut">{t(DRESS[r].insignia)}</span>
              </th>
              {ENGINES.map((e) => (
                <td key={e}>
                  <SkinSprite role={r} engine={e} />
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      <p className="mut">
        {t(
          'El rol se reconoce por la insignia (lo que lleva en la cabeza o en la mano); el motor, por el relleno de la chaqueta, nunca por el color ni por logotipos. En la oficina: {memory}, {docs}, {plan} y {tests}.',
          {
            memory: t(SPOT_LABEL.memory),
            docs: t(SPOT_LABEL.docs),
            plan: t(SPOT_LABEL.plan),
            tests: t(SPOT_LABEL.tests),
          },
        )}
      </p>
    </div>
  );
}
