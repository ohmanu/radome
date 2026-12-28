# @radome/desktop

## 1.1.5

El águila del icono de Windows queda un poco más alta: en la barra de tareas se veía baja.

## 1.1.4

Mientras los agentes trabajan, la ventana recibe solo los que cambian y no la lista entera cada vez.

RADOME lanza muchos menos comandos de git: hace una sola consulta ligera por carpeta para la lista de sesiones, y la pestaña GIT solo pregunta cuando se ve. Con la ventana minimizada no pregunta nada.

El grafo de agentes, la vista MEMORIA y el tablero ya no detienen un momento las terminales al refrescarse. Además, al arrancar por primera vez, radomed retira del registro los restos que dejó un fallo ya corregido; antes guarda una copia completa en `~/.radome` (`radome-antes-de-limpiar-….db`).

## 1.1.3

Si abres la paleta mientras una terminal está arrancando, la terminal ya no te quita el teclado.

En la app instalada, la terminal ya no se queda en blanco al arrancar: la política de seguridad de la ventana impedía mostrar el logo de la pantalla de inicio, y con él se paraba todo lo que venía detrás.

Si la ventana se recarga o se vuelve a abrir mientras se anima la pantalla de inicio, el águila sigue entera: antes quedaba solo el recuadro del ojo. Al terminar el brillo tampoco queda una raya fina en el ala.

## 1.1.2

Si RADOME se abre en otra pestaña, la terminal ya no aparece en blanco al ir a ella: arranca cuando se ve por primera vez, con su pantalla de inicio. Un comando elegido en la paleta ya no se pierde si la terminal aún no había arrancado.

## 1.1.1

Al recargar la ventana, o al cerrarla y volver a abrirla, la terminal que había mostrado la pantalla de inicio ya no aparece llena de letras y números: el historial de la terminal guarda el texto, pero no las imágenes.

## 1.1.0

RADOME 1.1: los arreglos que salieron de usar la 1.0 en su propio código, y evals que comparan modelos.

**Agentes.** El Analyst con Codex ya no repite su trabajo al terminar. TOKENS cuenta lo que no viene de la caché y enseña la caché aparte. Sin un manifiesto válido no se lanza ningún worker.

**De la tarea a la MR.** Los gates `tests` y `runtime` que fallan se repiten una vez: si pasan, se avisa de que son intermitentes sin gastar un reintento del worker. `rad analyze` ya no mezcla ficheros de otra tarea con el mismo número.

**Memoria.** Encuentra símbolos de Go, Java y C#, y también las secciones cortas de los documentos. La primera búsqueda espera hasta 2 s a que cargue el modelo. La pestaña MEMORIA ya no se recarga sin parar.

**Evals.** `rad eval run --models claude,codex/gpt-6-luna` ejecuta los mismos casos con varios motores y modelos. Hay seis casos nuevos, y cuatro son de reserva (holdout): deciden si una skill candidata es mejor sin enseñar su detalle.

**Espacio de trabajo.** Las sesiones de worktrees borrados se cierran solas, la paleta encuentra cada pestaña por su número y cambiar de idioma no repite la pantalla de inicio. `rad status` avisa si radomed es de otra versión.

Límites conocidos: solo Windows 11, el instalador aún no está firmado y `rad` habla solo español.

## 1.0.0

RADOME 1.0: la primera versión estable.

**Espacio de trabajo.** Sesiones con terminales reales de PowerShell que sobreviven a cerrar la ventana, pestañas de agentes, tareas, git, MR, documentación, memoria y configuración, paleta (`Ctrl+K`), atajos, tema e-ink con alto contraste y la interfaz en español e inglés.

**Agentes.** Claude Code, Codex y Copilot a través de sus CLIs oficiales, con un motor y un modelo por rol. `rad ask`, `rad agents` en vivo, como grafo o como oficina de 16 bits, avisos de Windows, `rad compact` y una credencial propia por agente.

**Memoria del proyecto.** Índice de documentos y símbolos con búsqueda léxica y semántica local, hechos recordados y un presupuesto por agente.

**De la tarea a la MR.** Tareas de GitHub, GitLab o locales, ramas con worktree, análisis con brief y manifiesto, verificación con evidencia atada al commit, MR en borrador, revisión independiente y `rad mr validate`.

**Orquestación.** Workflows `feature`, `bug`, `refactor` y `spike`, scheduler, niveles de autonomía, política con diez prohibiciones, skills fijadas a un commit, evals de skills y `rad reflect`.

**Para usarla a diario.** Instalador y actualizaciones firmadas, `rad doctor --export` sin datos sensibles y la [guía de usuario](https://github.com/ohmanu/radome/blob/main/docs/guia/README.md).

Límites conocidos: solo Windows 11, el instalador aún no está firmado y `rad` habla solo español.

## 0.1.0

Primera versión que se instala: un instalador para Windows con `radomed`, `rad` y su propio Node, y la app se actualiza sola desde las Releases de GitHub. Sin firma de código todavía.
