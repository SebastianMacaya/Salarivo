# Guía de Finanzas de Salarivo

En **Resumen** tocá **Disponible para gastar** para ver cómo se calcula. Se parte del dinero líquido y se descuentan los compromisos de hoy, lo que separaste para más adelante y el resto de los presupuestos que elegiste reservar. Una reserva que cubre una deuda se cuenta una sola vez. Los ingresos por cobrar quedan fuera. Elegí ARS o USD para ver cada moneda por separado.

**Si ya tenés un archivo inicial de Salarivo**, leé el paso 12 antes de guardar nada, incluso antes de configurar el calendario. La carga inicial es opcional y solo está disponible mientras tu cuenta no tenga registros financieros.

## 1. Entrar a Finanzas

Iniciá sesión y elegí **Finanzas** en el menú principal. En el celular entrá por **Más → Finanzas**. La barra inferior pasa a mostrar **Hoy**, **Actividad**, **Cuentas**, **Pagos** y **Análisis**. El menú de arriba a la izquierda te lleva al resto de Salarivo. En escritorio las mismas vistas se llaman **Resumen**, **Movimientos**, **Cuentas**, **Compromisos** y **Análisis**.

**Más opciones** o el selector junto al período te permiten abrir las categorías, el importador y los ajustes. En las vistas por período usá las flechas o elegí el mes. El ojo oculta los importes. Para volver a editar, tocá **Mostrar importes**.

Si empezás a mano, tocá **Agregar cuenta**. Elegí un nombre y una moneda. Podés guardar el saldo inicial y la fecha y hora en que lo consultaste. Creá una cuenta por cada saldo que quieras seguir, incluso si tenés pesos y dólares en el mismo banco. El saldo inicial queda fuera de los ingresos. Podés omitir los pasos iniciales y volver a estas acciones cuando quieras.

### Cuentas y tarjetas

En **Cuentas → Agregar cuenta**, buscá la entidad por nombre o sigla. Con **Otra entidad** podés escribir tu propio nombre. Elegí el tipo, la moneda y el saldo. Podés personalizar los colores e ícono, comprobar el resultado en la vista previa y restaurar la apariencia de la entidad. Las preferencias de gasto e ingreso están en los detalles de cada cuenta.

- En **Todas** vas a encontrar también las cuentas ocultas del resumen. Elegí **Compacta** si tenés muchas. Tocá la estrella para priorizar una cuenta. Arrastrá o usá las flechas para ordenar dentro del mismo grupo de favoritas.
- **Por entidad** reúne saldos, inversiones, tarjetas y préstamos. Los créditos se muestran por tarjeta y quedan fuera del saldo. Una billetera remunerada se carga una sola vez. Si separás una parte para invertir, registrá esa transferencia entre cuentas.
- En **Resumen → Tu dinero** elegí el indicador y la agrupación. El disponible por cuenta descuenta lo que separaste ahí. Para el disponible general se tienen en cuenta además los compromisos y presupuestos del libro. Las barras representan las partes positivas visibles. Una cuenta oculta sigue contando para los totales. El patrimonio conocido descuenta solo deuda informada de préstamos y resúmenes confirmados pendientes. Revisá las fechas y los importes faltantes antes de usarlo.
- **Ocultar últimos 4 dígitos** conserva el nombre de los productos. El ojo oculta también importes y datos sensibles. **Archivar** conserva el historial y retira la cuenta de los saldos activos. **Incluir en mi dinero disponible** afecta también el punto de partida de proyecciones que usan ese saldo. Podés excluir un compromiso de la proyección desde sus detalles.
- En **Tarjetas** elegí emisor, red y tipo. El formato puede ser físico o virtual. Las adicionales comparten el resumen de la titular. Las de débito y prepagas usan la cuenta asociada. Los cuatro últimos dígitos son opcionales. Nunca ingreses el número completo, PIN, claves o código de seguridad.

### Gastos por Telegram

