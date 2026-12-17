# BBVA Control Operativo

Sistema compartido de asignaciones, Gantt, visitas previas, cobranza y gastos.

Acceso: https://controldeasignaciones.vercel.app/
GitHub y Vercel pertenecen a Roberto (`robertomejia21`).

## Operación

- Datos compartidos en Supabase: proyecto existente `davinci-plataforma`, esquema privado `bbva_control`.
- Función exclusiva `bbva-api`; no cambia tablas ni funciones de otros sistemas.
- Reutiliza la instancia existente para evitar el cargo fijo de otro proyecto. Su consumo cuenta para las cuotas y facturación de la instancia compartida.
- Credenciales PBKDF2 originales conservadas para cesar (administrador) y carlos (miembro).
- Cookies HttpOnly, Secure, SameSite=Strict; sesiones de 8 horas, revocables.
- Solo cesar administra usuarios y sus permisos. Cada usuario puede cambiar su contraseña.
- Guardado automático en servidor, con indicador visible, reintento y control de versión. Un conflicto detiene el guardado: descargar borrador, recargar y reconciliar cambios.
- Actualiza datos de otros usuarios cada 15 segundos cuando no hay edición o guardado pendiente.
- Ajustes permite descargar un respaldo JSON; cesar puede restaurarlo. Antes de cada guardado se conserva el estado anterior en `bbva_control.history`.
- No hay archivos PDF adjuntos en los HTML recibidos: los comprobantes incluidos son nombres de archivo, conservados como texto.

## Migración

Fuente inicial: `BBVA_Control_Operativo_Finanzas_v6 (1).html`.
Interfaz final: `dfdef.html`, que incorpora visitas previas a la obra.
Ambos contienen las mismas 58 asignaciones y 33 gastos, por $436,429.09 MXN.
Se conservaron los campos originales y se aplicó la normalización de estados y plazos que ya hacía el HTML.
No se importan silenciosamente datos de localStorage. Si existen cambios en otro navegador, exportarlos desde el HTML original y reconciliar el respaldo con el servidor antes de restaurar.

## Desarrollo

Node.js 22 o superior. `npm ci`, `npm run build`, `npm run check`.
`public/` solo contiene la interfaz, sin datos financieros ni hashes de usuarios.
`api/[action].js` conecta Vercel con la función de Supabase y administra cookies.
`supabase/migrations/001_bbva.sql` documenta el esquema y la entrada RPC (solo service_role).
`supabase/functions/bbva-api/index.ts` autentica las sesiones y valida los datos.
La función usa las variables de Supabase del runtime; no se guardan secretos de la base en el repositorio ni en Vercel.

## Recuperación

El administrador del proyecto puede consultar `bbva_control.history` para recuperar un estado anterior. No borrar historia ni restaurar sobre producción sin revisar primero el respaldo y la versión actual.

## Dispositivos y enlaces compartidos

Navegación desplazable, controles táctiles, filtros adaptables, tablas con desplazamiento local, paneles y formularios ajustados a ventanas pequeñas y horizontales. El enlace incluye metadatos Open Graph y el logo original de ITS MAID para vistas previas de chats. Las aplicaciones de mensajería pueden conservar una vista previa anterior en su caché.

## Guardado y recuperación (actualización)

Los cambios normales usan parches por registro con el valor anterior como condición. Registros distintos se combinan; un cambio concurrente en el mismo registro exige revisión. Cada solicitud tiene un identificador para que reintentar después de perder la respuesta no duplique la operación.

Los costos con origen `gastos` se calculan en el servidor y llegan a cero cuando se elimina el último gasto. Los costos manuales sin movimientos se conservan. El campo de costo calculado se muestra como solo lectura.

Los formularios de asignaciones, nuevas UDAs y gastos conservan borradores locales por usuario y pestaña. No se almacenan contraseñas ni tokens. Al entrar de nuevo se ofrece recuperar, descargar o descartar el borrador. Esta recuperación depende de que el navegador permita almacenamiento local; si no está disponible se indica descargar un respaldo.

