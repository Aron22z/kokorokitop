# Mantenimiento y respaldos

## 1. Respaldos

### Automáticos

Las bases **Render Postgres** de pago incluyen copias automáticas con **recuperación a un punto en el tiempo**. Revise en Render → `kokorokito-db` → **Recovery** cuántos días cubre su plan. Desde ahí se puede restaurar la base a un momento anterior, creando una base nueva.

### Manual semanal (recomendado)

Guarde además una copia propia fuera de Render, por ejemplo en Google Drive. La base está cerrada a internet (`ipAllowList: []`), así que hay que abrirla un momento:

1. Render → `kokorokito-db` → **Networking / Access Control** → agregue su IP actual.
2. Copie la **External Database URL** de la sección *Connections*.
3. En una computadora con PostgreSQL instalado, ejecute `pg_dump` en el formato comprimido propio de PostgreSQL:

   ```powershell
   pg_dump "EXTERNAL_DATABASE_URL" -Fc -f kokorokito-2026-12-10.dump
   ```

4. **Quite su IP** de la lista de acceso.
5. Guarde el archivo `.dump` en un lugar seguro. Contiene datos del negocio.

### Restaurar una copia

Hágalo de preferencia en una **base nueva**, no en la que está en uso:

```powershell
pg_restore --clean --if-exists --no-owner -d "URL_DE_LA_BASE_DESTINO" kokorokito-2026-12-10.dump
```

Luego apunte `DATABASE_URL` del servicio web a esa base y redepliegue.

## 2. Monitoreo

- **Estado:** `https://SU-DIRECCION/healthz` responde `{"ok":true}` si el servidor y la base funcionan. Render lo usa solo para reiniciar el servicio si falla.
- **Registros (logs):** Render → `kokorokito` → **Logs**. Ahí aparecen los errores del servidor.
- **Espacio en disco:** revise en `kokorokito-db` el uso de almacenamiento cada mes. Los datos nunca se borran, a propósito, para conservar el historial y la auditoría. Si se acerca al límite, amplíe el plan.

## 3. Contraseñas

| Situación | Qué hacer |
|---|---|
| Un mozo, hornero o cajero olvidó su clave | Gerencia → **Usuarios → Clave** (contraseña temporal) |
| Gerencia olvidó su clave | Ingreso → GERENCIA → **¿Olvidó su contraseña?** con un código de recuperación |
| Gerencia no tiene códigos y no hay otra cuenta de gerencia | Ver abajo |

Para el último caso, abra en Render → `kokorokito` → **Shell** y ejecute:

```powershell
npm run reset-password -- USUARIO
```

El comando:

- muestra una **contraseña temporal**, una sola vez;
- reactiva al usuario si estaba desactivado;
- cierra sus sesiones abiertas;
- deja constancia en la auditoría.

Al ingresar, la persona debe cambiarla. Luego conviene generar códigos de recuperación nuevos en **Mi cuenta**.

### Administrador del sistema

Entra a los cuatro perfiles y cambia entre ellos con la barra superior. Ingreso → **Acceso de administrador**. Solo se crea desde Render → `kokorokito` → **Shell**:

```powershell
npm run create-admin -- USUARIO "Nombre completo"
```

Muestra una contraseña temporal una sola vez. Gerencia ve la cuenta en **Usuarios**, pero no puede cambiarla. Todo lo que hace queda en la auditoría con su nombre.

## 4. Cambios de configuración

- **Nombre del negocio:** variable `BUSINESS_NAME`. Cambie el valor en Render → Environment y se reinicia solo. El logo de la marca dice "Kocorokito" y la especificación "KOKOROKITO"; confirme con el cliente la ortografía correcta.
- **Número de mesas:** constante `MESAS` en `server/config.js` (8).
- **Platos, tamaños, precios y medios de pago:** desde la pantalla de gerencia (**Carta y precios**); no requiere programar.

## 5. Desarrollo local (para el programador)

Requisitos: Node.js 20.19 o superior.

```powershell
npm install
```

```powershell
npm run dev
```

```powershell
npm run dev:web
```

- `npm run dev` levanta la API en `http://localhost:3000` con una base local PGlite en `./.data/pglite`. No requiere instalar PostgreSQL.
- `npm run dev:web` levanta la interfaz con recarga en vivo en `http://localhost:5173`.
- Pruebas automáticas (45, con base en memoria): `npm test`.
- Compilar la interfaz para producción: `npm run build`.

### Antes de subir un cambio

1. `npm test` debe pasar completo.
2. `npm run build` debe compilar sin errores.
3. Revise `npm outdated` una vez al mes y actualice con cuidado, volviendo a correr las pruebas.

## 6. Reglas de integridad que no se deben desactivar

La base de datos impide:

- **borrar** pedidos, pagos, usuarios, movimientos o auditoría; solo se anulan o desactivan;
- **modificar un cierre** de caja ya hecho, o el importe de un pago registrado;
- **dos pedidos abiertos en la misma mesa** y **dos cobros del mismo pedido**.

Estas reglas protegen el dinero y el historial. No las quite para "arreglar" datos: corrija siempre con una anulación o un movimiento de caja, que quedan registrados.
