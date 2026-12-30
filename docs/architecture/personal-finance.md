# Finanzas personales

La [guía de uso](../finanzas.md) describe el recorrido diario. El [ADR 0021](../adr/0021-personal-finance.md) documenta las decisiones de diseño y sus límites.

## Alta opcional por Telegram

El [ADR 0023](../adr/0023-telegram-expenses.md) describe la conexión y sus límites. El [webhook](../../apps/api/src/finance-telegram.ts) acepta únicamente POST sin cookies ni origen de navegador con secreto propio. Un [analizador determinista](../../packages/finance/src/quick-expense.ts) identifica importe, descripción, moneda y cuenta usando el catálogo común y reglas del titular. El borrador no consulta recibos ni cotizaciones. Al confirmar se valida y guarda en la misma transacción versionada que la web. El chat recibe una vista previa con el detalle enviado y una indicación de si la cuenta es explícita o predeterminada. Los saldos y nombres de cuentas del libro permanecen en Salarivo.

La protección por número y la lectura de tickets se habilitan por vínculo. El [lector de fotos](../../apps/api/src/telegram-receipt.ts) ejecuta OCR neuronal local en segundo plano. El borrador usa el importe leído, una etiqueta genérica o la descripción del pie y la cuenta indicada o predeterminada. No se crea un adjunto. La confirmación pasa por el mismo control de versión del libro. La [ayuda adicional de IA](../adr/0023-telegram-expenses.md) está desactivada por defecto y solo puede confirmar cifras dudosas mediante el proveedor que ya usa el worker. Desactivarla conserva la lectura local.

Los mensajes de pago y los pies de foto con «pagué», «aboné» o `/pago` requieren teléfono verificado. La API limita la consulta al titular y a la moneda y período elegidos, incluyendo las cancelaciones de préstamo y los registros relacionados necesarios para evaluar el estado. El [motor de pagos](../../packages/finance/src/quick-payment.ts) usa el estado del mismo libro y el [reparto de alquileres](../../packages/finance/src/rent-payment.ts) compartido con la web. Una coincidencia única con importe confirmado permite pagar el saldo o una parte. Solo se agregan pagos. El chat recibe el período, el importe y, si es parcial, el resto del compromiso, sin listar movimientos ni exponer saldos de cuentas. Una consulta fallida nunca se convierte en un alta automática.

## Flujo y límites de acceso

La ruta `/?section=finance` monta el módulo React bajo la identidad de la sesión. La API Fastify exige la misma autenticación que las demás pantallas del titular. Para leer o escribir el libro, la web adjunta el UUID de la cuenta que abrió el formulario en `X-Finance-Owner`. La API lo contrasta con la sesión antes de usar el UUID autenticado en las consultas. Si cambia la sesión, la operación se rechaza. Un ID recibido en el cuerpo nunca elige al propietario.

- `GET /api/v1/finance` devuelve una vista consistente de los registros vigentes, referencias de recibos propios aptos e índices públicos disponibles.
- `POST /api/v1/finance` recibe la revisión conocida, un identificador único de solicitud y los registros que cambian. Una validación de esquema y relaciones precede a la escritura. Repetir exactamente un comando confirmado devuelve el estado vigente. Una edición concurrente produce conflicto y exige recargar.
- `GET /api/v1/finance/history/:id` permite paginar versiones previas del registro propio.
- `GET /api/v1/finance/quotes/blue` consulta, a pedido, una URL pública fija con caché breve y límites de frecuencia, tamaño y tiempo. El proveedor no recibe datos del libro. La cotización puede ingresarse manualmente.

La migración 034 crea `finance_books`, `finance_changes` y `finance_records`. La sesión y las claves de usuario delimitan los datos. El conjunto se valida dentro de la misma transacción que marca versiones anteriores y agrega las nuevas. Se conserva el historial de correcciones. La eliminación de la cuenta alcanza las tres tablas. Los vínculos con documentos pueden desaparecer sin borrar los movimientos. Ver [retención](../privacy/data-retention.md).

### Cuentas, tarjetas y preferencias

