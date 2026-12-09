# RADOME · Diseño e identidad de marca

![Logotipo RADOME](../logos/radome-app-alpha.png)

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

Dos piezas, de autor propio:

| Archivo | Uso | Descripción |
|---|---|---|
| [`radome-app.png`](../logos/radome-app.png) → [`radome-app-alpha.png`](../logos/radome-app-alpha.png) | App, documentación, portada | Grabado vintage a color: pigargo en picado con las alas abiertas, cola blanca en abanico y garras adelantadas sobre la palabra `RADOME` en una slab serif pesada. |
| [`radome-terminal.png`](../logos/radome-terminal.png) → [`radome-ink-alpha.png`](../logos/radome-ink-alpha.png) | Terminal, iconos pequeños, rail | La misma composición en tinta negra plana sobre papel, alto contraste: es la que mejor aguanta la reducción a celdas de terminal. |

- **Sin fondo**: los originales traen papel blanco; `py splash/make_transparent_logos.py` genera las versiones `-alpha` que se usan en la app. La de color conserva sus blancos (cabeza, cola) y solo pierde el papel, también dentro de las letras; la de tinta queda como tinta pura con alfa, así que la cabeza toma el color de la superficie.
- **Formato**: hoy son PNG de 1254×1254. Para la app conviene una versión vectorial (SVG) trazada a partir de estos originales; la de terminal se convierte a un mapa de grises compacto con `py splash/make_terminal_logo.py`.
- **Tipografía del logotipo**: `RADOME` forma parte del dibujo (slab serif de inspiración militar). La interfaz sigue en IBM Plex Mono.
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

El logotipo de terminal ([`radome-terminal.png`](../logos/radome-terminal.png)) se convierte una vez a `splash/radome_logo.bin` (grises 640×552, 119 KB, `py splash/make_terminal_logo.py`). Al arrancar se reescala al tamaño de la terminal con promedio de área y realce de bordes, y se imprime con la mayor resolución disponible:

- **Medios bloques** (por defecto con color): `▀` con dos grises truecolor por celda, un píxel cuadrado por media celda. Conserva el tono; a partir de unas 60 filas se distinguen las plumas y el ojo.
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
