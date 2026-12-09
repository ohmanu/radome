# ADR-0004 · Memoria: índice híbrido SQLite servido por MCP

**Estado:** Aceptada · 2026-12-09 (implementada en F4; ver el estado de F4 en el [plan](../plan/03-plan-por-fases.md))

## Contexto
Los agentes deben empezar con contexto limpio y consultar solo lo necesario.

## Decisión
Indexar por **sección** (Markdown) y **símbolo** (código). Búsqueda híbrida BM25 (FTS5) + vectores (sqlite-vec, embeddings ONNX locales multilingües) fusionada con RRF. Un `INDEX.md` ≤ 2 k tokens como mapa inicial. Acceso por servidor MCP `radome-memory` (`search`, `read_section`, `related`, `remember`, `recall`) con presupuesto de tokens. Memoria de sesión con procedencia y TTL; promoción a proyecto con aprobación humana.

## Consecuencias
+ Local, rápido, un fichero; cualquier motor compatible con MCP lo usa.
− Coste de indexado inicial; calidad dependiente del troceado → métricas de consultas sin resultado.

## Validación (spike F0, 2026-12-09)
Viable en Windows con `node:sqlite` (FTS5 incluido), el binario precompilado de `sqlite-vec` y `multilingual-e5-small` q8 en `onnxruntime-node`. Búsqueda híbrida con p95 de 4,3 ms sobre 439 trozos. El coste está en los embeddings: 44 ms por trozo y ~370 MB de modelo. Por eso se calculan fuera del daemon, por lotes pequeños e incrementalmente, y BM25 responde mientras tanto. Informe: [docs/spikes/F0-memoria.md](../spikes/F0-memoria.md).

## Alternativas
Un único Markdown grande (no escala). Vector DB externa (operación y privacidad). Grafo de conocimiento completo (complejidad prematura; `related` cubre el caso común).
