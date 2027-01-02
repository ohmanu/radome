/**
 * End to end on Windows (F9): a real radomed in a folder of its own, the real `rad`, a PowerShell
 * terminal through node-pty and the interface in Edge (installed with Windows: nothing to download).
 * The person's ~/.radome and radomed are never touched.
 */
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser, type Page } from 'playwright-core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const RAD = join(ROOT, 'apps', 'cli', 'src', 'main.ts');

const freePort = () =>
  new Promise<number>((resolve) => {
    const s = createServer().listen(0, '127.0.0.1', () => {
      const { port } = s.address() as { port: number };
      s.close(() => resolve(port));
    });
  });

async function until<T>(what: string, f: () => T | Promise<T>, ms = 20_000): Promise<NonNullable<T>> {
  const end = Date.now() + ms;
  let last: unknown;
  while (Date.now() < end) {
    try {
      const v = await f();
      if (v) return v;
    } catch (e) {
      last = e;
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`no llegó a tiempo: ${what}${last ? ` (${String(last)})` : ''}`);
}

let home: string;
let project: string;
let env: NodeJS.ProcessEnv;
let vite: ChildProcess | undefined;
let browser: Browser | undefined;
let page: Page;
/** Uncaught errors and anything the security policy blocked, in the interface. */
const pageErrors: string[] = [];

/** The real rad, in the test's radomed. */
function rad(args: string[], cwd = project): { code: number; out: string } {
  const r = spawnSync(process.execPath, [RAD, ...args], { cwd, env, encoding: 'utf8', timeout: 60_000 });
  return { code: r.status ?? -1, out: `${r.stdout}${r.stderr}` };
}

beforeAll(async () => {
  home = mkdtempSync(join(tmpdir(), 'radome-e2e-home-'));
  project = mkdtempSync(join(tmpdir(), 'radome-e2e-proj-'));
  env = {
    ...process.env,
    RADOME_HOME: home,
    RADOME_DAEMON_PORT: String(await freePort()),
    RADOME_SESSION: '',
  };
  delete env['RADOME_AGENT'];

  // A small project with a document and code, without vectors (no model download in CI).
  spawnSync('git', ['init', '-q'], { cwd: project });
  mkdirSync(join(project, 'docs'));
  mkdirSync(join(project, 'src'));
  writeFileSync(join(project, 'package.json'), '{"name":"demo","version":"1.0.0"}\n');
  writeFileSync(
    join(project, 'docs', 'facturas.md'),
    '# Facturación\n\nLas facturas se conservan seis años.\n',
  );
  writeFileSync(
    join(project, 'src', 'precios.ts'),
    'export const sumaPrecios = (xs: number[]) => xs.length;\n',
  );

  // Any rad starts radomed when it is not running.
  expect(rad(['init', '--stack', 'node-ts']).code).toBe(0);
  expect(rad(['config', 'set', 'memory.embeddings', 'off']).code).toBe(0);
  expect(rad(['session', 'new', 'e2e', '--cwd', project]).code).toBe(0);

  // The interface as it is installed: built, and under the app's content security policy.
  const desktop = join(ROOT, 'apps', 'desktop');
  const viteBin = join(desktop, 'node_modules', 'vite', 'bin', 'vite.js');
  const built = spawnSync(process.execPath, [viteBin, 'build'], { cwd: desktop, env, encoding: 'utf8' });
  expect(built.status, built.stderr).toBe(0);
  const port = await freePort();
  vite = spawn(process.execPath, [viteBin, 'preview', '--port', String(port)], {
    cwd: desktop,
    env,
    stdio: 'ignore',
    windowsHide: true,
  });
  const url = `http://127.0.0.1:${port}/`;
  await until('vite', async () => (await fetch(url)).ok, 60_000);

  browser = await chromium.launch({ channel: 'msedge', headless: true });
  page = await browser.newPage({ locale: 'es-ES', viewport: { width: 1280, height: 800 } });
  page.on('pageerror', (e) => pageErrors.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error' && /Content Security Policy/i.test(m.text())) pageErrors.push(m.text());
  });
  await page.goto(url);
}, 180_000);

afterAll(async () => {
  await browser?.close();
  vite?.kill();
  if (home && existsSync(join(home, 'daemon.json'))) {
    const { pid } = JSON.parse(readFileSync(join(home, 'daemon.json'), 'utf8')) as { pid: number };
    rad(['daemon', 'stop'], home);
    // Its terminals keep the project folder open until it is gone.
    await until('radomed parado', () => {
      try {
        process.kill(pid, 0);
        return false;
      } catch {
        return true;
      }
    }).catch(() => undefined);
  }
  // RADOME_E2E_KEEP=1 keeps the folders (daemon.log) to look into a failure.
  if (!process.env['RADOME_E2E_KEEP'])
    for (const d of [home, project])
      if (d) rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
});

/** What the tests use of a canvas: this package has no DOM types. */
interface Canvas {
  width: number;
  height: number;
  getContext(kind: '2d'): {
    getImageData(x: number, y: number, w: number, h: number): { data: Uint8ClampedArray };
  };
}

