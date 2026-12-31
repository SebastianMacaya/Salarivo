# Pipeline de ingestión

> Estado: corte vertical implementado para PDF salarial argentino, con progreso recuperable, cancelación de uploads pendientes, revisión manual, reproceso explícito versionado y fallback OCR opcional con GLM-OCR. Pausa/reanudación, LLM semántico y otros tipos siguen fuera del MVP. La integración externa y sus límites se documentan en [OCR externo](ocr.md).

## Objetivo

Aceptar desde un PDF hasta décadas de documentos sin procesarlos en el request HTTP, sin mantener batches completos en memoria y sin ejecutar trabajo caro antes de demostrar que el archivo es seguro y probablemente salarial.

## Flujo de upload

~~~mermaid
sequenceDiagram
    actor U as Usuario
    participant W as Web
    participant A as API
    participant S as Storage privado
    participant D as PostgreSQL
    participant X as Dispatcher
    participant Q as Cola
    participant K as Worker

    U->>W: selecciona archivos
    W->>W: preflight UX
    W->>A: crea sesión/batch
    A->>D: persiste batch + items
    A->>D: reserva sesión/capacidad
    A->>S: crea marcador condicional
    A->>D: persiste ETag + revalida capacidad
    A-->>W: key opaca + autorización If-Match breve
    loop concurrencia acotada
        W->>S: upload directo a cuarentena
        W->>A: confirma item
        A->>S: verifica objeto esperado
        A->>D: transacción UPLOADED + ProcessingJob pendiente
    end
    X->>D: reclama jobs pendientes
    X->>Q: publica job idempotente
    Q->>K: procesa un documento
    K->>D: persiste cada transición
~~~

El preflight del navegador mejora feedback, pero nunca reemplaza controles server-side. En R2, el primer PUT reemplaza atómicamente un marcador vacío ligado a la sesión; replays con su ETag anterior fallan. La API sólo completa un upload si key, owner, tamaño y metadata de storage coinciden con la sesión. La promoción crea otro marcador en la key canónica y condiciona tanto la fuente como el destino; una carrera se acepta como retry sólo si el objeto ganador coincide exactamente.

El dispatcher reserva como PUBLISHED sólo los slots disponibles y confirma esa transacción antes de publicar en Redis, para que un consumer nunca vea un job aún invisible en DB. Si Redis rechaza la publicación vuelve a PENDING los IDs no enviados; una caída intermedia puede duplicar el mensaje y la idempotencia del worker lo vuelve seguro. El reconciliador recupera reservas vencidas.

## Máquina de estados del documento

~~~mermaid
stateDiagram-v2
    [*] --> CREATED
    CREATED --> UPLOADED
    UPLOADED --> SECURITY_VALIDATION
    SECURITY_VALIDATION --> QUARANTINED
    SECURITY_VALIDATION --> FAILED_PERMANENT
    SECURITY_VALIDATION --> DOCUMENT_CLASSIFICATION
    DOCUMENT_CLASSIFICATION --> REJECTED_UNSUPPORTED
    DOCUMENT_CLASSIFICATION --> NEEDS_TYPE_CONFIRMATION
    DOCUMENT_CLASSIFICATION --> TEXT_EXTRACTION
    NEEDS_TYPE_CONFIRMATION --> TEXT_EXTRACTION: usuario confirma
    TEXT_EXTRACTION --> PARSING: texto útil
    TEXT_EXTRACTION --> OCR: texto insuficiente
    OCR --> PARSING
    PARSING --> NORMALIZATION
    NORMALIZATION --> VALIDATION
    VALIDATION --> COMPLETED
    VALIDATION --> NEEDS_REVIEW
    NEEDS_REVIEW --> COMPLETED: usuario verifica

    SECURITY_VALIDATION --> FAILED_RETRYABLE
    SECURITY_VALIDATION --> FAILED_PERMANENT
    DOCUMENT_CLASSIFICATION --> FAILED_RETRYABLE
    DOCUMENT_CLASSIFICATION --> FAILED_PERMANENT
    TEXT_EXTRACTION --> FAILED_RETRYABLE
    TEXT_EXTRACTION --> FAILED_PERMANENT
    OCR --> FAILED_RETRYABLE
    OCR --> FAILED_PERMANENT
    PARSING --> FAILED_RETRYABLE
    PARSING --> FAILED_PERMANENT
    NORMALIZATION --> FAILED_RETRYABLE
    NORMALIZATION --> FAILED_PERMANENT
    VALIDATION --> FAILED_RETRYABLE
    VALIDATION --> FAILED_PERMANENT
    FAILED_RETRYABLE --> RETRY_SCHEDULED
    FAILED_RETRYABLE --> FAILED_PERMANENT: retries o budget agotados
    RETRY_SCHEDULED --> SECURITY_VALIDATION: checkpoint de seguridad
    RETRY_SCHEDULED --> DOCUMENT_CLASSIFICATION: checkpoint de clasificación
    RETRY_SCHEDULED --> TEXT_EXTRACTION: checkpoint de extracción
    RETRY_SCHEDULED --> OCR: checkpoint de OCR
    RETRY_SCHEDULED --> PARSING: checkpoint de parsing
    RETRY_SCHEDULED --> NORMALIZATION: checkpoint de normalización
    RETRY_SCHEDULED --> VALIDATION: checkpoint de validación

    CREATED --> CANCELLED
    UPLOADED --> CANCELLED
    NEEDS_REVIEW --> CANCELLED
    COMPLETED --> DELETED
    REJECTED_UNSUPPORTED --> DELETED
    QUARANTINED --> DELETED
    NEEDS_TYPE_CONFIRMATION --> DELETED
    FAILED_RETRYABLE --> DELETED
    FAILED_PERMANENT --> DELETED
    NEEDS_REVIEW --> DELETED
    CANCELLED --> DELETED
