# ADR-0001 · Arquitectura cliente–daemon con event sourcing

**Estado:** Propuesta · 2026-12-08

## Contexto
GUI, TUI y CLI deben mostrar el mismo estado. Los agentes no pueden morir al cerrar la ventana. El visor de agentes necesita tres representaciones del mismo trabajo.

## Decisión
Un daemon local `radomed` es la única fuente de verdad. Expone JSON-RPC 2.0 (WebSocket loopback con token o named pipe). Todo cambio se registra como evento append-only en SQLite; las vistas son proyecciones.

## Consecuencias
+ Clientes finos e intercambiables; replay y auditoría gratis; tests deterministas reproduciendo eventos.
− Un proceso más que gestionar (arranque bajo demanda desde `rad`, supervisión por la GUI).

## Alternativas
Lógica en la GUI (descartado: acopla agentes a la ventana). Base de datos compartida sin daemon (descartado: concurrencia y políticas sin un punto de control).
