# ADR-0010 · El daemon aplica `policy.yaml` antes de cada acción privilegiada

**Estado:** Propuesta · 2026-12-17

## Contexto
`kit/policy.yaml` enumera diez prohibiciones y las acciones que necesitan una persona. Hasta F5 solo había controles sueltos en el daemon: no abrir MR desde una rama protegida, y pedir `confirm` para abrir una MR o comentar en ella. El resto de prohibiciones (saltarse CI, borrar tests, tocar la política, desplegar…) no tenía ningún control. Con F6 los agentes van a trabajar solos dentro de un workflow, así que la política tiene que aplicarse en un único punto y dejar rastro.

## Decisión
1. **Reglas puras en `core/policy.ts`, aplicadas en el daemon.** `decide(policy, acción)` devuelve una de tres respuestas:
   - `allow`: se puede hacer;
   - `approval`: solo con el sí explícito de la persona;
   - `deny`: no se hace.

   El daemon (`WorkService.guard`) lo consulta antes de cada acción privilegiada: push, abrir MR, publicar un comentario, lanzar un agente con escritura y cada comando del runner de verificación. Cada `deny` queda en el registro de eventos como `policy.denied`, y la RPC falla con el código `-32013` y `data: { kind: 'policy', rule }` (ADR-0008). En la CLI eso es el código de salida 8.
2. **Una regla se aplica mientras `policy.yaml` la tenga en la lista.** Si el kit no tiene política, se aplican todas. Para quitar una regla hay que editar la política, y editar la política es una de las cosas que la propia política reserva a una persona.
3. **Cómo se comprueba cada prohibición:**

   | Prohibición | Control |
   |---|---|
   | `push_protected_branch` | El push a la rama por defecto, a `main`, `master`, `develop`, `trunk`, `staging` o `production`, o a `release/*` y `hotfix/*`, se rechaza siempre |
   | `merge_protected_branch` | RADOME no fusiona. La acción `merge` siempre se deniega |
   | `skip_ci` | Se deniega el push si algún commit de la rama lleva `[skip ci]`, `[ci skip]` o `skip-checks: true`. También los comandos con `-o ci.skip` |
   | `disable_gates` | Se deniegan los comandos con `--no-verify` o `HUSKY=0`. En el diff, tocar `kit/workflows`, `kit/stacks` o la configuración de Vitest, ESLint, dependency-cruiser o Husky necesita una persona |
   | `bypass_auth` | Se deniegan los comandos que desactivan TLS o la autenticación (`NODE_TLS_REJECT_UNAUTHORIZED=0`, `GIT_SSL_NO_VERIFY`, `--insecure`…) |
   | `deploy` | Se deniegan `npm/pnpm publish`, `gh release create`, `terraform apply`, `kubectl apply`, `vercel --prod`… RADOME no tiene ninguna acción de despliegue |
   | `production_access` | La acción se deniega siempre. RADOME no tiene ninguna acción que acceda a producción |
   | `edit_policy_or_ci` | En el diff, tocar `kit/policy.yaml`, `.radome/radome.yaml`, `.github/workflows/`, `.gitlab-ci.yml` o `CODEOWNERS` necesita una persona |
   | `delete_tests` | En el diff, borrar un test necesita una persona |
   | `unauthorized_secret_access` | En el diff, añadir `.env*`, `*.pem`, `*.key` o claves SSH es un `FAIL`: ni una persona puede aprobarlo. Las líneas con secretos ya las detectaba el paso `secrets` |

4. **Lo que se ve en el diff lo decide el paso `policy` de `rad mr validate`.** Estos cambios pueden ser legítimos cuando los hace una persona, y el daemon no sabe quién escribió cada commit. Por eso no se bloquea el commit: la MR queda `BLOCKED` hasta que una persona la apruebe en la forja (`reviewDecision: approved`). La excepción son los ficheros de secretos, que son `FAIL` siempre.
5. **La autonomía L0 es de solo lectura.** Un agente con escritura en un proyecto L0 se rechaza (regla `autonomy`).

## Consecuencias
+ Las diez prohibiciones del kit tienen un control y un test cada una (`core/policy.test.ts`).
+ Cada negativa queda registrada con su regla, y los clientes pueden reaccionar a `data.kind === 'policy'` sin leer el texto.
+ Este mismo repositorio sigue pudiendo cambiar su CI: el paso `policy` pide una aprobación humana en la MR, no prohíbe el cambio.
− Los controles de comandos son por patrones: atrapan los casos habituales, pero un comando ofuscado se les puede escapar. El aislamiento real del runner sigue pendiente para F9 (ADR-0009).
− Las herramientas que el agente usa dentro de su motor (editar ficheros, su shell) no pasan por el daemon: las limitan los permisos de cada rol (F4) y lo que llega al diff se revisa aquí. Un hook previo a cada herramienta, en los motores que lo permitan, queda para cuando el scheduler lance workers por su cuenta.

## Alternativas
- **Bloquear el commit o el push cuando el diff toca CI o política:** impediría que una persona hiciera cambios legítimos desde RADOME. Esperar a la aprobación en la MR cubre el riesgo sin ese coste.
- **Aplicar la política en cada cliente:** se duplicaría y se podría saltar con un cliente propio. El daemon es el único que ejecuta las acciones (ADR-0001).