En **Ajustes → Gastos por Telegram**, creá un bot exclusivo con [BotFather](https://t.me/BotFather) y el comando `/newbot`. Pegá el token únicamente en el campo de Salarivo y tocá **Vincular bot**. Abrí el enlace desde tu Telegram, tocá **Iniciar** y volvé a **Verificar conexión**. El enlace autoriza al primer chat privado que lo use. No lo compartas. Si vence, generá otro.

Probá con `2500 merienda MP` o `dos mil quinientos merienda efectivo`. Se acepta una cuenta activa en la misma moneda, por su nombre o alias. Si omitís la cuenta se usa tu predeterminada de gastos cuando corresponde. Se aplican tus propias reglas de categorías. Revisá el importe, la fecha y el detalle. **Guardar** registra un gasto pagado con la fecha del mensaje en Argentina. **Cancelar** descarta el borrador. Si la respuesta tarda, revisá los movimientos antes de repetir la carga.

#### Registrar un pago que ya hiciste

Con el teléfono verificado, escribí `Ya pagué la luz con MP` para saldar un pendiente. Usá `Pagué 5000 de luz MP` para abonar una parte. Si el importe es menor al saldo, el resto sigue pendiente. El bot busca en el período financiero vigente. Para otro mes, escribí por ejemplo `Pagué gas de 11/2026 MP`. La fecha del pago sigue siendo la del mensaje en Argentina.

También podés usar `Pagué el alquiler con MP` para la liquidación conjunta o `Pagué Visa con MP` para el resumen. Si enviás una foto de un ticket con total legible, poné `Pagué luz MP` en el pie y omití el importe. El chat muestra el período, el importe y, si corresponde, cuánto queda pendiente. **Registrar pago** aplica el pago al compromiso existente. **Cancelar** descarta la propuesta. El bot registra lo que ya pagaste, sin operar con tu banco.

La cuenta de origen debe estar activa y usar la moneda del pendiente. Se asumen pesos si omitís la moneda en el mensaje de texto. Para dólares, agregá `USD`. Si el importe del compromiso aún es estimado, el saldo bancario ya incluye el pago o querés corregir el total, usá **Compromisos** en Salarivo. Si hay varias coincidencias, indicá el nombre completo o elegí el compromiso en la web. Si no hay coincidencias, el bot evita crear un gasto nuevo. Para cargar uno nuevo, omití «pagué» y escribí el importe, detalle y cuenta.

Telegram recibe lo que escribís y las respuestas del bot. Evitá enviar datos bancarios, recibos de sueldo o claves. **Desconectar bot** corta el acceso al libro y mantiene los movimientos confirmados. El historial del chat se gestiona en Telegram.

#### Tu número y las fotos de tickets

Para proteger también las cargas de texto, escribí `/verificar` en el chat y tocá **Verificar mi número**. Compartí tu propio contacto. Al activar esta protección se te pedirá volver a verificar cada 30 días. Si cambiaste de número, revisá la conexión desde Salarivo antes de volver a vincular.

Para leer tickets, en **Gastos por Telegram** elegí **Configurar fotos**, ingresá el token del bot vinculado y tocá **Activar fotos**. Completá `/verificar` en el chat dentro de los diez minutos. Se necesita el token cifrado para descargar la foto desde Telegram y responder al chat. **Desactivar fotos** lo elimina y conserva la verificación de teléfono.

Enviá una foto clara por vez, como foto de Telegram, con el total visible. Revisá el importe, la moneda, el período y el detalle antes de confirmar. Si el total no se distingue, sacá otra foto o usá **Adjuntos** en la web.

| Qué querés hacer | Pie de foto | Confirmación |
| --- | --- | --- |
| Buscar un pago registrado y adjuntarle la foto | Dejalo vacío | **Adjuntar comprobante** |
| Registrar un alquiler pendiente cuando el concepto de la transferencia dice «Alquiler» o «Alquileres» | Dejalo vacío | Elegí un mes si hay varios y tocá **Registrar pago** |
| Registrar luz, gas u otro servicio que pagás aparte | Dejalo vacío | Revisá el servicio, elegí el mes si hay varios y tocá **Registrar pago** |
| Cargar un gasto nuevo con su ticket | `merienda MP` | **Guardar** |
| Registrar un pago y adjuntar el comprobante | `Pagué luz MP` | **Registrar pago** |
| Pagar el alquiler conjunto de un mes específico | `Pago alquiler 03/2027` | **Registrar pago** |
| Adjuntar a un pago ya registrado sin cambiar el saldo | `Comprobante de luz` | **Adjuntar comprobante** |

En las transferencias de Santander, el bot reconoce «Importe debitado». Si identifica al banco en el encabezado y omitís la cuenta en el pie, te propone la única cuenta activa de Santander en esa moneda. Si hay varias o falta la cuenta, te pide que la indiques.

**Alquiler y servicios con la foto sola.** El bot busca primero un pago registrado. Si lo encuentra, te ofrece adjuntar la foto o te avisa que ya tiene comprobante. Si reconoce un pago de alquiler o servicio sin registrar, busca los meses con importes confirmados que admiten el pago completo o parcial. Si hay varios, cada botón muestra mes y año, importe y origen. Si hay uno, pasás directamente a la revisión. Un mes con dos facturas compatibles del mismo servicio requiere revisión en Salarivo.

El comprobante debe indicar que el pago se realizó. EDERSA permite identificar la luz y Camuzzi, el gas. Para otros servicios, completá el nombre o el proveedor de la factura en **Servicios del mes**. Si ocultás los nombres en Telegram, un servicio personalizado puede aparecer como «Servicio». La factura sin pagar, un importe aislado o un cargo incluido en la liquidación del alquiler no generan un pago independiente.

Revisá el mes, el origen y cuánto quedará pendiente. La fecha de ejecución leída corresponde al día del pago, aunque pagues por adelantado. Se usa la hora del mensaje y, si falta la fecha, también el día del mensaje. **Volver a elegir** conserva la foto. Solo **Registrar pago** registra el mes elegido y adjunta un único comprobante al pago conjunto. Si el concepto es poco claro, usá `Pago alquiler MM/AAAA` como pie de foto.

Con la **foto sin texto**, el bot compara el destino, el importe y la moneda con pagos de tu libro. Si lee una fecha, busca ese día de pago, aunque corresponda a una factura de otro mes. Sin fecha busca en los últimos 31 días. Si no identifica el destino, podés reenviar la foto indicando el gasto. Un ticket de compra reconocido sin un pago coincidente puede ofrecer **Guardar** como gasto nuevo. Elegí **Cancelar** si ya lo registraste.

Con `Comprobante de luz` el bot busca pagos por nombre, moneda, importe y período del compromiso. Podés agregar la cuenta y el período, por ejemplo, `Comprobante de luz MP 11/2026`. Para un alquiler conjunto enviá la foto una sola vez.

Si hay **varios pagos posibles**, el chat muestra hasta cinco por página, del más reciente al más antiguo. Cada botón indica el concepto, el importe pagado y la cuenta. El texto numerado conserva la fecha, la hora argentina, el período y más espacio para los nombres largos. Tocá el botón del pago y después **Adjuntar comprobante**. Podés **Volver a elegir** sin reenviar la foto durante los diez minutos del borrador. Si no los distinguís, cancelá y revisalos en la web. Los pagos que ya tienen comprobante en revisión o disponible se omiten. Adjuntar no modifica tu saldo.

En **Ajustes → Gastos por Telegram → Mostrar nombres en Telegram** podés autorizar que Telegram reciba los nombres del pago y de la cuenta del débito, por ejemplo «Luz · $24.000 · Mercado Pago». Con los nombres ocultos, el botón usa una referencia del comprobante y el tipo de cuenta. También se usan referencias generales si el nombre contiene datos sensibles que el bot detecta. **Ocultar nombres en Telegram** cierra las listas abiertas. Los mensajes ya enviados quedan en Telegram.

Al confirmar, la foto se guarda como un PDF privado en **Adjuntos** del pago. La descarga se habilita una vez que pasa la revisión de seguridad. Si lo rechazan, revisá el archivo en la web sin volver a cargar el pago. **Cancelar** descarta el borrador. La conversación se gestiona por separado en Telegram.

En **Fotos de tickets → Ayuda de IA para el total** podés activar GLM-OCR de Z.ai para una segunda opinión. Solo se consulta si dos lecturas locales encuentran el mismo importe, la lectura deja dudas y se pueden aislar las cifras. El proveedor recibe únicamente esa imagen en blanco y negro. Si no hay un total claro, volvé a sacar la foto o cargá el gasto por texto. Podés desactivar esta ayuda y conservar el OCR local.

## 2. Registrar un gasto

1. Tocá **+ Gasto** y escribí el importe. Podés usar coma para los centavos. La descripción es opcional.
2. Elegí una categoría o dejalo **Sin clasificar**. Confirmá la cuenta de origen.
3. Revisá **Ya lo pagué** y tocá **Guardar**. Si te equivocaste, usá **Deshacer** en el aviso del registro nuevo. Se conserva su historial.

Para algo pendiente elegí **Lo tengo que pagar** o **Es una estimación**. En **Más detalles** podés cambiar fechas, período o moneda, dejar una referencia escrita del comprobante y vincular una reserva existente. Si desconocés un importe, podés guardar una referencia hasta confirmarlo.

Para una compra con crédito, usá **Compromisos → Tarjetas → Agregar consumo** o **+ Cuotas**. Si necesitás crear la tarjeta, usá solo un alias. En una compra financiada cargá el importe de la cuota actual, su número y la cantidad total. Las siguientes quedan estimadas con ese valor. Podés corregir cada una al recibir el resumen.

## 3. Registrar un ingreso

Tocá **+ Ingreso**, ingresá el importe y elegí de dónde viene. Indicá **Por cobrar** si todavía no llegó. Identificá los reintegros y desembolsos de préstamos para que queden fuera de las ganancias. Si ya llegó el depósito, marcá **Ya lo cobré** y elegí cuenta y fecha de acreditación. Si el depósito está incluido en el saldo que cargaste, marcá **Ya está reflejado en el saldo que registré**.

Podés elegir un **Recibo de sueldo** disponible en la misma moneda. Compará bruto, neto y depósito. **Usar neto del recibo** copia el neto al formulario. Si el banco acreditó otro importe, conservá el valor real y anotá la diferencia.

Si el recibo llega después, usá **Movimientos → Subir recibo de sueldo**. Una vez procesado, abrí el ingreso original, tocá **Editar** y vinculalo. Así mantenés un solo cobro.

## 4. Actualizar un saldo

En **Cuentas → Ajustar saldo**, ingresá lo que ves en el banco. Revisá la diferencia y elegí **Corregir solamente el saldo**, registrar un movimiento, **Vincular con un pendiente** o **Revisar más tarde**. Las alternativas dependen de la diferencia y los pendientes. Una coincidencia requiere tu confirmación. La corrección simple conserva las reservas y queda fuera de los ingresos y gastos.

El último saldo de cada cuenta activa es el punto de partida. Se suman los cobros y se descuentan los pagos posteriores que todavía no estén reflejados. La fecha y hora se interpretan en Argentina. Si hay otra diferencia, cargá el saldo correcto. En el historial podés retomar los ajustes que dejaste para revisar.

### Transferir entre cuentas

Con dos cuentas activas, elegí **Resumen → Más + → Transferir**, indicá origen, destino e importe y guardá. Para cambiar de moneda informá lo recibido o la cotización. Cada cuenta aplica su propio corte. Solo la comisión que declares cuenta como salida externa.

Antes de confirmar, revisá los saldos de las cuentas y el cambio en el disponible cuando haya información suficiente. Podés guardar una referencia. Para corregir la operación abrí **Movimientos → Detalle de transferencia → Corregir transferencia**. La versión anterior queda revertida con un enlace a la nueva.

### Registrar inversiones

En **Cuentas → Agregar inversión**, cargá el valor y, si lo conocés, el capital aportado. La inversión suma a los activos. Para usarla en el disponible confirmá la liquidez inmediata y elegí incluirla. Podés limitar el importe retirable. Si el dinero ya está en otra cuenta registrada, usá **Transferir** para moverlo. Evitá volver a ingresarlo como saldo inicial.

Al retirar, indicá cuánto corresponde a devolución de capital si lo conocés. Actualizar la valuación por sí solo no genera una ganancia realizada.

## 5. Importar un resumen de tarjeta

1. Creá la tarjeta en **Compromisos → Tarjetas → Agregar tarjeta** si hace falta. Elegí el período al que querés asignar las filas antes de revisarlas. Cambiarlo reinicia las correcciones sin guardar.
2. Entrá en **Importar** y seleccioná un archivo. En un PDF Visa compatible también podés confirmar una tarjeta sugerida, elegir otra titular o crearla desde la vista previa. Revisá emisor, red, terminación y fechas detectadas. Cuando hay varias posibilidades, elegí la tarjeta manualmente. El navegador lee el PDF o XLSX en tu dispositivo. El original queda fuera de Salarivo.
3. Para Excel, elegí la hoja y la fila de encabezados. Asigná la descripción y una columna de importe con su moneda, o columnas separadas para pesos y dólares. Tocá **Revisar filas**.
4. Revisá cierre, vencimiento y **Uso de datos nuevos**. La opción inicial es **Historial sin proyectar deuda**. Para compromisos actuales elegí **Incluir en la proyección**. En las compras en cuotas revisá si corresponde proyectar las siguientes.
5. Usá **Para revisar** y **Revisar y corregir**. Verificá importes, moneda, tipo, fechas, titular y categoría. Después de corregir, revisá la acción elegida. Si la operación ya existe, usá **Vincular a** para conservar su clasificación. Para un pago ya registrado, elegí **Conciliar pago** cuando coincidan tarjeta, moneda e importe. **Guardar referencia** deja el control pendiente sin debitar dinero.
6. Compará los totales por moneda. Elegí expresamente el resumen a pagar y los totales de control que correspondan. Un control sirve para comparar y no genera deuda. Revisá **Seleccionadas** y tocá **Confirmar selección**.

Solo al confirmar se guardan los registros elegidos y las referencias de origen para detectar duplicados. Si la tanda solo creó registros nuevos, **Deshacer última importación** permite anularla mientras siga en la vista previa y no hayas guardado otros cambios.

### Archivos compatibles

Elegí **un archivo por vez, de hasta 10 MB**. Se admite Visa PDF digital con texto, sin contraseña y de hasta 32 páginas. Para un escaneo, buscá el original digital o prepará una planilla. El importador de tarjetas no realiza OCR. Usá XLSX sin macros y hojas de hasta 3.000 filas y 80 columnas. Las celdas con fórmulas se omiten. Si las necesitás, prepará una copia con valores.

## 6. Revisar movimientos y categorías

En **Movimientos**, buscá por comercio o importe. Abrí **Filtros** para acotar por tipo, moneda, estado, categoría, cuenta, tarjeta o fecha. Elegí **Todos los períodos** para buscar también en otros meses. **Ver todos** quita los filtros del período. En **Detalle y pagos** podés revisar origen, fechas, pagos y motivo de inclusión o exclusión de la proyección.

- Tocá la categoría de la fila para cambiarla, crear otra o dejarla sin clasificar. Activá una regla solo si querés sugerencias para el futuro. En **Para revisar** del resumen podés clasificar de a uno, omitir, volver atrás y retomar más tarde.
- En **Categorías → + Categoría** creá tus propios grupos. Con **+ Regla** podés sugerir una categoría cuando una descripción contenga cierto texto. Las reglas son de tu cuenta y conservan las clasificaciones anteriores.
- Para repartir un gasto, elegí **Editar → Dividir por categorías**. Usá categorías distintas y verificá que las partes sumen el total.
- Para cambiar varios movimientos, marcalos y tocá **Clasificar selección**. Esto reemplaza también las divisiones previas.
- Para quitar un registro equivocado, elegí **Editar → Anular este movimiento y conservar su historial**. Si tiene pagos, revertilos primero. En **Ajustes → Historial de cambios** podés consultar versiones anteriores del movimiento.

### Ver el recorrido del dinero

En **Movimientos → Filtros** combiná origen, destino, entidad, comercio, rango de importes, días y seguimiento. Para saber cuánto pasaste a otra cuenta elegí también **Tipo → Transferencias**. Abrí el total de cada moneda para ver el promedio y los extremos. El **Resumen diario** considera cobros y pagos efectivos de la selección. Una reserva sigue en la cuenta. Un pago de resumen cancela deuda y una compra de tarjeta se muestra como consumo.

En **Detalle y pagos** o **Detalle de transferencia** abrí **Ver recorrido del dinero**. Podés revisar una sugerencia, posponerla o rechazarla. Usá **Agregar una relación** para vincular varios pasos, devoluciones o posibles duplicados. Cada paso muestra sus vínculos. Podés quitar una relación manual. Vincular conserva los efectos contables de los registros. La coincidencia de importes no demuestra qué dinero pasó de una cuenta a otra.

Si habías cargado como gasto y como ingreso un mismo traspaso, elegí **Convertir ambos en una transferencia** al revisar el par y comprobá los saldos previstos. Para un pago simple registrado una sola vez, **Corregir el tipo de operación** permite convertirlo o aplicarlo a un compromiso pendiente compatible. La operación anterior permanece anulada con su historial. Los pagos agrupados, reservas, movimientos con recibo o vinculados a Hábitos conservan sus controles específicos.

### Entender cuánto entró y adónde fue

Abrí **Análisis → ¿A dónde fue mi dinero?** y seleccioná una moneda. **Dinero movido** separa entradas, salidas y neto, incluidas las comisiones. **Consumo final** considera gastos y compras menos reintegros. Podés filtrar por mes, período financiero, año, categoría y tipo de operación. En caja también podés elegir una cuenta. Tocá una barra para abrir los registros que la componen. Las barras comparan volumen bruto. El filtro de calendario necesita una fecha de operación.

En **Cuentas → Más opciones** se muestran los principales destinos y las fuentes de las entradas. Un traspaso puede verse como salida o entrada según la cuenta elegida. El flujo se calcula por moneda y no sustituye al saldo registrado.

## 7. Reservar dinero y registrar pagos

En **Resumen → Reservar**, elegí un compromiso existente o escribí el concepto de una nueva reserva. Indicá el importe, si es estimado y, si sabés, el vencimiento y la cuenta. El dinero queda en la cuenta. Vincular la reserva a una deuda permite ver cuánto falta cubrir sin volver a descontar la misma obligación.

En **Compromisos** buscá el pago y tocá **Ya lo pagué**. Revisá el monto sugerido, lo que realmente pagaste, la fecha, el medio y la cuenta. Elegí pago total o parcial, revisá la vista previa y confirmá. Si tu saldo ya incluye el pago, marcá la opción correspondiente. El pago parcial deja el resto pendiente. Si saldaste la obligación por un monto distinto al previsto, revisá la diferencia con lo reservado.

**Editar reserva → Liberar reserva** vuelve a dejar libre la separación. Una deuda vinculada sigue pendiente. Podés ver los vencimientos por proximidad, incluidos los vencidos o sin fecha. El paso del tiempo por sí solo nunca marca un pago.

Para pagar varios compromisos compatibles de la misma moneda, marcalos y tocá **Pagar selección**. Si pagaste un resumen en dólares desde una cuenta en pesos, registralo individualmente e indicá el débito real en ARS.

En **Detalle y pagos**, **Corregir** revierte el registro anterior y lo reemplaza. **Revertir** deja sin efecto el registro. Un control importado que estaba vinculado a ese pago vuelve a quedar pendiente de conciliación. Estas acciones solo actualizan Salarivo. Los pagos y las transferencias se hacen en el banco.

## 8. Actualizar una cuota UVA

En **Préstamos**, buscá el préstamo y tocá **Actualizar cuota** en la próxima cuota contractual. Elegí **Confirmado**, cargá el importe informado por el banco, revisá vencimiento y período y guardá. Usá **Ya lo pagué** para registrar el pago.

Si falta la cuota, usá **Editar préstamo → + Cuota**. Cargá el vencimiento real aunque la presupuestes en otro período. Si solo conocés el mes o una referencia estimada, podés guardar esos datos. El subtotal de cuotas conocidas puede diferir de la deuda informada por el banco.

**Prever cancelación** permite proyectar un pago anticipado. Las cuotas desde ese período quedan fuera de la proyección mientras la decisión siga vigente. El préstamo sigue activo hasta completar el pago. Si desistís antes de pagarlo, elegí **Cambiar decisión o importe → Descartar y volver al cronograma**.

## 9. Actualizar el alquiler

Para trabajar con un contrato y sus liquidaciones usá **Compromisos → Alquileres**. El apartado 15 de esta guía explica la vinculación, los pagos conjuntos y los documentos. El escenario independiente de ajustes sigue disponible para tus cálculos.

En **Ajustes → Sueldo y alquiler**, elegí **Nuevo escenario → Alquiler por IPC** o editá el existente. Indicá el mes y el importe base sin los ajustes que vas a aplicar, la moneda y la frecuencia acordada.

- Para cargar las variaciones a mano, usá **Agregar ajuste** por cada variación mensual y guardá el escenario. Los porcentajes se aplican sucesivamente hasta el período elegido.
- Para alquileres en ARS también podés elegir **IPC publicado** y el último mes de ajuste. El cálculo multiplica el importe base por el índice final y lo divide por el inicial. Si falta un índice, esperá a que esté disponible.

Verificá qué meses corresponden según tu contrato. La frecuencia sirve como referencia. En **Destino** elegí el gasto estimado existente y tocá **Aplicar al período**. Creá otro gasto solo si todavía no existe. Cuando llegue la liquidación, editá ese mismo movimiento y confirmá el importe definitivo.

## 10. Modificar un presupuesto

En **Análisis → Proyecciones y presupuestos**, elegí período y moneda. Tocá **Editar presupuesto** o **+ Presupuesto**. Definí el límite y, si corresponde, restringilo a una tarjeta o categoría. Revisá **Ver movimientos** para saber qué consumos se tuvieron en cuenta.

Usá **Separar del disponible lo que me falta gastar** si querés que se descuente hoy. El resto se calcula descontando los consumos y las reservas elegibles ya asignadas. El límite sigue contando en las proyecciones. Si ya lo superaste, la reserva queda en cero y aparece el exceso. Cada parte de un gasto se asigna a un solo presupuesto. La asignación manual tiene prioridad. Para cambiarla, abrí **Editar → Más detalles → Presupuesto**. Las cuotas de tarjeta requieren asignación explícita.

## 11. Consultar una proyección

En **Análisis** tocá una categoría, un comercio o una barra para revisar los movimientos que la explican. Las comparaciones se limitan a los períodos con datos. La diferencia entre cobros y pagos registrados puede ser parcial.

En **Análisis → Proyecciones y presupuestos** revisá la base, los compromisos, las exclusiones y los presupuestos. Cada moneda se calcula por separado.

| Indicador | Cómo leerlo |
| --- | --- |
| Activos totales | Saldos conocidos de cuentas activas e inversiones, incluso los que no podés usar hoy. |
| Ingresos y pagos | Dinero que efectivamente entró y salió durante el período según la fecha del cobro o pago. |
| Consumo neto | Gastos y consumos confirmados menos reintegros. El pago de la tarjeta no vuelve a sumarse como consumo. |
| Proyección | Base más ingresos por cobrar, menos compromisos pendientes y reservas adicionales. Los estimados incluidos ya forman parte de los pendientes. |

En el período base se parte del dinero líquido conocido. Los períodos futuros empiezan en cero salvo que elijas arrastrar el saldo proyectado. Una **estimación parcial** puede incluir referencias, reservas o datos sin conciliar. Un importe desconocido sin referencia queda sin sumar y sigue pendiente de confirmación.

El resumen de tarjeta cubre sus líneas de la misma tarjeta, moneda y período. Si una compra todavía no forma parte del total, marcá **Todavía no incluido en el total de la tarjeta** para proyectarla aparte. Quitá esa marca cuando la incorpores al resumen actualizado.

En **Proyecciones → Evolución mensual** elegí una perspectiva y un horizonte de hasta 48 meses. Tocá un mes para ver el detalle. El selector de arrastre en esta comparación es temporal. Para guardar la preferencia usá **Ajustes → Calendario y períodos**.

En **Ajustes → Dólar y conversión** podés guardar una cotización manual o consultar **Actualizar dólar blue**. Verificá fuente y fecha. La simulación usa la venta para estimar los pesos necesarios y conserva los saldos originales.

Los importes se calculan en centavos exactos. Las cotizaciones y los porcentajes admiten más decimales. Al redondear a centavos, una mitad exacta se redondea alejándose de cero.

## 12. Incorporar tus datos privados iniciales

Si empezás con una cuenta sin registros financieros, podés usar **Ajustes → Exportar y cargar datos iniciales → Configuración inicial privada**. Es opcional. Tener recibos salariales cargados no impide empezar.

Elegí un JSON propio en formato Salarivo de hasta **248 KB y 1.000 registros**. Revisá las cantidades por tipo, verificá que la sesión y el archivo sean tuyos, marcá la casilla y tocá **Confirmar carga inicial**. Para una planilla o un resumen de tarjeta usá **Importar**.

Una vez guardado el primer registro financiero, seguí con los formularios y el importador de tarjetas. El JSON de exportación contiene los registros vigentes. Los adjuntos, los PDF de sueldo y el historial completo de versiones se conservan por separado.

## 13. Mantener las finanzas al día

- **Al cobrar**, revisá **Ajustes → Calendario y períodos**. Podés usar el inicio del mes o el cobro anterior, indicar el día hábil contado desde fin de mes y agregar excepciones. Verificá los feriados bancarios extraordinarios y cargá el cobro real cuando lo conozcas. Dejá vacío **Período base fijo** para que avance con el calendario.
- **Al recibir un resumen**, conciliá compras, cuotas, reintegros y pagos. En **Resumen → Para revisar** resolvé los importes pendientes y movimientos sin clasificar. Controlá **Próximos pagos** y abrí **Ver todos** para revisar los demás vencimientos.
- **Al preparar el mes siguiente**, marcá los ingresos y gastos recurrentes en **Más detalles**. En **Proyecciones → Preparar mes siguiente**, seleccioná conceptos y presupuestos. Las copias quedan sin pagos, recibos ni vencimientos. Completá las fechas y confirmá los importes a medida que los conozcas.
- **Si cambia el sueldo**, en **Ajustes → Sueldo y alquiler** podés simular aumentos sobre una base fija o acumulados sobre el resultado anterior. Elegí una base manual o el neto de un recibo. Aplicá la estimación al ingreso previsto y actualizalo al cobrar.
- **Al cerrar el período**, compará los saldos con el banco, registrá nuevos cortes y revisá la proyección con los datos actualizados.

## 14. Seguir hábitos de consumo

Elegí **Análisis → Hábitos → Nuevo hábito**. En gastos personales podés seleccionar categorías propias. Para incluir un gasto individual usá **Movimientos → Podría haber evitado este gasto**. **Marca personal** permite indicar cómo lo considerás y **Marcar selección** funciona con varios gastos. La clasificación financiera original queda intacta. Nunca se crea una regla para el comercio a partir de una marca.

El resumen muestra **Gastos que quiero controlar** cuando hay seguimientos activos o gastos marcados. Si el cobro divide las transferencias del mes en curso, el resumen de juego muestra el mes calendario completo y el acumulado desde el cobro por separado. Podés tocar cada uno para ver su detalle. En **Hábitos → Gastos evitables** podés elegir moneda, fechas, categoría y movimiento. El ahorro hipotético considera solo consumos confirmados que cumplen los criterios y pérdidas comprobadas. Las referencias informadas se usan para comparar, sin generar cobros. La equivalencia diaria usa una base de treinta días.

### Transferencias, depósitos y resultados

1. Al elegir un seguimiento de **Casino y apuestas**, diferenciá lo destinado, la billetera, las conversiones y el depósito efectivo. Vinculá cada etapa al mismo origen para que cuente una vez. Si ya registraste la transferencia entre cuentas, vinculala al cargar la operación. Una transferencia a una billetera propia no demuestra una pérdida.
2. Para incorporar varias transferencias usá **Importar operaciones** o **Más opciones → Cargar lista**. Pegá una por línea con fecha, hora argentina con segundos e importe. Revisá posibles coincidencias antes de confirmar. El mismo importe a distintas horas puede corresponder a operaciones diferentes. Repetir una lista ya confirmada no vuelve a cargarla.
3. Si desconocés de qué cuenta salió el dinero o cuándo se actualizó su saldo, dejá el impacto pendiente. En el detalle podés seleccionar operaciones y conciliarlas juntas. Un débito requiere cuenta, saldo previo y hora. Si el banco ya lo refleja, indicá esa opción. Si el dinero sigue en una cuenta propia podés separarlo del disponible sin declararlo perdido.
4. **Confirmar resultado** permite informar saldo inicial, depósitos efectivos, retiros y saldo final. Ingresá cero solo cuando corresponda. El resultado neto es retiros más saldo final menos saldo inicial y depósitos efectivos. Las comisiones, bonificaciones y ajustes se detallan aparte para evitar volver a descontarlos. Para convertir otra moneda necesitás cotización y fuente. Una pérdida manual comprobada puede reemplazarse por una conciliación del intervalo con confirmación expresa.
5. **Configurar límites** permite elegir frecuencia, umbrales y un límite incluso de cero. Una pausa y los avisos son recordatorios dentro de la aplicación. Salarivo no bloquea ni realiza operaciones externas.

En el seguimiento de juego hay enlaces de orientación y autoexclusión. Se ofrecen recursos oficiales de [Sedronar](https://www.argentina.gob.ar/noticias/la-linea-141-de-la-sedronar-recibio-mas-de-23-mil-llamados-en-lo-que-va-del-2026), [Provincia de Buenos Aires](https://loteria.gba.gob.ar/juego-compulsivo) y [Ciudad de Buenos Aires](https://juegosegurolegal.gob.ar/). Verificá el alcance de cada programa en la jurisdicción correspondiente.

### Privacidad y límites de guardado

Los registros, categorías, reglas e historial pertenecen a tu cuenta. El ojo oculta importes en pantalla. Para editar, importar o exportar, activá **Mostrar importes**. Evitá escribir números completos de tarjeta, claves o códigos de seguridad. Guardá las descargas CSV y JSON en un lugar protegido porque se descargan sin cifrar.

Fuera de la carga inicial, podés guardar hasta **300 registros por tanda**, incluidas las categorías nuevas y las cuotas futuras. Si la solicitud supera el tamaño permitido, elegí menos filas. La cuenta admite hasta 20.000 registros vigentes, incluidos archivados y anulados.

Si cambia la sesión, otra pestaña guarda una edición o se interrumpe la conexión, verificá la cuenta, actualizá los datos y comprobá qué se guardó antes de repetir la operación.

## 15. Alquileres y gastos de vivienda

Entrá en **Finanzas → Compromisos → Alquileres** o en **Pagos → Alquileres** desde el celular. El mes de la cabecera es el período del presupuesto. Puede empezar el mes anterior si elegiste usar el calendario de cobros.

**Mi vivienda** muestra el estado de la liquidación de alquiler y, por separado, qué servicios te quedan por pagar, con el nombre y el importe restante de cada uno. Podés tener el alquiler pagado y el gas pendiente. El costo mensual incluye los conceptos que elegiste sumar, aunque se paguen aparte. Una estimación aparece identificada hasta que confirmes el importe.

### Registrar una vivienda

En **Registrar alquiler** elegí los compromisos del período, verificá los importes e indicá qué renglón corresponde al alquiler. Con **Vincular sin duplicar** conservás esos movimientos, sus pagos y sus reservas. Para una vivienda nueva ingresá un nombre, la moneda y el alquiler actual. Podés dejar condiciones y fechas sin definir. **Otro alquiler** inicia una ficha independiente.

- **Contrato** permite completar fechas, condiciones, responsables, depósito y avisos. Podés registrar una renovación, cambiar la vivienda principal o archivar una anterior. El depósito en garantía se sigue por separado. No se suma al disponible cotidiano.
- **Alquiler y servicios → Agregar concepto** permite vincular un gasto existente o cargar uno nuevo. Elegí si se paga junto, si suma al costo de vivienda y si participa en la proyección. Cada servicio admite su propia frecuencia, vencimiento y datos de consumo. Para completar meses anteriores elegí el mes y usá la repetición de un importe hasta otra fecha. Esto registra importes, sin presumir que ya se pagaron.
- Abrí cada concepto para ver su fuente, corregirlo, adjuntar su factura o reservarlo por separado. Si desactivás **Lo pago junto con el alquiler** queda disponible un botón de pago independiente.

### Cargar luz, gas y otros servicios

En **Mi vivienda → Servicios del mes** elegí **Luz**, **Gas** u **Otro servicio**. Ingresá el importe y, si querés, el consumo aproximado en kWh para luz o m³ para gas. En **Otro servicio** escribí también el nombre. Desde **Más opciones** podés cambiar el nombre o la unidad y completar proveedor, vencimiento o detalle de la factura.

Al guardar, se crea un gasto confirmado del período seleccionado, con pago independiente. En **Más opciones** activá **Es una estimación** si falta la factura o **Lo pago junto con el alquiler** si lo cobra la inmobiliaria. Si el gasto ya está en Movimientos, usá **Vincular gasto existente** para conservarlo. Cuando ya figura en **Servicios del mes**, tocá su importe para editarlo. **Adjuntos** en el aviso de guardado permite subir la factura.

Si el proveedor informa que una factura está saldada y ya se refleja en tu saldo, marcá **Ya pagado al proveedor**. Se muestra como pagada y conserva el gasto de vivienda sin registrar otra salida de dinero. Esta opción corresponde a una factura confirmada con pago independiente, sin pagos ni reservas activas y sin repetición. Para corregirla, editá el servicio y desmarcá la casilla. Si necesitás registrar un débito desde una cuenta, usá **Pagar concepto**.

### Comparar luz y gas

En **Mi vivienda → Luz y gas**, elegí el servicio y tocá una columna para consultar el mes. Las barras verdes muestran el importe y las azules, el consumo. Cada fila usa su propia escala. Las flechas recorren seis meses por vez sin cambiar el mes de Finanzas. Un guion indica que falta el dato.

El gráfico suma los servicios incluidos en esa vivienda por mes del presupuesto, tanto pagados como pendientes. Si cargaste una factura bimestral completa, figura una sola vez en el mes que elegiste. La variación compara con el último mes anterior con importe confirmado del mismo servicio. Las estimaciones se identifican y quedan fuera del cálculo de variaciones.

El costo medio es el importe facturado dividido por los kWh de luz o los m³ de gas. Incluye cargos fijos e impuestos, así que una suba puede tener varias causas. Para calcularlo se necesita el consumo de todos los conceptos del servicio en ese mes, con la unidad correcta y una suma mayor que cero.

### Pagar una sola vez

1. En **Mi vivienda** o **Compromisos**, tocá **Ya lo pagué**. El formulario muestra un único importe para los conceptos conjuntos de ese mes y moneda.
2. Ingresá lo que efectivamente pagaste. Si pagaste menos y ya quedó saldado, mantené **Pago total**. Para seguir debiendo una parte, elegí **Pago parcial**.
3. Revisá la distribución proporcional por concepto y la cuenta. Si conocés los importes finales de cada uno, actualizalos antes de pagar. Al confirmar se guarda el total y el desglose al centavo. Si el saldo que ingresaste ya contempla el pago, indicá que está reflejado.
4. En el aviso posterior podés abrir **Adjuntos** y guardar el comprobante común. También podés hacerlo desde el pago guardado. **Corregir pago** y **Revertir pago** afectan a todo el conjunto. Revertir conserva los importes definitivos registrados, el historial y los archivos.

**Separar dinero** permite cubrir el alquiler, agregar expensas, usar el total, la última liquidación confirmada, una estimación o un importe fijo. Elegí el margen y la cuenta. La reserva se aplica a los pendientes del período. Al cobrar, una preferencia habilitada puede sugerir la reserva del próximo compromiso registrado. Siempre confirmás vos. Ninguna acción mueve fondos fuera de Salarivo.

### Documentos y liquidaciones

- **Adjuntos** está disponible en cada movimiento, pago y ficha de alquiler. Admitimos PDF y fotos JPG o PNG. El dispositivo convierte la foto a PDF. Esperá la validación antes de descargarlo. La descarga y la baja pueden pedirte volver a verificar tu identidad. Eliminar el archivo conserva el movimiento.
- Para tener una copia del contrato usá **Archivos de la vivienda**. Para obtener sugerencias usá **Contrato → Leer contrato**. Revisá las páginas y corregí cada dato antes de aceptar. Si el documento está escaneado podés pedir una lectura en el servidor propio. La información de revisión es temporal.
- En **Subir liquidación** compará cada cargo con lo estimado. Vinculá los conceptos, revisá bonificaciones y conciliá el total. Podés actualizar reservas y conservar el documento en la vivienda. El total sirve como control, sin sumar un gasto adicional. La liquidación queda pendiente hasta registrar el pago. Para conceptos ya pagados o divididos entre categorías, revisá primero el registro previo.

### Aumentos, ingresos y alternativas

- **Aumentos** muestra los índices, fechas pendientes y la cuenta paso a paso. Usá la base anterior verificada. Un alquiler ya estimado para el mes del ajuste no debe recibir otra vez ese aumento. Podés ingresar una hipótesis si falta un dato. Confirmá solo cuando tengas información definitiva.
- **Cambiar referencia** permite elegir entre cobros, recibos, promedios e ingresos informados o proyectados. El saldo después de vivienda todavía debe cubrir tus demás gastos. **Historial** y **Evolución** comparan períodos con datos. Los huecos quedan sin calcular.
- En **Simular aumento** cambiá el porcentaje y los ingresos para ver el esfuerzo y el sueldo necesario. **Proyección** permite elegir un escenario guardado. **Simular mudanza** separa los costos de entrar, los gastos mensuales y el depósito recuperable. Las alternativas que guardás conviven con la vivienda vigente.
