# Línea de tiempo — Core Ops ERP

**Último punto: 2026-09-03.** Histórico por hitos (el detalle fino vive en el
`git log`; el estado presente, en `docs/CURRENT_STATE.md`). Un renglón por
hito, fecha del commit que lo cerró.

## 2026-09 — Presentación

- **2026-09-03 (noche)** Cierre pre-presentación: `docs/RESUMEN_PRODUCTO.md`
  (problema, capacidades por área, decisiones de diseño, lo que falta, recorrido
  de demo y cronología) y pasada visual de Gerencia a tokens semánticos —
  superficies neutras, segmentos del precio identificados por token, chips de
  estado y ahorro/sobrecosto con la misma señal que Compras B, regla de acento
  en la selección—; el baseline de `lint:criterio` queda sólo con
  `lib/constants.ts`.
- **2026-09-03 (tarde)** Post-smoke de Solicitudes: tickets en orden ascendente,
  encabezado «Compuesto · <nombre>» para los componentes en el drawer, barrita de
  la card de obra en warn para el listo con borradores; deploy destrabado (Vercel
  bloqueaba el push por autor de commit no vinculado a GitHub) y re-espejo
  completo local → hosted (datos, `auth.users` y Storage) con
  `scripts/db/mirror_local_to_hosted.py`.
- **2026-09-03** Pulido de Compras A · Solicitudes para la demo: orden fijo
  de tickets en el tablero, columna Cant. en el drawer, el borrador lleva el
  pedido a Listo con marca propia («listo · N borradores», el oficial siempre
  gana), par **Actualizar / Nuevo** para agregar un precio de la marca pedida
  sin sobrescribir el vigente (marca pedida prefijada + variante), componentes
  identificados como «parte de <compuesto>», y app **instalable** desde
  Edge/Chrome (manifest + íconos, sin service worker).

## 2026-08 — Compras B: reestructura por tramos y pulido

- **2026-08-28 (tarde)** Flujo de la orden devuelta (mig 081): la devolución
  **retiene** sus tramos hasta que se la retoma —una sola vez— o se elimina su
  registro; contenido desplegable de la devuelta, cartel de devolución sólo
  mientras se la corrige, envío como **corrección** o como orden nueva (visible
  en Gerencia) y seed de demo con la devuelta cargada de ítems reales.
- **2026-08-28** Cierre de la tanda de pulido: obras agrupadas por
  **procedencia** (no por estado), Resumen limitado a lo pagado + stock
  reservado, contenido del pedido agrupado por proveedor con subtotal
  (maqueta C), tooltip de EN CURSO que nombra la espera de aprobación y
  Gerencia con la lista de todas las órdenes en espera.
- **2026-08-27** Pulido final de Compras B: envío a aprobación robusto (error
  inline, tramos enviados fuera de la mesa), **N órdenes en espera** por
  solicitud (mig 080 levanta el índice de "una sola en revisión"), reserva de
  stock como condición de la etapa Envío (con observación), marcador de menor
  plazo en Carga de precios, impresión del Resumen con anchos fijos A4
  apaisado, tarjeta CAC sin superposición y seed de orden devuelta
  (`--solo-devuelta`).
- **2026-08-26** Conteo por procedencia en Solicitud (cada cantidad en la fila
  donde fue pedida) y celda "En curso" minimalista.
- **2026-08-25** Dólar sin cache, cierre de compuestos por mínimo entre
  componentes, órdenes en espera/devueltas con "Retomar", numeración de
  pedidos por orden (mig 079).
- **2026-08-24** Pulido pasos 4–6: separación suelto/compuesto en la bolsa,
  órdenes simplificadas y Resumen legible (migs 077–078).
- **2026-08-23** Pulido final pasos 1–3 (bolsa con compuestos en su categoría,
  cabecera compacta, inclusión estricta — mig 077) y pulido mayor previo
  (mig 076). OT: porcentaje de Varios editable.
- **2026-08-22** Reestructura de seis pasos — la bolsa, el paquete en armado y
  la reserva de stock (mig 075). Fix de upserts rotos por índices únicos
  parciales (mig 074).
- **2026-08-16** T5–T8: stock como parte del tramo (caja vs valor, mig 072),
  stock sin proveedor y revisión del paquete, reprecio como desvío al pagar
  (mig 073), indicadores + Resumen como radiografía.
- **2026-08-13** Coeficiente vivo / sellado al enviar, blindaje del índice y
  herencia entre tramos (migs 070–071).
- **2026-08-10** El **TRAMO** como unidad de compra + referencia indexada viva
  (mig 069).
- **2026-08-09** Indexación de la referencia congelada: serie de índice y mes
  base (mig 068).
- **2026-08-08** `CURRENT_STATE.md` reescrito como foto real + regla de
  mantenimiento.
- **2026-08-07** Correcciones post-smoke Tanda C: navegación patrón OT, tablero
  de pedidos (mig 067).
- **2026-08-05 → 08-06** Reestructura Solicitud → Orden → Pedido (Tandas B1–B5,
  mig 065–066): aprobación parcial por orden, pedidos multi-proveedor, ciclo
  del pedido con reprecio, Resumen de compra + rail en cascada, seed y drop de
  la capa 016.
- **2026-08-01 → 08-02** Compras B V2: tanda 0 de criterio, planilla congelada
  y explosión de compuestos (mig 059), correcciones post-smoke (mig 060),
  órdenes patrón globo (mig 061), chat por ítem hacia OT (mig 062), export
  PDF/Excel, seed extendido, fix general de compuestos (mig 063).

## 2026-07 — Precios USD y paridad

- **2026-07-05** Peso de precios USD derivado del dólar oficial vivo (mig 058).
- **2026-07-01** Migs 056/057 aplicadas al remoto; regla de sincronización
  automática sin gate.

## 2026-06 — Compras A · Solicitudes, criterio y navegación

- **2026-06-28** Solicitudes consolidadas por identidad, indicador de no leído
  que respira, chat y tablero en tiempo real; ley de tiempo real entre áreas;
  mecanismo de criterio auto-verificable (`lint:criterio`) y migración de
  OT/Compras A/Catálogo a tokens.
- **2026-06-20 → 06-23** Tablero de carriles de Solicitudes (mig 051), hilo de
  consulta por ítem (mig 052), precio borrador (mig 053), nav de área de dos
  estados, adjuntos visibles de ambos lados.
- **2026-06-21** Caducidad por antigüedad + competencia por madurez (mig 054),
  reemplaza el oficial-first.
- **2026-06-15 → 06-17** Rediseño de Carga de precios de Compras A (tabla
  compacta, detalle con dispersión y globos por proveedor, dólar oficial,
  historial semanal — mig 050, anti-error de carga), rail global icon-only,
  Inter como fuente única; paridad local↔remoto = esquema + tracking.
- **2026-06-14** Flujo trunk-based sobre `main`; navegación derivada por
  área/rol; `CURRENT_STATE` como doc único.
- **2026-06-11 → 06-13** Supabase local para dev/E2E (egress), rediseño de OT
  (panel Solicitud de precio, rail, cómputo) y suite E2E al día.

## Antes de 2026-06

Cimientos: esquema base (migs 001–013), Compras B V1 (014–016), flujo OT ⇄
Compras A con resolución por identidad (021–031), compuestos y cascada de
precios (032–049). Ver `docs/CURRENT_STATE.md` §4 para el detalle por bloque.
