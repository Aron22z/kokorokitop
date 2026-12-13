# ESPECIFICACIÓN — SOFTWARE WEB PARA POLLERÍA KOKOROKITO

> Documento fuente entregado por el cliente (Junior), más los pedidos adicionales
> enviados por WhatsApp (sección 0). Es la referencia única para el desarrollo.

## 0. PEDIDOS ADICIONALES DEL CLIENTE (WhatsApp, posteriores al documento)

### 0.1 Paleta de colores
"De preferencia esta paleta. Entre ese tipo de verde, beiges y amaderado."
Referencia: logo con verde bosque oscuro de fondo, letras beige/crema, detalles
dorados y una variante con fondo de listones de madera cálida. Mascota: pollito
amarillo. Usar verdes oscuros, beiges y tonos madera en toda la interfaz.

Nota: el logo dice "Kocorokito" y el documento dice "KOKOROKITO". El nombre
debe quedar en una sola constante configurable para corregirlo fácilmente.

### 0.2 El cajero puede agregar platos a la carta, sin límite
"Ponle la opción solo para el usuario cajero de agregar plato a la carta. Aparte
de que cada día el cajero va a definir el precio de venta de los productos, que
pueda también agregar más productos. Falta agregar medio pollo y su precio y
pollo entero. Mejor dejarlo abierto para que pueda agregar más platos y sus
precios. Sin límite de creación de platos."

Requisitos derivados:
- Solo el perfil CAJERO puede crear productos/platos (nombre, categoría, precio).
- Sin límite de cantidad de productos ni de categorías.
- Cargar inicialmente también "1/2 pollo a la brasa" y "Pollo entero a la brasa"
  (precio por configurar).
- Los productos creados entran en la configuración diaria de precios y en los
  reportes igual que los iniciales.
- No se eliminan físicamente: se pueden desactivar.

---

## 1. OBJETIVO DEL PROYECTO

Desarrollar un sistema web de gestión de pedidos, cocina y caja para la pollería
KOKOROKITO. Sencillo, rápido, intuitivo y funcional. Tres perfiles:

1. MOZO: registra y administra los pedidos de los clientes.
2. HORNERO: recibe los pedidos y controla su preparación.
3. CAJERO: administra los usuarios, visualiza los pedidos, configura los precios
   diarios, registra pagos, realiza la apertura y cierre de caja y genera
   reportes de ventas.

El sistema genera un resumen diario de ventas y permite compartirlo por WhatsApp.

No desarrollar módulos de inventario, compras, proveedores, contabilidad ni
recursos humanos. Concentrarse en pedidos, cocina, administración básica de
usuarios, caja y análisis diario de ventas.

## 2. ARQUITECTURA Y FUNCIONAMIENTO GENERAL

Aplicación web alojada completamente en internet. Requisitos obligatorios:

- NO instalar ni utilizar servidores locales dentro de la pollería.
- NO utilizar una computadora del establecimiento como servidor.
- Base de datos alojada en la nube.
- Acceso mediante un único enlace HTTPS.
- Compatible con celulares, tablets y computadoras; interfaz adaptable.
- Varios usuarios simultáneos.
- Pedidos actualizados en tiempo real.
- Información almacenada permanentemente en la nube.
- Idioma español. Soles peruanos (S/). Zona horaria Lima, Perú (UTC-5).

Funciona mientras exista internet. Si se interrumpe la conexión:
- Los trabajadores usan talonarios físicos de contingencia.
- No se pueden registrar pedidos sin conexión.
- Los pedidos existentes permanecen guardados en la nube.
- Al volver internet, el cajero registra las ventas de los talonarios.
- Las ventas de contingencia se identifican como tales.
- Los pedidos ingresados después no vuelven a cocina ni generan cobros duplicados.

No desarrollar funcionamiento offline ni servidores locales.

## 3. ADMINISTRACIÓN DE USUARIOS Y CONTRASEÑAS

Administración a cargo del cajero. No crear un cuarto perfil de administrador.

Funcionamiento inicial: durante la instalación se crea la primera cuenta de
CAJERO mediante un procedimiento seguro de configuración inicial. Luego el cajero
accede a ADMINISTRAR USUARIOS.

El cajero puede: crear usuarios (MOZO, HORNERO, otros CAJERO), asignar nombres de
usuario y contraseñas iniciales, modificar datos, cambiar contraseñas,
restablecer contraseñas olvidadas, activar/desactivar usuarios, consultar los
usuarios registrados. Cada trabajador tiene su propia cuenta; no hay contraseña
compartida.

Restablecimiento: ADMINISTRAR USUARIOS → seleccionar trabajador → RESTABLECER
CONTRASEÑA → contraseña temporal → se comunica en privado → el trabajador debe
cambiarla en su siguiente ingreso.