~~~

Cada transición usa compare-and-set o transacción equivalente. El estado del documento describe exclusivamente el resultado activo y no retrocede al pedir un reproceso. El progreso de una nueva versión vive en `ProcessingJob` y `ExtractionRun`, de modo que el resultado anterior continúa disponible.

## Máquina de estados de una corrida

~~~mermaid
stateDiagram-v2
    [*] --> PROCESSING
    PROCESSING --> COMPLETED
    PROCESSING --> COMPLETED_WITH_WARNINGS
    PROCESSING --> REVIEW_REQUIRED
    PROCESSING --> FAILED
    PROCESSING --> CANCELLED
    COMPLETED --> ACTIVE: baseline o mejora inequívoca
    COMPLETED_WITH_WARNINGS --> ACTIVE: baseline utilizable o mejora sin regresiones
    REVIEW_REQUIRED --> ACTIVE: decisión explícita del titular
    ACTIVE --> HISTORICAL: promoción o rollback posterior
~~~

`ACTIVE` e `HISTORICAL` representan la relación con `Document.active_extraction_run_id`, no valores mutables de `ExtractionRun.status`. Promoción y rollback cambian sólo el puntero bajo lock y dejan auditoría.

## Etapas y gates

| Orden | Etapa | Resultado |
| --- | --- | --- |
| 1 | tamaño y sesión | abortar objetos inesperados |
| 2 | extensión declarada | señal, nunca prueba |
| 3 | MIME detectado y magic bytes | sólo PDF permitido |
| 4 | parse estructural limitado | corrupto, cifrado, objetos/páginas anormales |
| 5 | malware scan | clean o QUARANTINED |
| 6 | inspección activa | rechazar JavaScript, adjuntos y acciones no permitidas |
| 7 | clasificación barata | texto mínimo o primera página limitada |
| 8 | extracción directa | preferida si existe texto confiable; conserva página/región de coincidencias literales únicas |
| 9 | OCR local | Tesseract acotado por páginas, tiempo y tamaño; conserva TSV espacial cuando existe |
| 10 | parsing/normalización | determinístico y versionado |
| 11 | GLM-OCR opcional | fallback presupuestado: PDF completo sin redacción previa, aceptación legal vigente del propietario y revalidación con el mismo parser |
| 12 | validación | corrida completa, completa con observaciones o que requiere revisión |
| 13 | comparación/promoción | promover sólo baseline válido o mejora sin regresiones |

El parser no inventa montos. El neto sólo puede derivarse de los totales de una tabla salarial reconocida cuando además existe una etiqueta explícita de neto, siempre con aritmética decimal exacta. Un valor ausente queda como issue trazable. La completitud depende del tipo: un `NORMAL` sin básico queda con observaciones; si bruto, descuentos y neto no balancean, el candidato requiere revisión y no desplaza al activo.

