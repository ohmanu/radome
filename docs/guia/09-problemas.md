# Problemas frecuentes

## Primero, `rad doctor`

```powershell
rad doctor
```

Dice qué falta o qué falla: Git, los motores, el kit, el proyecto o `radomed`.

Si vas a abrir una issue, adjunta el diagnóstico:

```powershell
rad doctor --export
```

El fichero lleva las versiones, el sistema, las comprobaciones, el estado de la memoria, los últimos eventos y el final de `daemon.log`.

De los eventos solo guarda qué pasó (ids, estados, contadores), nunca lo que se dijo: ni prompts, ni mensajes, ni consultas, ni rutas. Del texto libre quita los secretos, los correos y tu carpeta de usuario. Aun así, revísalo antes de compartirlo.

## La ventana dice que no hay conexión

- La ventana se reconecta sola cuando `radomed` se reinicia.
- Si no vuelve, `rad daemon status` y `rad daemon restart`.
- Si `radomed` no arranca, mira el final de `%USERPROFILE%\.radome\daemon.log`.

## `rad` no se reconoce

El instalador añade `%USERPROFILE%\.radome\bin` al PATH de tu usuario, pero solo lo ven las terminales abiertas después de instalar. Abre una terminal nueva.

## Un motor aparece «SIN SESIÓN»

```powershell
rad engine login claude
```

Abre el inicio de sesión oficial de ese motor.

## Un agente no puede editar

Puede ser por dos cosas:

- el proyecto tiene `autonomy: L0`;
- lo lanzaste sin `--write`.

Al lanzarlo, `rad ask` dice si el agente es de «solo lectura» o «puede editar».

## `rad mr create` pide `--yes`

Es a propósito. Abrir una MR o publicar un comentario siempre necesita tu sí. Revisa la vista previa y repite con `--yes`.

## La memoria no encuentra algo que existe

- `rad memory stats` muestra si el índice está al día.
- `rad memory reindex` lo actualiza.
- `rad memory reindex --force` lo rehace entero.

## Códigos de salida de `rad`

| Código | Significado |
|---|---|
| 0 | OK |
| 1 | Uso incorrecto |
| 2 | `radomed` no disponible |
| 3 | Validación o diagnóstico fallidos |
| 4 | No encontrado |
| 5 | Conflicto o estado no válido |
| 6 | El agente falló o se detuvo |
| 7 | Necesita tu aprobación (repite con `--yes`) |
| 8 | La política lo prohíbe |
| 10 | Error interno |
