---
'@radome/desktop': patch
---

El grafo de agentes, la vista MEMORIA y el tablero ya no detienen un momento las terminales al refrescarse. Además, al arrancar por primera vez, radomed retira del registro los restos que dejó un fallo ya corregido; antes guarda una copia completa en `~/.radome` (`radome-antes-de-limpiar-….db`).
