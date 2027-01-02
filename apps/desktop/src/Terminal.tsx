import type { SessionView } from '@radome/protocol';
import { terminalTheme, type ThemeId, t } from '@radome/ui';
import { FitAddon } from '@xterm/addon-fit';
import { ImageAddon } from '@xterm/addon-image';
import { Terminal as XTerm } from '@xterm/xterm';
import '@xterm/xterm/css/xterm.css';
import { useEffect, useRef, useState } from 'react';
import type { DaemonClient } from './daemon-client.ts';

export interface PtyInfo {
  shell: string;
  cols: number;
  rows: number;
  exited?: number;
}

/** Live terminals by `session/view`, so the palette can type a `rad` command in the active one. */
export const terminals = new Map<string, { type(text: string): void; focus(): void }>();
export const terminalKey = (sessionId: string, viewId: string) => `${sessionId}/${viewId}`;

/**
 * The start-up splash plays once, in the first terminal that opens (análisis técnico §5, M9).
 * `take` answers whether this terminal gets it; `fallback` asks for the static version.
 */
export interface SplashTicket {
  take(): boolean;
  /** Give it back unused (the terminal was unmounted before anyone saw it). */
  release(): void;
  fallback(): void;
}

/**
 * One tab's terminal. Its shell belongs to radomed: leaving the tab, the session or the app
 * only detaches; coming back reattaches with the scrollback. Hidden tabs stay mounted, but a
 * terminal only starts when it is first on screen: hidden it has no size, and nobody would see
 * its splash.
 */
