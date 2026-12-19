import type { AgentRun, AgentState, Engine, Role } from '@radome/protocol';
import { describe, expect, it } from 'vitest';
import {
  CAPACITY,
  DEFAULT_INKS,
  DWELL,
  ENGINES,
  FRAMES,
  OfficeScene,
  type Pen,
  ROLES,
  TILE,
  activityOf,
  shortName,
  ansiGallery,
  drawOffice,
  findPath,
  layout,
  legendLines,
  skinPixels,
  spotFor,
} from './index.ts';

let n = 0;
const agent = (state: AgentState, extra: Partial<AgentRun> = {}): AgentRun => ({
  id: `a${++n}`,
  sessionId: 's',
  role: 'backend',
  engine: 'claude',
  model: '',
  prompt: 'p',
  cwd: 'C:/r',
  write: true,
  state,
  startedAt: `2026-12-19T10:00:${String(n).padStart(2, '0')}Z`,
  updatedAt: '2026-12-19T10:00:00Z',
  text: '',
  previousEngines: [],
  ...extra,
});

describe('skins (RF-M5-06)', () => {
  it('gives every role × engine its own look, in every frame', () => {
    const looks = new Set<string>();
    for (const r of ROLES as Role[])
      for (const e of ENGINES as Engine[]) {
        for (const f of FRAMES) {
          const px = skinPixels(r, e, f);
          expect(px).toHaveLength(16);
          expect(px.every((row) => row.length === 16)).toBe(true);
        }
        looks.add(JSON.stringify(skinPixels(r, e)));
      }
    expect(looks.size).toBe(ROLES.length * ENGINES.length);
  });

  it('tells engines apart by the jacket fill, not by colour', () => {
    const jacket = (e: Engine) => new Set(skinPixels('backend', e)[8]!.slice(5, 11));
    expect([...jacket('claude')]).toEqual(['ink']);
    expect(jacket('codex')).toEqual(new Set(['ink', 'paper']));
    expect([...jacket('copilot')]).toEqual(['paper']);
  });

  it('prints the gallery and its legend for a terminal', () => {
    const g = ansiGallery(DEFAULT_INKS);
    expect(g[0]).toContain('CLAUDE');
    expect(g.join('\n')).toContain('▀');
    expect(g.filter((l) => l.includes('verifier'))).toHaveLength(1);
    expect(legendLines().join('\n')).toContain('el archivador (memoria)');
  });
});

describe('activity (RF-M5-05)', () => {
  it('sends agents to the furniture that matches the tool', () => {
    expect(spotFor('radome-memory.search')).toBe('memory');
    expect(spotFor('mcp__radome-memory__read_section')).toBe('memory');
    expect(spotFor('Read', 'docs/adr/0003-motor.md')).toBe('docs');
    expect(spotFor('Edit', 'docs/adr/0003-motor.md')).toBe('desk');
    expect(spotFor('Write', '.radome/tasks/7/plan.md')).toBe('plan');
    expect(spotFor('TodoWrite')).toBe('plan');
    expect(spotFor('shell', 'pnpm check')).toBe('tests');
    expect(spotFor('Bash', 'pnpm vitest run')).toBe('tests');
    expect(spotFor('shell', 'git status', 'verifier')).toBe('tests');
    expect(spotFor('shell', 'git status')).toBe('desk');
  });

  it('describes what each state looks like', () => {
    expect(activityOf(agent('tool', { lastTool: 'radome-memory.search token' }))).toMatchObject({
      spot: 'memory',
      label: 'en el archivador (memoria) · radome-memory.search token',
    });
    expect(activityOf(agent('tool', { lastTool: 'edit src/a.ts' }))).toMatchObject({
      spot: 'desk',
      typing: true,
    });
    expect(activityOf(agent('blocked')).mark).toBe('block');
    expect(activityOf(agent('failed')).mark).toBe('fail');
    expect(activityOf(agent('stopped')).present).toBe(false);
  });
});

describe('office', () => {
  it('lays desks in rows and finds a way around them', () => {
    const o = layout(2);
    expect(o.desks).toHaveLength(8);
    const from = o.door;
    const to = o.furniture.find((f) => f.kind === 'tests')!.spots[0]!;
    const path = findPath(o, from, to);
    expect(path.at(-1)).toEqual(to);
    expect(path.every((p) => !o.blocked[p.y]![p.x])).toBe(true);
    // It goes through the gap in the glass wall.
    expect(path).toContainEqual(o.testDoor);
    expect(findPath(o, from, from)).toEqual([]);
  });

  it('seats agents, walks them to the furniture, keeps them there a while and brings them back', () => {
    const s = new OfficeScene();
    const a = agent('thinking');
    const done = agent('done');
    s.sync([a, done, agent('stopped')]);
    expect(s.actors.size).toBe(2);
    const actor = s.actors.get(a.id)!;
    expect(s.seated(actor)).toBe(true);

    s.sync([{ ...a, state: 'tool', lastTool: 'radome-memory.search x' }, done]);
    s.step();
    expect(actor.activity.spot).toBe('memory');
    expect(actor.frame).toMatch(/walk/);
    for (let i = 0; i < 40 && actor.path.length; i++) s.step();
    const cabinet = s.office.furniture.find((f) => f.kind === 'memory')!;
    expect(actor.at).toEqual(cabinet.spots[0]);

    // Back to thinking straight away: it stays at the cabinet a few steps first.
    s.sync([{ ...a, state: 'thinking' }, done]);
    s.step();
    expect(actor.activity.spot).toBe('memory');
    for (let i = 0; i < DWELL; i++) s.step();
    expect(actor.activity.spot).toBe('desk');
    s.step(true);
    expect(s.seated(actor)).toBe(true);
    expect(actor.activity.mark).toBe('think');
  });

  it('brings newcomers in by the door, grows a row and leaves the rest out', () => {
    const s = new OfficeScene();
    s.sync([]);
    const late = agent('starting');
    s.sync([late]);
    expect(s.actors.get(late.id)!.at).toEqual(s.office.door);
    const many = Array.from({ length: CAPACITY + 3 }, () => agent('thinking'));
    s.sync(many);
    expect(s.office.desks).toHaveLength(CAPACITY);
    expect(s.overflow).toBe(3);
    expect(s.actors.size).toBe(CAPACITY);
  });

  it('draws the office and finds who is under the pointer', () => {
    const s = new OfficeScene();
    const a = agent('blocked', { role: 'verifier', engine: 'codex' });
    s.sync([a, agent('tool', { lastTool: 'edit x.ts' })]);
    s.step();
    const calls: string[] = [];
    const pen = new Proxy({} as Pen, {
      get: (_, k) => (k === 'fillText' ? (t: string) => calls.push(t) : () => undefined),
      set: () => true,
    });
    drawOffice(pen, s, DEFAULT_INKS, { selected: a.id });
    expect(calls).toEqual(expect.arrayContaining(['MEMORIA', 'PLAN', 'DOCS', 'PRUEBAS', '!', a.id]));
    const seat = s.office.desks[0]!.seat;
    expect(s.actorAt(seat.x * TILE + 8, seat.y * TILE + 8)?.id).toBe(a.id);
    expect(s.actorAt(0, 0)).toBeUndefined();
    expect(shortName('data-integration-8')).toBe('data-integ-8');
    expect(shortName('backend-4')).toBe('backend-4');
    expect(shortName('a-very-long-name')).toBe('a-very-long…');
  });
});
