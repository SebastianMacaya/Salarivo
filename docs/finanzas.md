# Guía de Finanzas de Salarivo

En **Resumen** podés ver cuánto tenés hoy, qué queda por pagar y cuánto te quedaría al final del período. Tocá una categoría del gráfico para ver en qué se fue la plata.

**Si ya tenés un archivo inicial de Salarivo**, leé el paso 12 antes de guardar nada, incluso antes de configurar el calendario. La carga inicial es opcional y solo está disponible mientras tu cuenta no tenga registros financieros.

## 1. Entrar a Finanzas

Iniciá sesión en Salarivo y elegí **Finanzas** en el menú principal. Revisá el período de arriba. Las flechas cambian de mes y el selector te permite ir directamente a otro período.

**Desde el celular**, tocá **Más → Finanzas**. Usá el desplegable junto al período para cambiar de sección. En **Resumen** y **Movimientos** tenés a mano **+ Gasto**, **+ Ingreso**, **Saldo** y **Tarjeta**. Si están ocultos, tocá el botón del ojo **Mostrar importes**.

Si empezás a mano, tocá **Agregar cuenta**. Elegí un nombre y una moneda. Podés guardar el saldo inicial y la fecha y hora en que lo consultaste. Creá una cuenta por cada saldo que quieras seguir, incluso si tenés pesos y dólares en el mismo banco.

## 2. Registrar un gasto

1. Tocá **+ Gasto**. Escribí la descripción, el importe positivo y la moneda. Usá coma para los centavos.
2. Revisá **Ya lo pagué**. Puede venir marcado en el período actual si tenés una cuenta disponible. Si todavía debés el importe, desmarcalo y cargá el vencimiento. Si ya pagaste, elegí la cuenta y la fecha efectiva.
3. Elegí una categoría o dejalo **Sin clasificar**. Confirmá el período financiero y tocá **Guardar**.

Si falta la liquidación, elegí **Estimado** o **Desconocido** en **Certeza del importe**. Podés dejar una referencia para proyectar mientras esperás el valor definitivo.

Para una compra con crédito, usá **Tarjetas → + Compra** o **+ Cuotas**. Si necesitás crear la tarjeta, usá solo un alias. En una compra financiada cargá el importe de la cuota actual, su número y la cantidad total. Las siguientes quedan estimadas con ese valor. Podés corregir cada una al recibir el resumen.

## 3. Registrar un ingreso

Tocá **+ Ingreso** e ingresá el concepto, el importe y la moneda. Si ya llegó el depósito, marcá **Ya lo cobré** y elegí cuenta y fecha de acreditación. Si el depósito está incluido en el saldo que cargaste, marcá **Ya está reflejado en el saldo que registré**.

Podés elegir un **Recibo de sueldo** disponible en la misma moneda. Compará bruto, neto y depósito. **Usar neto del recibo** copia el neto al formulario. Si el banco acreditó otro importe, conservá el valor real y anotá la diferencia.

Si el recibo llega después, usá **Movimientos → Subir recibo de sueldo**. Una vez procesado, abrí el ingreso original, tocá **Editar** y vinculalo. Así mantenés un solo cobro.

## 4. Actualizar un saldo

En **Resumen → Saldo** o **Cuentas → Actualizar saldo**, elegí la cuenta, ingresá el saldo real y fijá el corte en fecha y hora de Argentina. Guardá y revisá **Historial de saldos**.

El último corte de cada cuenta activa es el punto de partida. Se suman los cobros y se descuentan los pagos posteriores que todavía no estén reflejados. Lo anterior al corte y lo que coincide con él ya está incluido. Un nuevo corte conserva los anteriores y una diferencia entre saldos no genera un gasto ni un ingreso.

Para mover dinero entre tus cuentas usá **Cuentas → Transferencia propia**. Si cambia la moneda, indicá también cuánto recibiste. Cada cuenta aplica su propio corte. Las transferencias quedan fuera de los ingresos y gastos externos.

