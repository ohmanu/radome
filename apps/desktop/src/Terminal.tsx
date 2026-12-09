import { FitAddon } from '@xterm/addon-fit';
import { Terminal as XTerm, type ITheme } from '@xterm/xterm';
import '@xterm/xterm/css/xterm.css';
import { useEffect, useRef } from 'react';
import type { DaemonClient } from './daemon-client.ts';

/** E-ink terminal palette: ink on cream paper; colour reserved for meaning (olive OK, navy info, signal FAIL). */
export const EINK_THEME: ITheme = {
  background: '#F4EFE3',
  foreground: '#1B1B18',
  cursor: '#1B1B18',
  cursorAccent: '#F4EFE3',
  selectionBackground: '#1B1B18',
  selectionForeground: '#F4EFE3',
  black: '#1B1B18',
  red: '#A3271C',
  green: '#4E5531',
  yellow: '#6E5E28',
  blue: '#1F2E4A',
  magenta: '#5C3F4F',
  cyan: '#3F5652',
  white: '#5E5B53',
  brightBlack: '#7A776E',
  brightRed: '#A3271C',
  brightGreen: '#4E5531',
  brightYellow: '#6E5E28',
  brightBlue: '#1F2E4A',
  brightMagenta: '#5C3F4F',
  brightCyan: '#3F5652',
  brightWhite: '#7A776E',
};

export interface PtyInfo {
  shell: string;
  cols: number;
  rows: number;
  exited?: number;
}

export function Terminal({
  client,
  sessionId,
  onInfo,
}: {
  client: DaemonClient;
  sessionId: string;
  onInfo: (i: PtyInfo) => void;
}) {
  const host = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = host.current;
    if (!el) return;
    const term = new XTerm({
      fontFamily: '"IBM Plex Mono", ui-monospace, Consolas, monospace',
      fontSize: 13,
      lineHeight: 1.25,
      cursorBlink: false, // e-ink: no animation
      cursorStyle: 'block',
      theme: EINK_THEME,
      allowProposedApi: false,
      scrollback: 5000,
    });
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.open(el);
    fit.fit();

    let ptyId: string | undefined;
    let shell = '';
    const off: (() => void)[] = [];
    let disposed = false;

    void (async () => {
      // A session's shell lives in the daemon: reattach to it (with its scrollback) or start one.
      const { ptys } = await client.call('pty.list', { sessionId });
      const existing = ptys[0];
      let id: string;
      if (existing) {
        const a = await client.call('pty.attach', { id: existing.id });
        if (disposed) return void client.call('pty.detach', { id: existing.id }).catch(() => undefined);
        id = a.pty.id;
        shell = a.pty.shell;
        term.reset();
        term.write(a.scrollback);
        void client.call('pty.resize', { id, cols: term.cols, rows: term.rows });
      } else {
        const r = await client.call('pty.spawn', { cols: term.cols, rows: term.rows, sessionId });
        // Unmounted while spawning (React remount): nobody has seen this shell yet.
        if (disposed) return void client.call('pty.kill', { id: r.id }).catch(() => undefined);
        id = r.id;
        shell = r.shell;
      }
      ptyId = id;
      shell = shell.split(/[\\/]/).pop() ?? shell;
      onInfo({ shell, cols: term.cols, rows: term.rows });
      off.push(
        client.on('pty.data', (p) => {
          if (p.id === ptyId) term.write(p.data);
        }),
        client.on('pty.exit', (p) => {
          if (p.id !== ptyId) return;
          term.write(`\r\n\x1b[90m[proceso terminado · código ${p.exitCode}]\x1b[0m\r\n`);
          onInfo({ shell, cols: term.cols, rows: term.rows, exited: p.exitCode });
          ptyId = undefined;
        }),
      );
      const input = term.onData((d) => {
        if (ptyId) void client.call('pty.write', { id: ptyId, data: d });
      });
      off.push(() => input.dispose());
      term.focus();
    })().catch((e: Error) => term.write(`\x1b[31m${e.message}\x1b[0m\r\n`));

    const ro = new ResizeObserver(() => {
      fit.fit();
      if (ptyId) {
        void client.call('pty.resize', { id: ptyId, cols: term.cols, rows: term.rows });
        onInfo({ shell, cols: term.cols, rows: term.rows });
      }
    });
    ro.observe(el);

    return () => {
      disposed = true;
      ro.disconnect();
      off.forEach((f) => f());
      // Leaving the view (or closing the window) detaches; the shell keeps running in radomed.
      if (ptyId) void client.call('pty.detach', { id: ptyId }).catch(() => undefined);
      term.dispose();
    };
  }, [client, sessionId, onInfo]);

  return <div className="term-host" ref={host} />;
}
