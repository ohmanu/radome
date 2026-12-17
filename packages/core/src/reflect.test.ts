import type { StoredEvent } from '@radome/protocol';
import { describe, expect, it } from 'vitest';
import {
  eventSignals,
  findPatterns,
  normalizeReason,
  propose,
  proposalId,
  reviewSignals,
  type Pattern,
  type ProposeContext,
  type ReflectSignal,
} from './reflect.ts';

let seq = 0;
const ev = (e: Record<string, unknown>, ts = '2026-12-10T00:00:00.000Z') =>
  ({ ...e, seq: ++seq, ts }) as unknown as StoredEvent;
const sig = (key: string, taskId: string | undefined, ts: string, kind: ReflectSignal['kind'] = 'gate') => ({
  kind,
  key,
  taskId,
  detail: `${key} en ${taskId}`,
  ts,
});
const ctx: ProposeContext = {
  gateCommand: (g) => (g === 'lint' ? 'pnpm lint' : undefined),
  gates: ['compile', 'lint', 'tests'],
  stateSkill: (s) => (s === 'VERIFYING' ? 'verify-feature' : undefined),
};
const pattern = (over: Partial<Pattern>): Pattern => ({
  kind: 'gate',
  key: 'gate:lint',
  count: 3,
  tasks: ['L1', 'L2'],
  examples: ['uno', 'dos'],
  first: 'a',
  last: 'b',
  ...over,
});