El parser 9 descarta unidades ubicadas antes de las columnas monetarias también en tablas que separan haberes remunerativos y no remunerativos. Esos números no completan un importe ausente ni reemplazan el haber de otra columna. El extractor conserva su versión 7 y puede reutilizar texto/OCR compatible. La migración 031 exige drenar workers y actualiza sólo jobs pendientes; las corridas, correcciones y aprobaciones de layouts anteriores conservan su versión. Reprocesar crea una corrida nueva sujeta a comparación y decisión de promoción. Un recibo anterior al parser 9 con totales explícitos balanceados y suma de haberes inconsistente puede solicitar una mejora aunque no conserve un issue previo; un intento con el fingerprint actual bloquea repeticiones. No se disparan OCR externos adicionales sólo por conceptos sin clasificación legal.

El parser 10 conserva la columna de cada haber de una tabla separada mediante `source_field`: `settlement.remunerativeAmount` o `settlement.nonRemunerativeAmount`. Mantiene el código de concepto y la descripción, incluidos SAC y reintegros; una fila con importes en ambas columnas produce dos renglones. Una grilla de haberes combinados no permite inferir esa separación. Los conceptos explícitos de sueldo mínimo conformado, básico y adicional de empresa/voluntario se normalizan con reglas literales; otros conceptos y ajustes negativos conservan revisión de su tratamiento para la simulación. Esta atribución entra en la comparación entre corridas y en el control de conflictos OCR: no se sustituye silenciosamente una clasificación ya activa. La migración 033 requiere drenar workers y cambia sólo el fingerprint pendiente y el default de nuevos layouts; las aprobaciones anteriores no se trasladan al parser 10. El reproceso reutiliza texto compatible y conserva correcciones humanas.

