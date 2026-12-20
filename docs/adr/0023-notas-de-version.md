# ADR-0023 · Las notas de versión se escriben con Changesets en el CHANGELOG de la app

- **Estado:** Propuesta
- **Fecha:** 2026-12-20
- **Fase:** F9, cierre

## Contexto

La definición de «hecho» pide notas de versión con Changesets, y Changesets está instalado desde F0 sin usarse. Changesets versiona y anota **cada paquete** por separado, pero RADOME se publica como un solo producto con una sola versión ([ADR-0022](0022-instalador-y-actualizaciones.md)). Esa versión vive en `apps/desktop/package.json` y se copia a `rad`, radomed y Cargo.

## Decisión

1. **Un changeset por cambio que se nota,** siempre contra `@radome/desktop`, que es el producto (`pnpm changeset`). El texto se escribe en español y para quien usa RADOME, no para quien lo desarrolla.
2. **`pnpm release:version`** hace tres cosas:
   - `changeset version` sube la versión de `@radome/desktop` y escribe sus notas en `apps/desktop/CHANGELOG.md`;
   - `node scripts/version.ts --sync` copia esa versión a los demás ficheros (también a `Cargo.lock`) y quita los títulos en inglés que añade Changesets;
   - Prettier da formato al CHANGELOG.
3. **Formato propio** (`.changeset/changelog.cjs`): cada changeset entra tal cual, sin viñeta ni sangría.
4. **La Release usa esas notas.** `scripts/release-notes.ts` extrae la sección de la versión, y el workflow `Release` la pone como texto de la Release y de `latest.json`.
5. **Una prueba lo vigila** (`release.test.ts`): la versión actual tiene notas y el CHANGELOG no tiene los títulos de Changesets.

## Consecuencias

- Las notas se escriben al hacer el cambio, no al publicar.
- Los demás paquetes no tienen CHANGELOG ni versión propia: son internos y no se publican.
- Publicar una versión: `pnpm release:version`, commit, etiqueta `vX.Y.Z` y push ([README](../../README.md#publicar-una-versión)).

## Alternativas

- **Changesets en todos los paquetes con `fixed`:** daría una docena de CHANGELOG iguales.
- **Notas a mano al publicar:** son fáciles de olvidar y nada las comprueba.
- **Notas generadas de los commits:** los mensajes de commit hablan a quien desarrolla, no a quien usa RADOME.
