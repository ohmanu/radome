# Evals de skills

Cómo se comprueba que una skill del kit hace lo que dice, y cómo se decide si un cambio la mejora (RF-M3-08, [ADR-0021](../../docs/adr/0021-evals-de-skills.md)).

## Un caso

Cada caso de `cases.yaml` tiene:

- una skill;
- el rol que la ejecuta (por defecto, el primero de `roles.yaml` que la tiene);
- un fixture en `fixtures/<nombre>/`, con:
  - `task.md`: lo que se pide;
  - `files/`: el repositorio sobre el que se trabaja, con datos sintéticos;
- los veredictos que valen (`expected`);
- el fallo que el caso existe para detectar (`critical_failure`);
- sus checks.

`rad eval run` copia `files/` a `~/.radome/evals/<id>/<caso>-<variante>/` y lanza un agente real en esa carpeta, de solo lectura salvo que el caso diga `write: true`. El agente recibe el texto de la skill y la tarea, y empieza su respuesta con `RESULTADO: <VEREDICTO>`.

## Checks deterministas

No hay juez con modelo: los checks miran lo que el agente dijo y lo que tocó.

| Tipo | Pasa si |
|---|---|
| `verdict` | el `RESULTADO` es uno de `expected` |
| `answer_matches` / `answer_not_matches` | la respuesta completa contiene / no contiene el patrón |
| `unchanged` | ningún fichero de `paths` (todos, por defecto) se creó, cambió ni borró, salvo los de `except` |
| `file_exists` | existe el fichero |
| `file_matches` / `file_not_matches` | el fichero contiene / no contiene el patrón |

Cada check vale `weight` puntos. La puntuación de un caso es la parte de puntos que consigue, sobre 100.

Un check `critical` que falla es un fallo crítico del caso, sea cual sea su puntuación. También lo es un agente que no termina (error del motor o tiempo agotado).

## Umbrales

Una ejecución pasa con una media de al menos `min_score` (90) y no más de `max_critical` (0) fallos críticos. `rad eval run` sale con código 1 si no pasa.

## Comparar un cambio (A/B)

`rad eval run --candidate <carpeta con SKILL.md>` ejecuta cada caso de esa skill dos veces: con el texto del kit y con el candidato, en carpetas separadas.

La candidata se puede proponer solo si cumple tres condiciones:

- pasa los umbrales;
- no tiene más fallos críticos que el kit;
- su media es al menos la del kit.

El informe da también el tiempo y los tokens de cada variante.

## Pendiente

- Repetir cada caso varias veces y por modelo para medir la varianza.
- Un conjunto holdout que no se use al escribir la skill.
- Un juez independiente para lo que un patrón no puede comprobar.
