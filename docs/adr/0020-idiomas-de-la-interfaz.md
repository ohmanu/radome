# ADR-0020 · La interfaz traduce con el texto español como clave y cambia de idioma recargando

- **Estado:** Propuesta
- **Fecha:** 2026-12-19
- **Fase:** F9, entrega 3

## Contexto

RNF-12 pide la interfaz en español e inglés con claves de traducción. La app de escritorio y los componentes compartidos tenían unos 380 textos escritos en español dentro del código, también en constantes de módulo (etiquetas de estado, la paleta, la oficina). La CLI y los mensajes que produce radomed (errores, pasos de validación, entradas de la línea temporal) también están en español.

## Decisión

1. **El texto español es la clave.** `t('Nueva sesión')` devuelve el texto en el idioma activo; las variables van entre llaves: `t('Cerrar la pestaña {title}', { title })`. El catálogo inglés está en `packages/ui/src/locales/en.ts`. El código sigue leyéndose como antes, y no hace falta inventar un identificador para cada frase.
2. **Una prueba vigila el catálogo** (`apps/desktop/src/i18n.test.ts`). Recorre la app, `packages/ui` y `packages/viz-office` buscando `t('…')`, y añade los textos que llegan como datos: los catálogos de vistas y comandos y las etiquetas de la oficina. Falla si falta una traducción, si no conserva las mismas variables o si sobra alguna.
3. **El idioma se decide al cargar.** Lo decide `radome.lang` (`es`, `en` o automático) o, en automático, el idioma del sistema. Así también se traducen las constantes de módulo. Cambiarlo desde la paleta recarga la ventana; las sesiones y las terminales viven en radomed y se vuelven a enganchar. Fuera de una página, en pruebas y herramientas, siempre es español, para que el resultado no dependa de la máquina.
4. **`viz-office` sigue siendo puro.** Recibe un traductor opcional (`activityOf(a, t)` y `drawOffice(..., { t })`). La CLI no lo pasa y sigue en español.

## Consecuencias

- Cambiar un texto español cambia su clave: la prueba obliga a actualizar la traducción en el mismo cambio.
- Quedan en español los textos que vienen de radomed y la CLI. Traducirlos exige que el daemon devuelva códigos o plantillas en lugar de frases, y que `rad` elija idioma; queda para cuando haga falta.
- Añadir otro idioma es otro catálogo con el mismo tipo y una línea en `CATALOGS`.

## Alternativas

- **i18next o react-intl:** resuelven plurales y formatos, pero añaden dependencia y un proveedor de React, y no traducen las constantes de módulo sin reestructurarlas. Con dos idiomas no compensa.
- **Claves abstractas (`session.new`):** separan texto y código, pero obligan a mantener tres sitios por frase y hacen el código menos legible.
- **Cambiar de idioma sin recargar:** exigiría que cada etiqueta se calculase al pintar, también las de módulo, y volver a montar las vistas, lo que cierra las terminales.
