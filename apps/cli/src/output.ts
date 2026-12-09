export const VERSION = '0.1.0';

export interface Style {
  color: boolean;
}

/** E-ink marks: form first, colour only as a hint (olive OK, signal FAIL). */
export function mark(status: 'ok' | 'warn' | 'fail', s: Style): string {
  const glyph = { ok: '■', warn: '▲', fail: '✕' }[status];
  if (!s.color) return glyph;
  const code = { ok: '38;2;78;85;49', warn: '38;2;110;94;40', fail: '38;2;163;39;28' }[status];
  return `\x1b[${code}m${glyph}\x1b[0m`;
}

// eslint-disable-next-line no-control-regex -- strips ANSI colour codes
const visible = (s: string) => s.replace(/\x1b\[[0-9;]*m/g, '').length;

/** Plain aligned table; the last column is never padded. */
export function table(headers: string[], rows: string[][]): string[] {
  const widths = headers.map((h, i) => Math.max(visible(h), ...rows.map((r) => visible(r[i] ?? ''))));
  const line = (cells: string[]) =>
    cells
      .map((c, i) => (i === cells.length - 1 ? c : c + ' '.repeat(widths[i]! - visible(c))))
      .join('  ')
      .trimEnd();
  return [line(headers), ...rows.map(line)];
}

export const HELP = `rad ${VERSION} · RADOME: command the swarm

USO
  rad <recurso> [<acción>] [<args>] [--flags]      (también: rad -session -list)

PROYECTO
  rad init [--stack a,b] [--engine claude|codex|copilot] [--project nombre] [--force]
  rad config [show|get <clave>|set <clave> <valor>|validate|path]
  rad doctor                      diagnóstico del entorno

SESIONES
  rad session new [nombre] [--cwd carpeta]
  rad session list [--all]
  rad session switch|close <sesión>
  rad session rename [<sesión>] <nombre>
  rad status                      daemon, sesión, proyecto y tarea
  rad open [<vista>|<app> [args]] [--session s] [--title t]
                                  pestaña nueva: terminal, agents o una app (rad open lazygit)

AGENTES Y MOTORES
  rad ask [--role rol] "<instrucción>" [--engine motor] [--model modelo] [--write] [--detach]
                                  también rad ask '@rol' "…" (en PowerShell, @rol sin comillas no llega)
  rad agents                      visor en vivo (q para salir)
  rad agent [list|pause|resume|stop] <agente>
  rad agent reassign <agente> --engine motor [--model modelo]
  rad engine [list|status [motor]|login <motor>]
  rad engine use <motor> [--role rol] [--model modelo]

MEMORIA DEL PROYECTO
  rad memory search "<consulta>" [--limit n] [--scope ruta/] [--kind doc|symbol|file]
  rad memory show <ref>           lee una sección (ruta#ancla)
  rad memory map                  el mapa que recibe cada agente (INDEX.md)
  rad memory remember "<hecho>" [--evidence fuente] [--scope project|session]
  rad memory recall [tema]        hechos recordados
  rad memory promote|forget <hecho>
  rad memory reindex [--force]    rad memory stats: índice, consultas y huecos

DAEMON
  rad daemon [status|start|stop|restart]

OTROS
  rad splash [--static]           el arranque: el águila con el resplandor en el ojo
  rad completion powershell       autocompletado (añádelo a tu $PROFILE)

OPCIONES GLOBALES
  --json   salida en JSON          -h, --help   ayuda          -v, --version

CÓDIGOS DE SALIDA
  0 OK · 1 uso incorrecto · 2 daemon no disponible · 3 validación o diagnóstico fallidos
  4 no encontrado · 5 conflicto o estado no válido · 6 el agente falló o se detuvo
  10 error interno`;
