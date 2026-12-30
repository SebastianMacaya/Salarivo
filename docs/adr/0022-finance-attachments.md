# ADR 0022 — Adjuntos financieros privados y lectura optativa de contratos

- Estado **Proposed**
- Fecha 2026-12-29
- Relacionado con [storage privado](0002-private-storage-async-jobs.md), [eliminación durable](0009-durable-deletion-and-privacy-receipts.md), [R2](0011-cloudflare-r2-production-storage.md) y [Finanzas](0021-personal-finance.md).

## Contexto

Una factura puede anticipar un gasto y un solo comprobante puede respaldar varios conceptos pagados juntos. Un contrato de alquiler también puede tener anexos o liquidaciones cuya lectura ayude a completar datos financieros. La carga laboral está limitada a PDF salarial y la importación bancaria local conserva el archivo en el dispositivo. El pedido de adjuntar documentos a Finanzas requiere un alcance adicional y una decisión de conservación explícita.

## Decisión propuesta e implementación actual

La [migración 036](../../packages/database/migrations/036_finance_attachments.sql) separa los adjuntos de los documentos laborales y de las versiones del libro. La [migración 037](../../packages/database/migrations/037_finance_leases.sql) incorpora la colección de contratos. El archivo pertenece a una cuenta y se relaciona con uno o más movimientos, pagos o contratos que esa misma cuenta tiene en su libro. Un archivo compartido por varios conceptos se guarda una vez. Su eliminación afecta todas esas referencias y conserva los registros financieros.

La [API](../../apps/api/src/finance-attachments.ts) controla la sesión, el titular y los destinos. Reutiliza la autorización de subida directa, los límites de cada cuenta, la reserva global R2, el cifrado del almacenamiento y la descarga con reautenticación. El servidor admite PDF. La web puede convertir una foto JPEG o PNG en un PDF de una página antes de subirlo. Se guarda el PDF resultante. El archivo se identifica por claves opacas.

Al confirmar, la API comprueba los metadatos, copia el objeto bajo una clave canónica protegida contra sustitución por el cliente y deja el registro pendiente. Un consumidor del [worker de documentos](../../apps/worker-documents/src/index.ts) alterna la validación de un adjunto con la cola salarial. Comparte los límites de concurrencia por usuario y el control de PDF, malware y contenido activo. Los adjuntos quedan fuera de la clasificación salarial y del OCR externo.

Para un contrato o una liquidación, el titular puede pedir una lectura local en el servidor. Tras validar el PDF, el worker busca texto digital y, si no encuentra líneas candidatas y está habilitado el OCR, intenta Tesseract. Guarda temporalmente solo líneas candidatas por página, indicador de lectura parcial y huella SHA-256 del PDF. La web ofrece sugerencias revisables. Confirmar una sugerencia es una operación independiente sobre el libro. Adjuntar un archivo por sí solo nunca confirma una deuda o pago.

La [confirmación de una foto desde Telegram](0023-telegram-expenses.md) usa el mismo almacenamiento privado y el mismo worker. En este caso el servidor genera el PDF y escribe la clave temporal sin emitir una URL de subida. Un pago nuevo y el paso a `PENDING` comparten transacción. El análisis posterior y la baja del comprobante conservan el pago.

## Alternativas consideradas

- El circuito laboral crea documentos, clasifica tipos y aplica políticas de retención y procesamiento específicas. Reutilizarlo completo expondría contratos o facturas a operaciones exclusivas de recibos.
- Guardar los binarios en el libro multiplicaría copias al versionar y obligaría a descargarlos al consultar saldos.
- Conservar texto completo para futuras lecturas aumentaría la exposición de datos de terceros sin una necesidad actual.

## Consecuencias y verificación

Un archivo puede seguir validándose después de cerrar la pantalla. La confirmación del adjunto y la de los importes son independientes. Un fallo de guardado de los importes puede dejar un adjunto válido que el titular podrá consultar o eliminar. Las sugerencias son transitorias y pueden caducar o faltar. El OCR puede equivocarse, omitir conceptos o agotar sus límites.

La [política de retención](../privacy/data-retention.md) describe la expiración, el borrado y las limitaciones de restauración. Sigue pendiente que el responsable evalúe el alcance de los textos legales vigentes para este tratamiento, incluida la documentación de terceros. Publicar esta decisión técnica no modifica esos textos ni las aceptaciones registradas.

La [integración de API](../../apps/api/test/integration/finance-attachments.integration.ts) cubre cuenta, destinos, subida, concurrencia, cuotas, sesión reforzada, caducidad y eliminación. La [integración optativa del worker](../../apps/worker-documents/test/finance-attachment.integration.test.ts) usa MinIO, PostgreSQL, ClamAV y las herramientas PDF locales con documentos sintéticos.
