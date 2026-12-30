# ADR 0023 — Gasto pagado desde un bot personal de Telegram

- Estado **Proposed**
- Fecha 2026-12-29
- Relacionado con [Finanzas](0021-personal-finance.md).

## Contexto

La carga cotidiana desde el teléfono necesita una confirmación breve y explícita. El bot distingue el alta de un gasto manual pagado del registro de un pago sobre un compromiso existente. Telegram recibe el contenido de la conversación.

## Decisión

Cada titular configura su propio bot desde una sesión autenticada con el control de titular de Finanzas. La API usa el token para consultar la identidad del bot, comprobar que no esté destinado a otro webhook y registrar el [webhook HTTPS](https://core.telegram.org/bots/api#setwebhook) en el origen público de la instalación. El alta por texto descarta el token. La lectura opcional de fotos requiere autorización adicional. El bot y el usuario del libro tienen restricciones de unicidad.

La [migración 039](../../packages/database/migrations/039_finance_telegram.sql) guarda huellas del secreto del webhook y del código del [enlace de un solo uso](https://core.telegram.org/bots/features#deep-linking). El código dura diez minutos. Al vincular se reemplaza su huella por un HMAC del chat privado, calculado con el secreto recibido en la cabecera. El primer chat que presente el código correcto queda autorizado. Cada mensaje exige remitente humano igual al chat, titular activo con sus aceptaciones vigentes y secreto correcto. La desvinculación elimina esa autorización.

La respuesta al webhook contiene una [operación de Telegram](https://core.telegram.org/bots/api#making-requests-when-getting-updates). Los botones identifican el borrador con un valor aleatorio. El proceso de API retiene hasta diez borradores por conexión y mil en total. Cada uno vence a los diez minutos y se retira en el siguiente barrido de quince segundos. El bloqueo de la vinculación serializa las confirmaciones. El identificador creciente del mensaje en el chat evita repeticiones. La revisión, el identificador de solicitud y las validaciones del libro protegen la escritura atómica del gasto y su pago.

## Pagos sobre compromisos existentes

El alta común conserva la confirmación **Guardar**. Para registrar un pago con **Registrar pago** se exige además verificación vigente del teléfono al preparar y al confirmar. El importe puede provenir del mensaje, del total de un ticket o del saldo pendiente de una única obligación confirmada. Se comparte con el chat el período, el importe propuesto y el saldo de esa obligación si queda un resto, sin enviar etiquetas privadas del libro, números de cuenta ni saldos bancarios. La cuenta de origen es la indicada o la predeterminada y debe usar la moneda del compromiso.

El borrador de pago solo agrega registros de pago sobre gastos, resúmenes o cuotas de préstamo del titular. Un alquiler conjunto usa el mismo grupo y reparto que la web. La falta de coincidencia, una ambigüedad, un exceso o un compromiso saldado impiden confirmar. Los cambios del total de la deuda, la conciliación y la conversión de moneda requieren la web. El bot carece de acceso para transferir dinero.

## Contacto y lectura opcional de tickets

La [migración 040](../../packages/database/migrations/040_telegram_receipts.sql) permite exigir que el titular comparta su [contacto de Telegram](https://core.telegram.org/bots/api#keyboardbutton) a pedido del bot. El identificador de ese contacto debe coincidir con el remitente y el chat. La primera verificación fija la huella HMAC del número usando un prefijo propio. Cada treinta días se requiere una verificación nueva. En el intervalo se comprueban el chat, el estado del vínculo y la fecha de verificación. Telegram no entrega el número en cada mensaje. Un cambio detectado bloquea la carga y requiere verificar el número original o desconectar y vincular nuevamente desde Salarivo.

Para habilitar fotos se exige otra entrega del token en la sesión del titular. La API verifica identidad del bot y destino de entregas. El proceso mantiene el token en memoria hasta la verificación de contacto, como máximo diez minutos más el intervalo de limpieza. Al verificar, el [adaptador](../../apps/api/src/telegram-photos.ts) cifra el token con AES-256-GCM, IV aleatorio y el titular como dato autenticado. La clave se deriva por HMAC con un contexto específico y el secreto aleatorio de la cabecera de Telegram. La base conserva una huella del secreto. Se necesita una entrega autorizada para descifrar la credencial y llamar a [getFile](https://core.telegram.org/bots/api#getfile) y enviar el borrador. La desactivación borra la credencial, cancela la cola y descarta los borradores de fotos.

El endpoint acepta referencias de fotos de Telegram. La descarga, validación y lectura se hacen fuera del pedido, en una cola volátil independiente del procesamiento salarial. La cola admite un trabajo por vínculo, seis por minuto por vínculo, doce en espera y una lectura activa. Se vuelve a comprobar la autorización antes de descargar y antes de armar el borrador. Un reinicio puede requerir reenviar la foto. El [lector local](../../apps/api/src/telegram-receipt.ts) identifica un importe inequívoco, la moneda y una etiqueta genérica opcional. El titular puede agregar el detalle y la cuenta en el pie de foto y debe confirmar la carga.

Para registrar un pago, la secuencia de encabezado de Santander, «Comprobante de transferencia» e «Importe debitado» con moneda permite sugerir el banco emisor. La pista se procesa en memoria. Si el pie no indica cuenta, se exige una sola cuenta bancaria activa del titular en ese banco y moneda. Ante cero o varias coincidencias se pide identificar la cuenta. El borrador muestra el banco, sin números de cuenta ni texto libre del documento. Esta pista no cambia la cuenta de pagos existentes.

## Comprobante al confirmar una foto

Sin pie de foto, el lector local compara palabras del destinatario o encabezado con los comercios, proveedores y conceptos de pagos vigentes del titular. Las pistas y la fecha se procesan en memoria solo para esta búsqueda. Una propuesta única puede mostrar una pista genérica de una lista acotada, importe, moneda, fecha de pago y período. Nunca incluye el nombre privado del libro ni texto libre del OCR.

Para adjuntar se exige coincidencia de destinatario, importe exacto y moneda. Si se reconoce una fecha debe coincidir con el día del pago en Buenos Aires. Sin fecha se consultan los últimos 31 días. Las pistas contradictorias, las coincidencias solo por importe y los resultados truncados requieren revisión. Un ticket reconocible de compra sin pago coincidente puede conservar el borrador de gasto nuevo. Para un comprobante de pago sin coincidencia el chat solicita un pie de foto, salvo los casos de alquiler y servicios detallados a continuación.

La foto sin pie puede proponer un pago nuevo de alquiler únicamente con evidencia de pago y un concepto explícito de alquiler de vivienda. Un pago existente coincidente tiene prioridad incluso si ya tiene comprobante. Se usa la fecha de ejecución o el día del mensaje en Buenos Aires y se conserva la hora del mensaje. Se mantienen las comprobaciones de cuenta y saldo posterior. La búsqueda de pendientes está limitada a movimientos de alquiler del titular en la moneda del comprobante y sus pagos. Se rechaza una búsqueda truncada. Solo se incluyen períodos con un único alquiler compatible, importes confirmados y saldo suficiente. El importe puede cubrir una parte. El bot muestra el resto antes de confirmar.

Con varios meses, el selector ofrece mes, importe y origen. Solo el servidor conserva las asignaciones por concepto. Cambiar la selección invalida la confirmación anterior. Con un único mes se ofrece el borrador directo. **Registrar pago** aplica un único reparto y vincula el PDF al pago conjunto. La elección, la navegación, la cancelación y el vencimiento no registran operaciones.

Un comprobante sin pie también permite buscar un servicio abonado aparte. El lector exige evidencia de pago y compara en memoria las pistas del destinatario con tipos de servicio conocidos o nombres completos normalizados del titular. Los servicios personalizados requieren clasificación en vivienda o el grupo Servicios. Los pagos existentes tienen prioridad. Se aplican los mismos límites de moneda, cuenta, saldo, revisión, fecha y período que para alquiler. Solo se ofrecen facturas confirmadas compatibles sin liquidación conjunta, tarjeta, préstamo ni pago externo. Con permiso para nombres, se puede mostrar la etiqueta filtrada del servicio. En los demás casos se usa una denominación pública o «Servicio». El selector nunca recibe texto libre del OCR. Elegir un mes no guarda nada hasta confirmar el pago.

El borrador muestra que la confirmación guarda una copia privada. Durante los diez minutos del borrador solo se retienen en memoria la referencia de Telegram y una huella SHA-256 de la imagen junto con los datos de la operación. **Cancelar** o dejarlo vencer evita la subida. La confirmación consume el botón una vez y agenda la descarga en una segunda cola con los mismos límites que la de lectura. Si la imagen cambió se descarta. El [conversor](../../apps/api/src/telegram-proof.ts) decodifica y vuelve a codificar los píxeles sin metadatos mediante procesos aislados. Genera el mismo formato PDF de una página que la web.

Con «Comprobante de luz» el bot busca pagos vigentes por descripción, período, moneda, importe y cuenta si fue indicada. En ambos modos se omiten pagos revertidos o con comprobante en revisión o disponible. Un alquiler conjunto es una sola opción y conserva una única copia vinculada con todas las partes pagadas.

Si quedan varias opciones, el chat privado verificado recibe cinco por página. Los botones muestran concepto, importe exacto del pago y cuenta. La lista numerada conserva fecha y hora argentina y período. Los identificadores quedan en el servidor. Cada selección se limita a la página visible y al mensaje original del bot. Se rota el valor aleatorio al navegar sin extender los diez minutos. Elegir permite revisar y volver a la lista sin otra lectura. Solo **Adjuntar comprobante** confirma una opción y vuelve a comprobar la revisión, la propiedad y la ausencia de comprobante. No crea otro pago ni modifica el saldo.

La [migración 043](../../packages/database/migrations/043_telegram_payment_details.sql) agrega el permiso opcional `payment_details` por vínculo. El valor inicial es falso. La activación desde la web requiere teléfono verificado y fotos activas. Solo para elegir entre varios pagos, habilita el nombre del movimiento y de la cuenta que financió el pago. Se filtran los nombres antes de enviarlos. Se omiten notas, alias bancarios, terminaciones, saldos y texto libre del OCR. Sin permiso se usa una pista genérica o el concepto aportado en el pie y el tipo de cuenta. Al ocultar los nombres se cierran los selectores activos. Desactivar fotos también revoca el permiso. Telegram gestiona por separado el historial ya enviado.

El [registro del comprobante](../../apps/api/src/finance-attachments.ts) verifica el vínculo y la revisión del libro, reserva cuota y claves en estado `OPEN`, escribe el PDF temporal y comprueba sus metadatos antes de la copia canónica. Revalida el vínculo y la revisión, registra la operación financiera si corresponde, comprueba cada relación de pago y movimiento del dueño y habilita la validación del PDF en una sola transacción. Si falla, se revierte la operación y se programa la limpieza de ambas claves. El vencimiento de la reserva cubre interrupciones del proceso. El bot edita el mensaje sin incluir claves ni enlaces de descarga. El [worker de adjuntos](0022-finance-attachments.md) controla la disponibilidad posterior del archivo independientemente del pago.

## Ayuda externa opcional para las cifras

La [migración 041](../../packages/database/migrations/041_telegram_ticket_ocr.sql) inicia la ayuda externa desactivada en todos los vínculos. El titular puede activarla tras verificar su contacto y habilitar fotos. La desactivación de la lectura de fotos también quita esa autorización.

Con el permiso vigente, dos pasadas locales deben reconocer un único renglón de total y coincidir en moneda, cifras y coordenadas. Si persiste incertidumbre de reconocimiento o un separador duplicado, el [segmentador](../../apps/api/src/telegram-amount.ts) exige contexto de ticket, descarta señales de datos sensibles y aísla una fila de dígitos y su separador. Solo un PNG binario regenerado sin metadatos puede llegar al proveedor. Un ticket completo, una respuesta contradictoria o un texto libre no pueden completar ese mecanismo.

El [worker](../../apps/worker-documents/src/telegram-ticket-ocr.ts) mantiene la única configuración de Z.ai y comparte los límites de costo y concurrencia con el procesamiento salarial. La API entrega el recorte cifrado por una tabla temporal de trabajo sin WAL. La clave de sesión se protege con la clave pública efímera del worker mediante RSA-OAEP y SHA-256. El recorte y la respuesta se cifran con AES-256-GCM y propósitos separados ligados al identificador del pedido. El worker consume el recorte al tomar la tarea y se registra como máximo un intento facturable por tarea. El borrador sigue requiriendo confirmación en el chat.

La falta de autorización, disponibilidad o presupuesto deriva en revisión manual. La tabla de consumo conserva únicamente la contabilidad y el estado técnico de cada consulta, con origen `TELEGRAM_TICKET` y sin crear documentos, liquidaciones o trabajos salariales. Los controles de referencias compuestas siguen vigentes para los documentos.

## Alternativas

Un bot común concentraría en una credencial la conversación de todos los titulares. Conservar el token para todos los chats ampliaría innecesariamente los secretos bajo custodia. Queda limitado a quienes activan las fotos. Los borradores persistentes ampliarían la retención de gastos sin confirmar.

## Consecuencias y revisión

La primera versión requiere una sola instancia de API para conservar borradores entre solicitudes. Un reinicio o un cambio concurrente del libro requiere repetir el borrador. Telegram puede seguir enviando eventos al endpoint tras la desconexión, donde quedan rechazados. Si falla la entrega de una respuesta conviene consultar los movimientos antes de reintentar. El chat limita las consultas a la preparación de un pago concreto.

Antes de aceptar o ampliar esta decisión, revisar la retención, las pruebas de aislamiento entre cuentas y la experiencia de cancelación. Para escalar a varias instancias hace falta resolver la continuidad y el consumo único del borrador.
