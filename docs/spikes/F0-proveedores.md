# Spike F0 · Proveedores (motores vía CLI oficial)

| Campo | Valor |
|---|---|
| Fecha | 2026-12-09 |
| Plan | [F0 · Fundaciones](../plan/03-plan-por-fases.md#f0--fundaciones-y-spikes-2-sem) |
| Decisión afectada | [ADR-0003](../adr/0003-motores-via-cli-oficiales.md) |
| Resultado | **Viable con condiciones.** Claude Code y Copilot CLI funcionan en modo programático con la sesión de suscripción y emiten eventos JSON con uso. Codex CLI no estaba instalado durante el spike; se verificó en F2 (ver «Pendiente»). |

## Pregunta

¿Puede RADOME conducir los CLIs oficiales, ya instalados y autenticados por el usuario, en modo no interactivo? ¿Sus eventos y su consumo se pueden capturar para normalizarlos a `agent.*`? ¿Lo permiten los términos de cada suscripción?

## Prueba

En cada CLI, una instrucción mínima («Responde solo con la palabra: radar»), sin herramientas y en una carpeta vacía:

```text
claude -p "…" --output-format stream-json --verbose --tools "" --strict-mcp-config --no-session-persistence
copilot -p "…" --output-format json --stream on --no-color --deny-tool shell --deny-tool write --usage-output-file usage.json
```

## Resultados

| | Claude Code 2.1.330 | Copilot CLI 1.0.105 | Codex CLI |
|---|---|---|---|
| Autenticación | Suscripción claude.ai (`claude auth status` → `authMethod: claude.ai`); RADOME no ve credenciales | Sesión de GitHub del CLI | No instalado |
| Modo programático | `-p` + `--output-format stream-json` (JSONL) | `-p` + `--output-format json` (JSONL) | Según la documentación, `codex exec --json` reutiliza el login guardado |
| Duración total | 4,2 s | 11,7 s (carga el MCP de GitHub) | — |
| Identificador de sesión | `session_id` en todos los eventos; `--resume`/`--session-id` | `sessionId` en `result`; `--resume` | — |
| Modelo | `system.init.model` (`claude-opus-5-5`) | `session.auto_mode_resolved.chosenModel` (`mai-code-2-flash`, elegido en automático; el plan solo ofrecía ese) | — |
| Uso por mensaje | `assistant.message.usage`: entrada, salida, caché de lectura y de escritura | No por mensaje | — |
| Uso total | `result.usage` y `result.modelUsage[modelo]`, que incluye `contextWindow` (1 000 000) y `maxOutputTokens` | `result.usage.premiumRequests` (1) y el fichero de `--usage-output-file` con tokens de entrada, salida y caché | — |
| Límites de la suscripción | `rate_limit_event`: uso de la ventana de 5 h (18 %) y de 7 días (46 %) | `session.usage_checkpoint` (`totalPremiumRequests`) | — |
| Streaming de texto | Con `--include-partial-messages` | `assistant.message_delta` | — |
| Herramientas y permisos | `--tools`, `--allowedTools`, `--disallowedTools`, `--permission-mode` | `--allow-tool`, `--deny-tool` | — |
| MCP propio (memoria de RADOME) | `--mcp-config` + `--strict-mcp-config` | `--additional-mcp-config` | — |
| ACP | No nativo | `--acp` | — |

`total_cost_usd` de Claude (0,023 USD) es el precio de lista equivalente; con la sesión de suscripción no se factura, se descuenta de los límites del plan.

## Términos de uso

**Anthropic** ([legal y cumplimiento de Claude Code](https://code.claude.com/docs/en/legal-and-compliance); [uso del Agent SDK con el plan](https://support.claude.com/en/articles/15036540-use-the-claude-plan-usage-limits)):

- Permitido: que el usuario inicie sesión en el binario oficial **sin modificar** de Claude Code con su propia suscripción.
- Prohibido:
  - que terceros ofrezcan el login de Claude.ai en sus aplicaciones;
  - enrutar peticiones a través de credenciales de planes Free/Pro/Max en nombre de otros usuarios;
  - recoger, guardar o intermediar credenciales o tokens de sesión.
- Desde el 15 de junio de 2026 queda en pausa el cambio de facturación anunciado. Con la sesión del plan, `claude -p` y el Agent SDK siguen consumiendo los límites de la suscripción. Los créditos de API mensuales de Max, Ultra y Team (7 de octubre de 2026) solo se aplican si se usa una API key de Console.
- Los límites anunciados asumen un uso «ordinario e individual».
- Marca: se puede decir que RADOME «ejecuta Claude Code», pero sin usar los nombres ni los logos de Claude o Anthropic en el producto.

**GitHub Copilot** ([ejecutar Copilot CLI de forma programática](https://docs.github.com/en/copilot/how-tos/copilot-cli/automate-copilot-cli/run-cli-programmatically)): el uso en scripts y automatizaciones está documentado como caso oficial. Cada `-p` consume *premium requests* del plan.

**OpenAI Codex** ([modo no interactivo](https://developers.openai.com/codex/noninteractive)): `codex exec --json` está documentado y reutiliza la autenticación guardada del CLI, incluida la de ChatGPT.

## Decisión

Se confirma [ADR-0003](../adr/0003-motores-via-cli-oficiales.md), con estas condiciones obligatorias para los adaptadores de F2:

1. **Binarios oficiales sin modificar**, instalados y autenticados por el usuario. RADOME solo los lanza: nunca lee, copia ni reenvía credenciales o tokens (`~/.claude`, `~/.copilot`, `~/.codex` quedan fuera de su alcance).
2. **Uso individual y local**: cada usuario usa su propia suscripción en su propia máquina. RADOME no ofrece sesiones compartidas ni actúa en nombre de terceros. Para un uso multiusuario o comercial se usaría una API key, que sería un proveedor aparte.
3. **Consumo visible**:
   - el HUD muestra el uso de las ventanas de 5 h y 7 días que da `rate_limit_event` de Claude, y las *premium requests* de Copilot;
   - el orquestador agrupa trabajo para no gastar una *premium request* por consulta trivial.
4. **Marca**: RADOME no usa los nombres ni los logos de los motores en su identidad; solo los nombra en texto («motor: Claude Code»).

## Pendiente (F2)

- ~~Instalar Codex CLI y repetir la prueba con `codex exec --json`~~. Hecho en F2 (2026-12-09) con Codex CLI 0.175.0, que se instala con `npm install -g @openai/codex` y usa la sesión de ChatGPT (`codex login status`). Resultados:
  - El formato coincide con el documentado: `thread.started`, `item.started`/`item.completed` (`command_execution`, `agent_message`) y `turn.completed` con el uso. El uso incluye además `cache_write_input_tokens` y `reasoning_output_tokens`.
  - No informa del modelo ni de la ventana de contexto, así que RADOME la estima («~», 272k).
  - En Windows ejecuta los comandos con `powershell.exe -Command '…'`.
  - `codex exec resume <thread_id>` continúa la misma conversación.
  - Fixture: `packages/providers/fixtures/codex-0.175.0.jsonl`.
- ~~Capturar fixtures JSONL saneados~~. Hecho en F2 (2026-12-09): Claude Code 2.1.330 y Copilot CLI 1.0.105, en `packages/providers/fixtures/`.
- Probar Copilot por ACP (`--acp`) frente al JSONL de `-p`. Aplazado: el JSONL de `-p` basta para F2.
- ~~Estimar el contexto de Copilot~~. Hecho: se toma del fichero de `--usage-output-file` y se muestra con «~» sobre una ventana estimada de 200k.
