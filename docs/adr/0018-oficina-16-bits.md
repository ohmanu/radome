# ADR-0018 · La oficina 16 bits se pinta en Canvas 2D desde un paquete puro, sin PixiJS

- **Estado:** Propuesta
- **Fecha:** 2026-12-19
- **Fase:** F8

## Contexto

F8 pide el modo cute de los agentes (RF-M5-04), la memoria, la documentación y el plan representados como muebles (RF-M5-05, en la oficina) y la galería de skins (RF-M5-06):
- una oficina pixel-art 16 bits vista desde arriba;
- cada agente es una persona con su skin según rol y motor;
- el agente camina al mueble que consulta.

El análisis técnico (§2) proponía PixiJS 8 con spritesheets y palette swap. La escena real es pequeña: una sala de 24 × 19 casillas de 16 px, como mucho 16 personas de 16 × 16 px y unos pocos muebles, que cambian unas cinco veces por segundo. La marca pide que la app se comporte como e-ink, sin interpolaciones.

## Decisión

1. **Paquete `@radome/viz-office`, puro.** Solo depende de `protocol`; no hace IO ni conoce el daemon. Lo usan la app y la CLI, y la regla `viz-office-is-pure` de dependency-cruiser lo vigila. Contiene:
   - **Skins** (`skins.ts`):
     - Un cuerpo base de 16 × 16 en cinco fotogramas: de pie, dos de caminar, sentado y tecleando.
     - Los píxeles son claves de tinta, no colores, así que cada tema (y la terminal) pinta las mismas skins.
     - **El motor cambia el relleno de la chaqueta:** lisa (Claude), tramada (Codex) o en blanco (Copilot). Es la regla de la marca: los motores se distinguen por el relleno, nunca por el color ni por logotipos.
     - **El rol pone una insignia genérica**, lo que lleva en la cabeza o en la mano: cascos con micrófono, lupa, boina y escuadra, melena, gorro de punto, moño y cable, gorra y portapapeles, canas y gafas, pañuelo y llave.
     - Salen 27 aspectos distintos; un test lo comprueba.
   - **Actividad** (`activity.ts`): el estado del agente y su última herramienta deciden dónde está.
     - Las herramientas de `radome-memory` lo llevan al **archivador**.
     - Leer un `.md`, a la **estantería**.
     - Escribir el plan, el brief o el manifiesto de la tarea, o usar `TodoWrite`, a la **pizarra**.
     - Ejecutar tests, `check`, `lint` o `tsc` por la shell, o cualquier orden si es el Verifier, a la **sala de pruebas**.
     - Todo lo demás es trabajo en su mesa, tecleando.
     - Pensar, esperar, estar bloqueado, en pausa o compactando se muestra con una marca sobre la cabeza. Si terminó, su pantalla se apaga con un ✓; si falló, lleva una × en `signal`. Un agente detenido deja la mesa vacía.
   - **Plano y rutas** (`office.ts`):
     - Mesas en filas de cuatro (de dos a cuatro filas, según cuántos agentes haya). Junto a la pared de arriba, el archivador, la pizarra y la estantería; a la derecha, tras una pared de cristal con su puerta, la sala de pruebas.
     - Las rutas se buscan en anchura sobre la rejilla.
   - **Escena** (`scene.ts`):
     - Reparte las mesas y conserva cada una para quien llegó primero. Si hay más de 16 agentes, quedan dentro los que trabajan y los más recientes, y la vista dice cuántos quedan fuera.
     - Mueve a cada uno una casilla por paso. Quien llega a un mueble se queda allí ocho pasos, para que las consultas cortas se vean.
     - En la primera vista todos están ya en su sitio; los que llegan después entran por la puerta.
   - **Dibujo** (`render.ts`): pinta sobre cualquier lienzo 2D, por orden de profundidad.
   - **Galería** (`gallery.ts`): la galería en medios bloques con color real para la terminal, y la leyenda en texto.
2. **Canvas 2D en lugar de PixiJS.** Para unas decenas de rectángulos por fotograma basta. Así no se añaden unos 400 KB ni un contexto WebGL en WebView2. La CLI comparte el mismo origen de píxeles, y la lógica se prueba sin GPU.
3. **Píxeles nítidos.** El lienzo se dibuja al siguiente número entero de píxeles de dispositivo por píxel de oficina y se muestra al tamaño que cabe, con `image-rendering: pixelated`.
4. **Sin interpolación, como e-ink.** Los agentes saltan de casilla en casilla cada 180 ms y no hay transiciones suaves.
5. **La pestaña AGENTES** tiene ahora cuatro modos: TABLA, GRAFO, OFICINA y SKINS.
   - Al pulsar a una persona, o su línea de la lista, se selecciona y se abre su detalle.
   - Junto a la oficina, una lista dice en palabras dónde está y qué hace cada agente (`aria-live`), con la leyenda de muebles y marcas.
   - La animación se pausa con un botón, y la pausa se recuerda. Con `prefers-reduced-motion` no hay animación: los agentes aparecen directamente en su sitio.
   - Los colores salen de las variables del tema, así que el tema de alto contraste también vale.
6. **CLI:**
   - Con una ventana de RADOME abierta, `rad agents --graphic --cute` (`-g -c`) y `rad agents --skins` abren AGENTES en ese modo (`view.mode`).
   - Sin ventana, `--cute` imprime la oficina en una tabla (quién, rol y motor, dónde y qué).
   - Sin ventana, `--skins` imprime la galería en color, o solo la leyenda si la terminal no tiene color.
   - `--json` devuelve los datos en los dos casos.

## Consecuencias

- **No es un tilemap con atlas de sprites.** Los muebles y el suelo se dibujan con rectángulos. Para añadir arte a mano (un spritesheet) bastaría con cambiar `render.ts`; la escena no cambia.
- **Solo se ve la última herramienta** (`lastTool`). Cuando el agente vuelve a pensar, esa herramienta se borra; por eso existe la espera de ocho pasos junto al mueble. Una consulta que dura menos que el camino se ve como un viaje de ida y vuelta.
- **La oficina dibuja como mucho 16 agentes.** Con «todas las sesiones» y un historial largo, la mayoría salen como terminados y el resto se cuenta como «fuera de la oficina».
- **El test de Markdown con Shiki** tiene ahora 20 s de margen: con la app en marcha y toda la batería a la vez, cargar Shiki en frío superaba los 5 s por defecto.

## Alternativas

- **PixiJS 8**, como proponía el análisis técnico: GPU y spritesheets, a cambio de peso, un contexto WebGL más y una segunda forma de pintar para la terminal. No compensa para esta escena.
- **Phaser:** todavía más pesado; ya estaba descartado.
- **SVG o DOM:** una persona por elemento se lleva bien con React, pero los píxeles nítidos y el orden de profundidad cuestan más que en un lienzo.
