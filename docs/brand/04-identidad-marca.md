# RADOME · Diseño e identidad de marca

![Logotipo RADOME](../logos/radome-logo.png)

Propuesta interactiva (interfaz completa y marca): [radome-propuesta.html](../design/radome-propuesta.html) · Arranque en terminal: [`splash/radome_splash.py`](../../splash/radome_splash.py) · Logotipos fuente: [`docs/logos/`](../logos/)

## 1. Concepto

Un **radome** es la cúpula que protege una antena de radar: deja pasar la señal y protege lo que hay dentro. Es lo que hace el producto con los agentes: **los ve a todos, los protege y los mantiene en su perímetro**.

La identidad es **militar**: RADOME se presenta como un puesto de mando (C2) y cada sesión como una operación. La interfaz tiene aspecto de **pantalla de tinta electrónica**: tinta sobre papel crema, sin brillo, sin degradados, sin animaciones suaves. Lo que cambia se "imprime".

El **águila** es el mando: alas abiertas en alto, cabeza girada hacia su objetivo y las garras aferradas a la cinta con el nombre. Vigila y sostiene.

| Atributo | Sí | No |
|---|---|---|
| Tono | Preciso, sobrio, operativo | Gamberro, chistoso, épico de cartón piedra |
| Estética | Insignia de unidad y documentación militar impresa; e-ink: tinta, grafito y papel crema | Neón, cyberpunk, glow, camuflaje, armas |
| Movimiento | Refrescos de tinta: instantáneo, con propósito | Fundidos, rebotes, bucles decorativos |

**Lema**: *Command the swarm.* · En español: *Orquesta el enjambre.*

## 2. Logotipo

Dos originales de autor propio, grabados a color sobre fondo transparente: [`radome-logo.png`](../logos/radome-logo.png), con la palabra `RADOME`, y [`logo.png`](../logos/logo.png), el águila sola. De ellos salen todas las versiones:

| Archivo | Uso | Descripción |
|---|---|---|
| [`radome-logo.png`](../logos/radome-logo.png) | App, documentación, portada | Grabado vintage a color: pigargo en picado con las alas abiertas, cola blanca en abanico y garras adelantadas sobre la palabra `RADOME` en una palo seco técnica de rotulación militar (estilo DIN). |
| [`logo.png`](../logos/logo.png) | Esquina de la app, favicon, icono de Windows | El águila sin letras. `apps/desktop/public/radome-mark.png` es su recorte a 144 px de alto, en tinta como el resto de la interfaz; el icono (barra de tareas, acceso directo, `icon.ico`) es el águila en un cuadrado transparente. Muestra en todos los tamaños: [icono-escritorio.html](../design/icono-escritorio.html). |
| [`radome-logo-ink.png`](../logos/radome-logo-ink.png) | Splash (terminal y estático de la app) | Derivada del original: tinta pura con alfa según la oscuridad, así que la cabeza y la cola toman el color de la superficie. |
| `splash/radome_logo.bin`, `splash/radome_logo_term.png` | Terminal | Derivadas de la versión de tinta, sobre el papel del splash: mapa compacto de 480 px e imagen a la resolución completa del original (1248×1140) en los 16 tonos de un panel de tinta electrónica, con difusión de error. |

- **Generación**: `py splash/make_logos.py` recorta el original y genera la versión de tinta; `py splash/make_terminal_logo.py`, los logos de la terminal; `py splash/make_app_icons.py` y luego `pnpm --filter @radome/desktop tauri icon src-tauri/icons/icon-source.png`, la marca de la app y los iconos de Windows; `py splash/embed_proposal_logos.py` los incrusta en la propuesta.
- **Formato**: PNG de 1254×1148. Para la app conviene una versión vectorial (SVG) trazada a partir del original.
- **Tipografía del logotipo**: `RADOME` forma parte del dibujo (palo seco técnica de inspiración militar). La interfaz sigue en IBM Plex Mono.
- **Área de respeto**: la altura de la "R" alrededor de todo el conjunto. Tamaño mínimo: 96 px de ancho con la versión a color; por debajo, la versión de tinta, y por debajo de 32 px solo la palabra `RADOME`.
- **Fondo**: papel (`paper`, `paper-2`). Sobre fondo oscuro, la versión de tinta invertida.
- **Pendiente**: versión SVG de ambos logotipos.