## 5. Importar un resumen de tarjeta

1. Creá la tarjeta en **Tarjetas → + Tarjeta** si hace falta. Elegí el período al que querés asignar las filas antes de revisarlas. Cambiarlo reinicia las correcciones sin guardar.
2. Entrá en **Importar**, elegí la tarjeta y seleccioná un archivo. El navegador lee el PDF o XLSX en tu dispositivo. El original queda fuera de Salarivo.
3. Para Excel, elegí la hoja y la fila de encabezados. Asigná la descripción y una columna de importe con su moneda, o columnas separadas para pesos y dólares. Tocá **Revisar filas**.
4. Revisá cierre, vencimiento y **Uso de datos nuevos**. La opción inicial es **Historial sin proyectar deuda**. Para compromisos actuales elegí **Incluir en la proyección**. En las compras en cuotas revisá si corresponde proyectar las siguientes.
5. Usá **Para revisar** y **Revisar y corregir**. Verificá importes, moneda, tipo, fechas, titular y categoría. Después de corregir, revisá la acción elegida. Si la operación ya existe, usá **Vincular a** para conservar su clasificación. Para un pago ya registrado, elegí **Conciliar pago** cuando coincidan tarjeta, moneda e importe. **Guardar referencia** deja el control pendiente sin debitar dinero.
6. Compará los totales por moneda. Elegí expresamente el resumen a pagar y los totales de control que correspondan. Un control sirve para comparar y no genera deuda. Revisá **Seleccionadas** y tocá **Confirmar selección**.

Solo al confirmar se guardan los registros elegidos y las referencias de origen para detectar duplicados. Si la tanda solo creó registros nuevos, **Deshacer última importación** permite anularla mientras siga en la vista previa y no hayas guardado otros cambios.

### Archivos compatibles

Elegí **un archivo por vez, de hasta 10 MB**. Se admite Visa PDF digital con texto, sin contraseña y de hasta 32 páginas. Para un escaneo, buscá el original digital o prepará una planilla. El importador de tarjetas no realiza OCR. Usá XLSX sin macros y hojas de hasta 3.000 filas y 80 columnas. Las celdas con fórmulas se omiten. Si las necesitás, prepará una copia con valores.

## 6. Revisar movimientos y categorías

En **Movimientos**, buscá por comercio o importe. Abrí **Filtros** para acotar por tipo, moneda, estado, categoría, tarjeta o fecha. **Ver todos** quita los filtros del período. En **Detalle y pagos** podés revisar origen, fechas, pagos y motivo de inclusión o exclusión de la proyección.

- En **Categorías → + Categoría** creá tus propios grupos. Con **+ Regla** podés sugerir una categoría cuando una descripción contenga cierto texto. Las reglas son de tu cuenta y conservan las clasificaciones anteriores.
- Para repartir un gasto, elegí **Editar → Dividir por categorías**. Usá categorías distintas y verificá que las partes sumen el total.
- Para cambiar varios movimientos, marcalos y tocá **Clasificar selección**. Esto reemplaza también las divisiones previas.
- Para quitar un registro equivocado, elegí **Editar → Anular este movimiento y conservar su historial**. Si tiene pagos, revertilos primero. En **Ajustes → Historial de cambios** podés consultar versiones anteriores del movimiento.

## 7. Registrar o corregir un pago

Buscá el compromiso en **Movimientos** y tocá **Registrar pago**. Para la tarjeta también podés hacerlo desde el resumen en **Tarjetas**. Ingresá lo que efectivamente pagaste, cuenta y fecha. Si el valor era estimado, confirmá primero el total definitivo. Un pago parcial deja la diferencia pendiente.

Para pagar varios compromisos compatibles de la misma moneda, marcalos y tocá **Pagar selección**. Si pagaste un resumen en dólares desde una cuenta en pesos, registralo individualmente e indicá el débito real en ARS.

