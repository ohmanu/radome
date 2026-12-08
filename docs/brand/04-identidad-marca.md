# RADOME · Diseño e identidad de marca

![Logo RADOME](logo.svg)

Tablero visual: [brand-board.html](brand-board.html) · Animación de arranque: [`splash/radome_splash.py`](../../splash/radome_splash.py)

## 1. Concepto

Un **radome** es la cúpula que protege una antena de radar: deja pasar la señal y protege lo que hay dentro. Es exactamente lo que hace el producto con los agentes: **los ve a todos, los protege y los mantiene en su perímetro**.

El **águila** es el operador: visión aguda, vuelo controlado, decisión. En la animación de arranque despega (los agentes se ponen en marcha) y termina **planeando**: control sin esfuerzo, el estado ideal de una sesión bien orquestada.

| Atributo | Sí | No |
|---|---|---|
| Tono | Preciso, sereno, técnico | Gamberro, chistoso, recargado |
| Estética | Cyberpunk ochentero modernizado: neón sobre negro profundo, rejilla, scanlines sutiles | Glitch excesivo, saturación en todo, ilegibilidad |
| Movimiento | Con propósito, físico, breve | Decorativo, en bucle infinito, que distrae |

**Lema**: *Command the swarm.* · En español: *Orquesta el enjambre.*

## 2. Logotipo

- **Símbolo**: águila geométrica frontal con alas desplegadas, dentro de la cúpula del radar con un barrido magenta.
- **Logotipo**: `RADOME` en mayúsculas, tracking amplio (+0,3 em), subrayado con el degradado del ala.
- **Versiones**: completa (símbolo + logotipo), símbolo solo (favicon, icono de app), logotipo solo (barras de título), ASCII (terminal).
- **Área de respeto**: la altura de la "R" alrededor de todo el conjunto. Tamaño mínimo del símbolo: 16 px (versión simplificada sin cúpula discontinua).
- **Fondo**: siempre sobre *Void* o *Night*. En fondo claro se usa la versión monocroma *Void*.

## 3. Color

| Token | Hex | Uso |
|---|---|---|
| `void` | `#07080F` | Fondo principal |
| `night` | `#0E1124` | Superficies (sesiones, paneles) |
| `panel` | `#151A33` | Tarjetas, pestañas activas |
| `grid` | `#2A2F5A` | Bordes, rejilla, separadores |
| `text` | `#E6E9FF` | Texto principal |
| `muted` | `#8A90B8` | Texto secundario |
| `cyan` | `#00E5FF` | Primario: foco, selección, enlaces, contexto OK |
| `magenta` | `#FF2E97` | Acento: acción principal, alertas de contexto alto |
| `violet` | `#8B5CFF` | Secundario: agentes, memoria |
| `amber` | `#FFB020` | Aviso, aprobación pendiente |
| `laser` | `#39FF88` | PASS, éxito |
| `alert` | `#FF4D5E` | FAIL, error |

**Degradado de marca**: `cyan → violet → magenta` (horizontal). Solo en el símbolo, barras de progreso de contexto y el splash; nunca en texto largo.

**Estado → color** (consistente en todos los modos): PASS `laser`, FAIL `alert`, BLOCKED `amber`, en curso `cyan`, en espera `muted`. Nunca solo color: cada estado lleva icono o texto.

**Motores** (insignias genéricas, sin logotipos de terceros): Claude `#E8875B` (arena), ChatGPT `#19C3A0` (verde azulado), Copilot `#A371F7` (violeta claro).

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
| Rail de sesiones | 56 px colapsado / 240 px expandido; sesión activa con borde izquierdo `cyan` 2 px y glow; badge `amber` si requiere atención. |
| Pestañas de vista | Altura 36 px; activa en `panel` con chaflán y subrayado degradado. |
| HUD | Arriba a la derecha: `CTX 42% ▰▰▰▰▱▱▱▱▱▱` · `◉ 3 agentes` · `claude·opus | codex | copilot`. Barra en `cyan` < 60 %, `amber` 60–85 %, `magenta` > 85 %. |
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

Programa: [`splash/radome_splash.py`](../../splash/radome_splash.py) (Python 3.9+, solo librería estándar).

| Fase | Duración | Qué ocurre |
|---|---|---|
| 1. Horizonte | 0,6 s | Rejilla synthwave y estrellas aparecen. |
| 2. Despegue | 2,2 s | El águila asciende desde el horizonte con aleteo fuerte, acercándose a cámara. |
| 3. Transición | 1,0 s | El aleteo se amortigua; las alas se extienden. |
| 4. Planeo | 0,8 s | Alas desplegadas, ligera oscilación que se estabiliza. |
| 5. Marca | 0,8 s | `RADOME` se revela con un barrido de escaneo bajo el águila; queda estático. |

Detalles técnicos: el águila no son fotogramas dibujados a mano sino geometría (polígonos de alas, cuerpo, cola y cabeza) que se deforma con el ángulo de aleteo y se rasteriza a caracteres con submuestreo; los bordes usan glifos según su orientación (`/ \ | _ -`) y el interior textura de plumas. Color truecolor con el degradado de marca; respeta `NO_COLOR`, se adapta al tamaño de la terminal y cualquier tecla la salta.

```powershell
python splash/radome_splash.py
```

Opciones: `--fast`, `--no-color`, `--static` (solo fotograma final), `--fps 30`.
