# ADR-0003 · Motores de IA mediante sus CLIs oficiales

**Estado:** Propuesta (pendiente del spike de F0) · 2026-12-08

## Contexto
El usuario quiere usar sus suscripciones (Claude, ChatGPT, GitHub Copilot), no APIs de pago por token.

## Decisión
RADOME conduce los CLIs oficiales instalados y autenticados por el usuario (Claude Code, Codex CLI, Copilot CLI) en modo programático, normalizando su salida a eventos `agent.*`. Se prefiere ACP donde esté disponible. RADOME no almacena credenciales ni extrae tokens.

## Consecuencias
+ Sin costes de API; se respetan los flujos de login oficiales.
− Dependencia de flags y formatos de cada CLI → capa de adaptadores con tests de contrato por versión. Revisar términos de uso de cada suscripción en F0.

## Alternativas
APIs directas (contradice el requisito; se puede añadir como proveedor opcional). Scraping de PTY (frágil; solo como último recurso).
