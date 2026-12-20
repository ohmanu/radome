# Guía de RADOME

RADOME es un espacio de trabajo para programar con agentes de IA en Windows. Tiene sesiones con terminales reales, agentes de Claude Code, Codex o Copilot que trabajan en tu proyecto, una memoria del proyecto que comparten y un camino verificado desde la tarea hasta la merge request.

Esta guía es para quien usa RADOME. Para desarrollar RADOME en sí, mira el [README del repositorio](../../README.md) y los [ADR](../adr/README.md).

_English version: [docs/guide](../guide/README.md)._

1. [Instalar y actualizar](01-instalar.md)
2. [Primeros pasos](02-primeros-pasos.md): el primer proyecto, la ventana, las sesiones y `rad`
3. [Motores y agentes](03-agentes.md)
4. [La memoria del proyecto](04-memoria.md)
5. [Tareas, ramas y MR](05-tareas-y-mr.md)
6. [Workflows y autonomía](06-workflows.md)
7. [Skills, evals y `rad reflect`](07-skills-y-evals.md)
8. [Configuración](08-configuracion.md)
9. [Problemas frecuentes](09-problemas.md)

## Las piezas

| Pieza | Qué es |
|---|---|
| `radomed` | El servicio que lo mueve todo: sesiones, terminales, agentes, memoria, tareas. Corre en segundo plano, solo escucha en tu equipo y lo comparten la ventana y `rad`. |
| La ventana de RADOME | Sesiones a la izquierda y pestañas a la derecha: terminal, agentes, tareas, git, MR, documentación, memoria y configuración. |
| `rad` | La línea de comandos. Hace lo mismo que la ventana y funciona en cualquier terminal. |
| El kit | Roles, workflows, perfiles de stack, skills y la política que siguen los agentes. Viene con RADOME. |
| `.radome/` | La configuración de RADOME dentro de cada proyecto, más su índice de memoria y el trabajo de las tareas. |
