# Agentic Engineering Starter Kit
Plantilla neutral inspirada en Lauren Tan/pstack. No es el código interno de Grok Bot.

1. Copia AGENTS.md y .ai/ a una rama piloto. Revisa reglas con el equipo.
2. Completa feature-map.md con rutas y comandos verificados. Configura entornos de test, no producción.
3. Conecta roles y skills al harness/IDE autorizado. Estos Markdown no ejecutan agentes por sí solos.
4. Integra los jobs de CI de ci/gitlab-ci.example.yml en el pipeline existente; no sustituirlo sin revisión. Configura runners, artifacts y branch protections externamente.
5. Ejecuta `python3 -m unittest discover -s .ai/tests -v` para probar el gate de ejemplo. Ejecuta `python3 .ai/scripts/check_evidence.py .ai/examples/evidence.pass.json --sha example-sha --require AC1 --require AC2`.
6. Implementa un runner de evals con tu proveedor autorizado y ejecuta los casos en evals/. Las evals son especificaciones, no resultados reales.

Los ejemplos usan datos ficticios. El gate Python comprueba estructura, SHA, criterios y estados; no autentica ni comprueba el contenido de los artifacts. Un runner independiente debe producir y verificar esos artifacts. No aceptar evidencia escrita por el worker como única prueba. No incluye credenciales, despliegue, automerge ni integración con NAOS. No usar secretos reales en prompts.