La revisión indemnizatoria aplica una [clasificación derivada](termination-rules.md#base-salarial-y-datos-históricos) a las líneas ya extraídas. No reescribe la corrida. Para una lectura anterior al parser 10 que guardó únicamente deducciones y omitió el total remunerativo, se ofrece buscar una mejora si la liquidación es normal en pesos, el bruto es positivo, las deducciones coinciden con su total y el neto concilia. Se mantienen los requisitos de original disponible, seguridad, pertenencia, nueva huella y control de intentos. La propuesta se compara con la lectura vigente y conserva las correcciones humanas.

### Recibos con una sola columna de importes

El clasificador 8 reconoce la combinación del encabezado de sueldos, la tabla de conceptos con monto, los tres subtotales en línea y el sueldo neto. Los documentos fiscales, comerciales y certificados mantienen sus exclusiones. El país se evalúa por separado. Un identificador fiscal argentino rotulado con puntos también sirve de señal, sin exponer su valor.

El parser 11 busca el mes y el año en el encabezado del trabajador. Rechaza períodos contradictorios y separa el detalle de contribuciones patronales de los haberes. Usa el resumen impreso y exige una única partición de los renglones entre remunerativos, descuentos y no remunerativos. Comprueba al centavo los subtotales, el bruto y el neto. Los ajustes negativos de haberes conservan su signo. Una línea indescifrable o un corte ambiguo impide la aceptación automática.

El normalizador 7 reconoce una gratificación extraordinaria o un sueldo anual complementario aislado cuyo importe coincide con el bruto positivo. Un sueldo mixto conserva el tratamiento de sus conceptos. El mínimo conformado se conserva como concepto y no se transforma en un básico contractual. Si el resumen en columna única concilia y hay mínimo conformado, la ausencia de un básico separado no dispara OCR.

Confirmar que un PDF es salarial permite continuar la extracción. Una comparación requiere una lectura activa previa y una propuesta compatible. Una pregunta de tipo en la primera carga no ofrece una decisión entre versiones. Para recibos anteriores con período, bruto, neto o descuentos faltantes se puede solicitar una nueva lectura desde el historial. Se mantienen los controles de promoción y las correcciones humanas. La migración 038 exige que no haya ejecuciones activas, actualiza la huella de trabajos pendientes y la versión por defecto para estructuras nuevas. Conserva los análisis anteriores.

Confirmar manualmente el tipo nunca salta malware, límites ni parse seguro.

Un scan cuya muestra local no permite clasificar puede usar el fallback después de seguridad y del descarte barato de señales comerciales, fiscales o de certificados. El texto recuperado se vuelve a clasificar; un tipo no salarial reconocido se rechaza y una ambigüedad conserva confirmación o revisión. La aceptación legal del administrador que solicita un reproceso no reemplaza la del propietario. Ver [OCR externo](ocr.md).

## Resolución de empleador y empleo

La clasificación de país precede a la detección de template, parser y OCR completo. El empleo con país confirmado provee el contexto; el país principal del perfil nunca determina la jurisdicción del documento. Sin ese contexto se usan señales explícitas y cerradas: identificador CUIT/CUIL en un recibo salarial, ARS/Argentina o un campo de país con código ISO válido. Idioma, signo `$` y el hecho de ejecutar el parser argentino no establecen país. Un recibo salarial reconocido sin evidencia de país puede conservar una extracción candidata, con `COUNTRY_UNCONFIRMED`, sin aplicar templates ni autoasociarlo.

`Document.countryCode`, procedencia, confianza y fecha forman un snapshot. La ingesta inicial, una asociación explícita o la confirmación del empleo pueden completar un snapshot ausente; un reproceso no lo reemplaza ni modifica el país del empleo. Una corrección explícita del país usa `USER_CONFIRMED`, conserva el valor anterior en `UserCorrection.document.countryCode` y no modifica las corridas históricas. Cada corrida conserva su propio contexto y las inconsistencias `COUNTRY_EMPLOYMENT_CONFLICT`/`COUNTRY_SNAPSHOT_CONFLICT`. Un país conocido fuera de AR genera `COUNTRY_NOT_SUPPORTED`, sin ejecutar el parser argentino ni OCR completo. Confirmar y asociar un empleo AR compatible, o corregir explícitamente el país documental, habilita un reproceso; el resultado nuevo conserva los issues anteriores para auditoría. La decisión humana del documento vence una detección contradictoria con un issue informativo `COUNTRY_DETECTION_OVERRIDDEN` que registra sólo los códigos ISO; nunca vence un país confirmado distinto en el empleo. Promoción y rollback rechazan corridas incompatibles con el país del documento o del empleo confirmado.

El registro de layouts agrega país, empleador, tipo `PAYROLL` y versión de parser a la identidad estructural. La búsqueda exige que todos coincidan y que el empleador esté verificado. Sólo AR/PAYROLL está habilitado; agregar metadata para otros países no habilita su extracción.

Antes de comparar, el worker resuelve el Employer con el mismo servicio transaccional que usa la API y conserva la detección en la corrida candidata. El resolver admite un identificador fiscal ya validado y protegido con precedencia, pero el worker vigente sólo le entrega el nombre extraído: ingerir CUIT requiere todavía adapter por país y configuración criptográfica dedicada. Sin identificador, recupera candidatos por normalización y sólo reutiliza una coincidencia conservadora y única de nombre o alias dentro del país. Si el documento ya tiene un Employment owner-scoped, su Employer canónico puede desambiguar únicamente cuando integra esos candidatos exactos; en cualquier otro caso la ambigüedad no dispara OCR adicional, IA ni fuzzy matching y conserva revisión pendiente. Durante un reproceso, Document e ImportBatchItem no cambian hasta una promoción.

El Employer detectado queda en Document como procedencia aunque `employment_id` permanezca nulo. La autoasociación exige exactamente un Employment del owner, para ese Employer, país confirmado y moneda, cuyo intervalo cubra `payrollPeriod`. Cero o varias filas dejan el documento sin asociar. Cuando hay una única coincidencia, ImportBatchItem, Document y PayrollSettlement convergen transaccionalmente al mismo Employment.

Si un reproceso detecta otro Employer para un documento ya asociado, no borra la decisión existente ni modifica la detección activa: conserva el candidato como `REVIEW_REQUIRED`. La comparación owner-only muestra el empleador detectado en ambas corridas; una promoción explícita cambia la detección activa bajo lock, pero preserva la asociación laboral confirmada.

## Clasificación por costo

El corte actual conserva texto nativo y muestra Tesseract local antes del trabajo completo. Con Z.ai habilitado, un scan todavía inconcluso puede consultar OCR externo tras seguridad y descarte de señales comerciales/fiscales/certificados, y vuelve a clasificarse. Esa recuperación no equivale a una clasificación salarial positiva previa al envío. La secuencia más estricta descrita a continuación sigue siendo objetivo de clasificación:

1. Extraer una muestra de texto ya presente y combinar múltiples señales laborales.
2. Si no hay texto, renderizar una primera página/thumbnail dentro de límites y ejecutar OCR ligero.
3. Si sigue ambiguo, usar clasificador especializado.
4. Sólo high confidence avanza automáticamente; medium solicita confirmación; low rechaza antes del OCR completo.

Los thresholds son configuración versionada. La salida guarda tipo candidato, confidence, señales, versión y costo.

## ImportBatch

ImportBatch es la fuente de progreso agregado y la web recupera el lote activo al volver. Cada ImportBatchItem conserva su estado y error de dominio; un item fallido no revierte otros. El porcentaje visible cuenta items terminales sobre el total y no inventa una ETA por etapa. Durante la transferencia directa, el navegador muestra además el porcentaje real de bytes por archivo y advierte antes de abandonar la página; sólo después de confirmar un archivo su procesamiento continúa sin el navegador. Un upload interrumpido queda visible como pendiente, pero sus bytes locales no son recuperables: el MVP permite cancelarlo y volver a seleccionarlo, no reanudarlo.

Contadores derivados:

- total;
- PENDING_UPLOAD;
- UPLOADED;
- PROCESSING;
- COMPLETED;
- NEEDS_REVIEW;
- REJECTED;
- FAILED;
- CANCELLED.

La implementación actual completa el lote automáticamente cuando todos sus items son terminales, admite un solo lote activo por usuario y permite cancelar items que aún no terminaron el upload. El reproceso agrupado usa `ReprocessingBatch`: sólo correlaciona jobs existentes del mismo titular y deriva progreso y resumen sin crear otra cola. Pause y resume manuales siguen fuera del MVP.

Si varias corridas del mismo `ReprocessingBatch` requieren la misma decisión de promoción, la web puede ofrecer una única acción explícita para los resultados compatibles e informar antes su cantidad. No reutiliza implícitamente una decisión tomada sobre un recibo. La selección permanece owner-scoped y se limita al parser vigente cuando corrige una suma de haberes que antes no conciliaba y ahora coincide exactamente con el bruto. También exige baseline activo sin cambios, documento limpio y sin job, metadata de pipeline y OCR equivalente, mismo país, `PAYROLL`, empleador, empleo, moneda y huella estructural, y la misma versión de layout aprobado cuando corresponda. Cada candidata debe conservar los campos principales, fechas y descripciones de su liquidación, tener una sola liquidación y presentar la misma transición estructural de conceptos y los mismos issues que el recibo confirmado. Antes de mover los punteros, el servidor vuelve a calcular el conjunto y exige que su cantidad coincida con la confirmada.

Esta operación es una publicación en lote de corridas ya calculadas, no entrenamiento ni aprobación global de un formato. No crea aliases ni copia una corrección humana a otros documentos. Promover la mejora elimina la decisión pendiente de esa corrida, pero no borra diagnósticos particulares del recibo; conceptos desconocidos, periodicidad ambigua, importes negativos o separación remunerativa insuficiente siguen en revisión cuando corresponda.

## Idempotencia

Claves mínimas:

- uploadSessionId + itemId para completar upload;
- userId + checksum para descartar un segundo binario exacto sólo dentro del usuario; el tombstone precede al cascade y el lote conserva únicamente un conteo agregado;
- documentId + processingVersion + stage para jobs;
- userId + documentId + clave de idempotencia del titular para replay de la misma solicitud;
- un único job activo por documentId y fingerprint de pipeline para carreras entre acciones individuales y batch;
- providerOperationId para OCR/IA facturable;
- documentId + extractionRunId para materializar resultados.
- countryCode + nombre normalizado dentro de un advisory lock para resolver o crear Employer.

Restricciones de DB y transacciones son la última defensa. Un ack perdido o un mensaje duplicado no puede crear otra liquidación.

El reproceso bloquea el Document, rechaza originales ausentes o no limpios, captura `active_extraction_run_id` como baseline y calcula `processingVersion` sobre jobs y corridas previas. Las corridas anteriores permanecen inmutables; la última corrección humana por `fieldPath` se copia con referencia a su raíz y se aplica a la nueva proyección. Al terminar, la comparación vuelve a bloquear el documento y sólo promociona por compare-and-set si el activo no cambió.

Todo job nuevo entra por `DOCUMENT_PIPELINE_V2` con fingerprint exacto. Cuando existe un artefacto completo, owner-scoped, con checksum válido y versiones compatibles de texto/OCR, el worker puede saltar internamente a parsing. Si cambia una etapa anterior o el artefacto no existe, parte del PDF. El texto comprimido permanece en storage privado cifrado, nunca en la cola ni en logs, y se elimina durablemente junto con el original.

La migración de protocolo toma un lock exclusivo sobre jobs, exige que no haya leases ni `execution_owner`, transforma pendientes y reescribe inserts de la API previa. Los workers anteriores no conocen `DOCUMENT_PIPELINE_V2`; los posteriores sólo despachan y reclaman su fingerprint. Esto evita que una convergencia gradual publique una corrida con semántica de otro binario.

## Backpressure y fairness

La implementación actual aplica:

- concurrencia global y por usuario; el dispatcher publica sólo los slots realmente disponibles;
- máximo de imports activos, documentos/bytes por batch y cuota de documentos/bytes por usuario;
- round-robin o scheduling equivalente entre usuarios;
- timeout por etapa;
- retry con backoff y jitter.

Z.ai agrega admisión transaccional por proveedor, presupuesto diario/mensual UTC, reserva de todos los intentos posibles y circuito de errores recientes. Quedan como objetivo la prioridad por etapa, dead-letter y budgets específicos por documento, usuario y batch.

No se crean 400 procesos OCR para 400 archivos. Se crean items persistentes y una cantidad acotada de jobs ejecutables.

## Circuit breaker de batch (futuro)

Tras una muestra configurable, si la proporción de unsupported supera el umbral configurado:

1. pausar nuevos items;
2. conservar los ya seguros;
3. mostrar la razón sin afirmar tipos con certeza insuficiente;
4. permitir revisar, eliminar o continuar explícitamente.

El breaker evita selección accidental de carpetas, uso como OCR genérico y ataques económicos.

## Errores visibles

- DOCUMENT_UNSUPPORTED
- DOCUMENT_TOO_LARGE
- DOCUMENT_TOO_MANY_PAGES
- DOCUMENT_ENCRYPTED
- DOCUMENT_MALWARE_DETECTED
- DOCUMENT_CORRUPTED
- DOCUMENT_LOW_CONFIDENCE
- PROCESSING_TIMEOUT
- OCR_TEMPORARILY_UNAVAILABLE

Los detalles internos se sanitizan. La UI traduce códigos; no muestra sólo error 500.

## Cleanup y borrado

Temporales, renders y OCR intermedio tienen TTL corto y owner/documentId. Al cancelar o borrar se cierran sesiones y jobs pendientes. En R2, el delete fuerte del marcador/objeto invalida el `If-Match` y permite cerrar el cleanup tras confirmar el borrado; AWS/local conserva el reborrado hasta vencer TTL y gracia. Cada acción registra auditoría sin contenido sensible. La política completa está en [Retención](../privacy/data-retention.md).

## Observabilidad

`ocr_provider_usage` registra metadata de cada operación Z.ai o reutilización de cache; `ocr_provider_daily_costs` conserva el costo diario agregado sin IDs incluso después de una baja. La consola administrativa consulta métricas mensuales paginadas y salud basada en respuestas reales. Los errores y límites de esta ruta están en [OCR externo](ocr.md); no se confunden con salarios ni con contenido del artefacto.

Se registran IDs internos, stage, versión, duración, costo aproximado, resultado y errorCode. Nunca contenido, salario, identificadores fiscales, texto OCR o URL firmada.

Métricas iniciales:

- documents_uploaded_total;
- documents_rejected_total;
- documents_processed_total;
- documents_ocr_required_total;
- document_processing_seconds;
- queue_depth;
- worker_failures_total;
- classification_unknown_total.

## Verificación mínima antes del MVP

- ejecutable renombrado a PDF;
- MIME falso, PDF corrupto, cifrado, vacío, sobredimensionado y con demasiadas páginas;
- factura, resumen bancario, imagen renombrada y documento ambiguo;
- duplicado del mismo usuario sin leak cross-user;
- archivo de prueba antivirus;
- batch válido, inválido y mixto;
- retry duplicado;
- caída de cola/worker/OCR;
- usuario A intentando leer o borrar documento de B;
- carga sintética de 500 documentos sin crecimiento de memoria de API proporcional al batch.