En **Detalle y pagos**, **Corregir** revierte el registro anterior y lo reemplaza. **Revertir** deja sin efecto el registro. Un control importado que estaba vinculado a ese pago vuelve a quedar pendiente de conciliación. Estas acciones solo actualizan Salarivo. Los pagos y las transferencias se hacen en el banco.

## 8. Actualizar una cuota UVA

En **Préstamos**, buscá el préstamo y tocá **Actualizar cuota** en la próxima cuota contractual. Elegí **Confirmado**, cargá el importe informado por el banco, revisá vencimiento y período y guardá. En **Ver pagos y detalle** podés registrar el pago.

Si falta la cuota, usá **Editar préstamo → + Cuota**. Cargá el vencimiento real aunque la presupuestes en otro período. Si solo conocés el mes o una referencia estimada, podés guardar esos datos. El subtotal de cuotas conocidas puede diferir de la deuda informada por el banco.

**Prever cancelación** permite proyectar un pago anticipado. Las cuotas desde ese período quedan fuera de la proyección mientras la decisión siga vigente. El préstamo sigue activo hasta completar el pago. Si desistís antes de pagarlo, elegí **Cambiar decisión o importe → Descartar y volver al cronograma**.

## 9. Actualizar el alquiler

En **Ajustes → Sueldo y alquiler**, elegí **Nuevo escenario → Alquiler por IPC** o editá el existente. Indicá el mes y el importe base sin los ajustes que vas a aplicar, la moneda y la frecuencia acordada.

- Para cargar las variaciones a mano, usá **Agregar ajuste** por cada variación mensual y guardá el escenario. Los porcentajes se aplican sucesivamente hasta el período elegido.
- Para alquileres en ARS también podés elegir **IPC publicado** y el último mes de ajuste. El cálculo multiplica el importe base por el índice final y lo divide por el inicial. Si falta un índice, esperá a que esté disponible.

Verificá qué meses corresponden según tu contrato. La frecuencia sirve como referencia. En **Destino** elegí el gasto estimado existente y tocá **Aplicar al período**. Creá otro gasto solo si todavía no existe. Cuando llegue la liquidación, editá ese mismo movimiento y confirmá el importe definitivo.

## 10. Modificar un presupuesto

En **Proyecciones**, elegí período y moneda. Tocá **Editar presupuesto** o **+ Presupuesto**. Definí el límite y, si corresponde, restringilo a una tarjeta o categoría. Revisá **Ver movimientos** para saber qué consumos se imputaron.

La reserva adicional es lo que falta consumir hasta el límite. Si ya lo superaste, la reserva queda en cero y aparece el exceso. Cada parte de un gasto se asigna a un solo presupuesto. La asignación manual tiene prioridad. Para cambiarla, abrí **Editar → Más datos y proyección → Presupuesto**. Las cuotas de tarjeta requieren asignación explícita.

## 11. Consultar una proyección

En **Resumen → Cómo se calculó** revisá la base, los movimientos incluidos, las exclusiones y las reservas. Cada moneda se calcula por separado.

| Indicador | Cómo leerlo |
| --- | --- |
| Saldo real | Suma de las cuentas activas con saldo conocido hoy, incluso si elegiste otro mes. |
| Ingresos y pagos | Dinero que efectivamente entró y salió durante el período según la fecha del cobro o pago. |
| Consumo neto | Gastos y consumos confirmados menos reintegros. El pago de la tarjeta no vuelve a sumarse como consumo. |
| Proyección | Base más ingresos por cobrar, menos compromisos pendientes y reservas adicionales. Los estimados incluidos ya forman parte de los pendientes. |

En el período actual la base es el saldo real conocido. Los períodos futuros empiezan en cero salvo que elijas arrastrar el saldo proyectado. Una **estimación parcial** puede incluir referencias, reservas o datos sin conciliar. Un importe desconocido sin referencia queda sin sumar y sigue pendiente de confirmación.

