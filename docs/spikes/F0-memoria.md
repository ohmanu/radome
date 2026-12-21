# Spike F0 · Memoria híbrida

| Campo | Valor |
|---|---|
| Fecha | 2026-12-09 |
| Plan | [F0 · Fundaciones](../plan/03-plan-por-fases.md#f0--fundaciones-y-spikes-2-sem) |
| Decisión afectada | [ADR-0004](../adr/0004-memoria-hibrida-mcp.md) |
| Código | [`spikes/memory/src/bench.ts`](../../spikes/memory/src/bench.ts) (desechable; el código real irá a `packages/knowledge` en F4) |
| Resultado | **Viable.** Se mantiene FTS5 + sqlite-vec + `multilingual-e5-small` (ONNX, q8) con fusión RRF. |

## Pregunta

¿Funcionan en Windows, desde Node y sin servicios externos, la búsqueda BM25 (FTS5), la vectorial (sqlite-vec) y los embeddings ONNX locales? ¿Cumplen el objetivo de F4: p95 de búsqueda < 150 ms?

## Montaje

- **SQLite**: `node:sqlite` de Node 26 (SQLite 3.54.0). Trae FTS5 compilado y permite cargar extensiones (`allowExtension: true`).
- **sqlite-vec** 0.1.9: el paquete npm trae el binario `sqlite-vec-windows-x64`, sin compilar. Tabla `vec0` con distancia coseno.
- **Embeddings**: `@huggingface/transformers` 4.3 con `onnxruntime-node` sobre CPU. Modelo `Xenova/multilingual-e5-small` cuantizado q8: 384 dimensiones, 130 MB en disco, descargado una vez a `spikes/memory/.models/` (ignorado por git).
- **Corpus**: el propio repositorio. 126 ficheros (Markdown, TS, Python y YAML) en 439 trozos, unos 384 KB (~98 k tokens):
  - Markdown: un trozo por sección de encabezado.
  - Código: ventanas de 60 líneas.
- **Búsqueda**:
  - FTS5 con `unicode61 remove_diacritics 2`; el título pesa 5 veces más que el cuerpo en BM25.
  - k-NN con `vec0` (k = 20).
  - Fusión RRF (k = 60).

Equipo: el portátil de desarrollo con Windows 11, solo CPU.

## Resultados

| Medida | Valor |
|---|---|
| Carga del modelo (en caché) | 0,7 s (31 s la primera vez, con la descarga) |
| Indexado FTS5 de 439 trozos | 8 ms |
| Embeddings + inserción en `vec0` | 19,4 s (44 ms por trozo, lotes de 16, hasta 512 tokens) |
| Búsqueda FTS5 | p50 0,3 ms · p95 0,7 ms |
| Embedding de la consulta | p50 2,7 ms · p95 3,1 ms |
| k-NN `vec0` (fuerza bruta) | p50 0,6 ms · p95 0,7 ms |
| **Búsqueda híbrida completa** | **p50 3,7 ms · p95 4,3 ms** (objetivo < 150 ms) |
| Memoria: modelo cargado | ~370 MB sobre la base del proceso |
| Memoria: pico al indexar | 1,4 GB (lotes de 16 × 512 tokens) |

**Calidad**: 12 consultas en español con la ruta esperada, contando acierto si aparece en el top 5. Resultados: FTS5 8/12, vectores 7/12, híbrido 8/12.

Varios «fallos» devuelven un documento correcto de otra carpeta. Por ejemplo, «cómo se autentica un cliente contra el daemon» lleva a ADR-0001 en vez de al código del daemon. Sirve como prueba de humo, no como evaluación: el conjunto de consultas es pequeño.

## Hallazgos

1. **La latencia no es el problema**: la búsqueda híbrida va unas 35 veces por debajo del objetivo. A esta escala basta con k-NN por fuerza bruta en `vec0`; no hace falta un índice aproximado.
2. **El coste está en indexar**: unos 45 ms por trozo en CPU. Un repositorio de 10 000 trozos tardaría unos 7 min la primera vez. Por eso hay que:
   - indexar en segundo plano e incrementalmente, por hash de sección;
   - servir BM25 desde el primer momento, porque FTS5 indexa en milisegundos.
3. **Memoria**: el modelo ocupa ~370 MB y el pico al indexar llega a 1,4 GB con lotes grandes. En F4, los embeddings deben ir en un proceso o *worker* aparte, con lotes de 4 a 8 y trozos más cortos, y descargarse tras un rato inactivo, para no inflar el daemon.
4. **pnpm**: `onnxruntime-node` necesita permiso de instalación en `allowBuilds`. En Windows su script no descarga nada, porque los binarios van en el paquete. `protobufjs` queda denegado.
5. **Con un `INDEX.md` y búsqueda bajo demanda**, el contexto inicial del agente puede quedar muy por debajo del presupuesto de 6 k tokens: el corpus entero son ~98 k tokens y una consulta devuelve unos pocos trozos.

## Decisión

Se confirma [ADR-0004](../adr/0004-memoria-hibrida-mcp.md) sin cambios de tecnología. Se añaden tres condiciones de implementación para F4:

- los embeddings, fuera del proceso del daemon (*worker* o proceso hijo), con lotes pequeños;
- BM25 disponible antes de que terminen los embeddings, con búsqueda degradada a FTS5;
- reindexado incremental por hash de sección.

## Pendiente (F4)

- ~~Troceado de código por símbolo (tree-sitter) en vez de ventanas de líneas.~~ Hecho en F4 (`@vscode/tree-sitter-wasm`: TypeScript, TSX, JavaScript, Python y Rust; Go, Java y C# después de la 1.0).
- Un conjunto de evaluación mayor, con consultas reales de agentes, para ajustar los pesos de BM25 y RRF.
- Medir en un repositorio grande (≥ 5 000 ficheros) y en un equipo modesto.
