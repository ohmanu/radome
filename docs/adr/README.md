# Architecture Decision Records

| ADR | Título | Estado |
|---|---|---|
| [0001](0001-arquitectura-cliente-daemon.md) | Arquitectura cliente–daemon con event sourcing | Propuesta |
| [0002](0002-stack-typescript-tauri.md) | TypeScript + Node + Tauri 2 + React | Propuesta |
| [0003](0003-motores-via-cli-oficiales.md) | Motores de IA mediante sus CLIs oficiales (suscripción) | Propuesta |
| [0004](0004-memoria-hibrida-mcp.md) | Memoria: índice híbrido SQLite servido por MCP | Propuesta |
| [0005](0005-fuente-canonica-kit.md) | Fuente canónica de instrucciones y perfiles de stack | Propuesta |
| [0006](0006-gramatica-rad.md) | Gramática del comando `rad` | Propuesta |
| [0007](0007-forjas-gh-glab-worktrees.md) | Forjas vía `gh`/`glab`, worktrees y publicar con confirmación | Propuesta |
| [0008](0008-errores-rpc-en-clientes.md) | Errores RPC en los clientes: el mensaje para personas, `code` y `data` para el código | Propuesta |
| [0009](0009-runner-de-verificacion.md) | El runner de verificación escribe la evidencia, no los agentes | Propuesta |
| [0010](0010-aplicador-de-politicas.md) | El daemon aplica `policy.yaml` antes de cada acción privilegiada | Propuesta |
| [0011](0011-workflows-en-el-daemon.md) | Los workflows son ejecuciones del daemon, proyectadas desde eventos | Propuesta |
| [0012](0012-scheduler.md) | El scheduler mueve las ejecuciones solo con trabajos que el daemon sabe comprobar | Propuesta |
| [0013](0013-skills-fijadas-y-adaptadores.md) | Skills instaladas en el repositorio, fijadas por commit, y adaptadores generados | Propuesta |
| [0014](0014-compactar-y-reflexionar.md) | `rad compact` reinicia al agente con su propio resumen y `rad reflect` convierte fallos repetidos en reglas y tareas | Propuesta |
| [0015](0015-visor-de-documentacion.md) | La pestaña DOCS pinta en el cliente el Markdown que el daemon lee del proyecto, y cuenta las tareas desde sus eventos | Propuesta |
| [0016](0016-grafo-de-agentes.md) | El grafo de agentes sale del registro de eventos y se dibuja con React Flow y ELK | Propuesta |
| [0017](0017-vista-de-memoria.md) | La vista de memoria explora el índice, las relaciones de cada sección y quién la leyó | Propuesta |
| [0018](0018-oficina-16-bits.md) | La oficina 16 bits se pinta en Canvas 2D desde un paquete puro, sin PixiJS | Propuesta |
| [0019](0019-identidad-del-que-llama.md) | Cada agente tiene su credencial y radomed decide por la conexión qué puede pedir | Propuesta |
| [0020](0020-idiomas-de-la-interfaz.md) | La interfaz traduce con el texto español como clave y cambia de idioma recargando | Propuesta |
| [0021](0021-evals-de-skills.md) | Los evals de skills los ejecutan agentes reales sobre fixtures y los puntúan checks deterministas | Propuesta |
| [0022](0022-instalador-y-actualizaciones.md) | El instalador lleva Node y radomed empaquetados, y la app se actualiza desde las Releases de GitHub | Propuesta |
| [0023](0023-notas-de-version.md) | Las notas de versión se escriben con Changesets en el CHANGELOG de la app | Propuesta |
| [0024](0024-limpieza-del-registro.md) | El registro de eventos se limpia una vez, con copia previa, y no se relee en cada consulta | Propuesta |

Formato: contexto · decisión · consecuencias · alternativas.