El resumen de tarjeta cubre sus líneas de la misma tarjeta, moneda y período. Si una compra todavía no forma parte del total, marcá **Todavía no incluido en el total de la tarjeta** para proyectarla aparte. Quitá esa marca cuando la incorpores al resumen actualizado.

En **Proyecciones → Evolución mensual** elegí una perspectiva y un horizonte de hasta 48 meses. Tocá un mes para ver el detalle. El selector de arrastre en esta comparación es temporal. Para guardar la preferencia usá **Ajustes → Calendario y períodos**.

En **Ajustes → Dólar y conversión** podés guardar una cotización manual o consultar **Actualizar dólar blue**. Verificá fuente y fecha. La simulación usa la venta para estimar los pesos necesarios y conserva los saldos originales.

Los importes se calculan en centavos exactos. Las cotizaciones y los porcentajes admiten más decimales. Al redondear a centavos, una mitad exacta se redondea alejándose de cero.

## 12. Incorporar tus datos privados iniciales

Si empezás con una cuenta sin registros financieros, podés usar **Ajustes → Exportar y cargar datos iniciales → Configuración inicial privada**. Es opcional. Tener recibos salariales cargados no impide empezar.

Elegí un JSON propio en formato Salarivo de hasta **248 KB y 1.000 registros**. Revisá las cantidades por tipo, verificá que la sesión y el archivo sean tuyos, marcá la casilla y tocá **Confirmar carga inicial**. Para una planilla o un resumen de tarjeta usá **Importar**.

Una vez guardado el primer registro financiero, seguí con los formularios y el importador de tarjetas. El JSON de exportación contiene los registros vigentes. No incluye los PDF de sueldo ni el historial completo de versiones.

## 13. Mantener las finanzas al día

- **Al cobrar**, revisá **Ajustes → Calendario y períodos**. Podés usar el inicio del mes o el cobro anterior, indicar el día hábil contado desde fin de mes y agregar excepciones. Verificá los feriados bancarios extraordinarios y cargá el cobro real cuando lo conozcas. Dejá vacío **Período base fijo** para que avance con el calendario.
- **Al recibir un resumen**, conciliá compras, cuotas, reintegros y pagos. En **Resumen → Para revisar** resolvé los importes pendientes y movimientos sin clasificar. Controlá **Próximos vencimientos** en cada período donde hayas asignado compromisos.
- **Al preparar el mes siguiente**, marcá los ingresos y gastos recurrentes en **Más datos y proyección**. En **Proyecciones → Preparar mes siguiente**, seleccioná conceptos y presupuestos. Las copias quedan sin pagos, recibos ni vencimientos. Completá las fechas y confirmá los importes a medida que los conozcas.
- **Si cambia el sueldo**, en **Ajustes → Sueldo y alquiler** podés simular aumentos sobre una base fija o acumulados sobre el resultado anterior. Elegí una base manual o el neto de un recibo. Aplicá la estimación al ingreso previsto y actualizalo al cobrar.
- **Al cerrar el período**, compará los saldos con el banco, registrá nuevos cortes y revisá la proyección con los datos actualizados.

### Privacidad y límites de guardado

Los registros, categorías, reglas e historial pertenecen a tu cuenta. El ojo oculta importes en pantalla. Para editar, importar o exportar, activá **Mostrar importes**. Evitá escribir números completos de tarjeta, claves o códigos de seguridad. Guardá las descargas CSV y JSON en un lugar protegido porque se descargan sin cifrar.

Fuera de la carga inicial, podés guardar hasta **300 registros por tanda**, incluidas las categorías nuevas y las cuotas futuras. Si la solicitud supera el tamaño permitido, elegí menos filas. La cuenta admite hasta 20.000 registros vigentes, incluidos archivados y anulados.

Si cambia la sesión, otra pestaña guarda una edición o se interrumpe la conexión, verificá la cuenta, actualizá los datos y comprobá qué se guardó antes de repetir la operación.
