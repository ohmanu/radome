# La memoria del proyecto

RADOME indexa el código y la documentación del proyecto, y los agentes la consultan en vez de leer ficheros enteros. Así gastan menos contexto y todos parten de lo mismo.

- **Qué indexa:** Markdown por secciones, código por símbolos (funciones, clases, tipos; en TypeScript, JavaScript, Python, Rust, Go, Java y C#) y el resto de ficheros por nombre.
- **Cómo busca:** combina búsqueda por palabras y por significado. El modelo de embeddings (`multilingual-e5-small`) se ejecuta en tu equipo; se descarga la primera vez en `%USERPROFILE%\.radome\models` y entiende consultas en español y en inglés.
- **Dónde vive:** en `.radome/memory/` de cada proyecto, que no se versiona. El índice se actualiza solo cuando cambian los ficheros.

## Buscar y leer

```powershell
rad memory search "cómo se firma una actualización"
rad memory search "PtyHub" --kind symbol
rad memory show docs/adr/0022-instalador-y-actualizaciones.md#decisión
rad memory map         # el mapa del proyecto que recibe cada agente
rad memory stats       # tamaño del índice, consultas y búsquedas sin resultado
```

En la ventana, la pestaña **MEMORIA** permite:

- buscar y explorar el índice por ficheros;
- ver qué secciones leen más los agentes, y cuándo;
- ver en un grafo qué enlaza cada sección y qué la enlaza.

## Hechos recordados

Además del índice, la memoria guarda **hechos**: cosas que no están escritas en ningún fichero pero conviene saber.

```powershell
rad memory remember "los tests de integración necesitan Docker" --evidence docs/dev.md
rad memory recall tests
rad memory promote <hecho>
rad memory forget <hecho>
```

- Los hechos de una sesión caducan a los 30 días.
- `promote` convierte un hecho en permanente del proyecto.
- Los agentes también recuerdan cosas. Revisa de vez en cuando qué han guardado.

## Presupuesto

Cada agente puede recibir hasta 20 000 tokens de memoria (búsquedas y secciones leídas). Lo cambias con `memory.budget` en [`radome.yaml`](08-configuracion.md). En un equipo sin recursos para el modelo de embeddings, `memory.embeddings: off` deja solo la búsqueda por palabras.
