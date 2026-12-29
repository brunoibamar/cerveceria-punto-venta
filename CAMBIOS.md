# Cambios para las pruebas en Android

## Versión 3.6.10: sugerencias de compra en Surtidos

- Una campanita «Sugerencias» en Surtidos abre la pantalla «Qué pedir». Ventas queda igual que antes.
- El cálculo prueba cuatro métodos con las ventas pasadas de cada producto y usa el que mejor acierta. Muestra la probabilidad de agotarse y su error promedio.
- Con más de un año de ventas compara las mismas fechas del año anterior y lo ajusta a lo que el negocio vende hoy. Las fiestas se calculan solas para cualquier año.
- Cuenta fechas de México y Xochimilco. Sus porcentajes empiezan como estimados y se corrigen con las ventas de la tienda. La ley seca publicada se propone por barrio y solo cuenta si el dueño la confirma.
- Las fechas de ley seca están en `services/restock-calendar.js` (lista `DRY`) y deben actualizarse cuando la alcaldía publique nuevas.
- El cálculo solo lee ventas, productos y surtidos. Guarda únicamente su configuración en `cerveceria_restock_v1`, incluida en el respaldo. No envía pedidos ni cambia existencias.

## Versión 3.6.8: existencias en cartones en la pantalla de ventas

- La tarjeta del producto y el indicador del ticket muestran cartones completos y piezas sueltas usando las unidades por cartón del producto.
- Por ejemplo, 1799 piezas de un producto de 12 por cartón aparecen como 149 cartones + 11 pzas; al agregar 12 al ticket quedan 148 cartones + 11 pzas.

## Versión 3.6.7: cajas restantes en el ticket

- El indicador convierte las existencias restantes en cajas según las piezas por cartón del producto; si sobran piezas sueltas, las muestra junto a las cajas completas.
- Los productos sin piezas por caja configuradas conservan el indicador en piezas para evitar una conversión incorrecta.

## Versión 3.6.6: existencias restantes en el ticket

- Cada producto del ticket muestra las piezas que quedarían al cobrar, junto a los controles de cantidad.
- Suma las piezas frías y al tiempo del mismo producto y actualiza el indicador al cambiar cantidades o completar cartones.
- La vista previa no modifica el inventario; el descuento sigue ocurriendo al registrar la venta.

## Versión 3.6.5: lector de cámara compartido

- Ventas y alta de productos solicitan la misma cámara trasera y resolución preferida de 1920 × 1080; el teléfono puede negociar una resolución menor.
- Lectura normal e invertida, compensación de sombras y contraste local por canales de color para etiquetas sobre vidrio. Alterna encuadre completo y central, y orientación horizontal/vertical.
- Busca formatos comerciales 1D (EAN, UPC, Code 128/39/93, ITF y Codabar), sin gastar cada cuadro en búsquedas de QR. Procesa los cuadros en serie y conserva las validaciones del decodificador.
- Ventas incluye un control de luz, como inventario, cuando el teléfono y navegador lo permiten. Enfoque continuo opcional sin bloquear teléfonos incompatibles.
- Evita aperturas simultáneas y libera la cámara al cerrar o fallar la reproducción. Mantiene modo continuo y su intervalo contra lecturas repetidas.
- No migra, borra ni modifica datos guardados, credenciales ni sincronización. Las imágenes se procesan localmente y no se almacenan ni envían.
- Pruebas con EAN-13 generado: normal, invertido, vertical, bajo contraste y fondo ámbar con sombras. La lectura de botellas físicas aún requiere validación en el Android del cliente; reflejos, desenfoque o códigos dañados pueden impedirla.

## Versión 3.4: venta local y supervisor unidos

- Ajustes → Vincular ventas e inventario autoriza la terminal una vez con una sesión técnica de Supabase Auth.
  Esa identidad no es administradora ni lectora del negocio; solo puede entregar datos de su instalación.
  La sesión humana del administrador se cierra al terminar el alta. No se guardan su contraseña ni su sesión.
- Las ventas locales guardan el envío pendiente dentro de la misma operación que el ticket y el stock.
  Se envían con administrador o empleado, después del corte y al volver a abrir el POS, sin publicar cada venta.