## 3. Color · tintas

Grises como los niveles de una pantalla e-ink, más dos tintas de color con uso restringido.

| Token | Hex | Uso |
|---|---|---|
| `paper` | `#F4EFE3` | Fondo principal; blanco crema |
| `paper-2` | `#EBE5D6` | Superficie activa: sesión seleccionada, fila en foco |
| `ash` | `#D6CFBE` | Rellenos suaves, pistas de barras |
| `rule` | `#B9B2A1` | Filetes, separadores, bordes secundarios |
| `graphite` | `#7A776E` | Texto secundario, metadatos |
| `ink` | `#1B1B18` | Texto, trazos, bordes principales, PASS |
| `olive` | `#4E5531` | OK, elemento activo (escaso) |
| `navy` | `#1F2E4A` | Información propia: enlaces, foco, selección, operador humano (el azul de fuerzas propias en simbología OTAN APP-6) |
| `signal` | `#A3271C` | FAIL, error, alerta crítica (solo eso) |

**Grises intermedios**: cuando la pantalla o la terminal no tenga el tono, se usa **tramado** (dither 50 %) o **rayado** a 45°, como en e-ink.

**Estado → forma** (nunca solo color):

| Estado | Marca |
|---|---|
| PASS | cuadrado relleno en `ink` |
| FAIL | cuadrado con aspa en `signal` |
| BLOCKED | cuadrado rayado a 45° y `▲` |
| En curso | cuadrado medio relleno `◐` |
| En espera | cuadrado discontinuo `○` |
| Activo | relleno `olive` |

**HUD de contexto**: barra con borde de tinta; relleno sólido < 60 %, rayado 60–85 %, `signal` > 85 %.

**Motores** (sin logotipos de terceros, sin color): la insignia de motor se distingue por relleno. Claude: tinta sólida; ChatGPT/Codex: tramado; Copilot: contorno.

## 4. Tipografía

Una sola familia: **IBM Plex Mono** (OFL), en toda la app, la documentación y la terminal recomendada.

| Rol | Peso | Uso |
|---|---|---|
| Display | 700, mayúsculas, tracking +0,28 em | Logotipo, títulos de vista |
| Etiquetas | 500–600, mayúsculas, tracking +0,08–0,18 em, 11–12 px | Cabeceras de sección, pestañas, HUD, barra de estado |
| UI | 400 / 600 | Texto de interfaz y documentación |
| Terminal | 400 / 700 | Shell, código, IDs, comandos `rad` |

Escala (px): 11 · 12 · 13 · 14 · 20 · 40 · 68. Interlineado 1,55 en texto, 1,7 en terminal.

## 5. Elementos gráficos

- **Filetes**: 1 px `ink` para contornos principales; 1 px `rule` para separadores; discontinuo para lo pendiente.
- **Esquinas rectas**. Sin radio, sin sombras. Marcas de registro (escuadras en esquinas opuestas) para encuadrar la vista principal.
- **Bloques invertidos** (papel sobre tinta) para lo seleccionado: pestaña activa, etiqueta `RADOME C2`, aviso pendiente.
- **Vocabulario militar con mesura**: grupo fecha-hora (`082215Z DEC 26`), indicativos de agente (`ALPHA-1`, `BRAVO-2`), banda de clasificación (`UNCLASSIFIED // FOR DEVELOPMENT USE`). Nunca armas, camuflaje ni jerga que oscurezca el significado.
- **Iconos**: trazo 1,5 px, rejilla 24 px, terminaciones rectas, sin relleno salvo estados (Lucide como base).
- **Avatares de agente**: sprites 16×16 en tres tintas; el rol se distingue por el uniforme (tinta, grafito, tramado) y el motor por la insignia del pecho.

## 6. Componentes clave

| Componente | Especificación |
|---|---|
| Rail de sesiones | 56 px colapsado / 220 px expandido; cabecera con el logotipo de tinta y `RADOME`; sesión activa en `paper-2` con borde izquierdo de tinta de 4 px; contador con borde, invertido si requiere atención. |
| Pestañas de vista | 36 px, mayúsculas; activa invertida (papel sobre tinta). |
| HUD | Arriba a la derecha: `CTX 42% [▮▮▮▮▯▯▯▯▯▯]` · `AGT 3` · insignias de motor. |
| Barra de estado | Abajo: grupo fecha-hora, `MESH 3/3`, fase del kit, modo de refresco. |
| Tarjeta de agente | Sprite, indicativo y rol, motor, acción actual, barra de contexto. |
| Paso de validación MR | Lista vertical; marca de estado (§3), explicación en una línea y acción sugerida. |

