# Manual del CAJERO

La pantalla del cajero está pensada para una **computadora**. El menú está a la izquierda y tiene tres grupos: **Operación**, **Caja** y **Administración**.

## 0. Instalación inicial (solo la primera vez)

1. Abra el enlace del sistema. Aparece **"Instalación inicial: cree el usuario cajero"**.
2. Escriba la **clave de instalación** (variable `SETUP_KEY`; vea DESPLIEGUE.md), su nombre, el usuario y la contraseña.
3. El sistema muestra **10 códigos de recuperación**. **Anótelos o imprímalos** y guárdelos en un lugar seguro: sirven para entrar si olvida la contraseña, y cada uno funciona una sola vez.

## 1. Rutina diaria

### 1.1 Apertura de caja (al empezar el día)

Menú **Caja → Apertura de caja**:

1. **Efectivo inicial**: el dinero con que empieza la caja.
2. **Saldo inicial de Yape**.
3. **Precios del día**: revise el precio de cada plato y bebida. Desmarque **Disponible hoy** si algo no se venderá.
4. **Agregar plato a la carta**: para un plato nuevo, por ejemplo "1/2 pollo" o "pollo entero". Puede agregar todos los que quiera.
5. Toque **Abrir caja**. Desde ese momento los mozos pueden tomar pedidos.

> Solo hay **una caja por día**. Una jornada cerrada no se vuelve a abrir.

### 1.2 Resumen del día

Muestra:

- la venta del día, el ticket promedio, el efectivo y el Yape esperados, y lo que falta cobrar;
- el **mapa de mesas**: toque una mesa ocupada para **cobrarla**;
- los **pendientes de cobro** (primero los que pidieron la cuenta) y las ventas por medio de pago.

**Reporte en vivo** muestra el análisis del día sin cerrar la caja.

### 1.3 Cobrar un pedido

Desde **Cobrar pedidos**, el mapa de mesas o **Pedidos del día**:

1. Revise los productos y el **total a cobrar**.
2. Elija el **medio de pago**: Efectivo, Yape, Plin, Tarjeta u otros que haya configurado.
3. En **efectivo**, escriba lo **recibido**, o use los botones Exacto, S/ 50, S/ 100…, y el sistema calcula el **vuelto**.
4. **Pago dividido:** toque **Dividir pago (agregar otro medio)**, por ejemplo S/ 30 en efectivo + S/ 21.50 por Yape. La suma debe ser **exactamente** el total: el sistema avisa "Falta" o "Excede".
5. Toque **Registrar cobro**. Aparece la confirmación con el **vuelto a entregar**.

**Cobros duplicados.** El sistema impide cobrar dos veces el mismo pedido, aunque se haga doble clic o falle internet.

**Pedidos en cocina.** Si cobra un pedido que **aún está en cocina**, sigue visible para el mozo y la cocina como "Cobrado", y la mesa se libera cuando el mozo lo entrega.

### 1.4 Pedidos del día

Use los filtros **Todos / En curso / Por cobrar / Cobrados / Anulados**. Al abrir un pedido verá:

- los productos;
- el **historial de cambios**: quién, qué y cuándo;
- los cobros.

Desde ahí también puede:

- **Anular pedido**: con un motivo. Es lo que debe hacer cuando el mozo pide anular algo ya entregado.
- **Anular un cobro**: requiere **su contraseña** y un **motivo**. El pedido vuelve a "por cobrar". Queda en la auditoría.

### 1.5 Movimientos de caja

Para registrar **salidas**, como compras o retiros, e **ingresos** extra. Indique:

- el tipo (Ingreso o Salida);
- el medio: efectivo, Yape u otro;
- el importe;
- el motivo.

Los movimientos entran en el cuadre del cierre.

### 1.6 Ventas por talonario (contingencia)

Si alguna venta se anotó en el **talonario de papel**, por ejemplo durante un corte de internet, regístrela aquí con:

- la **fecha y hora original** de la venta y el **número de talonario**;
- si fue mesa o para llevar;
- los productos, con el precio al que se vendieron;
- el cobro.

Estas ventas se suman al reporte en su horario real y figuran aparte como "ventas por talonario".

### 1.7 Cocina

Muestra la misma pantalla de cocina, por si necesita revisar o mover un pedido.

### 1.8 Cierre de caja (al terminar el día)

Menú **Caja → Cierre de caja**:

1. Revise la venta total y los **pedidos pendientes de cobro**. Lo ideal es cobrarlos todos con el botón **Cobrar**.
2. **Cuadre de dinero**: cuente el efectivo y escriba el **efectivo contado**; escriba también el **saldo final de Yape**. El sistema muestra al instante la diferencia: **Sobrante**, **Faltante** o **Coincide**.
3. Agregue observaciones si hace falta.
4. Si quedan **pedidos pendientes**, el sistema no deja cerrar sin una **constancia**: escriba el motivo, su contraseña y marque la autorización. Esos pedidos quedan para cobrarse en la siguiente jornada.
5. Toque **Cerrar caja** y confirme.

Los borradores que nunca se enviaron se descartan solos al cerrar.

### 1.9 Compartir el cierre por WhatsApp

Al cerrar se abre **"Compartir cierre por WhatsApp"** con el reporte ya escrito.

- **Abrir WhatsApp**: elija el contacto o grupo y envíe el mensaje.
- **Copiar texto** sirve para pegarlo donde quiera.
- Después confirme **"Sí, ya lo envié"**. Queda registrado cuántas veces se compartió.

En **Historial de cierres** puede volver a ver cualquier cierre, **Imprimir** o **Compartir** de nuevo. Un cierre **no se puede modificar**.

## 2. Administración

- **Carta y precios.**
  - Agregar platos y categorías, cambiar precios y marcar productos como disponibles o no.
  - Cada cambio de precio queda en su **historial**. Si cambia un precio con la caja abierta, solo afecta a los pedidos nuevos.
  - Activar o desactivar **medios de pago**, o agregar otros. Efectivo siempre está activo.
- **Usuarios.**
  - Crear mozos, horneros y cajeros con una **contraseña temporal**; la persona la cambia en su primer ingreso.
  - **Editar** nombre o perfil.
  - **Clave**: restablece la contraseña de alguien que la olvidó.
  - **Desactivar** a quien ya no trabaja. Los usuarios no se borran, para conservar el historial.
- **Auditoría.** Registro de todo lo importante:
  - ingresos al sistema e intentos fallidos;
  - aperturas, cierres y movimientos;
  - anulaciones y cambios de precios;
  - usuarios y contraseñas.
- **Mi cuenta.** Cambiar su contraseña y ver cuántos **códigos de recuperación** le quedan. Puede generar códigos nuevos con su contraseña; los anteriores dejan de servir.

## 3. Si olvida su contraseña

En la pantalla de ingreso: **CAJERO → ¿Olvidó su contraseña?**. Escriba su usuario, uno de sus **códigos de recuperación** y la nueva contraseña.

Si ya no tiene códigos, hay dos caminos:

- otro usuario cajero puede restablecer su contraseña en **Usuarios**;
- si no hay otro cajero, siga el procedimiento de MANTENIMIENTO.md.

## 4. Seguridad

- No comparta su contraseña. Cada persona debe tener su propio usuario.
- Cierre sesión (**Salir**) si deja la computadora sin vigilancia.
- Tras varios intentos fallidos de contraseña, el sistema bloquea ese ingreso o confirmación durante 15 minutos.