El [modelo](../../packages/finance/src/model.ts) guarda campos opcionales en las versiones existentes de cada cuenta y tarjeta. La entidad, el alias, el producto, los colores, el estilo, el orden, la marca de favorita y la visibilidad pertenecen al libro del titular. Un préstamo también puede identificar a su entidad. La vista de cuentas, la opción de ocultar terminaciones y las cuentas preferidas para gastos e ingresos se guardan en el registro de configuración del calendario. La [API](../../apps/api/src/finance-validation.ts) verifica que las referencias pertenezcan al mismo libro. La exportación de privacidad conserva la clave pública de la entidad como `institution` y omite los UUID de los vínculos internos.

Los colores usan `#RRGGBB`. Logo, ícono y estilo se expresan como claves locales de catálogo. Solo se admite una terminación opcional de cuatro dígitos en `last4`. El esquema rechaza campos para números completos, PIN o códigos de seguridad y filtra secuencias largas de dígitos en los nombres y alias recibidos. Las validaciones de texto se aplican al guardar el registro editado para permitir que el resto del libro siga operando con versiones previas.

La tarjeta sin tipo conserva el tratamiento histórico de crédito titular. Una adicional apunta directamente a la titular mediante `additionalOf`. Los resúmenes, consumos y presupuestos con `cardId` se vinculan a la titular. La tarjeta de débito o prepaga requiere una cuenta propia y comparte su saldo. El formato virtual es independiente del tipo de financiación. Límite y crédito disponible son importes informados por separado, con moneda explícita. Ninguno aporta saldo ni se calcula por diferencia. Ocultar un producto (`hidden`) o cambiar el estado visual de una tarjeta conserva los compromisos y el dinero disponible. El archivo de la cuenta y su exclusión del disponible siguen las reglas del motor.

El [catálogo de entidades y redes](../finance-identities.md) es local y común a todos. La interfaz resuelve primero la clave elegida. Para registros anteriores admite coincidencias inequívocas por texto. Esas sugerencias se guardan al confirmar el formulario. La personalización solo selecciona colores hexadecimales y estilos locales. El resumen agrupa importes exactos por moneda y calcula porcentajes sobre los positivos visibles, con el saldo total del motor como referencia independiente. El patrimonio conocido resta a los activos los saldos de deuda informados de préstamos activos y los resúmenes pendientes confirmados, sin descontar nuevamente sus consumos o adicionales.

La importación Visa sigue el circuito local de revisión. Usa emisor, red, fecha de cierre, vencimiento y terminaciones de titular o adicionales cuando hay evidencia. Una coincidencia ambigua requiere selección. Los roles detectados no crean titulares ni autorizan guardar consumos automáticamente.

## Cálculos y fuentes

El [motor compartido](../../packages/finance/src/engine.ts) usa centavos enteros y cadenas decimales. Calcula ARS y USD por separado. Los registros anteriores conservan sus valores y las cuentas activas sin tipo siguen participando del disponible.

### Disponible y proyección

Los activos suman saldos conocidos de cuentas activas. El dinero líquido incluye las cuentas elegidas. Para sumar una inversión hacen falta liquidez inmediata e inclusión explícita. Si hay un tope de retiro informado, se toma como máximo ese importe. El vencimiento de una inversión por sí solo no acredita fondos.

**Disponible hoy = dinero líquido − compromisos aplicables − reserva adicional de presupuestos.** El período de hoy sigue la fecha de Buenos Aires y el calendario configurado. Se consideran los saldos pendientes del período, pagos anteriores que siguen abiertos, vencimientos hasta hoy y dinero explícitamente reservado para períodos posteriores. Las compras importadas antiguas sin resumen ni reserva activa quedan fuera del disponible y de los avisos de vencimiento. Un importe desconocido sigue pendiente de confirmar, incluso si hay una referencia o una reserva. El motor señala que el resultado es parcial cuando faltan saldos incluidos o hay compromisos sin confirmar.

La proyección usa el período elegido, que puede diferir del mes de vencimiento. Suma entradas previstas y descuenta compromisos y presupuestos del período. Puede usar un período base fijo. Los meses futuros son independientes salvo que se elija arrastrar el saldo. Ningún ingreso previsto aumenta la caja de hoy. El próximo cobro toma primero la fecha de un sueldo pendiente y, en su defecto, el calendario configurado por la persona.

### Reservas, tarjetas y presupuestos