## 7. Movimiento · refresco de tinta

La app se comporta como una pantalla e-ink: **no hay interpolaciones**.

| Token | Valor | Uso |
|---|---|---|
| `instant` | 0 ms | Hover, foco, selección |
| `partial` | 60–80 ms invertido → asentado | Contenido nuevo (línea de log, tarjeta, paso que cambia) |
| `full` | 4 destellos tinta/papel, ≤ 400 ms | Arranque y cambio de sesión |

Principios: nada se desliza ni se funde; lo nuevo se "imprime" en su sitio. Respuesta inmediata al teclado. `prefers-reduced-motion` elimina los destellos y deja los cambios instantáneos.

## 8. Splash en terminal

Programa: [`splash/radome_splash.py`](../../splash/radome_splash.py) (Python 3.9+, solo librería estándar). Dura unos 3 s y cualquier tecla la salta.

El logotipo, en su versión de tinta ([`radome-logo-ink.png`](../logos/radome-logo-ink.png)), se compone sobre papel y se convierte una vez (`py splash/make_terminal_logo.py`) a `splash/radome_logo.bin` (480×438, 139 KB) y a `splash/radome_logo_term.png` (1248×1140, 16 tonos de tinta a papel, 459 KB). Siempre tinta sobre papel, nunca color. Al arrancar se reescala al tamaño de la terminal con promedio de área y realce de bordes, teniendo en cuenta la proporción de las celdas, y se imprime con la mayor resolución disponible:

- **Imagen** (`--inline-image`, en las terminales de RADOME): las bandas se imprimen en medios bloques y, al asentarse, el logotipo pasa a ser la imagen, a la resolución de la pantalla (la máxima posible) (protocolo de imágenes de iTerm2, OSC 1337, con el addon de imágenes de xterm.js). La ventana mide sus celdas y se lo pasa con `--cell-ratio`, para que la imagen no se deforme. Pasa por ConPTY: el splash espera a que cada paso esté en pantalla y muestra el cursor un instante para que ConPTY lo coloque.
- **Medios bloques** (por defecto con color): `▀` con dos tonos de tinta truecolor por celda. A partir de unas 60 filas se distinguen las plumas y el ojo.
- `rad splash` en una terminal de RADOME también muestra la imagen: el daemon marca sus terminales (`RADOME=1`) y les pasa la proporción de celda que mide la ventana (`RADOME_CELL_RATIO`).
- Si la terminal cambia de tamaño mientras se reproduce (la ventana termina de colocarse), el panel se rehace con el tamaño nuevo.
- **Braille** (`--braille`, y siempre sin color): 2×4 puntos por celda con tramado ordenado; el trazo más fino.
- **ASCII** (`--ascii`): rampa de densidad de diez niveles.
- Sin color (`--no-color` o `NO_COLOR`): braille en los colores propios de la terminal; los destellos y la etiqueta usan vídeo inverso.

| Fase | Tiempo | Qué ocurre |
|---|---|---|
| 1. Refresco completo | 0–0,42 s | Destellos tinta / papel / tinta / papel. |
| 2. Cabecera | 0,42–0,55 s | Banda `RADOME C2`, clasificación y grupo fecha-hora; filetes y pie. |
| 3. Logotipo | 0,55–~1,5 s | Se imprime en bandas de dos filas de arriba abajo; cada banda aparece invertida 70 ms y se asienta. |
| 5. Lema y comprobaciones | ~2–3,2 s | `COMMAND THE SWARM` y `COMMS ■ OK · AGENT MESH ■ OK · MEMORY ■ OK · KIT ■ OK`. |
| 6. Limpieza | ~3,3 s | Un destello invertido final, como el refresco que limpia el *ghosting*; queda estático. |

```powershell
py splash/radome_splash.py
```

Opciones: `--fast`, `--static` (solo fotograma final), `--braille`, `--no-color`, `--ascii`, `--size 160x56`.
