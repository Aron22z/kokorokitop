# Despliegue en la nube (Render)

El sistema funciona como **un solo servicio web** con Node.js, que entrega la API y las pantallas, y una **base de datos PostgreSQL administrada**. No hay servidores locales en el restaurante: basta un navegador y conexión a internet.

## Costo mensual estimado

Precios de referencia: render.com/pricing y neon.com/pricing.

| Opción | Servicio web | Base de datos | Total aprox. |
|---|---|---|---|
| **Recomendada** | Render Starter (US$ 7) | Render Postgres Basic-256mb (US$ 6) | **≈ US$ 13/mes** |
| Económica | Render Starter (US$ 7) | Neon Free (US$ 0) | ≈ US$ 7/mes |

No use el plan **gratuito** del servicio web: se apaga cuando no hay uso, tarda en despertar y corta el tiempo real de cocina.

## Pasos (opción recomendada, con `render.yaml`)

1. **Suba el código a GitHub**, en un repositorio privado.
2. Cree una cuenta en **render.com** y registre un medio de pago.
3. En Render: **New → Blueprint**. Conecte su GitHub y elija el repositorio. Render lee `render.yaml` y propone crear:
   - `kokorokito`: servicio web Starter, región Virginia (EE. UU. este);
   - `kokorokito-db`: PostgreSQL Basic-256mb en la misma región.
4. Toque **Apply**. La primera compilación tarda unos minutos y ejecuta `npm ci --include=dev && npm run build`.
5. Cuando diga **Live**, abra la dirección del servicio (algo como `https://kokorokito.onrender.com`).
6. **Clave de instalación:** en Render → `kokorokito` → **Environment**, copie el valor de `SETUP_KEY`.
7. En el sistema, complete la **Instalación** con esa clave: se crea la **cuenta de gerencia**. **Guarde los 10 códigos de recuperación.**
8. Como gerencia, ponga los precios en **Carta y precios** y cree en **Usuarios** al cajero, los mozos y el hornero. Luego el cajero hace la **apertura de caja**.

> **Si el sistema ya estaba instalado sin gerencia** (versión anterior): todos siguen ingresando normal y la pantalla de ingreso muestra **Crear cuenta de gerencia**. Use la misma `SETUP_KEY`; los datos se conservan.

### Variables de entorno

| Variable | Valor | Para qué |
|---|---|---|
| `NODE_ENV` | `production` | Cookies seguras, HTTPS obligatorio, exige base de datos |
| `DATABASE_URL` | la crea Render | Conexión a PostgreSQL (red interna) |
| `SETUP_KEY` | la genera Render | Clave para crear la cuenta de gerencia |
| `BUSINESS_NAME` | `Kokorokito` | Nombre en pantallas y en el reporte de WhatsApp |
| `TZ` | `America/Lima` | Zona horaria (Perú) |

La base de datos y las tablas se crean solas al arrancar. Las actualizaciones del esquema son automáticas y no borran datos.

## Dominio propio (opcional)

En Render → `kokorokito` → **Settings → Custom Domains** agregue, por ejemplo, `pedidos.sudominio.com` y cree en su proveedor de dominio el registro CNAME que Render indique. El certificado HTTPS es automático.

## Actualizar el sistema

Cada cambio que se sube a la rama principal en GitHub se **despliega solo** (`autoDeploy`). Si algo sale mal, en Render → **Events** se puede volver a un despliegue anterior con **Rollback**.

## Alternativa sin tarjeta: Render Free + Neon Free (`render-free.yaml`)

1. Cree una cuenta en **neon.tech**, por ejemplo con GitHub. Luego cree un proyecto con estos datos:
   - nombre `kokorokito`;
   - región **AWS US East 1 (N. Virginia)**;
   - Postgres 17.
2. En **Connect**, copie la **connection string**. Empieza con `postgresql://` e incluye `sslmode=require`.
3. En Render vaya a **New → Blueprint**, elija el repositorio y, en **Blueprint Path**, escriba `render-free.yaml`.
4. Cuando Render pida `DATABASE_URL`, pegue la cadena de Neon y aplique.
5. Siga desde el paso 5 de la sección anterior.

Para pasar a pago más adelante, cambie en Render → `kokorokito` → **Settings → Instance Type** de Free a **Starter**. Los datos no se mueven: siguen en Neon.

Tenga en cuenta las limitaciones del plan gratuito de Neon:

- límites de almacenamiento y de horas de cómputo;
- la base se "duerme" cuando no hay uso, lo que agrega unos segundos al primer acceso;
- respaldos más cortos.

Por eso para el negocio se recomienda la opción de Render.
