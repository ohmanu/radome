# RADOME · Diseño e identidad de marca

![Logo RADOME](logo.svg)

Tablero visual: [brand-board.html](brand-board.html) · Animación de arranque: [`splash/radome_splash.py`](../../splash/radome_splash.py)

## 1. Concepto

Un **radome** es la cúpula que protege una antena de radar: deja pasar la señal y protege lo que hay dentro. Es exactamente lo que hace el producto con los agentes: **los ve a todos, los protege y los mantiene en su perímetro**.

El **águila** es el operador: visión aguda, vuelo controlado, decisión. En la animación de arranque despega (los agentes se ponen en marcha) y termina **planeando**: control sin esfuerzo, el estado ideal de una sesión bien orquestada.

| Atributo | Sí | No |
|---|---|---|
| Tono | Preciso, sereno, técnico | Gamberro, chistoso, recargado |
| Estética | Cyberpunk ochentero modernizado: **fósforo verde de monitor CRT** sobre negro profundo, ámbar como único acento, rejilla y scanlines sutiles | Rosas y morados saturados, glitch excesivo, ilegibilidad |
| Movimiento | Con propósito, físico, breve | Decorativo, en bucle infinito, que distrae |

**Lema**: *Command the swarm.* · En español: *Orquesta el enjambre.*

## 2. Logotipo

- **Símbolo**: pigargo (águila calva) planeando en tres cuartos y escorado: ala cercana larga con primarias abiertas, ala lejana escorzada, cabeza y cola blancas con rayado de grabado, pico ámbar. Dentro de la cúpula del radar con barrido de fósforo. Se genera desde la misma geometría que la animación (`splash/make_logo.py`).
- **Logotipo**: `RADOME` en mayúsculas, tracking amplio (+0,3 em), subrayado en fósforo.
- **Versiones**: completa (símbolo + logotipo), símbolo solo (favicon, icono de app), logotipo solo (barras de título), ASCII (terminal).
- **Área de respeto**: la altura de la "R" alrededor de todo el conjunto. Tamaño mínimo del símbolo: 16 px (versión simplificada sin cúpula discontinua).
- **Fondo**: siempre sobre *Void* o *Night*. En fondo claro se usa la versión monocroma *Void*.

## 3. Color

Paleta **monocroma de fósforo** (verde P1 de monitor CRT) con **ámbar** como único acento cálido. Nada de rosas ni morados.

| Token | Hex | Uso |
|---|---|---|
| `void` | `#050A07` | Fondo principal |
| `night` | `#0A120D` | Superficies (sesiones, paneles) |
| `panel` | `#0F1A14` | Tarjetas, pestañas activas |
| `grid` | `#1C3326` | Bordes, rejilla, separadores |
| `text` | `#D6FFE2` | Texto principal; "blanco caliente" del fósforo |
| `muted` | `#7FA392` | Texto secundario |
| `phosphor` | `#33FF66` | Primario: foco, selección, enlaces, PASS, contexto OK |
| `mint` | `#00FFA3` | Acento: acción principal, elemento activo |
| `deep` | `#0E6A33` | Sombras, pistas, elementos en reposo |
| `amber` | `#FFB000` | Aviso, aprobación pendiente, contexto alto |
| `alert` | `#FF5A4F` | FAIL, error |
| `info` | `#2DE2E6` | Información (uso escaso) |

**Rampa de fósforo** (en vez de degradado multicolor): `deep → phosphor → text`, como la intensidad de un CRT. Se usa en el símbolo, barras de contexto y el splash.

**Estado → color**: PASS `phosphor`, FAIL `alert`, BLOCKED `amber`, en curso `mint`, en espera `muted`. Nunca solo color: cada estado lleva icono o texto.

**HUD de contexto**: `phosphor` < 60 %, `amber` 60–85 %, `alert` > 85 %.

**Motores** (insignias genéricas, sin logotipos de terceros): Claude `#F0A35E` (arena), ChatGPT `#2DE2E6` (turquesa), Copilot `#C9D4FF` (blanco azulado).

## 4. Tipografía

| Rol | Fuente | Licencia | Uso |
|---|---|---|---|
| Display | **Chakra Petch** 600/700 | OFL | Logotipo, títulos, HUD numérico |
| UI | **Inter** 400/500/600 | OFL | Interfaz, documentación |
| Mono | **JetBrains Mono** 400/700 | OFL | Terminal, código, IDs, comandos `rad` |