/** The session's button in the rail (never the ✕ next to it). */
const sessionButton = (name: string) =>
  page.locator('ul.sessions > li > button:not(.x)', { has: page.locator('.nm', { hasText: name }) });

describe('RADOME de punta a punta (Windows)', () => {
  it('rad talks to its radomed and the memory finds documents and code', () => {
    expect(rad(['status']).out).toMatch(/RADOMED\s+\d+\.\d+\.\d+/);
    expect(rad(['memory', 'reindex']).code).toBe(0);
    const doc = rad(['memory', 'search', 'cuánto se conservan las facturas']);
    expect(doc.out).toContain('docs/facturas.md');
    expect(rad(['memory', 'search', 'sumaPrecios']).out).toContain('src/precios.ts');
  });

  it('the interface shows the session and its terminal runs rad', async () => {
    await sessionButton('e2e').click();
    const rows = page.locator('section.view .xterm-rows').first();
    await until('el prompt de PowerShell', async () => /PS [A-Z]:\\/.test(await rows.innerText()), 30_000);
    await page.locator('section.view .xterm-helper-textarea').first().focus();
    await page.keyboard.type('rad status');
    await page.keyboard.press('Enter');
    await until('rad status en la terminal', async () => /SESIÓN\s+e2e/.test(await rows.innerText()), 30_000);
  });

  it('the palette opens the memory view', async () => {
    await page.keyboard.press('Control+KeyK');
    await page.locator('.palette input').fill('MEMORIA');
    await page.keyboard.press('Enter');
    await until('la vista de memoria', async () =>
      /secciones/.test(await page.locator('section.view').innerText()),
    );
  });

  it('the palette finds a tab by its number', async () => {
    await page.keyboard.press('Control+KeyK');
    await page.locator('.palette input').fill('terminal 1');
    await page.keyboard.press('Enter');
    await page.locator('section.view .xterm-rows').first().waitFor({ state: 'visible' });
  });

  it('a reload plays the splash; a change of language does not', async () => {
    const splash = page.locator('.splash');
    const attached = () =>
      until('la terminal enganchada', async () =>
        /PS [A-Z]:\\/.test(await page.locator('section.view .xterm-rows').first().innerText()),
      );
    await page.reload();
    await splash.waitFor({ state: 'visible' });
    await splash.click();

    await page.keyboard.press('Control+KeyK');
    await page.locator('.palette input').fill('English');
    await page.keyboard.press('Enter');
    await until(
      'la interfaz en inglés',
      async () => (await page.locator('html').getAttribute('lang')) === 'en',
    );
    await attached();
    expect(await splash.count()).toBe(0);

    await page.keyboard.press('Control+KeyK');
    await page.locator('.palette input').fill('Español');
    await page.keyboard.press('Enter');
    await until(
      'la interfaz en español',
      async () => (await page.locator('html').getAttribute('lang')) === 'es',
    );
    await attached();
    expect(await splash.count()).toBe(0);
  });

  it('a session created in the interface exists for rad', async () => {
    await page.locator('.rail-foot button').click();
    await page.locator('.rail-foot input[name="name"]').fill('desde-la-app');
    await page.keyboard.press('Enter');
    await until('la sesión en rad', () => rad(['session', 'list']).out.includes('desde-la-app'));
    await expect(sessionButton('desde-la-app').count()).resolves.toBe(1);
  });

  it('when radomed restarts, the window reconnects on its own', async () => {
    const before = JSON.parse(readFileSync(join(home, 'daemon.json'), 'utf8')) as { pid: number };
    expect(rad(['daemon', 'restart']).code).toBe(0);
    const after = JSON.parse(readFileSync(join(home, 'daemon.json'), 'utf8')) as { pid: number };
    expect(after.pid).not.toBe(before.pid);
    await until(
      'la reconexión',
      async () =>
        (await sessionButton('desde-la-app').count()) === 1 &&
        !(await page.locator('text=radomed no responde').count()),
      30_000,
    );
    await until(
      'MESH 1/1',
      async () => (await page.locator('footer.status').innerText()).includes('MESH 1/1'),
      30_000,
    );
  });

  it('a terminal behind another tab starts when it is first seen', async () => {
    expect(rad(['session', 'new', 'detras', '--cwd', project]).code).toBe(0);
    await sessionButton('detras').click();
    await page.keyboard.press('Control+KeyK');
    await page.locator('.palette input').fill('Abrir MEMORIA');
    await page.keyboard.press('Enter');
    const selected = page.locator('[role="tab"][aria-selected="true"]');
    await until('la memoria delante', async () => /MEMORIA/.test(await selected.innerText()));
    // A new radomed has no shells: the reloaded window has to start this one, with its splash.
    expect(rad(['daemon', 'restart']).code).toBe(0);
    await page.reload();
    await until('la memoria delante otra vez', async () => /MEMORIA/.test(await selected.innerText()));
    // Long enough for a shell started too early to play its splash unseen.
    await new Promise((r) => setTimeout(r, 6000));
    await page.locator('[role="tab"]', { hasText: 'TERMINAL' }).click();
    const rows = page.locator('section.view .xterm-rows:visible');
    const logo = page.locator('section.view .term-host:not(.hidden) canvas.xterm-image-layer');
    await until('el splash a la vista', () => logo.count(), 15_000);
    await until('el prompt a la vista', async () => /PS [A-Z]:\\/.test(await rows.innerText()), 20_000);

    // Output that arrives while it is hidden: coming back shows the end, not the beginning.
    await page.locator('section.view .xterm-helper-textarea:visible').focus();
    await page.keyboard.type('Start-Sleep 2; 1..300; "fin-oculto"');
    await page.keyboard.press('Enter');
    await page.locator('[role="tab"]', { hasText: 'MEMORIA' }).click();
    await new Promise((r) => setTimeout(r, 4000));
    await page.locator('[role="tab"]', { hasText: 'TERMINAL' }).click();
    await until('el final de la salida', async () => /300\s+fin-oculto/.test(await rows.innerText()), 5000);
  }, 60_000);

  it('a terminal that finishes starting does not take the keyboard from the palette', async () => {
    expect(rad(['session', 'new', 'foco', '--cwd', project]).code).toBe(0);
    await sessionButton('foco').click();
    await page.keyboard.press('Control+KeyK');
    const input = page.locator('.palette input');
    await input.waitFor();
    const rows = page.locator('section.view .xterm-rows:visible');
    await until('el prompt detrás', async () => /PS [A-Z]:\\/.test(await rows.innerText()), 20_000);
    await page.keyboard.type('memoria');
    expect(await input.inputValue()).toBe('memoria');
    await page.keyboard.press('Escape');
    await input.waitFor({ state: 'detached' });
    await sessionButton('detras').click();
  }, 60_000);

  it('a window reloaded while the splash plays shows the whole logo, not a piece', async () => {
    const logo = page.locator('section.view .term-host:not(.hidden) canvas.xterm-image-layer');
    const rows = page.locator('section.view .xterm-rows:visible');
    /** How much of the terminal the images cover, in %. */
    const covered = () =>
      logo.evaluate((el) => {
        const c = el as unknown as Canvas;
        const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
        let n = 0;
        for (let i = 3; i < d.length; i += 4) if (d[i]) n++;
        return (400 * n) / d.length;
      });
    // It plays for about two seconds: a slow machine may reload too late, with nothing to see.
    let seen = 0;
    for (let i = 0; i < 4 && !seen; i++) {
      expect(rad(['daemon', 'restart']).code).toBe(0);
      await page.reload();
      await until('el splash', () => logo.count(), 20_000);
      await page.reload();
      await until('el prompt', async () => /PS [A-Z]:\\/.test(await rows.innerText()), 20_000);
      if (await logo.count()) seen = await covered();
    }
    // The tile of the eye alone is a 2 %.
    expect(seen).toBeGreaterThan(30);
    expect(await page.locator('.splash').count()).toBe(0);

    // Once it ended, a window opened again still shows it, with what was typed below.
    await page.locator('section.view .xterm-helper-textarea:visible').focus();
    await page.keyboard.type('"sigue-" + "aqui"');
    await page.keyboard.press('Enter');
    await until('la salida', async () => /sigue-aqui/.test(await rows.innerText()));
    await page.reload();
    await until('la salida otra vez', async () => /sigue-aqui/.test(await rows.innerText()));
    await until('el logo otra vez', async () => (await logo.count()) && (await covered()) > 30);
  }, 120_000);

  it('a command from the palette reaches a terminal that had not started', async () => {
    await page.locator('[role="tab"]', { hasText: 'MEMORIA' }).click();
    const selected = page.locator('[role="tab"][aria-selected="true"]');
    await until('la memoria delante', async () => /MEMORIA/.test(await selected.innerText()));
    expect(rad(['daemon', 'restart']).code).toBe(0);
    await page.reload();
    await until('la memoria delante otra vez', async () => /MEMORIA/.test(await selected.innerText()));
    await page.keyboard.press('Control+KeyK');
    await page.locator('.palette input').fill('rad status');
    await page.keyboard.press('Enter');
    const rows = page.locator('section.view .xterm-rows:visible');
    await until('el comando en la terminal', async () => /rad status/.test(await rows.innerText()), 20_000);
  }, 60_000);

  it('the interface runs without uncaught errors under the security policy of the installed app', () => {
    // These tests restart radomed: a call may be cut off half way.
    expect(pageErrors.filter((e) => e !== 'sin conexión con radomed')).toEqual([]);
  });

  it('rad daemon stop ends radomed and lets go of the project, after a restart and with the window open', async () => {
    const { pid } = JSON.parse(readFileSync(join(home, 'daemon.json'), 'utf8')) as { pid: number };
    expect(rad(['daemon', 'stop'], home).code).toBe(0);
    await until(
      'radomed terminado',
      () => {
        try {
          process.kill(pid, 0);
          return false;
        } catch {
          return true;
        }
      },
      6000,
    );
    expect(existsSync(join(home, 'daemon.json'))).toBe(false);
  });
});
