# ADR 0023 — Gasto pagado desde un bot personal de Telegram

- Estado **Proposed**
- Fecha 2026-12-29
- Relacionado con [Finanzas](0021-personal-finance.md).

## Contexto

La carga cotidiana desde el teléfono necesita una confirmación breve y explícita. El bot se limita a crear un gasto manual pagado desde una cuenta de la persona. Telegram recibe el contenido de la conversación.

## Decisión

Cada titular configura su propio bot desde una sesión autenticada con el control de titular de Finanzas. La API usa el token para consultar la identidad del bot, comprobar que no esté destinado a otro webhook y registrar el [webhook HTTPS](https://core.telegram.org/bots/api#setwebhook) en el origen público de la instalación. El token se descarta. El bot y el usuario del libro tienen restricciones de unicidad.

La [migración 039](../../packages/database/migrations/039_finance_telegram.sql) guarda huellas del secreto del webhook y del código del [enlace de un solo uso](https://core.telegram.org/bots/features#deep-linking). El código dura diez minutos. Al vincular se reemplaza su huella por un HMAC del chat privado, calculado con el secreto recibido en la cabecera. El primer chat que presente el código correcto queda autorizado. Cada mensaje exige remitente humano igual al chat, titular activo con sus aceptaciones vigentes y secreto correcto. La desvinculación elimina esa autorización.

La respuesta al webhook contiene una [operación de Telegram](https://core.telegram.org/bots/api#making-requests-when-getting-updates). Los botones identifican el borrador con un valor aleatorio. El proceso de API retiene hasta diez borradores por conexión y mil en total. Cada uno vence a los diez minutos y se retira en el siguiente barrido de quince segundos. El bloqueo de la vinculación serializa las confirmaciones. El identificador creciente del mensaje en el chat evita repeticiones. La revisión, el identificador de solicitud y las validaciones del libro protegen la escritura atómica del gasto y su pago.

## Alternativas

Un bot común concentraría en una credencial la conversación de todos los titulares. Guardar el token permitiría enviar notificaciones y quitar el webhook remotamente, a cambio de mantener la capacidad de controlar el bot. Los borradores persistentes ampliarían la retención de gastos sin confirmar.

## Consecuencias y revisión

La primera versión requiere una sola instancia de API para conservar borradores entre solicitudes. Un reinicio o un cambio concurrente del libro requiere repetir el borrador. Telegram puede seguir enviando eventos al endpoint tras la desconexión, donde quedan rechazados. Si falla la entrega de una respuesta conviene consultar los movimientos antes de reintentar. El chat no sirve para consultar información del libro, del banco ni de los recibos.

Antes de aceptar o ampliar esta decisión, revisar la retención, las pruebas de aislamiento entre cuentas y la experiencia de cancelación. Para escalar a varias instancias hace falta resolver la continuidad y el consumo único del borrador.
