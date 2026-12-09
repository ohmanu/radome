# ADR-0003 · Motores de IA mediante sus CLIs oficiales

**Estado:** Aceptada con condiciones · 2026-12-09 (spike F0)

## Contexto
El usuario quiere usar sus suscripciones (Claude, ChatGPT, GitHub Copilot), no APIs de pago por token.

## Decisión
RADOME conduce los CLIs oficiales instalados y autenticados por el usuario (Claude Code, Codex CLI, Copilot CLI) en modo programático, normalizando su salida a eventos `agent.*`. Se prefiere ACP donde esté disponible. RADOME no almacena credenciales ni extrae tokens.

## Consecuencias
+ Sin costes de API; se respetan los flujos de login oficiales.
− Dependencia de flags y formatos de cada CLI → capa de adaptadores con tests de contrato por versión. Revisar términos de uso de cada suscripción en F0.

## Validación (spike F0, 2026-12-09)
Claude Code (`-p --output-format stream-json`) y Copilot CLI (`-p --output-format json`) funcionan con la sesión de suscripción y emiten JSONL con sesión, modelo y uso. Claude da también el uso de las ventanas de 5 h y 7 días. Codex queda por probar: no está instalado. Condiciones, por los términos de uso:
- binarios oficiales sin modificar;
- RADOME no toca credenciales;
- uso individual y local;
- consumo visible en el HUD;
- sin nombres ni logos de los motores en la marca.

Informe: [docs/spikes/F0-proveedores.md](../spikes/F0-proveedores.md).

## Alternativas
APIs directas (contradice el requisito; se puede añadir como proveedor opcional). Scraping de PTY (frágil; solo como último recurso).