Ajustes → Ver historial permite consultar autor, fecha y campos cambiados. El administrador, o una cuenta con permiso de recuperación, puede recuperar los valores anteriores de los registros de una operación. La restauración verifica la versión actual y queda auditada. Las versiones anteriores a esta actualización permanecen como respaldos completos para revisión administrativa.

Pruebas: `npm test`, validación compartida entre navegador y función Edge, pruebas integradas contra la API con registros temporales y verificación de interfaz. Los cambios de esquema se documentan en `002_records_history.sql` y `003_record_defaults.sql`.

## Permisos por usuario

En la ventana existente Ajustes → Usuarios con acceso, desplegar «Permisos y acceso», marcar consultas y acciones y pulsar «Guardar permisos». El mismo checklist está disponible al crear usuarios. César conserva todos los permisos y no se puede desactivar ni eliminar desde el panel. Los demás usuarios existentes y los nuevos accesos comienzan en solo lectura.

Hay 24 permisos para módulos, importes, historial, datos generales, fechas, documentos, visitas, gastos, creación, eliminación, exportación y recuperación. Las dependencias se ajustan al marcar o desmarcar. Importación y recuperación necesitan consultar todos los módulos e importes. Desactivar «Puede iniciar sesión» revoca las sesiones existentes. La actualización de permisos usa versión para evitar sobrescribir cambios de otra ventana y registra autor, fecha y valores en `bbva_control.access_history`.

El servidor valida cada operación y cada campo contra los permisos actuales; ocultar botones es solo una ayuda visual. Filtra categorías y elimina importes estructurados de respuestas de estado, historial y exportación cuando no están autorizados. Las cantidades que alguien escriba en comentarios, descripciones o conceptos son texto libre y no se detectan automáticamente. Los borradores recuperados se limitan a los permisos vigentes. Las restricciones son inmediatas en servidor; el panel refresca permisos cada 15 segundos, incluso con un formulario abierto.

Migración: `004_user_permissions.sql`. Verificación: pruebas unitarias, API directa con cuentas temporales (solo lectura, visitas sin importes, gastos, historial, importación/recuperación, versiones y desactivación), guardado real desde interfaz y checklist adaptable a móvil.

## Documentos, carátulas e IVA

En el detalle de cada asignación se pueden agregar hasta 100 enlaces HTTPS a archivos o carpetas de Drive u otro servidor. No se suben ni alojan documentos en esta versión. Las autorizaciones de Drive o del servidor origen se administran allí; el panel no las modifica. Las rutas de disco, localhost y enlaces con credenciales se rechazan. Los permisos `links.add` y `links.delete` controlan agregar y quitar enlaces en servidor y queda registro en el historial. El permiso `documents.view` permite consultar los enlaces de una asignación visible: los documentos mismos podrían contener importes aunque el permiso financiero oculte los importes estructurados del panel.

Las carátulas .xls y .xlsx se leen localmente en un Web Worker (máximo 5 MB; para .xlsx, 30 MB declarados expandidos; 15 segundos y 10,000 filas/200 columnas por hoja). Se sugieren importes asociados a subtotal, venta, monto o total; el usuario debe confirmar el candidato y si incluye IVA. Hay selección manual de hoja y celda. No se ejecutan fórmulas: se leen valores guardados por Excel. Los PDF con texto seleccionable se leen localmente mediante PDF.js, con límite de 5 MB, 50 páginas, un millón de caracteres y 20 segundos. Los PDF escaneados sin texto requieren el Excel original o una copia con texto; no se aplica OCR. Falta validar el detector con una carátula real del cliente. El archivo no se conserva ni se comparte al aplicar la venta; debe enlazarse por separado si se requiere compartir.

La venta guardada sigue siendo sin IVA. El IVA fijo se calcula al 16%, con redondeo a centavos, y se muestra junto con el total en el detalle y en Completadas. Las utilidades conservan su base sin IVA.

