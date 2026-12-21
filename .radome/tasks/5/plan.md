# Plan · issue #5

## 1. Fijar el contrato del estado

- **Ficheros:** `apps/cli/src/commands.ts`, `apps/cli/src/cli.test.ts`.
- Confirmar en `status` la fuente de la versión de `rad` y conservar la estructura JSON existente; definir los datos añadidos como `versions.rad`, `versions.radomed` y `versions.match`.
- **Tests:** revisar el test actual de `status` para establecer qué líneas forman la salida normal cuando coinciden las versiones.

## 2. Cubrir y mostrar la divergencia (AC1)

- **Ficheros:** `apps/cli/src/cli.test.ts`, `apps/cli/src/commands.ts`.
- Añadir un test con versiones distintas que compruebe ambas versiones, el comando `rad daemon restart` y que se advierte que cierra las terminales; implementar la línea de aviso condicionada a la divergencia.
- **Test:** `pnpm vitest run apps/cli/src/cli.test.ts -t "warns when radomed version differs"`.

## 3. Proteger la salida coincidente (AC2)

- **Ficheros:** `apps/cli/src/cli.test.ts`, `apps/cli/src/commands.ts`.
- Configurar la fixture habitual del daemon para que use `VERSION`; añadir un test con versiones iguales que compare la salida de texto completa con la salida normal previa y confirme que no aparece el aviso; mantener condicional toda nueva línea visible.
- **Test:** `pnpm vitest run apps/cli/src/cli.test.ts -t "keeps status output unchanged when versions match"`.

## 4. Exponer versiones en JSON (AC3)

- **Ficheros:** `apps/cli/src/cli.test.ts`, `apps/cli/src/commands.ts`.
- Añadir un test que invoque `status --json` con versiones iguales y distintas, y compruebe `data.versions.rad`, `data.versions.radomed` y `data.versions.match` en ambos casos; agregar esos campos a los datos del resultado sin quitar los campos actuales.
- **Test:** `pnpm vitest run apps/cli/src/cli.test.ts -t "includes CLI and daemon versions in status JSON"`.

## 5. Verificación focalizada

- **Ficheros:** `apps/cli/src/commands.ts`, `apps/cli/src/cli.test.ts`.
- Ejecutar la suite completa del CLI y comprobar que las líneas de estado existentes siguen pasando junto con los nuevos casos.
- **Tests:** `pnpm vitest run apps/cli/src/cli.test.ts`.
