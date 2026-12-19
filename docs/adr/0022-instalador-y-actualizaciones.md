# ADR-0022 · El instalador lleva Node y radomed empaquetados, y la app se actualiza desde las Releases de GitHub

- **Estado:** Propuesta
- **Fecha:** 2026-12-19
- **Fase:** F9, entrega 5

## Contexto

Hasta ahora RADOME solo funcionaba desde el repositorio: `rad` arrancaba radomed con el Node del equipo, leyendo el código TypeScript. La app de Tauri solo leía `~/.radome/daemon.json`. F0 aplazó el sidecar, F7 el instalador y F9 la firma y el auto-update, que necesitaban dos decisiones de una persona.

Decisiones de la persona (2026-12-19):

- **Firma de código:** el instalador va sin firmar por ahora, así que Windows avisa al instalarlo.
- **Canal de actualizaciones:** las Releases del propio repositorio `ohmanu/radome`, que pasa a ser público.

## Decisión

1. **Sidecar en la instalación** (`node scripts/sidecar.ts`):
   - esbuild empaqueta radomed, `rad`, `radome-memory` y el proceso de embeddings en ficheros `.mjs`;
   - al lado van el `node.exe` de la build, el kit, el splash y las dependencias que no se empaquetan: node-pty, onnxruntime, sqlite-vec y tree-sitter. Se instalan con npm y se quitan los binarios de otras plataformas (unos 255 MB sin comprimir);
   - cada paquete encuentra a los demás por variables `RADOME_ENTRY_*`, que fija él mismo si no vienen dadas. Desde el repositorio todo sigue igual.
2. **La app arranca radomed:** si no responde nadie en el puerto de `daemon.json`, la app instalada lo lanza desde `sidecar/`, separado y sin ventana. En desarrollo no lo hace, porque ahí lo arranca `rad`.
3. **Instalador NSIS por usuario** (sin permisos de administrador). Sus ganchos (`windows/hooks.nsh`):
   - detienen el radomed instalado antes de sustituir sus ficheros, también al actualizar;
   - escriben `~/.radome/bin/rad.cmd` y añaden esa carpeta al PATH del usuario;
   - al desinstalar, la quitan del PATH y dejan `~/.radome`, que es del usuario.
4. **Auto-update con tauri-plugin-updater:**
   - la app lee `latest.json` de la última Release publicada y comprueba la firma con la clave pública de `tauri.conf.json`;
   - la clave privada está fuera del repositorio (`~/.tauri/radome-updater.key` y el secreto `TAURI_SIGNING_PRIVATE_KEY`);
   - el aviso cuenta que actualizar reinicia radomed y cierra las terminales;
   - antes de instalar, la app apaga radomed.
5. **Release por etiqueta:** con `vX.Y.Z`, `.github/workflows/release.yml` hace estos pasos:
   - comprueba que la etiqueta coincide con la versión;
   - pasa `pnpm check`;
   - construye el sidecar y el instalador;
   - deja un borrador de Release con el instalador, su firma y `latest.json`;
   - instala la app en el runner y prueba el `rad` y el radomed instalados.

   La app solo ve la versión nueva cuando una persona publica el borrador. La versión vive en `apps/desktop/package.json`; `node scripts/version.ts x.y.z` la copia a los demás sitios y una prueba exige que coincidan.
6. **Pruebas de punta a punta** (`pnpm e2e`, job `e2e` de la CI). Ponen en marcha procesos reales:
   - un radomed con su propia carpeta;
   - el `rad` real;
   - una terminal de PowerShell con `rad` dentro;
   - la interfaz en el Edge de Windows, con playwright-core y sin descargar navegadores.

   Cubren la memoria, la paleta, crear sesiones, la reconexión tras un reinicio y que `rad daemon stop` termina el proceso.

## Consecuencias

- **Avisos de Windows.** Hasta que haya un certificado, Windows avisa al instalar («Más información → Ejecutar de todas formas»), y las notificaciones del sistema muestran el nombre de RADOME solo con la app instalada. Para firmar después basta con añadir `bundle.windows.signCommand` o `certificateThumbprint`; no cambia nada más.
- **Cada versión lleva su Node.** El instalador es grande, pero no depende del Node del equipo.
- **El auto-update necesita un repositorio público.** Con el repositorio privado, la app no puede leer las Releases sin un token, y no se lleva un token dentro de la app.
- **Fallo encontrado por las E2E: radomed no terminaba al apagarse.** Cerrar una pseudoconsola de ConPTY (node-pty) puede bloquear el hilo para siempre, y `rad daemon stop` o `restart` dejaban procesos vivos sin `daemon.json`.

  Al apagarse, radomed termina ahora el árbol de procesos de cada terminal con `taskkill /T` y no cierra la pseudoconsola, porque la salida del proceso la libera. Al cerrar una pestaña se termina antes el árbol del shell. Además, el apagado tiene un plazo máximo de 3 s.

## Alternativas

- **Node SEA (un solo ejecutable):** los addons nativos (node-pty, onnxruntime) y la wasm de tree-sitter se tienen que extraer a disco igualmente, y complica las actualizaciones.
- **Exigir Node instalado:** es más pequeño, pero RADOME dependería de la versión que tenga cada equipo.
- **MSI:** Tauri lo ofrece, pero NSIS instala por usuario sin administrador y su actualización es más simple.
- **Un repositorio público solo para releases:** mantiene el código privado. Se descartó por decisión de la persona.