Los filtros, listas y detalles presentan estados: Tijuana/Mexicali/Ensenada se agrupan en Baja California, BCS en Baja California Sur y Monterrey en Nuevo León. Se conservan los valores originales de registros anteriores para mantener comparaciones de concurrencia e historial. Las nuevas asignaciones guardan el estado elegido. Ajustes permite a administradores agregar los otros estados mexicanos a un catálogo compartido. Migración `005_documents_regions.sql`.

## Flujo del detalle de asignación

El detalle se recorre en este orden: situación, responsables, planeación/ejecución, expediente (enlaces y checklist), importes/cobranza (Excel junto a venta), bitácora y plazos avanzados contraídos. Guardar permanece fijo y espera la respuesta del servidor; el panel sigue abierto tanto al confirmar como al fallar. Un error enfoca el campo correspondiente. Cerrar con cambios pide confirmar; la eliminación está separada en Más acciones.

Las consultas idénticas simultáneas comparten una petición en curso, sin almacenar respuestas antiguas en caché. Una mutación invalida la agrupación de lecturas previas. Los envíos con el mismo identificador comparten petición y conservan la idempotencia del servidor para reintentos. El formulario bloquea nuevos envíos mientras guarda; no manda un parche cuando no hay cambios. Agregar un estado utiliza el catálogo incluido en la respuesta sin pedirlo de nuevo; cerrar un editor ya no dispara consultas adicionales de estado. Continúa el refresco periódico de sesión/datos para recibir cambios y permisos.

## Permisos de documentos y carátulas

El checklist existente incluye un grupo «Documentos, Drive, Excel y PDF»: consultar documentos/Ver, agregar enlaces, quitar enlaces, leer Excel/PDF y aplicar su venta. El checklist de entregas (`documents.edit`) sigue separado. Aplicar desde Excel requiere lectura y consulta financiera; no concede edición manual de costos, venta ni fechas de cobro. El servidor acepta ese cambio específico de venta solo con el permiso `excel.apply` y la intención `source: excel`, validando los demás campos por separado. No se afirma que el servidor haya leído o certificado el archivo: la lectura es local. «Agregar estados al catálogo» también puede delegarse de forma independiente.

Los permisos anteriores se conservan mediante migración: los lectores mantienen consulta de documentos, y las capacidades de enlaces/Excel se heredan de los permisos anteriores solo para no retirar acceso existente. No se conceden nuevas escrituras a cuentas de solo lectura. El backend oculta los enlaces en estado, historial y exportación cuando no hay consulta de documentos, y reconstruye internamente los datos ocultos para que una edición general autorizada no los borre. Los enlaces pueden revelar importes dentro del archivo aunque el panel oculte montos; Drive controla su propio acceso.

Guardar cambios también incorpora un enlace válido que quedó escrito en el formulario sin pulsar «Agregar enlace». Un dato incompleto se señala y evita un falso guardado. Después de confirmar la respuesta del servidor aparece «Ver» en los enlaces persistidos, con apertura en otra pestaña. Un Excel enlazado se abre en su servicio de origen; leerlo localmente no conserva ni aloja el archivo. Migración: `006_document_capabilities.sql`.

El selector **Importar venta desde Excel o PDF** queda visible en Importes y cobranza. El build empaqueta el lector universal y descomprime dentro del mismo worker de origen propio, sin workers Blob secundarios; así procesa también hojas XML de más de 512 KB sin modificar la CSP. `scripts/excel-worker-entry.mjs` es la fuente del worker generado. La prueba de regresión usa una carátula sintética con XML grande y comprueba subtotal e IVA.

Los permisos `excel.read` y `excel.apply` gobiernan los tres formatos de carátula; sus identificadores permanecen estables para conservar los permisos existentes. Los archivos se analizan en el navegador y no se almacenan. Dependencias nuevas: SheetJS CE 0.20.3 desde su distribución oficial y PDF.js 6.5.438 (build legacy para compatibilidad). Las librerías y workers se sirven desde el propio dominio, sin servicios de OCR externos.

