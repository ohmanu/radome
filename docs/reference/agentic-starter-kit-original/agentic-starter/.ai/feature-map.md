# Feature Map (ejemplo sin verificar)
## TICKETS.DETAIL
- Alias: detalle, drawer del ticket.
- Ruta propuesta: `/tiques/[sid]`. Confirmar en repo.
- Selector propuesto: `data-testid=ticket-detail`. Confirmar o añadir con aprobación.
- Roles: usuario autorizado y no autorizado; usar fixtures sintéticos.
- Estados: loading, ready, forbidden, error.
- Código: localizar feature UI, BFF y servicio dueño del recurso.
- Criterios: AC1 visualiza el detalle autorizado; AC2 impide acceso no autorizado.
- Driver: Playwright/API client; configurar comandos, cuentas y base URL reales de test.
- Estado del mapa: UNVERIFIED. No usar en ejecución autónoma hasta comprobar.