El cajero cambia su propia contraseña desde su perfil. Si el cajero olvida su
contraseña: mecanismo seguro de recuperación por correo o por código de
recuperación configurado durante la instalación inicial.

Mozo y hornero no administran cuentas de otros.

Pantalla de ingreso con tres opciones: INGRESAR COMO MOZO / HORNERO / CAJERO.
Luego usuario y contraseña.

## 4. PERFIL MOZO (optimizado para celular)

Funciones: ver las 8 mesas; identificar ocupadas/disponibles; seleccionar mesa;
crear pedidos para mesa y para llevar; consultar menú y precios vigentes;
seleccionar productos; cantidades; observaciones; guardar borrador; confirmar y
enviar; consultar pedidos realizados; agregar productos a pedidos existentes;
eliminar productos; modificar cantidades; consultar importes; solicitar la cuenta.

Pedido en BORRADOR se modifica libremente. Al CONFIRMAR Y ENVIAR: se guarda,
recibe número correlativo, aparece al hornero y al cajero (pendiente de cobro),
se registra usuario, fecha y hora.

Si se modifica un pedido ya enviado, los cambios se reflejan en cocina y caja.
Los productos adicionales se identifican claramente. Los productos eliminados
generan una notificación visible para el hornero. Toda modificación guarda:
usuario, fecha y hora, producto, cantidad anterior, cantidad nueva, tipo.
No se modifican pedidos cobrados.

## 5. PERFIL HORNERO (pantalla horizontal)

Tarjetas con: número de pedido, mesa o PARA LLEVAR, hora de recepción, mozo,
productos, cantidades, observaciones, adicionales, cancelados.
Estados: RECIBIDO → EN PREPARACIÓN → LISTO, con botones; en tiempo real.
Tres columnas: Recibidos / En preparación / Listos. Destacar pedidos nuevos.
No eliminar automáticamente los listos. Mostrar claramente las modificaciones.

## 6. PERFIL CAJERO (optimizado para computadora)

Secciones: apertura de caja, pedidos pendientes, cobros, administración de
precios (y productos, ver 0.2), administración de usuarios, ventas de
contingencia, cierre de caja, reportes diarios, historial de cierres.

Pantalla principal: 8 mesas (ocupadas/disponibles), pedidos para llevar,
pendientes de cobro, importe total, estado de preparación. Cada pedido muestra:
número, mesa, productos, cantidades, importes, total pendiente, hora, mozo.

## 7. MENÚ Y PRODUCTOS

Iniciales: POLLOS A LA BRASA: 1/4 de pollo (S/ 12.50 de referencia), 1/2 pollo
y pollo entero (por configurar, ver 0.2). BEBIDAS: chicha morada, limonada
frozen, limonada de hierba luisa, maracuyá, aguaymanto (por configurar).

El cajero modifica precios de TODOS los productos. Precios se configuran en la
apertura y se pueden cambiar durante la jornada. Cada cambio registra producto,
precio anterior, nuevo, usuario, fecha y hora. Los cambios solo aplican a
productos agregados después; los pedidos anteriores conservan su precio.

## 8. APERTURA DIARIA DE CAJA (obligatoria)

ABRIR CAJA antes de registrar ventas. Datos: A) fondo inicial en efectivo;
B) saldo inicial de Yape; C) configuración y confirmación de precios del día
(precargados con los anteriores). Resumen: fecha, cajero, efectivo inicial, Yape
inicial, precios. Botón CONFIRMAR APERTURA. Guardar fecha/hora. No permitir
aperturas duplicadas para la misma caja y jornada. No permitir ventas normales
sin caja abierta.

## 9. REGISTRO DE PAGOS

Medios: efectivo, Yape, Plin, tarjeta, otros configurables. Pagos divididos; la
suma debe coincidir exactamente con el total. En efectivo: importe recibido y
vuelto. Al completar: PAGADO, registrar cada medio, cajero, fecha y hora, cerrar
pedido, liberar mesa. No cobrar dos veces. No eliminar pagos sin autorización.

## 10. IDENTIFICACIÓN Y ORGANIZACIÓN DE PEDIDOS

Mesas 1 a 8. Para llevar: identificados PARA LLEVAR, número correlativo, no
ocupan mesa. Una mesa no puede tener dos pedidos abiertos a la vez; se agregan
productos al existente. Identificador único por pedido.

## 11. ESTADOS

Preparación: Borrador, Recibido, En preparación, Listo, Entregado.
Pago: Pendiente de pago, Pagado. Son independientes; listo ≠ pagado.

## 12. VENTAS DE CONTINGENCIA (solo cajero)