- Los envíos incluyen cantidades en piezas, precios y costos históricos, forma de pago, responsable y turnos.
  El saldo enviado ya contiene el descuento local: el servidor no descuenta otra vez las piezas.
- El alta recupera tickets del historial y de cortes anteriores del dispositivo. Los UUID y las claves de origen
  evitan duplicados, incluso si una respuesta se pierde o se repite el alta de la misma instalación.
- El supervisor integra los tickets de terminal con los de caja compartida en reportes e historial y muestra
  cuándo llegó el último envío. El administrador puede revocar la terminal desde Ajustes de nube.
- Sin internet no existe actualización en vivo: los datos quedan pendientes en el dispositivo y se reintentan.
  Si otra caja modifica el inventario de nube, el envío se detiene para revisar el conflicto.
- `actualizar.html` instala la versión actual sin borrar inventario, ventas ni accesos locales.

Las notas de versiones anteriores siguientes describen etapas previas de la integración.

## Versión 3.3: presentación, inventario vinculado y cámara

- Panel remoto con tarjetas, acentos ámbar, tablas y jerarquía visual adaptada a Android.
- Ajustes → Vincular inventario con nube permite autorizar un dispositivo como origen del catálogo.
  La primera publicación requiere iniciar sesión como administrador de nube y aceptar publicar el catálogo local.
  Las modificaciones posteriores de productos, existencias y ciclos se envían automáticamente con internet.
  El envío opera durante la sesión local de administrador y requiere autorizar de nuevo tras cerrar o recargar.
  No se conserva una sesión administradora de nube ni se habilita escritura sin autenticación.
  Una cola persistente conserva envíos pendientes. Los conflictos con cambios remotos se detienen para revisión.
- La vinculación no se permite en `?demo=1`. No transfiere contraseñas locales ni tickets de ventas locales.
  Si no se ha vinculado el teléfono, el supervisor conserva el inventario previo de nube.
- El lector reutiliza un único stream y prueba luminancia normal e invertida con enfoque continuo cuando se admite.
  Mantiene el flash de Inventario y avisa si varios productos comparten el mismo código de barras.
- Pruebas sintéticas verifican EAN-13 normal/invertido y reintentos del espejo; es necesaria prueba física en Android.
  Validación de esta versión: 66 pruebas locales aprobadas y comprobación SQL de conflictos/reintentos con reversión.

## Accesos y operación local

- Administrador con NIP táctil y empleados con nombre y contraseña.
- Gestión de accesos desde Ajustes y responsable registrado en las ventas.
- Mega Corona como único producto inicial de pruebas, sin sobrescribir cambios posteriores.
- Inventario esperado en la captura del conteo: inicial + surtidos − estimado de ventas.
- Hielo y vapor por partida marcada como Frío, sin afectar otras partidas ni el ticket completo.
- Tarjeta y pagos mixtos con tarjeta sin referencia obligatoria ni ventana adicional de verificación.
  Las transferencias mantienen la verificación manual. No hay validación bancaria automática.

## Caja compartida y Supabase

- Entrada `nube.html`, con autenticación directa mediante Supabase Auth.
- Acceso «Entrar como supervisor» desde el login y desde el aviso de caja abierta en otra pestaña.
- Alta con confirmación inicial de correo, entrada posterior con contraseña y recuperación de contraseña.
- Sesiones independientes; cerrar sesión en un dispositivo no cierra el turno de caja.
- Catálogo, stock y turnos guardados en PostgreSQL. Mega Corona cargada una vez para esta prueba.
- Ventas transaccionales: ticket, partidas, inventario y movimientos se guardan conjuntamente.
- Reintentos con identificador único para evitar ventas duplicadas.
- Permisos por negocio y validaciones en el servidor; solo se publica la clave pública del proyecto.
- Actualizaciones en vivo con Realtime y consulta periódica de respaldo.

## Supervisor

- Inventario de consulta con cartones/piezas, existencias frías y aviso de stock bajo.
- Historial con productos, cantidades, temperatura, cajero y desglose de pago; 50 tickets por página.
- Reportes por fecha, piezas vendidas por producto, ventas por empleado y productos por empleado.
- Ventas, formas de pago, costos históricos y utilidad bruta estimada sin cargos de envase.
- Los agregados abarcan todo el período, sin limitarse a los tickets del resumen.
- El modo supervisor muestra consultas; la cuenta administradora conserva sus permisos en el servidor.

