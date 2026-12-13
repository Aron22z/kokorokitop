# Manual de GERENCIA

Gerencia **administra el negocio**: la carta y los precios, los usuarios, el historial de cierres y la auditoría. También mira el día **en vivo**. No opera la caja: la apertura, los cobros y el cierre los hace el **cajero**.

Funciona en la **computadora** y también en el **celular**. En el celular, el menú aparece como botones arriba de la pantalla.

## 0. Instalación (solo la primera vez)

1. Abra el enlace del sistema. Aparece **"Instalación: cree la cuenta de gerencia"**.
2. Escriba la **clave de instalación** (variable `SETUP_KEY`; vea DESPLIEGUE.md), su nombre, el usuario y la contraseña.
3. El sistema muestra **10 códigos de recuperación**. **Anótelos o imprímalos** y guárdelos en un lugar seguro: sirven para entrar si olvida la contraseña, y cada uno funciona una sola vez.

> Si el sistema ya estaba en uso sin cuenta de gerencia, la pantalla de ingreso muestra **Crear cuenta de gerencia**. Se usa la misma clave de instalación y no se pierde nada.

## 1. Antes del primer día

1. **Carta y precios**: ponga el precio de cada plato y de cada tamaño de bebida (**Vaso**, **1 L** y **1.5 L**). Lo que no se vende, desmárquelo en **Disponible**.
2. **Usuarios → Nuevo usuario**: cree al **cajero**, a los **mozos** y al **hornero**, cada uno con una **contraseña temporal**. Cada persona la cambia en su primer ingreso.
3. Avise al cajero que ya puede **abrir la caja**.

> El cajero **no puede abrir la caja** si hay un producto disponible sin precio. En el **Resumen** verá cuáles faltan.

## 2. Resumen del día

Muestra el estado de la caja y, si está abierta, el **reporte en vivo**, que se actualiza solo con cada cobro:

- venta total, pedidos cobrados y ticket promedio;
- ventas por medio de pago y el **cuadre de dinero** esperado (efectivo y Yape);
- productos vendidos, los más vendidos y los horarios de mayor venta.

**Reporte para imprimir** abre el mismo reporte listo para imprimir.

## 3. Historial de cierres

Lista todas las jornadas con su venta, sus pedidos y las diferencias de efectivo y de Yape. Toque una jornada para ver su reporte completo, **Imprimirlo** o **Compartirlo por WhatsApp**. Un cierre **no se puede modificar**.

## 4. Carta y precios

- **Agregar plato**: para platos, categorías o tamaños nuevos, sin límite. Para un tamaño nuevo de bebida use el nombre con un punto medio, por ejemplo `Inca Kola · 1 L`; así el mozo lo ve con el tamaño resaltado.
- **Editar**: cambia el nombre, la categoría o el precio.
- **Precios**: muestra el **historial** de cambios de precio de ese producto, con quién lo cambió y cuándo.
- Si cambia un precio **con la caja abierta**, solo afecta a los pedidos nuevos y queda en el reporte del día.
- **Medios de pago**: active, desactive o agregue otros. El efectivo siempre está activo.

> El cajero solo puede marcar un producto como **agotado o disponible** durante el día. No cambia precios.

## 5. Usuarios

- **Nuevo usuario**: perfil Mozo, Hornero, Cajero o Gerencia, con una contraseña temporal.
- **Editar**: nombre, usuario o perfil.
- **Clave**: restablece la contraseña de alguien que la olvidó. La persona recibe una contraseña temporal y debe cambiarla al ingresar.
- **Desactivar**: para quien ya no trabaja. Los usuarios no se borran, para conservar el historial.

Siempre debe quedar al menos **una cuenta de gerencia activa**.

## 6. Auditoría

Registro de todo lo importante:

- ingresos al sistema e intentos fallidos;
- aperturas, cierres y movimientos de caja;
- anulaciones de pedidos y de cobros;
- cambios de precios;
- usuarios y contraseñas.

## 7. Mi cuenta y recuperación

En **Mi cuenta** puede cambiar su contraseña y ver cuántos **códigos de recuperación** le quedan. Puede generar códigos nuevos con su contraseña; los anteriores dejan de servir.

**Si olvida su contraseña:** en la pantalla de ingreso toque **GERENCIA → ¿Olvidó su contraseña?** y escriba su usuario, uno de sus códigos y la nueva contraseña. Si ya no tiene códigos y no hay otra cuenta de gerencia, siga el procedimiento de MANTENIMIENTO.md.

## 8. Seguridad

- No comparta su contraseña. Cada persona debe tener su propio usuario.
- Cierre sesión (**Salir**) si deja el equipo sin vigilancia.
- Tras varios intentos fallidos de contraseña, el sistema bloquea ese ingreso o confirmación durante 15 minutos.
