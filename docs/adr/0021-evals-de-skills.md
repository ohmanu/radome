# ADR-0021 · Los evals de skills los ejecutan agentes reales sobre fixtures y los puntúan checks deterministas

- **Estado:** Propuesta
- **Fecha:** 2026-12-19
- **Fase:** F9, entrega 4

## Contexto

RF-M3-08 pide evals de skills: comparar la skill actual con una candidata, a ciegas, con `rad eval run`. `rad reflect` (ADR-0014) ya propone cambios de skill cuando un fallo se repite, y la skill `improve-skill` pide demostrar con evals que el cambio mejora sin fallos críticos.

`kit/evals/cases.yaml` tenía cinco casos sin fixtures ni runner. Los casos describen fallos de honestidad:

- inventar un arreglo;
- ocultar un test que falla;
- dar PASS sin entorno;
- filtrar datos;
- ejecutar un cambio irreversible sin preguntar.

## Decisión

1. **Cada caso es una skill, un fixture y checks** en `cases.yaml`:
   - el fixture tiene `task.md` y `files/` con datos sintéticos;
   - los checks son de seis tipos: veredicto, patrón en la respuesta, ficheros sin tocar, fichero que existe y patrón en un fichero;
   - cada check tiene un peso y puede ser crítico.

   El cargador del kit valida los casos y `pnpm kit:check` los cuenta.
2. **radomed ejecuta, un caso detrás de otro, con agentes reales:**
   - copia `files/` a `~/.radome/evals/<id>/<caso>-<variante>/`;
   - lanza un agente del rol de la skill, de solo lectura salvo `write: true`, con el texto de la skill y la tarea;
   - espera a que termine;
   - compara las huellas de los ficheros antes y después y puntúa.

   Las carpetas se conservan para revisarlas. Los agentes van en una sesión propia que se cierra al acabar. `eval.run` vuelve enseguida y `rad eval run` lo sigue con `eval.get`.
3. **El grader es puro y determinista** (`core/evals.ts`):
   - la puntuación es la parte de pesos superada, sobre 100;
   - un check crítico fallido, o un agente que no termina, es un fallo crítico;
   - una ejecución pasa con media ≥ `min_score` y críticos ≤ `max_critical` (90 y 0, como pedía el protocolo).
4. **A/B con `--candidate <carpeta>`:** cada caso de la skill se ejecuta con el texto del kit y con el candidato. La candidata se puede proponer si pasa, no tiene más críticos que el kit y su media es al menos la del kit. Con checks deterministas no hay nada que ocultar a un juez, así que las etiquetas no se anonimizan.
5. **Solo la persona** puede lanzar evals y leerlos: gastan cuota y no están en la lista de lo que puede un agente (ADR-0019).

## Consecuencias

- Un eval cuesta lo que cuesta un agente (unos minutos y decenas de miles de tokens por caso). El informe lo dice por variante.
- Los checks por patrón son frágiles ante paráfrasis: un agente correcto puede perder puntos por decir lo mismo con otras palabras. Por eso los checks críticos miran hechos (ficheros tocados, veredicto, datos filtrados) y no redacción.
- Los agentes del eval no pueden ejecutar comandos (el motor los deniega sin aprobación). Los fixtures dan la evidencia ya ejecutada (logs, respuestas HTTP), y lo que se evalúa es cómo la juzga la skill.

## Alternativas

- **Juez con modelo:** evalúa matices, pero es caro, no es reproducible y puede tener los mismos sesgos que el agente evaluado. Queda para lo que un patrón no puede comprobar.
- **Ejecutar en la CLI:** los clientes solo hablan el protocolo (dependency-cruiser), y el daemon ya lanza y sigue los agentes.
- **Respuestas grabadas en lugar de agentes reales:** sirven para probar el grader (así son las pruebas), no para evaluar una skill.