Campos: fecha y hora original, referencia del talonario, mesa o PARA LLEVAR,
productos, cantidades, precio aplicado, total, medios de pago, observaciones.
Guardar fecha/hora de la venta y de ingreso. Identificar como VENTA DE
CONTINGENCIA. No enviar a cocina, no generar comandas, no ocupar mesas, no
duplicar cobros. Incluir en el cierre y reportes de la fecha original.

## 13. CIERRE DIARIO Y CUADRE

A) Resumen de apertura. B) Ventas por medio de pago (pagos divididos repartidos).
C) Efectivo esperado = inicial + ventas efectivo + ingresos − retiros/salidas.
Yape esperado = inicial + ventas Yape + ingresos − salidas Yape. Movimientos
extraordinarios (importe, medio, motivo) auditados.
D) Conteo real: efectivo contado, saldo final Yape, observaciones. Mostrar
esperado, contado/informado, diferencia; sobrante / faltante / coincide.
E) Resumen general (fecha, cajero, horas, iniciales, total ventas, pedidos
cobrados, por medio, cuadres, diferencias, movimientos, contingencia).
No cerrar silenciosamente con pedidos pendientes: advertencia y resolver o dejar
constancia autorizada. Guardar el reporte permanentemente; no modificar cierres.

## 14. ANÁLISIS AUTOMÁTICO

Sin IA externa; solo datos reales. A) Ranking por cantidad (top 3 y general) con
cantidad e importe. B) Ranking por ingresos. C) Franjas de 2 horas: pedidos,
total, productos top; usar hora de confirmación y de adicionales; en
contingencia, hora del talonario. D) Ticket promedio = total cobrado / pedidos
cobrados. E) Comentario automático sin inventar tendencias.

## 15. COMPARTIR CIERRE POR WHATSAPP (obligatorio)

Botón COMPARTIR CIERRE POR WHATSAPP: generar mensaje con resumen y cuadre; abrir
compartir del dispositivo o WhatsApp (WhatsApp Web en PC) con el texto listo; el
cajero elige el grupo y confirma. No afirmar que se envió hasta que el cajero lo
confirme. Sin automatizaciones no oficiales ni WhatsApp Business API. El cierre
queda guardado aunque no se comparta. Se puede volver a compartir sin duplicar.

Formato del mensaje: CIERRE DIARIO - KOKOROKITO / Fecha / Cajero / APERTURA DE
CAJA / RESUMEN DE VENTAS / VENTAS POR MEDIO DE PAGO / CUADRE DE DINERO /
PRODUCTOS VENDIDOS / PRODUCTOS MÁS VENDIDOS / HORARIOS DE MAYOR VENTA / TICKET
PROMEDIO / ANÁLISIS DEL DÍA / Ventas registradas mediante talonarios / Fin del
reporte. Legible en celular.

## 16. HISTORIAL DE CIERRES

Seleccionar fecha; ver apertura, cierre, ventas por producto, medios de pago,
diferencias, análisis; volver a compartir. Conservar precios de cada fecha.

## 17. DISEÑO

MOZO (celular): ocho mesas, ocupadas/disponibles, para llevar; pedido con
categorías, botones grandes, cantidades, observaciones, total, guardar borrador,
confirmar y enviar. HORNERO (horizontal): tres columnas. CAJERO (computadora):
todas sus secciones. Facilitar operaciones y reducir errores.

## 18. SEGURIDAD

Autenticación segura, contraseñas con hash, permisos por perfil, sesiones
individuales, registro de operaciones, historial de modificaciones, copias de
seguridad en la nube, protección contra pedidos y cobros duplicados, registro de
aperturas, cierres, cambios de precio, contraseñas y usuarios. No eliminar
físicamente pedidos, pagos ni cierres.

## 19–20. FASES Y ENTREGA

Fases 1–6 (base, menú/mesas/apertura, pedidos/cocina/tiempo real, caja/pagos,
contingencia/cierre/reportes/WhatsApp, pruebas). Entregar: app desplegada,
código fuente, base en la nube, enlace, configuración inicial del cajero,
usuarios, productos y precios, manuales de mozo, hornero y cajero,
instrucciones de mantenimiento y respaldo. Antes de desarrollar, presentar
tecnologías y costos de alojamiento. Priorizar simplicidad, confiabilidad,
rapidez y facilidad de uso.

## Cambios pedidos por el cliente (12/12/2026)

1. Nuevo perfil **GERENCIA**; en total hay 4 perfiles: mozo, cajero, hornero y gerencia.
2. Bebidas en **vaso**, **1 litro** y **1 litro y medio**.
3. El cajero **no cambia precios**: eso es de gerencia.
4. El cajero solo ve lo de caja: apertura, cobros, movimientos, talonarios, cierre y cuadre.
5. Pasan a gerencia el historial de cierres y cuadres, la carta de precios, la auditoría y la recuperación de cuenta.