Una reserva es parte del movimiento que se va a pagar. Una reserva independiente se registra como gasto con `reservationOnly` y solo cuenta como consumo por la parte pagada. Su liberación conserva los pagos anteriores y elimina el compromiso restante. Liberar una reserva vinculada a una deuda conserva la deuda. En el período aplicable se descuenta el mayor entre el saldo pendiente y la reserva aún activa. Un pago parcial reduce ambos. Al completar un pago por otro importe, la web conserva el importe anterior, confirma el nuevo y registra el pago en una sola revisión.

El consumo de tarjeta se calcula sobre las líneas. El resumen absorbe las de su ciclo y moneda, incluidas sus reservas, salvo las marcadas como pendientes de liquidación. Una reserva explícita del resumen tiene prioridad sobre las de esas líneas. Los reintegros de tarjeta confirmados antes del cierre pueden reducir los cargos de ese ciclo hasta el importe sin cubrir.

Cada parte de un consumo utiliza a lo sumo un presupuesto. La reserva adicional cubre solo la diferencia positiva entre el límite y lo ya consumido o separado para ese presupuesto. Se puede excluir un presupuesto del disponible actual y conservarlo en la proyección. Las categorías y reglas se resuelven con los registros del titular.

### Saldos y transferencias

Cada cuenta parte del último corte aplicable y suma solo los movimientos posteriores que todavía no están reflejados. La web calcula la diferencia al ajustar el saldo. Queda registrada junto al tratamiento elegido. La [API](../../apps/api/src/finance-validation.ts) permite revisar el tratamiento y conserva cuenta, fecha, importe y diferencia. Si se vincula un pago, exige que sea de la misma cuenta, anterior o simultáneo al corte, ya reflejado y por el importe y sentido de la diferencia. Revertirlo devuelve el ajuste a revisión. Si el ajuste creó un movimiento nuevo y la reversión deja sin efecto su único pago total, la misma revisión anula también ese movimiento, salvo edición explícita. Los compromisos preexistentes vinculados siguen pendientes. Para corregir el saldo se agrega otro corte.

Cada lado de una transferencia propia se evalúa contra su propio corte. La comisión se debita en origen y se registra como salida de caja. Si la persona indica cotización, la API verifica el importe de destino en centavos. El capital de una inversión parte del valor inicial informado, suma aportes por transferencia y resta el capital declarado en retiros. Sin desglose de un retiro queda indeterminado el capital restante. El resultado realizado del retiro compara el importe retirado con el capital declarado, antes de comisión. Una nueva valuación no genera un ingreso.

Las estadísticas separan desembolsos de préstamos y reintegros de los ingresos ganados. Los intereses y rendimientos acreditados forman parte de esos ingresos. El efectivo reintegrado reduce el gasto al cobrarse.

### Hábitos, movimientos y disponible

La [migración 035](../../packages/database/migrations/035_finance_habits.sql) admite `habits` y `habitEvents` en el mismo libro versionado. El seguimiento es optativo. La persona elige sus categorías y puede aplicar una clasificación personal a uno o varios movimientos. Una excepción individual (`avoidable: false`) tiene prioridad sobre la selección de la categoría. La marca conserva las categorías financieras y las reglas del comercio. Para gastos divididos, el [motor de hábitos](../../packages/finance/src/habits.ts) toma la parte de cada categoría seleccionada. El informe conjunto reúne las categorías elegidas para contar cada parte una sola vez.

Las operaciones distinguen la fecha local, la hora opcional, el importe, la unidad, el estado de confirmación y el tratamiento del saldo. Una operación confirmada puede seguir pendiente de conciliación bancaria. El dinero destinado incluye el envío original y los depósitos directos. Una etapa posterior vinculada por `parentId` al envío original del mismo hábito conserva su detalle y queda fuera de ese acumulado. El identificador de grupo sirve para revisión. La conversión a la moneda del hábito exige una cotización explícita con fuente. Se conservan hasta ocho decimales de USDT y doce de cotización con aritmética entera hasta redondear a centavos. Una tasa faltante deja pendiente la conversión. Las cuentas bancarias y los presupuestos siguen expresados en ARS y USD.