## Alcance actual

La entrada principal sigue siendo el POS local. Sus ventas, inventario e historial no se transfieren
automáticamente a la nube. La integración compartida es una entrada de pruebas separada.
Promociones avanzadas, ciclos de auditoría, importación de respaldos, impresión y escáner locales
todavía no están migrados a la interfaz de nube. No alternar ambas cajas para una misma operación.

La nube requiere internet para confirmar operaciones. Guardar datos allí no sustituye una política
de respaldos: se debe conservar el respaldo local mientras se completa la migración.

## Comprobación en Android

1. Abrir la versión publicada y comprobar el acceso «Entrar como supervisor».
2. Entrar al supervisor con una cuenta ya confirmada y comprobar Inventario, Reportes e Historial.
3. En la caja compartida (`nube.html`, sin `mode=supervisor`), abrir turno y registrar una venta.
4. Comprobar desde otro dispositivo que disminuyó el stock y aparecen piezas y cajero en el reporte.
5. Probar tarjeta sin texto obligatorio y comprobar que el ticket aparece una sola vez.
6. Revisar los controles y tablas en orientación vertical y horizontal.

En `?demo=1`, las pruebas son solo memoria y se reinician al recargar; no actualizan Supabase.

## Validación realizada

63 pruebas locales aprobadas. Las pruebas SQL con reversión verificaron permisos, aislamiento por
negocio, precios por cartón, responsable, reintentos, existencias, revisiones, cortes y reportes paginados.
La comprobación física de Android y de dos dispositivos con cuentas reales queda a cargo de la prueba operativa.
# Corrección de activación de terminal

- Corregida la credencial interna aleatoria de la terminal: ahora usa 69 bytes, dentro del límite de 72 de Supabase Auth. Antes la creación era rechazada y ninguna venta llegaba a la nube, aunque el administrador ingresara correctamente.
- No cambia la contraseña del administrador ni borra ventas o inventario. Reintentar la vinculación desde Ajustes activa el envío pendiente.
- Prueba de regresión comprueba longitud, formato y generación independiente de 100 credenciales.

# Versión 3.5.0 · Empleado, refri y espacios independientes

- Empleado: navegación Ventas y Refri; Reportes/Inventario/Surtidos/Ajustes y exportación requieren administrador. La venta conserva promociones, frío, envases y medios de pago.
- Refri: reposición parcial o completa del indicador compartido, con registro local del empleado. No incorpora stock ni asigna frío a marcas. Respeta la capacidad configurada.
- Aviso de sincronización correcta desaparece en cuatro segundos; errores pendientes permanecen visibles. Último envío consultable en Ajustes.
- Pruebas conserva el negocio y datos locales existentes. `?env=production` usa un negocio vacío independiente, almacenamiento, recuperación, sesiones de nube y acceso instalado propios. `entornos.html` ofrece los enlaces; no copia catálogo, usuarios locales ni ventas.
- Administradores de nube existentes quedan preautorizados en el nuevo negocio; no se crean contraseñas ni se envían correos. Autorizar la terminal del negocio real requiere el ingreso habitual desde sus Ajustes.
- Historial antiguo: solo administrador, selección del año más antiguo completo, respaldo JSON, confirmación escrita y validación de cambios concurrentes. No se ejecuta ninguna limpieza automáticamente. Conserva catálogo, stock, accesos y turnos actuales. Marca de retención impide que dispositivos republiquen los tickets, cortes y ciclos borrados.
- Consulta de nube para empleado entrega catálogo de venta sin costos y solo turnos propios. Las tablas administrativas y los detalles con costos quedan protegidos mediante RLS.
- Apertura y corte de caja conservan el funcionamiento anterior; no se agregan permisos de descuentos ni cancelaciones.
- Límite de seguridad: la aplicación local continúa guardando datos operativos para funcionar sin conexión. Las restricciones de interfaz y acciones no sustituyen el control físico del dispositivo frente a alguien con herramientas de desarrollo; la protección remota se valida en PostgreSQL.
# Versión 3.5.1 · Selección rápida de cartones y precios por presentación

