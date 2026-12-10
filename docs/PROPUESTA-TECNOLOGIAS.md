# Propuesta de tecnologías y costos — Sistema Kokorokito

Fecha: diciembre 2026. Precios en dólares (USD) tal como los cobran los
proveedores; el equivalente en soles depende del tipo de cambio del día.

## 1. Tecnologías propuestas

| Parte | Tecnología | Por qué |
|---|---|---|
| Servidor (lógica, seguridad, cálculos de caja) | **Node.js + Express** | Estable, muy usado, corre en cualquier hosting en la nube. Toda regla de dinero se valida en el servidor, nunca solo en el celular. |
| Base de datos | **PostgreSQL administrado en la nube** | Base de datos profesional con transacciones: evita cobros duplicados y dos pedidos abiertos en la misma mesa a nivel de base de datos. Copias de seguridad automáticas del proveedor. |
| Tiempo real | **Server-Sent Events (SSE)** | Cocina, mozos y caja ven los cambios al instante sin recargar. No requiere servicios extra ni costo adicional. |
| Pantallas | **React + Vite** | Una sola aplicación web que se adapta a celular (mozo), pantalla horizontal (hornero) y computadora (cajero). Se abre con un enlace; no se instala nada. |
| Seguridad | Contraseñas con **hash scrypt**, sesiones individuales con cookie segura (HttpOnly, HTTPS), permisos por perfil, registro de auditoría | Cumple la sección 18 del documento. |
| WhatsApp | Enlace oficial **wa.me** / compartir del celular | Sin automatizaciones no oficiales ni WhatsApp Business API. El cajero elige el grupo y envía. |

No se instala ningún servidor en la pollería. Todo vive en internet y se
accede con un único enlace HTTPS desde cualquier celular, tablet o computadora.

## 2. Alojamiento recomendado: Render (todo en un solo proveedor)

| Servicio | Plan | Costo mensual aprox. |
|---|---|---|
| Aplicación web (siempre encendida, HTTPS incluido) | Render Web Service **Starter** | US$ 7 |
| Base de datos PostgreSQL | Render Postgres **Basic-256mb** | US$ 6 |
| **Total** | | **≈ US$ 13 / mes** |

- Incluye certificado HTTPS gratis y un enlace del tipo `https://kokorokito.onrender.com`.
- La base de datos de este tamaño alcanza para años de pedidos de una pollería.
- Copias de seguridad: la base de datos paga de Render incluye recuperación a un
  punto en el tiempo; además se documenta cómo sacar una copia manual (ver
  manual de mantenimiento).
- Se puede pagar con tarjeta de crédito/débito internacional.

## 3. Alternativa más económica

| Servicio | Plan | Costo mensual aprox. |
|---|---|---|
| Aplicación web | Render Web Service **Starter** | US$ 7 |
| Base de datos | **Neon Free** (1 GB) | US$ 0 |
| **Total** | | **≈ US$ 7 / mes** |

Desventaja: el plan gratis de Neon solo permite restaurar las últimas 6 horas y
guarda 1 copia (snapshot). Para un sistema de caja se recomienda la opción 2.

## 4. Opción solo para pruebas (no para operar)

Render Web Service gratis + Neon Free = US$ 0. El servidor gratis se "duerme"
tras 15 minutos sin uso y tarda cerca de un minuto en despertar: sirve para que
el dueño pruebe el sistema, no para atender clientes.

## 5. Costos opcionales

- Dominio propio (por ejemplo `kokorokito.com`): aprox. US$ 10–15 al año.
- No hay costo por usuario: se pueden crear todos los mozos, horneros y cajeros
  que se necesiten.

## 6. Fuentes de precios (verificar al contratar)

- Render: https://render.com/pricing
- Neon: https://neon.com/pricing