## Plazos indefinidos y restauración de sesión
Cada etapa permite marcar «Sin plazo definido». Se persiste `0` en su campo SLA, con el mismo permiso `deadlines.edit`; los valores ausentes mantienen sus valores por defecto. Ese cero se conserva al normalizar, guardar y volver a entrar. No se generan límites, notas de vencimiento ni colores de atraso para esa etapa; las fechas reales permanecen visibles. Cambiar los días de Obra o su fecha de inicio recalcula Límite compromiso; marcar Obra indefinida limpia ese límite. Los cambios globales de plazos respetan las etapas indefinidas.
Al refrescar, la pantalla inicial comprueba la sesión antes de mostrar el acceso. Una sesión válida abre el panel; un 401 muestra el login y un fallo de red ofrece Reintentar sin aparentar un cierre de sesión.

La ventana Nueva UDA permite marcar Sin plazo definido para cada una de las cuatro etapas desde el alta. Las etapas sin marcar usan los plazos habituales. Las opciones requieren `deadlines.edit`, se guardan con SLA 0 y pueden modificarse posteriormente en el detalle. Cada nueva captura reinicia las casillas para no heredar decisiones de otra UDA.

La creación de UDA solicita CR obligatorio como texto, conservando ceros iniciales. Si falta, enfoca el campo y evita crear la asignación; ya no asigna S/N automáticamente en las altas nuevas. Los registros existentes conservan sus valores.

El CR de las UDAs existentes se edita en Detalle → Situación de la obra. Se guarda como texto, conserva ceros iniciales y actualiza el encabezado después de confirmar el servidor. Requiere `assignments.edit`; las cuentas de solo lectura mantienen el campo bloqueado.

## Programación de certificación y selección del calendario
El detalle separa `fCertProg` (certificación/visita programada), `fVisitaCert` (visita de certificación realizada) y `fCert` (documento enviado). Las dos fechas nuevas requieren `deadlines.edit`, se validan en el servidor y quedan en historial/exportación. No cambian automáticamente el estado ni la fecha de envío. La etiqueta de la lista principal muestra la fecha programada y marca la visita realizada o el envío; al no haber programación, una visita registrada muestra su fecha. Los registros anteriores no se reescriben ni reciben fechas inventadas. Migración: `007_certification_visits.sql`.
Al seleccionar una UDA, el Gantt centra su intervalo en el espacio que deja visible el detalle, sincroniza el encabezado y el desplazamiento vertical, y resalta la fila. Mantiene el nivel de zoom; el modo 90 días reubica su ventana alrededor de la asignación. «Ir a hoy» restaura la ventana actual. El centrado respeta los extremos del calendario; en móvil se centra el calendario de fondo porque el detalle ocupa la pantalla.

La descripción del trabajo de UDAs existentes se edita en Detalle → Situación de la obra → Descripción del trabajo. Requiere `assignments.edit`, no permite guardar solo espacios y actualiza el encabezado y calendario después del guardado.

## Solicitudes de César · 18 de noviembre de 2026
Gastos → Registro de gastos presenta Venta con IVA (16%), calculada desde la venta base sin modificar el importe guardado. La utilidad mantiene su base sin IVA. Cada venta muestra Monto aprobado o Pendiente de aprobación, con texto y color. En Detalle → Importes y cobranza, Monto aprobado es una casilla explícita independiente del estado; requiere finance.edit, se persiste y queda en historial. Los registros sin casilla se muestran pendientes, sin inferir aprobación. La migración 008_amount_approval.sql protege también la creación por API. El detalle de gastos tiene scroll local por teclado/tacto y mantiene visible el monto; los conceptos largos se ajustan al ancho.

Aclaración del 20 de noviembre de 2026: Registro de gastos reemplaza Utilidad sin IVA por Utilidad con IVA = venta con IVA (16%) menos el total de gastos registrado. Solo cambia el cálculo de presentación de esa columna; no reescribe ventas ni gastos.
