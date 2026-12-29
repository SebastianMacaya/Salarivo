# ADR 0021 — Finanzas personales y conciliación privada

- Estado **Proposed**
- Fecha 2026-12-29
- Relacionado con los ADR [0001](0001-modular-monolith.md), [0009](0009-durable-deletion-and-privacy-receipts.md), [0013](0013-derived-salary-history-analytics.md), [0015](0015-active-processing-runs-and-safe-recovery.md) y [0016](0016-global-economic-data-and-derived-context.md).

## Contexto

Un depósito bancario, un recibo de sueldo y una estimación salarial pueden describir aspectos distintos de un mismo cobro. El saldo de una cuenta puede incluirlo antes de recibir el documento. De forma similar, el consumo de tarjeta y la salida por el pago del resumen ocurren en momentos distintos. La persona necesita conservar sus propias categorías, corregir importes y conocer qué supuestos explican una proyección.

## Decisión propuesta e implementación actual

1. El módulo comparte la autenticación y el control de acceso de Salarivo. La sesión determina el dueño. La coincidencia obligatoria de `X-Finance-Owner` en las lecturas y escrituras del libro y su historial detecta cambios de cuenta en otra pestaña. Ese encabezado por sí solo carece de autoridad. Cada vínculo salarial exige un recibo propio, limpio, completado, de la moneda del ingreso y con liquidación de la corrida activa. Vincularlo conserva el importe financiero registrado.
2. La [migración 034](../../packages/database/migrations/034_personal_finance.sql) agrega una revisión por usuario, una constancia por operación y versiones de cada registro afectado. La API bloquea el libro del dueño, verifica revisión e idempotencia, valida el conjunto resultante y escribe en una transacción. Las claves externas de usuario, revisión y documento son relacionales. La API valida las referencias entre registros financieros dentro del libro del titular. PostgreSQL conserva los campos variables en JSONB con importes expresados como cadenas decimales.
3. El [motor común](../../packages/finance/src/engine.ts) calcula importes en centavos con `BigInt`, monedas separadas y redondeo de mitades alejándose de cero. Las fechas efectivas, el corte de cada saldo y el período presupuestario son independientes. Un pago aplicado solo cambia caja si es posterior al corte y no fue conciliado. Una corrección revierte el registro anterior. El resumen absorbe sus líneas del mismo período, tarjeta y moneda, salvo las marcadas como pendientes de liquidación (`unbilled`). Esas líneas se proyectan por separado hasta que la persona las concilia con el resumen actualizado. El presupuesto reserva únicamente el faltante. La cancelación proyectada desplaza las cuotas incompatibles y mantiene el cronograma disponible.
4. El [importador](../../apps/web/app/finance-import-read.ts) procesa un archivo por vez en el navegador. Para XLSX interpreta partes acotadas del libro. Para Visa PDF necesita texto digital. Acepta una única revisión del PDF, directa o dentro del [sobre MIME bancario admitido](../../apps/web/test/finance-import-pdf.test.ts). Calcula la huella del PDF sin el sobre ni los saltos de línea finales. La persona revisa las filas y confirma qué guardar. La huella y la ubicación de cada fila identifican evidencias dentro de su cuenta. Una coincidencia entre archivos requiere revisión. Un pago del resumen puede vincularse a un único control de la misma tarjeta, moneda e importe. Al revertir el pago, el control queda pendiente de conciliación en la misma revisión y el historial conserva el vínculo anterior. La API recibe registros estructurados. La carga salarial sigue limitada a PDF salarial y el importador financiero queda fuera de sus procesos de storage y OCR.
5. Las series públicas existentes se consultan en la base local. La consulta opcional de dólar blue solicita una referencia pública fija desde la API, sin enviar información del titular. La cotización guardada y cualquier conversión aplicada a información personal pertenecen al usuario.

## Alternativas consideradas

- Crear un movimiento al procesar cada recibo habría duplicado cobros ya registrados y confundido fecha salarial con fecha bancaria.
- Ampliar el pipeline salarial para aceptar resúmenes y libros habría mezclado controles documentales, retenciones y destinos de OCR. El análisis local evita custodiar un segundo conjunto de originales.
- Reemplazar todo el libro ante cada edición habría ampliado el costo de escritura y dificultado rastrear reversiones. Las versiones se conservan por registro y una revisión común evita aceptar dos cambios concurrentes sobre el mismo estado.

## Consecuencias y límites

Cada actualización requiere leer y validar el conjunto vigente de la cuenta. Admite hasta 20 000 registros actuales, incluidos archivados y anulados, y 300 registros enviados por solicitud. Para incorporar el historial inicial en una única transacción, la revisión cero permite hasta 1000 registros. Se conserva el límite HTTP de 256 KiB y la verificación de revisión dentro de la transacción. El historial se consulta en páginas de 25 versiones por registro. Una edición concurrente puede exigir refrescar aunque afecte otro registro. El costo de leer el libro completo y el crecimiento del historial requieren seguimiento antes de ampliar los límites. Las exportaciones CSV y JSON locales contienen información privada sin cifrar. El JSON inicial tiene límites de tamaño y cantidad y exige verificar los vínculos propios.

Los registros representan decisiones y operaciones informadas por la persona. Salarivo carece de acceso bancario para ejecutar pagos. El calendario estimado admite excepciones. La extracción de documentos escaneados, la cobertura de todos los formatos bancarios y el borrado de copias ya descargadas no están garantizados.

Los [Términos](../legal/terms-1.1.md) y el [Aviso de Privacidad 1.1](../legal/privacy-1.1.md) describen el historial laboral y salarial y el uso de fuentes económicas. No detallan esta gestión de gastos, deudas, categorías, importaciones financieras y versiones. Queda pendiente la evaluación del alcance por el responsable y la eventual publicación de versiones aprobadas mediante el [proceso legal vigente](../legal/policies.md). Esta decisión técnica no modifica los textos ni las aceptaciones.

## Evidencia y condiciones de aceptación

Los [tests del motor](../../packages/finance/test/engine.test.ts), [integración de la API](../../apps/api/test/integration/finance.integration.ts), [pruebas de cotizaciones](../../apps/api/test/finance-quote.test.ts) y [pruebas de importación](../../apps/web/test/finance-import.test.ts) usan datos sintéticos. El estado propuesto se mantiene hasta revisión y aceptación explícita del responsable. Un cambio en la custodia de originales, el envío de documentos a terceros o la autorización entre titulares requiere revisar esta decisión.
