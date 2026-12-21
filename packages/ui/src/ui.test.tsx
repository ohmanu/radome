import { readFileSync } from 'node:fs';
import type { AgentRun, AgentState } from '@radome/protocol';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ContextBar, EngineBadge, Kbd, Mark, Palette, Toasts } from './components.tsx';
import {
  agentMark,
  barCells,
  contextLevel,
  contextPct,
  fmtTokens,
  needsAttention,
  sessionContext,
} from './context.ts';
import { filterItems, fuzzyScore, moveIndex, viewItemLabel } from './palette.ts';
import { QUIET_RELOAD_KEY, takeQuietReload } from './i18n.ts';
import { COLORS, HIGH_CONTRAST, contrast, palette, terminalTheme } from './tokens.ts';

const css = readFileSync(new URL('./eink.css', import.meta.url), 'utf8');

describe('tokens', () => {
  it('eink.css mirrors the tokens of both themes', () => {
    const [base, hc] = css.split("[data-theme='radome-eink-hc']");
    const hex = (block: string, name: string) => new RegExp(`--${name}: (#[0-9a-f]{6})`).exec(block)?.[1];
    for (const [k, v] of Object.entries(COLORS)) {
      const name = k === 'paper2' ? 'paper2' : k;
      expect(hex(base!, name)).toBe(v.toLowerCase());
      expect(hex(hc!, name)).toBe(HIGH_CONTRAST[k as keyof typeof COLORS].toLowerCase());
    }
  });

  it('text inks reach AA on paper, and AAA in high contrast', () => {
    for (const k of ['ink', 'navy', 'olive', 'signal'] as const) {
      expect(contrast(COLORS[k], COLORS.paper)).toBeGreaterThanOrEqual(4.5);
      expect(contrast(HIGH_CONTRAST[k], HIGH_CONTRAST.paper)).toBeGreaterThanOrEqual(7);
      expect(contrast(HIGH_CONTRAST[k], HIGH_CONTRAST.paper2)).toBeGreaterThanOrEqual(7);
    }
    expect(contrast(HIGH_CONTRAST.graphite, HIGH_CONTRAST.paper)).toBeGreaterThanOrEqual(7);
    expect(contrast('#000000', '#ffffff')).toBeCloseTo(21);
  });

  it('builds the terminal theme from the palette', () => {
    expect(terminalTheme('radome-eink')).toMatchObject({ background: '#F4EFE3', red: '#A3271C' });
    expect(terminalTheme('radome-eink-hc')).toMatchObject({ background: '#FFFFFF', foreground: '#000000' });
    expect(palette('radome-eink')).toBe(COLORS);
  });
});

const agent = (state: AgentState, used?: number, window = 100_000, estimated = false): AgentRun =>
  ({
    id: `a-${state}-${used}`,
    sessionId: 's',
    role: 'analyst',
    engine: 'claude',
    model: 'm',
    prompt: 'p',
    cwd: '/',
    write: false,
    state,
    startedAt: '',
    updatedAt: '',
    text: '',
    previousEngines: [],
    ...(used === undefined ? {} : { context: { usedTokens: used, windowTokens: window, estimated } }),
  }) as AgentRun;

describe('context (HUD)', () => {
  it('maps thresholds and bars', () => {
    expect([0, 59, 60, 85, 86].map(contextLevel)).toEqual(['ok', 'ok', 'warn', 'warn', 'crit']);
    expect([0, 1, 42, 99, 100, 150].map((p) => barCells(p))).toEqual([0, 1, 4, 9, 10, 10]);
    expect(contextPct(agent('thinking', 300_000))).toBe(100);
    expect(contextPct(agent('thinking', 10, 0))).toBeUndefined();
  });

  it('takes the highest context among working agents and lists who needs a human', () => {
    const c = sessionContext([
      agent('thinking', 40_000),
      agent('tool', 70_000, 100_000, true),
      agent('blocked'),
      agent('paused', 99_000),
      agent('done', 99_000),
    ]);
    expect(c).toMatchObject({ pct: 70, level: 'warn', estimated: true });
    expect(c.working).toHaveLength(3);
    expect(c.attention.map((a) => a.state)).toEqual(['blocked']);
    expect(sessionContext([])).toMatchObject({ pct: undefined, level: 'ok', estimated: false });
    expect(needsAttention('waiting')).toBe(true);
  });

  it('marks states by shape', () => {
    const states: AgentState[] = ['done', 'failed', 'blocked', 'waiting', 'paused', 'stopped', 'tool'];
    expect(states.map(agentMark)).toEqual(['pass', 'fail', 'blocked', 'waiting', 'idle', 'idle', 'running']);
    expect([999, 41_500, 1_234_567, 12_000_000].map(fmtTokens)).toEqual(['999', '42k', '1.2M', '12M']);
  });
});

