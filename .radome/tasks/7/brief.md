# Brief · issue #7 · La vista previa de `rad mr create` avisa si un commit lleva `[skip ci]`

## Problema

`mr.create` sin `confirm` devuelve una vista previa (título, cuerpo, rama, base, `push`) que no mira los mensajes de los commits. El aplicador de políticas solo los mira después, al confirmar: `WorkService.mrCreate` llama a `guard({ kind: 'push', messages })` y `decide` deniega con la regla `skip_ci` si algún mensaje casa con `SKIP_CI` (`packages/core/src/policy.ts#decide`, ADR-0010). Así, la persona revisa la vista previa, dice que sí y solo entonces descubre que el push está prohibido. Queremos que la vista previa ya nombre los commits problemáticos, usando el mismo criterio (la misma regex) que la política, para que el aviso y la denegación no diverjan.

Refs: `packages/daemon/src/work.ts#WorkService.mrCreate`, `packages/core/src/policy.ts#decide`, `packages/git/src/repo.ts#GitRepo.messages`, `docs/plan/demo-f6.md#a--la-vista-previa-de-rad-mr-create-avisa-si-un-commit-lleva-skip-ci`, `docs/adr/0010-aplicador-de-politicas.md#decisión`.

## Alcance

**Dentro**
- `packages/core/src/policy.ts`: exportar una función pura (p. ej. `skipCiCommits(messages): string[]`) que devuelva el asunto (primera línea) de cada mensaje que casa con `SKIP_CI`; `decide` pasa a usarla para no duplicar el criterio.
- `packages/protocol/src/rpc.ts`: el resultado de `mr.create` gana `warnings: string[]` (opcional, para no romper clientes; ausente o vacío = sin aviso).
- `packages/daemon/src/work.ts` (`mrCreate`): calcula los avisos con `repo.messages(baseRef)` y los incluye en la vista previa (y en el resultado confirmado, por coherencia).
- `apps/cli/src/work-commands.ts` (`mrCmd create`): imprime los avisos en la vista previa, antes de la pregunta de confirmación; en `--json` van en `data`.
- Tests en `packages/core/src/policy.test.ts`, `packages/daemon/src/work.test.ts`, `apps/cli/src/work-commands.test.ts`.

**Fuera**
- Cambiar la política (`kit/policy.yaml`) o la regex `SKIP_CI`, o hacer que la vista previa falle.
- La app de escritorio (`apps/desktop/src/WorkViews.tsx#MrView`): puede mostrar `warnings` en otra tarea.
- Reescribir commits (ofrecer un `rebase`/`amend` automático).
- El caso en que ya existe una MR abierta (se devuelve sin vista previa, como hoy).

## Supuestos

- Las variantes válidas son exactamente las de `SKIP_CI`: `[skip ci]`, `[ci skip]`, `[no ci]`, `[skip actions]`, `[actions skip]` (sin distinguir mayúsculas) y la línea `skip-checks: true` en cualquier parte del mensaje.
- «Nombrar el commit» = mostrar su asunto (primera línea), como ya hace el mensaje de denegación. Añadir el SHA corto sería un plus, pero `GitRepo.messages` hoy solo devuelve mensajes.
- El aviso se emite aunque `push` sea `false` o aunque la regla `skip_ci` esté desactivada en `policy.yaml`: el commit sigue pidiendo saltarse CI (ver preguntas).
- Texto del aviso en español, en la línea de los demás mensajes de RADOME, p. ej. `el commit «feat: x» pide saltarse CI: la política skip_ci denegará el push`.

## Riesgos

- **Divergencia aviso/política** si se copia la regex en vez de reutilizarla → mitigado exportando la función desde `core/policy.ts` y usándola en `decide`.
- **Cambio de contrato RPC**: un campo nuevo en el resultado de `mr.create`. Opcional ⇒ compatible con la app de escritorio y clientes existentes.
- **Coste**: una llamada más a `git log` en la vista previa; despreciable.
- Riesgo global: **bajo**.

## Preguntas abiertas

1. ¿Campo genérico `warnings: string[]` o específico (`skipCi: { subject, sha? }[]`)? Propuesta: `warnings`, reutilizable para futuros avisos.
2. Si la regla `skip_ci` está desactivada en `policy.yaml`, ¿se avisa igual (con otro texto) o no se avisa? Propuesta: avisar, sin decir que se denegará.
3. Si la rama ya está subida (`push: false`) no hay push que denegar; ¿se avisa igual? Propuesta: sí, el CI de la MR también se lo saltaría.
4. ¿Incluir el SHA corto del commit? Requiere ampliar `GitRepo.messages` (o un método nuevo) en `packages/git`; fuera del alcance propuesto salvo que se pida.
5. ¿Debe la CLI pedir confirmación explícita extra cuando hay avisos, o basta con mostrarlos?