| Tratamiento | Efecto en el libro |
| --- | --- |
| Pendiente, ya reflejado o sin impacto | Conserva los saldos. La persona puede revisar las operaciones pendientes. |
| Vínculo con un movimiento o transferencia | Mantiene los efectos del registro de origen. La API exige un vínculo único, vigente, del titular y por el mismo importe y moneda. El movimiento vinculado queda fuera de la suma independiente de gastos evitables. |
| Débito | Requiere un envío confirmado con cuenta propia, misma moneda y hora posterior al último corte. El motor lo aplica una vez hasta que un nuevo corte lo absorbe. |
| Dinero separado | Mantiene el activo y reduce la liquidez de la cuenta elegida mientras se mantenga esa decisión. Al vincular una transferencia propia se usa la cuenta de destino y el importe recibido. |

La exclusión de indicadores y el impacto de caja se editan por separado. Los resultados en plataforma y las conversiones carecen de efecto directo sobre las cuentas. El usuario debe revisar la separación de fondos al cambiar su destino o actualizar su situación.

### Resultados, referencias y límites

El resultado neto es **retiros efectivos + saldo final − saldo inicial − depósitos efectivos**. Una pérdida se presenta con signo negativo. El cálculo con operaciones individuales requiere saldos comparables, depósitos y retiros explícitos, incluso si los retiros fueron cero. Las comisiones, bonificaciones y ajustes se detallan por separado cuando ya están incluidos en los saldos. La persona puede confirmar los cuatro importes en la moneda del hábito para un intervalo inclusivo o declarar una pérdida comprobada. La API rechaza intervalos confirmados superpuestos en un mismo hábito. Para reemplazar una pérdida manual se anula el registro anterior en la misma revisión y se conserva el historial. El resultado confirmado prevalece sobre el cálculo por operaciones. Los totales conciliados de depósitos y retiros sustituyen a los detalles de su intervalo. El motor toma intervalos completos y evita prorratear un resultado entre fechas sin evidencia.

Los ingresos del período se calculan con los cobros registrados y vigentes, sin desembolsos de préstamos. Una referencia manual fechada puede aportar el último ingreso informado sin crear un cobro. Los días equivalentes usan una base de 30 días corridos. Las demás equivalencias requieren referencias personales positivas. El escenario de ahorro hipotético toma las pérdidas confirmadas, los consumos de tarjeta confirmados sin conciliación pendiente y la parte pagada de los gastos en efectivo y reservas. Una transferencia entre cuentas propias queda fuera de ese escenario.

Los límites se evalúan al día de consulta, por día local, semana de lunes a domingo, mes o período presupuestario configurado. Cada combinación de métrica y ventana admite un límite, incluido cero. Los avisos usan los umbrales elegidos del 50, 80 y 100 por ciento y el exceso estricto. La comparación con cero omite porcentajes indefinidos. Las pausas, los avisos y los objetivos de cuidado son informativos. Salarivo carece de acceso para bloquear operaciones externas.

## Importación y operación

La [revisión privada de transferencias](../../apps/web/app/finance-habit-review.ts) admite hasta 250 filas y 24 000 caracteres por tanda. La web prepara las filas en memoria y calcula una huella determinística de la billetera normalizada, la fecha, la hora, el importe y la moneda. Las coincidencias requieren revisión antes del guardado. La API conserva la clave de origen aunque se corrija o anule una operación. El índice único se limita a las versiones vigentes de cada titular. El historial y las huellas se tratan como información privada.

El navegador lee un archivo de hasta 10 MiB por vez. El lector de XLSX limita el tamaño expandido y omite fórmulas. El lector de PDF admite hasta 32 páginas de texto digital, con dos formatos de columnas Visa y una detección genérica que requiere revisión. El formato antiguo reconstruye la fecha a partir del último año y mes impresos y separa las columnas facturadas del precio de referencia. Los controles por plástico se suman por moneda. El formato moderno distingue los pagos y créditos anteriores del bloque de consumos. Los documentos escaneados sin texto requieren otra fuente. El archivo y su texto completo permanecen en el dispositivo.

Sólo se guardan las filas seleccionadas, junto con su procedencia. Los archivos equivalentes y las coincidencias entre fuentes se revisan antes de confirmar. Los límites del lector se centralizan en `finance-import-xlsx.ts`. El JSON inicial se restringe en la interfaz a una cuenta vacía, 248 KiB y 1000 registros, dentro del límite HTTP general. Las operaciones posteriores admiten hasta 300 registros. El exportador JSON puede producir archivos mayores que la carga inicial.

