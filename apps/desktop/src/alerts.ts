import type { AgentRun, AgentState } from '@radome/protocol';
import { needsAttention, t } from '@radome/ui';

/**
 * Notifications (RF-M0-08): what changed between two snapshots of the agents. A human is
 * needed (blocked or waiting for approval), or an agent finished or failed.
 */
export type AlertKind = 'attention' | 'done' | 'failed';
export interface AgentAlert {
  kind: AlertKind;
  agent: AgentRun;
}

export function alertsFor(
  prev: ReadonlyMap<string, AgentState> | undefined,
  agents: readonly AgentRun[],
): AgentAlert[] {
  // The first snapshot is history, not news.
  if (!prev) return [];
  const out: AgentAlert[] = [];
  for (const a of agents) {
    const before = prev.get(a.id);
    if (before === a.state) continue;
    if (needsAttention(a.state) && !(before && needsAttention(before)))
      out.push({ kind: 'attention', agent: a });
    else if (a.state === 'failed') out.push({ kind: 'failed', agent: a });
    else if (a.state === 'done') out.push({ kind: 'done', agent: a });
  }
  return out;
}

export const snapshot = (agents: readonly AgentRun[]): Map<string, AgentState> =>
  new Map(agents.map((a) => [a.id, a.state]));

export function alertText(al: AgentAlert, sessionName: string): { title: string; detail: string } {
  const a = al.agent;
  const who = `${a.id} · ${a.engine}`;
  switch (al.kind) {
    case 'attention':
      return {
        title: `▲ ${a.id} ${a.state === 'blocked' ? t('BLOQUEADO') : t('ESPERA APROBACIÓN')}`,
        detail: `${a.error ?? t('Necesita una decisión')} · ${t('sesión')} ${sessionName}`,
      };
    case 'failed':
      return { title: `${a.id} ${t('FALLÓ')}`, detail: `${a.error ?? who} · ${t('sesión')} ${sessionName}` };
    default:
      return { title: `${a.id} ${t('HECHO')}`, detail: `${who} · ${t('sesión')} ${sessionName}` };
  }
}

export type OsNotifyResult = 'sent' | 'focused' | 'denied' | 'unsupported';

/**
 * System notification. Skipped while the window is in front, unless `force` (the palette's
 * test). Tauri plugin in the app, the web API in a browser. Says what happened.
 */
export async function osNotify(title: string, body: string, force = false): Promise<OsNotifyResult> {
  if (!force && document.hasFocus()) return 'focused';
  if ('__TAURI_INTERNALS__' in window) {
    const n = await import('@tauri-apps/plugin-notification');
    let granted = await n.isPermissionGranted();
    if (!granted) granted = (await n.requestPermission()) === 'granted';
    if (!granted) return 'denied';
    n.sendNotification({ title, body });
    return 'sent';
  }
  if (!('Notification' in window)) return 'unsupported';
  if (Notification.permission === 'default') await Notification.requestPermission();
  if (Notification.permission !== 'granted') return 'denied';
  new Notification(title, { body });
  return 'sent';
}