- Ticket: botón «Completar cartón» lleva la línea al siguiente múltiplo del paquete (1→12→24, por ejemplo). Conserva +/− y captura numérica; aplica a renglones fríos y al tiempo de forma independiente, con validación de stock combinado antes de reservar frío.
- Fichas de venta: muestran precio por pieza cuando está configurado; en caso contrario, muestran el precio por cartón y sus unidades. Inventario aplica el mismo criterio a precios de compra y venta.
- Productos sin precio unitario y con cartón configurado se agregan por cartón desde la ficha. El cobro de un cartón incompleto exige completar el paquete o configurar el precio unitario, evitando piezas cobradas a cero por falta de ese precio.
- 77 pruebas aprobadas, incluyendo paquetes de 12/24, contador de frío, existencias compartidas, controles de piezas y promociones existentes.
# Versión 3.5.2 · Renovación coherente de recursos

- La instalación de la caché obtiene cada recurso con identificador de versión y recarga de red, guardándolo bajo su ruta habitual. Evita reutilizar archivos de la versión anterior al actualizar en Android. Los datos operativos no se borran.
# Versión 3.6.0 · Aviso y actualización desde la aplicación

- Detecta nuevas versiones al abrir, recuperar conexión, volver a la aplicación y cada cinco minutos mientras está visible. Usa el ciclo de instalación del service worker; una descarga incompleta no ofrece actualización.
- Aviso «Nueva versión disponible», «Actualizar ahora» y «Después»; opción «Buscar actualizaciones» en Ajustes. Disponible en la caja normal y la entrada de nube; el simulador en memoria no se recarga para actualizar.
- La recarga es voluntaria por pestaña y conserva su dirección (incluido `env=production`), sesión y carrito guardado. Detiene la actualización si hay un cobro/corte, escáner, sincronización, ticket de nube o formulario abierto con cambios pendientes. No elimina almacenamiento.
- Verificado con 82 pruebas, incluyendo detección sin recarga, preservación del carrito frío, bloqueo durante operaciones y reintento tras error al guardar.
- La instalación inicial de esta función requiere abrir `actualizar.html` una vez en dispositivos que todavía ejecutan una versión anterior.
# Versión 3.6.1 · Envase faltante en cartones

- El selector de envase faltante se muestra según el cargo aplicable a la cantidad del ticket, incluso cuando solo existe tarifa por cartón y la línea se creó con modalidad pieza.
- La etiqueta muestra el importe total del renglón (cartones y piezas sueltas); permite desmarcar una selección previa aunque su cargo actual sea cero.
- 84 pruebas aprobadas, incluyendo tarifa solo por cartón, varios cartones, renglones fríos/al tiempo y cantidades mixtas.
# Versión 3.6.2 · Actualización visible en la parte superior

- Acceso «↻ Actualizar» siempre visible sobre la cabecera de la caja y de supervisión, para todos los roles y también antes de iniciar sesión.
- Consulta independiente de `version.json`, con petición sin caché e identificador nuevo. Una versión publicada más reciente muestra la alerta superior incluso sin service worker pendiente. La instalación se registra con identificador de versión.
- El botón ofrece actualizar a la nueva versión o recargar la aplicación actual. Conserva las protecciones de cobros, formularios y datos guardados; mantiene la dirección y entorno. La simulación permite buscar novedades y avisa que sus datos temporales se reinician al recargar.
- Se mantienen los datos persistentes. Los dispositivos que aún ejecutan código anterior a este acceso necesitan una carga inicial desde `actualizar.html`.
# Versión 3.6.3 · Visibilidad en simulación móvil

- La franja de pruebas deja espacio al acceso superior de actualización y a su alerta, evitando que los cubra en pantallas de teléfono.
# Versión 3.6.4 · Alerta exclusiva para versiones nuevas

- Eliminado el botón permanente y la barra superior en caja y supervisión. No se reserva espacio de pantalla para actualizaciones.
- La alerta automática solo aparece cuando la versión publicada es más reciente que la instalada. Un worker en espera con la misma versión no produce un aviso falso.
- Se conserva la búsqueda manual en Ajustes, sin ofrecer una recarga cuando ya está al día. La actualización real mantiene las protecciones del carrito y las operaciones en curso.
- 89 pruebas aprobadas, incluyendo ausencia de aviso y de recarga cuando no hay una versión nueva.
