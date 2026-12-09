# ADR-0002 · TypeScript + Node + Tauri 2 + React

**Estado:** Propuesta · 2026-12-08

## Contexto
Se necesita terminal real, UI rica (grafos, pixel-art, Markdown), CLI y TUI, solo en Windows 11 (RNF-08; macOS y Linux fuera de alcance desde 2026-12-09).

## Decisión
TypeScript estricto en todo el producto. Daemon y CLI en Node 24 LTS; escritorio con Tauri 2 + React 19 + Vite; terminal xterm.js + node-pty; TUI con Ink. Python solo para la animación de arranque.

## Consecuencias
+ Un lenguaje, tipos compartidos vía `packages/protocol`; SDKs de MCP y de agentes disponibles en TS.
+ Solo Windows: un único objetivo de empaquetado (NSIS/MSI) y de pruebas; node-pty usa ConPTY con binario precompilado.
− Dos runtimes en escritorio (webview + sidecar Node); se mitiga con binario único (SEA).

## Alternativas
Electron (más pesado). Rust de extremo a extremo (iteración de UI más lenta). Python + Textual (no cubre la vista gráfica ni la oficina).