describe('palette', () => {
  const items = [
    { id: '1', group: 'ACCIONES', label: 'Nueva sesión', keys: 'Ctrl+Shift+N' },
    { id: '2', group: 'SESIONES', label: 'web', hint: 'C:/work/web' },
    { id: '3', group: 'RAD', label: 'rad session new [nombre]', terms: 'crear' },
    { id: '4', group: 'RAD', label: 'rad agents' },
  ];

  it('matches subsequences, ignoring accents and case, best first', () => {
    expect(fuzzyScore('nses', 'Nueva sesión')).toBeGreaterThan(0);
    expect(fuzzyScore('xyz', 'Nueva sesión')).toBeUndefined();
    expect(fuzzyScore('', 'x')).toBe(0);
    expect(filterItems(items, '').map((i) => i.id)).toEqual(['1', '2', '3', '4']);
    expect(filterItems(items, 'sesion').map((i) => i.id)).toEqual(['1', '3', '2']);
    expect(filterItems(items, 'crear').map((i) => i.id)).toEqual(['3']);
    expect(filterItems(items, 'work').map((i) => i.id)).toEqual(['2']);
    expect(filterItems(items, 'agents')[0]!.id).toBe('4');
  });

  it('finds a tab by the number the tab bar shows', () => {
    const tabs = ['TERMINAL', 'TERMINAL', 'AGENTES'].map((title, i) => ({
      id: `v${i}`,
      group: 'VISTAS',
      label: viewItemLabel(title, i),
      terms: title === 'AGENTES' ? 'agents' : 'terminal',
    }));
    expect(tabs.map((x) => x.label)).toEqual(['TERMINAL 1', 'TERMINAL 2', 'AGENTES 3']);
    expect(filterItems([...items, ...tabs], 'terminal 2')[0]!.id).toBe('v1');
    expect(filterItems(tabs, 'agents')[0]!.id).toBe('v2');
  });

  it('wraps the selection', () => {
    expect([moveIndex(0, -1, 3), moveIndex(2, 1, 3), moveIndex(0, 1, 0)]).toEqual([2, 0, 0]);
  });

  it('renders grouped items with their shortcuts', () => {
    const html = renderToStaticMarkup(<Palette items={items} onRun={() => {}} onClose={() => {}} />);
    expect(html).toContain('role="dialog"');
    expect(html.match(/class="pal-group"/g)).toHaveLength(3);
    expect(html).toContain('<kbd>Ctrl</kbd><kbd>Shift</kbd><kbd>N</kbd>');
    expect(html).toContain('aria-selected="true" class="on"');
  });
});

describe('components', () => {
  it('render marks, bars, badges and toasts with text alternatives', () => {
    expect(renderToStaticMarkup(<Mark kind="blocked" />)).toBe(
      '<i class="mk blocked" role="img" aria-label="bloqueado"></i>',
    );
    const bar = renderToStaticMarkup(<ContextBar pct={90} cells={4} />);
    expect(bar).toContain('class="ctx-bar crit"');
    expect(bar.match(/class="on"/g)).toHaveLength(3);
    expect(renderToStaticMarkup(<EngineBadge engine="codex" model="gpt" />)).toContain('eb dither');
    expect(renderToStaticMarkup(<EngineBadge engine="copilot" />)).not.toContain('model');
    expect(renderToStaticMarkup(<Kbd keys="Ctrl+K" />)).toBe(
      '<span class="kbd-group"><kbd>Ctrl</kbd><kbd>K</kbd></span>',
    );
    const toast = renderToStaticMarkup(
      <Toasts
        toasts={[
          { id: 't', mark: 'fail', title: 'FALLÓ', detail: 'x', action: { label: 'Ver', run: () => {} } },
        ]}
        onDismiss={() => {}}
      />,
    );
    expect(toast).toContain('toast fail');
    expect(toast).toContain('aria-live="polite"');
  });
});

describe('language change', () => {
  it('the reload it makes is quiet once: no splash, then back to normal', () => {
    const store = new Map<string, string>();
    const fake = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k),
    };
    expect(takeQuietReload(fake)).toBe(false);
    fake.setItem(QUIET_RELOAD_KEY, '1');
    expect(takeQuietReload(fake)).toBe(true);
    expect(takeQuietReload(fake)).toBe(false);
  });
});
