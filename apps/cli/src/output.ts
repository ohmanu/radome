export const VERSION = '1.1.0';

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
  rad doctor --export [fichero]   diagnóstico para compartir, sin datos sensibles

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
  rad agents --graphic            grafo de agentes, artefactos, memoria y documentos
  rad agents --graphic --cute     oficina 16 bits: cada agente, una persona en su mesa o en un mueble
  rad agents --skins              galería de skins por rol y motor, con su leyenda
  rad agent [list|pause|resume|stop] <agente>
  rad agent reassign <agente> --engine motor [--model modelo]
  rad compact [<agente>]          resume a memoria y reinicia limpio (sin agente: el de más contexto)
  rad engine [list|status [motor]|login <motor>]
  rad engine use <motor> [--role rol] [--model modelo]

TAREAS, RAMAS Y MR
  rad task [list] [--label l] [--milestone m] [--assignee a] [--state open|closed|all] [--search s]
  rad task show <tarea>           12, #12 o L1 (tarea local)
  rad task new "<título>" [--type feat|fix|docs|refactor|chore|spike] [--label a,b] [--body texto]
  rad task pick [<tarea>]         la sesión trabaja en ella (sin tarea: elige de la lista)
  rad branch [list] [--all]       ramas, remotas, MR y worktrees
  rad branch graph [--limit n]    grafo de ramas en carriles
  rad branch new <tarea> [--base rama] [--here] [--no-session]
                                  rama + worktree en .radome/worktrees/ + sesión
  rad analyze <tarea> [--architect] [--engine motor] [--detach]
                                  brief, manifiesto y plan en .radome/tasks/<tarea>/
  rad run verify [<tarea>]        comprueba el último commit (gates del stack y criterios
                                  del manifiesto aprobado) y escribe evidence.json
  rad flow start [<tarea>] [--workflow feature|bug|spike|refactor]
                                  la tarea entra en su workflow (por tipo si no lo indicas)
  rad skills [list]               packs, skills, a qué roles aplican y si están intactas
  rad skills add <github:dueño/repo|git:url> [--name n] [--ref commit] [--include a,b]
                                  añade un pack fijado a un commit e instala sus skills
  rad skills pin <pack> [--ref r] lo mueve a otro commit (por defecto, el último) y muestra qué cambia
  rad skills remove <pack>        lo quita del proyecto
  rad skills sync [--force]       instala, verifica y genera CLAUDE.md, AGENTS.md, copilot y .claude/skills
  rad reflect [--days 30] [--min 3]
                                  fallos que se repiten → reglas, checks o mejoras de skill
  rad reflect --apply [<id>…]     aplica: las reglas van a .radome/rules.md; el resto, a tareas
  rad eval run [--skill s] [--case E01,E02] [--engine motor] [--model m] [--timeout min] [--detach]
                                  evals de skills del kit con agentes reales y checks deterministas
  rad eval run --models claude,codex/gpt-6-luna
                                  los mismos casos con cada motor y modelo, para compararlos
  rad eval run --candidate <carpeta>
                                  compara un SKILL.md propuesto con el del kit, caso a caso; los casos
                                  holdout cuentan en el total, sin detalle
  rad eval report [<id>]          resultado de la última ejecución (o de <id>)
  rad flow run [<tarea>]          el scheduler la mueve sola: lanza el trabajo de cada estado
  rad flow stop [<tarea>]         deja de moverla y detiene su agente
  rad flow [status] [<tarea>]     estado, gates del estado y siguiente paso
  rad flow list [--all]           tareas en un workflow; las BLOCKED esperan a una persona
  rad flow advance [<tarea>] [--alt salida]
                                  evalúa los gates y avanza si lo permiten
  rad flow approve|reject [<tarea>] [--gate g] [--note texto]
                                  decisión de una persona: un gate o una tarea BLOCKED
  rad mr create [<tarea>] [--base rama] [--title t] [--ready] [--yes]
                                  MR en borrador con plantilla y evidencia (pide confirmación)
  rad mr status [n]               estado y checks de CI
  rad mr validate [n]             paso a paso: conflictos, CI, evidencia, revisión, alcance, secretos, aprobación
  rad mr review [n] [--engine motor] [--publish] [--yes]
                                  revisión independiente; --publish la comenta en la MR

DOCUMENTACIÓN
  rad docs [ruta]                 la pestaña DOCS en ese documento (sin ventana: la lista o el texto)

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
  7 necesita tu aprobación (repite con --yes) · 8 la política lo prohíbe · 10 error interno`;