Escala (rem): 0.75 · 0.875 · 1 · 1.25 · 1.5 · 2 · 3. Interlineado 1.5 en texto, 1.2 en títulos.

## 5. Elementos gráficos

- **Rejilla en perspectiva** (horizonte synthwave) solo en splash y estados vacíos.
- **Scanlines** al 3–4 % de opacidad, desactivables.
- **Glow**: `0 0 12px` del color del elemento al 40 %, solo en elementos activos.
- **Esquinas achaflanadas** (8 px a 45°) en tarjetas y pestañas activas como seña de identidad; radio 6 px en el resto.
- **Iconos**: trazo 1,5 px, rejilla 24 px, terminaciones rectas (Lucide como base).

## 6. Componentes clave

| Componente | Especificación |
|---|---|
| Rail de sesiones | 56 px colapsado / 240 px expandido; sesión activa con borde izquierdo `phosphor` 2 px y glow; badge `amber` si requiere atención. |
| Pestañas de vista | Altura 36 px; activa en `panel` con chaflán y subrayado en fósforo. |
| HUD | Arriba a la derecha: `CTX 42% ▰▰▰▰▱▱▱▱▱▱` · `◉ 3 agentes` · `claude·opus | codex | copilot`. Barra en `phosphor` < 60 %, `amber` 60–85 %, `alert` > 85 %. |
| Tarjeta de agente | Avatar (skin), nombre, rol, insignia de motor, barra de contexto, acción actual en mono. |
| Paso de validación MR | Lista vertical con conector, icono de estado, explicación y acción sugerida. |

## 7. Movimiento

| Token | Valor | Uso |
|---|---|---|
| `fast` | 120 ms `cubic-bezier(.2,.8,.2,1)` | Hover, foco |
| `base` | 200 ms `cubic-bezier(.2,.8,.2,1)` | Cambio de pestaña, paneles |
| `slow` | 320 ms `cubic-bezier(.16,1,.3,1)` | Entradas de vista, modales |

Principios (alineados con las skills de Emil Kowalski del kit): animar `transform` y `opacity`; nunca animar layout; respuesta inmediata en interacciones de teclado; `prefers-reduced-motion` desactiva todo salvo cambios de estado.

## 8. Splash ASCII

Programa: [`splash/radome_splash.py`](../../splash/radome_splash.py) (Python 3.9+, solo librería estándar). Dura unos 8 s y cualquier tecla la salta.

| Fase | Tiempo | Qué ocurre |
|---|---|---|
| 1. Encendido CRT | 0–0,35 s | Un punto, una línea horizontal y el ráster que se abre, como un monitor de fósforo. |
| 2. Boot | 0,35–1,3 s | Log de arranque tecleado (`RADAR ARRAY … ONLINE`, `AGENT MESH … LINKED`) con estados en ámbar. |
| 3. Scan-in | 1,3–1,75 s | La escena se dibuja de arriba abajo tras una línea de barrido: cúpula, radar, estrellas, rejilla. |
| 4. Despegue | 1,75–4,45 s | El águila se eleva desde el horizonte (estallido de polvo), entra por la derecha y sube aleteando con fuerza; estelas de *afterglow* de fósforo en las alas, rachas de viento cayendo y nubes que bajan (sensación de ascenso). |
| 5. Estabilización | 4,45–5,75 s | El aleteo se amortigua, el águila alabea y se asienta; las primarias vibran con el viento. |
| 6. Planeo | 5,75–6,55 s | Planeo con leve oscilación; el aire fluye en horizontal. |
| 7. Marca | 6,35–8,25 s | `RADOME` se descifra letra a letra (glifos aleatorios que se fijan), subrayado y lema tecleado con cursor; queda estático. |

Siempre en segundo plano: barrido de radar con decaimiento de fósforo y *blips* que se iluminan al paso del haz, rejilla en perspectiva que se desplaza y estrellas que titilan.

Técnica: el águila es geometría calcada de la referencia (pigargo en planeo, tres cuartos), deformada por aleteo con flexión (la punta va con retraso), *fold* en el recobro, vibración de primarias y alabeo; se rasteriza a caracteres con submuestreo 2×4, glifos de borde según orientación, plumas con barrado en las alas y rayado en cabeza y cola. ~11 ms por fotograma a 120×42.

```powershell
python splash/radome_splash.py
```

Opciones: `--fast`, `--static` (solo fotograma final), `--no-color`, `--ascii`, `--fps 60`, `--size 120x40`.