describe('reflect', () => {
  it('keeps the cause of a BLOCKED reason and drops its particulars', () => {
    expect(normalizeReason('retries exhausted: lint, tests')).toBe('retries exhausted: lint, tests');
    expect(normalizeReason('el agente backend-12 falló: sin cuota (probado con claude)')).toBe(
      'el agente backend-N falló',
    );
    expect(normalizeReason('presupuesto agotado: 1200 tokens de 1000')).toBe('presupuesto agotado');
    expect(normalizeReason('la MR no tiene 0123456789abcdef0123')).toBe('la MR no tiene');
    expect(normalizeReason('falta   brief')).toBe('falta brief');
  });

  it('reads failures of one repository from the events', () => {
    const events = [
      ev({ type: 'gate.result', taskId: 'L1', repo: 'R', gate: 'verify.gate:lint', status: 'FAIL' }),
      ev({ type: 'gate.result', taskId: 'L1', repo: 'R', gate: 'verify.gate:lint', status: 'PASS' }),
      ev({ type: 'gate.result', taskId: 'L1', repo: 'R', gate: 'verify.AC1', status: 'FAIL' }),
      ev({ type: 'gate.result', taskId: 'L1', repo: 'otro', gate: 'verify.gate:lint', status: 'FAIL' }),
      ev({
        type: 'policy.denied',
        taskId: 'L2',
        repo: 'R',
        action: 'push',
        rule: 'push_protected',
        reason: 'no',
      }),
      ev({ type: 'policy.denied', action: 'push', rule: 'push_protected', reason: 'sin repo' }),
      ev({
        type: 'workflow.transition',
        taskId: 'L3',
        repo: 'R',
        from: 'VERIFYING',
        to: 'BLOCKED',
        reason: 'falló: lint',
      }),
      ev({ type: 'workflow.transition', taskId: 'L3', repo: 'R', from: 'NEW', to: 'PLANNED', reason: '' }),
    ];
    expect(eventSignals(events, 'R').map((s) => [s.kind, s.key, s.taskId, s.state])).toEqual([
      ['gate', 'gate:lint', 'L1', undefined],
      ['policy', 'policy:push_protected', 'L2', undefined],
      ['blocked', 'blocked:VERIFYING:falló: lint', 'L3', 'VERIFYING'],
    ]);
  });

  it('groups blocking and important review findings by theme', () => {
    const text = [
      '- [BLOQUEANTE] a.ts:1 — falta un test — añadirlo',
      '* **[IMPORTANT]** b.ts:2 — token en el log',
      '1. [MAJOR] c.ts — rompe el contrato de la API',
      '- [MENOR] d.ts — falta un test',
      '- [BLOQUEANTE] e.ts — nombre raro',
      '- [IMPORTANTE] f.ts — excepción sin catch',
      '- [IMPORTANTE] g.ts — migración sin transacción',
      'VEREDICTO: NO APTO',
    ].join('\n');
    expect(reviewSignals('L1', text, 't').map((s) => s.key)).toEqual([
      'review:tests',
      'review:seguridad',
      'review:contratos',
      'review:errores',
      'review:datos',
    ]);
  });

  it('finds what repeats in two tasks or more, within the window', () => {
    const signals = [
      sig('gate:lint', 'L1', '2026-12-01'),
      sig('gate:lint', 'L1', '2026-12-02'),
      sig('gate:lint', 'L2', '2026-12-03'),
      sig('gate:tests', 'L1', '2026-12-01'),
      sig('gate:tests', 'L1', '2026-12-02'),
      sig('gate:tests', 'L1', '2026-12-03'),
      sig('policy:x', undefined, '2026-12-03', 'policy'),
      sig('gate:old', 'L1', '2026-11-01'),
      sig('gate:old', 'L2', '2026-11-02'),
      sig('gate:old', 'L3', '2026-11-03'),
    ];
    const found = findPatterns(signals, { min: 3, since: '2026-11-15' });
    expect(found).toEqual([
      {
        kind: 'gate',
        key: 'gate:lint',
        count: 3,
        tasks: ['L1', 'L2'],
        examples: ['gate:lint en L1', 'gate:lint en L2'],
        first: '2026-12-01',
        last: '2026-12-03',
        state: undefined,
      },
    ]);
    expect(findPatterns(signals, { min: 3 }).map((p) => p.key)).toEqual(['gate:lint', 'gate:old']);
  });

  it('proposes rules, checks and skill changes with stable ids', () => {
    expect(proposalId('gate:lint')).toBe(proposalId('gate:lint'));
    expect(proposalId('gate:lint')).not.toBe(proposalId('gate:tests'));
    expect(proposalId('gate:lint')).toMatch(/^r-[0-9a-f]{8}$/);

    expect(propose(pattern({}), ctx)).toMatchObject({
      kind: 'rule',
      title: 'El gate lint falla a menudo (3 veces en 2 tareas)',
      text: 'Antes de dar el trabajo por hecho, ejecuta `pnpm lint` y arregla lo que salga: ha fallado 3 veces en 2 tareas.',
    });
    expect(propose(pattern({ key: 'gate:runtime' }), ctx).text).toContain('ejecuta el gate runtime');
    expect(propose(pattern({ kind: 'policy', key: 'policy:merge', examples: ['merge no'] }), ctx).text).toBe(
      'La política no permite merge (merge no). No lo intentes: si hace falta, pide a una persona.',
    );
    const blocked = propose(
      pattern({ kind: 'blocked', key: 'blocked:VERIFYING:falló', state: 'VERIFYING' }),
      ctx,
    );
    expect(blocked).toMatchObject({
      kind: 'skill',
      skill: 'verify-feature',
      title: 'Tareas BLOCKED en VERIFYING: falló (3 veces en 2 tareas)',
    });
    expect(blocked.text).toContain('Revisa la skill verify-feature');
    expect(propose(pattern({ kind: 'blocked', key: 'blocked:NEW:x', state: 'NEW' }), ctx).text).toContain(
      'Revisa qué le falta a ese estado',
    );
    expect(propose(pattern({ kind: 'review', key: 'review:tests' }), ctx)).toMatchObject({
      kind: 'skill',
      skill: 'implement-feature',
    });
    expect(propose(pattern({ kind: 'review', key: 'review:seguridad' }), ctx)).toMatchObject({
      kind: 'check',
      title: expect.stringContaining('el stack no tiene el gate security'),
    });
    expect(propose(pattern({ kind: 'review', key: 'review:datos' }), ctx).text).toContain('- uno\n- dos');
  });
});
