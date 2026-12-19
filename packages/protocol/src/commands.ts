/**
 * The `rad` commands the desktop palette (Ctrl+K) offers. Choosing one types `insert` in the
 * active terminal, without running it. apps/cli checks that each one parses.
 */
export interface RadCommand {
  /** What the palette shows, as in `rad --help`. */
  usage: string;
  /** What it types. */
  insert: string;
  summary: string;
}

export const RAD_COMMANDS: readonly RadCommand[] = [
  { usage: 'rad status', insert: 'rad status', summary: 'Daemon, sesión, proyecto y tarea' },
  { usage: 'rad doctor', insert: 'rad doctor', summary: 'Diagnóstico del entorno' },
  { usage: 'rad init [--stack a,b]', insert: 'rad init ', summary: 'Prepara el proyecto para RADOME' },
  { usage: 'rad config show', insert: 'rad config show', summary: 'Configuración del proyecto' },
  { usage: 'rad config set <clave> <valor>', insert: 'rad config set ', summary: 'Cambia la configuración' },
  { usage: 'rad session new [nombre]', insert: 'rad session new ', summary: 'Crea una sesión' },
  { usage: 'rad session list', insert: 'rad session list', summary: 'Lista las sesiones' },
  { usage: 'rad session switch <sesión>', insert: 'rad session switch ', summary: 'Cambia de sesión' },
  { usage: 'rad session rename <nombre>', insert: 'rad session rename ', summary: 'Renombra la sesión' },
  { usage: 'rad session close <sesión>', insert: 'rad session close ', summary: 'Cierra una sesión' },
  { usage: 'rad open <vista|app>', insert: 'rad open ', summary: 'Abre una vista o una app en una pestaña' },
  {
    usage: 'rad ask [--role rol] "<instrucción>"',
    insert: 'rad ask ',
    summary: 'Encarga una tarea a un agente',
  },
  { usage: 'rad agents', insert: 'rad agents', summary: 'Visor en vivo de los agentes' },
  { usage: 'rad agent list', insert: 'rad agent list', summary: 'Lista los agentes' },
  { usage: 'rad agent pause <agente>', insert: 'rad agent pause ', summary: 'Pausa un agente' },
  { usage: 'rad agent resume <agente>', insert: 'rad agent resume ', summary: 'Reanuda un agente' },
  { usage: 'rad agent stop <agente>', insert: 'rad agent stop ', summary: 'Detiene un agente' },
  {
    usage: 'rad agent reassign <agente> --engine motor',
    insert: 'rad agent reassign ',
    summary: 'Pasa un agente a otro motor',
  },
  { usage: 'rad engine list', insert: 'rad engine list', summary: 'Motores instalados y sus límites' },
  { usage: 'rad engine use <motor>', insert: 'rad engine use ', summary: 'Motor por defecto o por rol' },
  { usage: 'rad engine login <motor>', insert: 'rad engine login ', summary: 'Inicia sesión en un motor' },
  { usage: 'rad task list', insert: 'rad task list', summary: 'Issues y tareas locales' },
  { usage: 'rad task pick [tarea]', insert: 'rad task pick ', summary: 'La sesión trabaja en una tarea' },
  { usage: 'rad task new "<título>"', insert: 'rad task new ', summary: 'Crea una tarea local' },
  { usage: 'rad task show <tarea>', insert: 'rad task show ', summary: 'Detalle, rama, análisis y MR' },
  {
    usage: 'rad branch new <tarea>',
    insert: 'rad branch new ',
    summary: 'Rama, worktree y sesión de una tarea',
  },
  { usage: 'rad branch graph', insert: 'rad branch graph', summary: 'Grafo de ramas' },
  {
    usage: 'rad analyze <tarea>',
    insert: 'rad analyze ',
    summary: 'Brief, manifiesto y plan por el Analyst',
  },
  {
    usage: 'rad run verify [tarea]',
    insert: 'rad run verify',
    summary: 'Verifica el último commit y escribe la evidencia',
  },
  { usage: 'rad flow start [tarea]', insert: 'rad flow start ', summary: 'La tarea entra en su workflow' },
  { usage: 'rad compact [agente]', insert: 'rad compact', summary: 'Compacta el contexto de un agente' },
  { usage: 'rad reflect', insert: 'rad reflect', summary: 'Fallos que se repiten → reglas y tareas' },
  { usage: 'rad eval run', insert: 'rad eval run', summary: 'Evalúa las skills del kit con agentes' },
  { usage: 'rad eval report', insert: 'rad eval report', summary: 'Resultado de los últimos evals' },
  { usage: 'rad skills list', insert: 'rad skills list', summary: 'Packs y skills del proyecto' },
  {
    usage: 'rad skills add <fuente>',
    insert: 'rad skills add ',
    summary: 'Añade un pack fijado a un commit',
  },
  { usage: 'rad skills pin <pack>', insert: 'rad skills pin ', summary: 'Mueve un pack a otro commit' },
  { usage: 'rad skills remove <pack>', insert: 'rad skills remove ', summary: 'Quita un pack' },
  {
    usage: 'rad skills sync',
    insert: 'rad skills sync',
    summary: 'Instala, verifica y genera los adaptadores',
  },
  { usage: 'rad flow run [tarea]', insert: 'rad flow run ', summary: 'El scheduler mueve la tarea sola' },
  { usage: 'rad flow stop [tarea]', insert: 'rad flow stop ', summary: 'Deja de mover la tarea' },
  { usage: 'rad flow status', insert: 'rad flow status', summary: 'Estado del workflow y siguiente paso' },
  { usage: 'rad flow advance', insert: 'rad flow advance', summary: 'Evalúa los gates y avanza' },
  { usage: 'rad flow list', insert: 'rad flow list', summary: 'Workflows activos y aprobaciones pendientes' },
  { usage: 'rad mr create', insert: 'rad mr create', summary: 'Abre la MR en borrador (pide confirmación)' },
  { usage: 'rad mr validate', insert: 'rad mr validate', summary: 'Valida la MR paso a paso' },
  { usage: 'rad mr review [n]', insert: 'rad mr review ', summary: 'Revisión independiente de una MR' },
  { usage: 'rad mr status', insert: 'rad mr status', summary: 'Estado y CI de la MR' },
  { usage: 'rad docs [ruta]', insert: 'rad docs ', summary: 'Abre un documento en la pestaña DOCS' },
  {
    usage: 'rad memory search "<consulta>"',
    insert: 'rad memory search ',
    summary: 'Busca en la memoria del proyecto',
  },
  { usage: 'rad memory show <ref>', insert: 'rad memory show ', summary: 'Lee una sección de la memoria' },
  {
    usage: 'rad memory remember "<hecho>"',
    insert: 'rad memory remember ',
    summary: 'Guarda un hecho en la memoria',
  },
  { usage: 'rad memory recall [tema]', insert: 'rad memory recall', summary: 'Hechos recordados' },
  {
    usage: 'rad memory promote <hecho>',
    insert: 'rad memory promote ',
    summary: 'Pasa un hecho a la memoria del proyecto',
  },
  { usage: 'rad memory forget <hecho>', insert: 'rad memory forget ', summary: 'Olvida un hecho' },
  { usage: 'rad memory reindex', insert: 'rad memory reindex', summary: 'Reindexa el proyecto' },
  {
    usage: 'rad memory stats',
    insert: 'rad memory stats',
    summary: 'Índice, consultas y huecos de documentación',
  },
  { usage: 'rad daemon status', insert: 'rad daemon status', summary: 'Estado de radomed' },
  { usage: 'rad splash', insert: 'rad splash', summary: 'Reproduce la animación de arranque' },
];
