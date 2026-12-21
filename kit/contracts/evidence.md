# Evidence report
JSON: task_id, commit, environment, criteria[] (id, status, artifact si PASS, reason si FAIL/BLOCKED; un PASS puede llevar reason cuando las pruebas solo pasaron al repetirlas, y entonces nombra el log del fallo), overall. `overall=PASS` solo si todos los criterios aportados pasan y se incluyen todos los obligatorios. Los artifacts reales deben ser generados por un runner independiente; CI debe fijar SHA y criterios desde una fuente protegida. El check de ejemplo no certifica el contenido de archivos.

En RADOME el runner es `rad run verify` ([ADR-0009](../../docs/adr/0009-runner-de-verificacion.md)): ejecuta los gates del stack y el `verify` de cada criterio del manifiesto aprobado sobre HEAD, y escribe `.radome/tasks/<id>/evidence.json` con un log por fila.
