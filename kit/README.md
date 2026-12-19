# RADOME Kit

Fuente canónica de la orquestación agéntica. `rad init` copia y compone estas piezas en `.radome/` según la configuración del proyecto. Explicación: [docs/agentic](../docs/agentic/README.md).

| Ruta | Contenido |
|---|---|
| `roles.yaml` | Registro único de roles, permisos, skills y presupuesto de contexto. |
| `policy.yaml` | Prohibiciones, aprobaciones, límites y autonomía. |
| `workflows/` | Máquinas de estado: `feature`, `bug`, `mr-validate` + bucle de mejora. |
| `skills/` | Skills propias con contrato en frontmatter; `PACKS.yaml` para packs externos. |
| `stacks/` | Perfiles de stack: comandos, reglas de arquitectura, gates y skills. |
| `contracts/` | Formatos de manifest y evidencia. |
| `evals/` | Casos, fixtures y protocolo A/B de los evals de skills (`rad eval run`). |
| `scripts/`, `tests/`, `examples/` | Validador de evidencia de referencia y sus tests. |
| `feature-map.template.md` | Plantilla del mapa de features. |

Probar el validador:

```powershell
python -m unittest discover -s kit/tests -v
```
