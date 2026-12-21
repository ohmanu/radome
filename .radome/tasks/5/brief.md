# Issue #5 · `rad status` detecta versiones distintas

Tras actualizar RADOME, el CLI `rad` puede convivir con un proceso `radomed` que sigue ejecutando la versión anterior hasta reiniciarse; `rad status` muestra la versión del daemon pero no revela que difiere de la del CLI, por lo que la persona no sabe por qué puede estar viendo un estado obsoleto. Cuando difieran, el estado debe avisar con ambas versiones e indicar `rad daemon restart` (que cierra las terminales abiertas); cuando coincidan, la salida de texto debe quedar igual, y `--json` debe exponer datos de versión utilizables por herramientas.

## Alcance

**Dentro:** comparar la versión local del CLI con la versión devuelta por `daemon.status`; añadir una línea de aviso solo en la salida de texto cuando no coincidan; incluir en `rad status --json` las dos versiones y si coinciden; cubrir el caso distinto, el coincidente y los datos JSON con tests del CLI.

**Fuera:** reiniciar el daemon automáticamente, cambiar el comportamiento de `rad daemon restart`, avisar en otros comandos o clientes, y modificar el protocolo RPC del daemon.

## Supuestos

- La versión del ejecutable es `VERSION` del CLI y la versión en `daemon.status` identifica al `radomed` que está corriendo.
- El aviso explica que el reinicio cierra las terminales, y recomienda `rad daemon restart` sin ejecutar ese comando.
- Como la issue no fija el esquema JSON, se propone una propiedad `versions` con `rad`, `radomed` y `match`; el AC3 comprueba esta forma para que el contrato sea verificable.

## Riesgos

- Riesgo bajo: la comparación solo afecta al comando `status`; el principal riesgo es alterar accidentalmente la salida habitual cuando las versiones coinciden o definir un dato JSON poco claro.
- La advertencia puede inducir a reiniciar sin conocer el impacto; debe indicar expresamente que el reinicio cierra las terminales.

## Preguntas abiertas

- ¿Se acepta `data.versions: { rad, radomed, match }` como nombres y forma del dato JSON? La issue solo pide exponer el dato, sin especificar contrato.
- ¿Las versiones deben compararse como cadenas exactas? Se asume que sí, porque ambas proceden del mismo sistema de versionado y la issue pide detectar que no coinciden.
