# Plan MVP — orch-build-mvp (ECC)

Fuente: `docs/ESPECIFICACION.md`. Tamaño: **grande** (doc de especificación,
dependencias nuevas, API pública, disparadores de seguridad).
Fases: 0 Intake → 1 Research → 2 Plan → GATE 1 → 3 Scaffold → 4 TDD →
5 Review (+ security-reviewer) → GATE 2 → 6 Commits.

## Decisiones fijas (del documento)

- Web en la nube, un enlace HTTPS, sin servidor local, sin modo offline.
- 3 perfiles (MOZO, HORNERO, CAJERO); el cajero administra usuarios. Sin admin aparte.
- 8 mesas + PARA LLEVAR. Una mesa = máximo un pedido abierto.
- Estados de preparación y de pago independientes.
- Precios por jornada; los pedidos conservan el precio con que se agregaron.
- Apertura obligatoria (efectivo, Yape, precios); sin caja abierta no hay ventas.
- Pagos divididos con suma exacta, vuelto en efectivo, sin cobros duplicados.
- Contingencia sin cocina ni mesa, contada en la fecha original.
- Cierre con cuadre efectivo/Yape, análisis automático y WhatsApp (wa.me).
- Nada se borra físicamente (pedidos, pagos, cierres); todo queda auditado.
- Cajero agrega platos sin límite; se cargan 1/2 pollo y pollo entero.
- Paleta: verde bosque, beige, madera (dorado de acento).

## Supuestos tomados (se pueden cambiar)

1. Número de pedido correlativo **por jornada** (1, 2, 3…); además ID único global.
2. Para llevar tiene su propio correlativo por jornada ("Para llevar #4").
3. En la apertura, todo producto activo necesita precio; los que no se venden
   ese día se marcan como no disponibles.
4. Recuperación de contraseña del cajero con **códigos de recuperación** de un
   solo uso generados en la instalación (sin servicio de correo = sin costo).
5. Primera cuenta de cajero con una **clave de instalación** (`SETUP_KEY`)
   configurada en el hosting; se desactiva sola cuando ya existe un cajero.
6. Si el mozo agrega productos a un pedido LISTO o ENTREGADO, vuelve a RECIBIDO
   con alerta "MODIFICADO" en cocina; el hornero marca "Visto".
7. Aumentar un producto ya enviado se registra como línea ADICIONAL; reducir o
   quitar se registra como CANTIDAD / ELIMINADO y alerta a cocina.
8. "Entregado" lo marca el mozo (o el cajero). Los listos nunca se ocultan solos.
9. Anular un cobro: solo cajero, con su contraseña y motivo; queda auditado.
10. Pedidos pendientes al cierre: constancia con motivo + contraseña; siguen
    abiertos y se cobran en la siguiente jornada. Borradores se descartan.
11. Contingencia se registra en la caja **abierta** de la fecha original.
12. Franjas horarias de 2 h que empiezan en hora impar (11–13 … 19–21), como el
    ejemplo del documento.
13. Movimientos extraordinarios no se borran; un error se corrige con otro
    movimiento.
14. El nombre del negocio está en una sola constante (logo: "Kocorokito",
    documento: "KOKOROKITO").

## task_list — slices verticales (cada uno funciona de punta a punta)

| # | Slice | Contenido | Pruebas |
|---|---|---|---|
| S0 | **Base (scaffold)** | Express + adaptador DB (Postgres en nube / PGlite local) + esquema + SSE + React/Vite con paleta. Instalación del primer cajero → login por perfil → sesión → cerrar sesión. | API: setup, login, permisos |
| S1 | **Usuarios** | Administrar usuarios, restablecer contraseña temporal, cambio obligatorio, activar/desactivar, cambiar mi contraseña, códigos de recuperación, auditoría. | API + permisos por rol |
| S2 | **Carta y apertura** | Categorías y productos (cajero crea sin límite), historial de precios, apertura (efectivo, Yape, precios del día, resumen, sin duplicados), 8 mesas. | API: apertura duplicada, precios |
| S3 | **Pedidos + cocina en vivo** | Mozo: mesas, para llevar, borrador, confirmar y enviar, adicionales, quitar, cantidades, observaciones, solicitar cuenta, entregado. Hornero: 3 columnas, nuevos destacados, modificaciones visibles. Tiempo real. | API: mesa única, precios congelados, log de cambios |
| S4 | **Caja y cobros** | Panel del cajero (mesas, pendientes, para llevar), cobro con pagos divididos, vuelto, anti-duplicado (idempotencia + índice único), anulación autorizada, cambio de precios en jornada, medios "otros". | API: doble cobro concurrente, suma exacta |
| S5 | **Cierre y reportes** | Contingencia, movimientos de dinero, cierre con cuadre y pendientes, análisis (ranking, ingresos, franjas, ticket), WhatsApp, reporte del día, historial y re-compartir. | API: cálculos de cuadre y análisis verificados a mano |
| S6 | **Calidad y entrega** | code-reviewer + security-reviewer, revisión visual (celular/tablet/PC), manuales (mozo, hornero, cajero), mantenimiento y respaldo, `render.yaml` y guía de despliegue. | E2E en navegador |

## Bucle interno

Recomendado: TDD por slice (pruebas de API con `node:test` + PGlite en memoria)
y verificación visual en el navegador integrado. El bucle GAN completo
(`/gan-build`) es opcional: es más lento y caro, se activa si se pide.

## Commits (GATE 2)

La carpeta aún no es un repositorio git. En el Gate 2 se propone `git init` y un
commit `feat:` por slice.
