# Kokorokito · Sistema de pedidos, cocina y caja

Sistema web en la nube para la pollería **Kokorokito**. Tiene tres perfiles:

| Perfil | Dispositivo | Qué hace |
|---|---|---|
| **Mozo** | Celular | 8 mesas y para llevar, borradores, confirmar y enviar con número correlativo, modificaciones registradas, entregar, pedir la cuenta |
| **Hornero** | Pantalla horizontal | Tablero en tiempo real: Recibidos → En preparación → Listos, avisos de pedidos modificados o anulados, sonido |
| **Cajero** | Computadora | Apertura con precios del día, cobros con pago dividido y vuelto, talonarios, movimientos, cierre con cuadre, reporte por WhatsApp, historial, carta, usuarios y auditoría |

## Tecnología

- **Servidor:** Node.js + Express 5, PostgreSQL (`pg`), tiempo real con Server-Sent Events.
- **Interfaz:** React 19 + Vite. Estilos propios con la paleta del cliente: verde, beige, madera y dorado.
- **Seguridad:**
  - contraseñas con scrypt, sesiones HttpOnly y protección CSRF;
  - roles por endpoint, límite de intentos y auditoría;
  - sin borrados físicos: los triggers de la base lo impiden.
- **Dinero** en céntimos enteros, cobros idempotentes y concurrencia optimista. Horario de **America/Lima**.

## Documentación

- [Despliegue en Render](docs/DESPLIEGUE.md)
- [Mantenimiento y respaldos](docs/MANTENIMIENTO.md)
- [Manual del mozo](docs/MANUAL-MOZO.md)
- [Manual del hornero](docs/MANUAL-HORNERO.md)
- [Manual del cajero](docs/MANUAL-CAJERO.md)
- [Especificación original](docs/ESPECIFICACION.md) · [Plan del MVP](docs/PLAN-MVP.md) · [Propuesta de tecnologías](docs/PROPUESTA-TECNOLOGIAS.md)

## Comandos

| Comando | Para qué |
|---|---|
| `npm install` | Instalar dependencias |
| `npm run dev` | API local en :3000, con base PGlite en `./.data` |
| `npm run dev:web` | Interfaz con recarga en vivo en :5173 |
| `npm test` | Pruebas automáticas |
| `npm run build` | Compilar la interfaz (`web/dist`) |
| `npm start` | Producción (requiere `DATABASE_URL`) |
| `npm run reset-password -- usuario` | Restablecer una contraseña desde la consola |

## Estructura

```
server/   API: app.js, auth.js, schema.sql (tablas + reglas), routes/, services/ (reporte, WhatsApp)
web/      Interfaz React (src/) y archivos públicos
test/     Pruebas de punta a punta de la API (PGlite en memoria)
docs/     Especificación, manuales y guías
```