Para verificar la implementación se usan las pruebas de los paquetes, la integración de la API con PostgreSQL aislado y `npm run test:browser:finance --workspace @salarivo/web` contra la web local. El recorrido de navegador usa documentos y cuentas sintéticos. El arranque de API y worker informa la versión del esquema para comprobar el despliegue sin consultar datos personales.

## Vivienda y contratos

La [migración 037](../../packages/database/migrations/037_finance_leases.sql) habilita la colección `leases` en el libro privado. Una ficha contiene condiciones, vigencia, depósito, parámetros de ajuste, referencia de ingreso y alternativas de mudanza. La relación `movement.housing.leaseId` apunta a un contrato del titular en la misma moneda. La ficha no genera saldos. Cada concepto usa el movimiento existente, con identificación del período, costos, frecuencia, pago conjunto opcional e inclusión en los indicadores. La API admite un alquiler base vigente por ficha y período, además de los conceptos asociados.

El agrupamiento de movimientos anteriores exige un grupo explícito de alquiler, o el grupo Vivienda con una línea de alquiler en el mismo período presupuestario y moneda. La clasificación por comercio o categoría nunca basta. La vinculación explícita desde la web permite identificar varios contratos. Un servicio independiente conserva su gestión individual. Las vistas de pagos, actividad y saldos usan los mismos identificadores.

Cuando el proveedor confirma una factura saldada y se desconoce el débito bancario, la persona puede marcar el servicio con `housing.settledExternally`. La API exige un servicio independiente vigente, con importe confirmado positivo y sin pagos ni reservas activos. La factura se considera pagada por su importe completo en vivienda y se cuenta una vez en el consumo de su período. La marca no genera pagos, fechas de cobro ni movimientos de caja. Tampoco deja un vencimiento pendiente. Desmarcarla vuelve a habilitar el compromiso y permite registrar el pago real cuando se conoce. La marca se guarda con la versión del movimiento en el libro privado.

Para registrar un pago conjunto se parte de un importe real. La web lo prorratea sobre los importes pendientes con enteros y asigna centavos por mayor resto, desempate por ID estable. El lote de pagos guarda `rent` y `groupId` con la misma cuenta, instante y tratamiento del saldo. El cargo agregado y cada proporción son dos vistas del mismo desembolso. La corrección revierte todo el grupo y crea otro en la misma revisión. Si cambia el importe definitivo se conserva la previsión original. Al revertir un pago definitivo vuelve a quedar pendiente la última obligación confirmada. La reserva opera sobre las mismas líneas. Una preferencia de reserva al cobrar activa una sugerencia interna, siempre sujeta a confirmación.

Las liquidaciones solo se aplican tras revisión. Se concilian sus líneas contra el total y se conserva evidencia del origen para detectar una segunda carga. Adjuntar un contrato, factura o constancia sigue el [protocolo de adjuntos](../adr/0022-finance-attachments.md). Los archivos quedan fuera del JSON portátil. Los pasos de lectura en servidor están limitados a contratos y liquidaciones y requieren solicitud explícita.

### Índices y escenarios

El IPC general mensual utiliza las observaciones nacionales versionadas de [Datos Argentina e INDEC](https://www.datos.gob.ar/dataset/sspm_145) ya sincronizadas. Se selecciona la revisión más reciente de cada período y se conserva la fecha de consulta. La fecha de actualización de origen, cuando existe, depende de la fuente. Para el ICL diario se consulta la [API de variables del BCRA](https://www.bcra.gob.ar/archivos/Catalogo/Content/files/pdf/principales-variables-v4.pdf) desde el servidor con serie y ventana públicas fijas. El endpoint autenticado `GET /api/v1/finance/quotes/icl` mantiene la última ventana de hasta 950 días en memoria durante una hora. No se envían datos del libro. Si falla la consulta conserva la última lectura en el proceso y señala la actualización pendiente. La atribución y condiciones de la fuente se pueden revisar en el [aviso del BCRA](https://www.bcra.gob.ar/aviso-legal/).

La propuesta de ajuste usa niveles comparables inicial y final o el producto de variaciones mensuales. Un mes sin índice queda pendiente. Una base estimada requiere confirmación antes de volver a aplicar un ajuste. Ni el IPC ni el ICL del alquiler se aplican a los demás cargos. Las simulaciones, alternativas y objetivos de ingreso se identifican por separado. Los datos guardados en un escenario no generan nuevos gastos por sí mismos.