export function Terminal({
  client,
  sessionId,
  view,
  visible,
  theme,
  splash,
  onInfo,
}: {
  client: DaemonClient;
  sessionId: string;
  view: SessionView;
  visible: boolean;
  theme: ThemeId;
  splash: SplashTicket;
  onInfo: (i: PtyInfo) => void;
}) {
  const host = useRef<HTMLDivElement>(null);
  const api = useRef<{ term: XTerm; fit: () => void; report: () => void } | undefined>(undefined);
  const info = useRef(onInfo);
  info.current = onInfo;
  const splashRef = useRef(splash);
  const themeRef = useRef(theme);
  // The connection this terminal has been on screen with: after a reconnection it waits again.
  const [seenWith, setSeenWith] = useState<DaemonClient>();
  if (visible && seenWith !== client) setSeenWith(client);
  const started = seenWith === client;
  /** Writes to the shell, once there is one; what is typed before waits in `queued`. */
  const write = useRef<((text: string) => void) | undefined>(undefined);
  const queued = useRef('');

  useEffect(() => {
    const key = terminalKey(sessionId, view.id);
    terminals.set(key, {
      type: (text) => {
        if (write.current) write.current(text);
        else queued.current += text;
        api.current?.term.focus();
      },
      focus: () => api.current?.term.focus(),
    });
    return () => void terminals.delete(key);
  }, [sessionId, view.id]);

  useEffect(() => {
    const el = host.current;
    if (!el || !started) return;
    const term = new XTerm({
      fontFamily: '"IBM Plex Mono", ui-monospace, Consolas, monospace',
      fontSize: 13,
      lineHeight: 1.25,
      cursorBlink: false, // e-ink: no animation
      cursorStyle: 'block',
      theme: terminalTheme(themeRef.current),
      allowProposedApi: false,
      scrollback: 5000,
    });
    const fitAddon = new FitAddon();
    term.loadAddon(fitAddon);
    // Inline images (sixel and iTerm2's OSC 1337): the splash shows the logo itself with it.
    const images = new ImageAddon({ sixelSupport: true, iipSupport: true, storageLimit: 32 });
    term.loadAddon(images);
    term.open(el);

    let ptyId: string | undefined;
    let shell = '';
    const off: (() => void)[] = [];
    let disposed = false;
    const report = (exited?: number) =>
      info.current({ shell, cols: term.cols, rows: term.rows, ...(exited === undefined ? {} : { exited }) });
    // Hidden tabs have no size: fit only when there is room, then tell the PTY.
    const fit = () => {
      if (!el.clientWidth || !el.clientHeight) return;
      const [c, r] = [term.cols, term.rows];
      fitAddon.fit();
      // Images do not survive a resize: xterm reflows their cells and ConPTY repaints over
      // them, leaving pieces. Drop them whole (the splash redraws itself while it plays).
      if ((c !== term.cols || r !== term.rows) && images.storageUsage > 0) images.reset();
      if (ptyId && (c !== term.cols || r !== term.rows)) {
        // The shell may have ended meanwhile (radomed restarted): nothing to resize then.
        client.call('pty.resize', { id: ptyId, cols: term.cols, rows: term.rows }).catch(() => undefined);
        report();
      }
    };
    fit();
    // The status bar shows the visible terminal's shell: tell it again when this one comes back.
    api.current = { term, fit, report: () => ptyId && report() };

    void (async () => {
      // The cell size depends on IBM Plex Mono: measure with it, or a shell (and the splash,
      // which reads its size once) starts with the fallback font's columns.
      await document.fonts.ready;
      if (disposed) return;
      fit();
      // Reattach to this tab's shell (with its scrollback) or start one.
      const { ptys } = await client.call('pty.list', { sessionId });
      // Unmounted meanwhile (React StrictMode mounts twice): leave the splash to the next mount.
      if (disposed) return;
      const existing = ptys.find((p) => (p.viewId ?? 'terminal') === view.id);
      let id: string;
      // It may have exited since the list: then start a new one.
      const a = existing
        ? await client.call('pty.attach', { id: existing.id }).catch(() => undefined)
        : undefined;
      if (existing && a) {
        if (disposed) return void client.call('pty.detach', { id: existing.id }).catch(() => undefined);
        id = a.pty.id;
        shell = a.pty.shell;
        term.reset();
        const resized = a.pty.cols !== term.cols || a.pty.rows !== term.rows;
        // At another size the logo of a splash that ended goes, as when a window is resized.
        term.write(a.scrollback, () => resized && a.logo && images.reset());
        // Even at the same size, ConPTY then repaints the screen: it puts right what a cut history
        // left halfway, but would wipe the images of a splash (one still playing redraws itself at
        // another size).
        if (resized || !(a.splash || a.logo))
          client.call('pty.resize', { id, cols: term.cols, rows: term.rows }).catch(() => undefined);
        // A splash still playing there is this window's: no static one over it.
        if (splashRef.current.take() && !a.splash) splashRef.current.fallback();
      } else {
        // A command waiting to be typed would only skip the splash, and be lost in it.
        const wantSplash = !view.command && !queued.current && splashRef.current.take();
        const r = await client.call('pty.spawn', {
          cols: term.cols,
          rows: term.rows,
          sessionId,
          viewId: view.id,
          ...cellRatio(el, term),
          ...(wantSplash ? { splash: true } : {}),
        });
        // Unmounted while spawning (React remount): nobody has seen this shell yet.
        if (disposed) {
          if (wantSplash) splashRef.current.release();
          return void client.call('pty.kill', { id: r.id }).catch(() => undefined);
        }
        if (wantSplash && !r.splash) splashRef.current.fallback();
        id = r.id;
        shell = r.shell;
      }
      ptyId = id;
      shell = shell.split(/[\\/]/).pop() ?? shell;
      report();
      off.push(
        client.on('pty.data', (p) => {
          if (p.id === ptyId) term.write(p.data);
        }),
        client.on('pty.exit', (p) => {
          if (p.id !== ptyId) return;
          term.write(
            `\r\n\x1b[90m[${t('proceso terminado · código {code}', { code: p.exitCode })}]\x1b[0m\r\n`,
          );
          report(p.exitCode);
          ptyId = undefined;
        }),
      );
      const input = term.onData((d) => {
        if (ptyId) void client.call('pty.write', { id: ptyId, data: d });
      });
      off.push(() => input.dispose());
      write.current = (text) => {
        if (ptyId) void client.call('pty.write', { id: ptyId, data: text });
      };
      if (queued.current) write.current(queued.current);
      queued.current = '';
      // Not from someone already typing elsewhere, as in the palette.
      if (el.clientWidth && !typingOutside(el)) term.focus();
    })().catch((e: Error) => term.write(`\x1b[31m${e.message}\x1b[0m\r\n`));

    const ro = new ResizeObserver(fit);
    ro.observe(el);

    return () => {
      disposed = true;
      ro.disconnect();
      off.forEach((f) => f());
      // Leaving detaches; the shell keeps running in radomed.
      if (ptyId) void client.call('pty.detach', { id: ptyId }).catch(() => undefined);
      api.current = undefined;
      write.current = undefined;
      term.dispose();
    };
  }, [client, started, sessionId, view.id, view.command]);

  useEffect(() => {
    themeRef.current = theme;
    if (api.current) api.current.term.options.theme = terminalTheme(theme);
  }, [theme]);

  useEffect(() => {
    if (!visible || !api.current) return;
    api.current.fit();
    api.current.report();
    api.current.term.focus();
  }, [visible]);

  return <div className={`term-host${visible ? '' : ' hidden'}`} ref={host} />;
}

/** Height / width of the terminal's cells, measured on screen (the splash sizes its logo with it). */
function cellRatio(el: HTMLElement, term: XTerm): { cellRatio?: number } {
  const screen = el.querySelector('.xterm-screen');
  if (!screen || !term.cols || !term.rows) return {};
  const r = screen.getBoundingClientRect();
  const ratio = r.height / term.rows / (r.width / term.cols);
  return Number.isFinite(ratio) && ratio > 0 && ratio <= 10 ? { cellRatio: ratio } : {};
}

/** Is the keyboard in a text field that is not this terminal's? (Another terminal's does not count.) */
function typingOutside(el: HTMLElement): boolean {
  const a = document.activeElement;
  return (
    !!a?.matches('input, textarea, select, [contenteditable]') && !el.contains(a) && !a.closest('.term-host')
  );
}
