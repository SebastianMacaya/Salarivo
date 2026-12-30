# Threat model

> Estado operativo (2026-09-01): modelo `Proposed` aplicado a un sistema que ya opera en producción con múltiples cuentas activas. Debe actualizarse con cada flujo sensible; todo control aún no demostrado se trata como riesgo activo, no como garantía.

## Alcance

Web, consola administrativa, API, Google OIDC, PostgreSQL, cola, workers, object storage, scanner, OCR/IA externa, proveedor económico, observabilidad, exports y operaciones de borrado.

## Activos

- PDFs y derivados;
- salarios, conceptos y timeline;
- equivalentes USD, poder adquisitivo y variaciones salariales derivadas;
- integridad, revisión, metodología y atribución de series económicas globales;
- PII e identificadores fiscales;
- sesiones, credenciales, secretos MFA y recovery codes;
- relaciones `(provider, sub)`, intentos OIDC y códigos/tokens transitorios;
- claves de cifrado y credenciales de proveedores;
- exports y autorizaciones firmadas;
- correcciones humanas y audit trail;
- roles/capacidades administrativas y evidencia de acciones privilegiadas;
- disponibilidad y presupuesto de procesamiento.

## Atacantes

- visitante externo;
- usuario autenticado malicioso;
- atacante con credenciales robadas;
- insider o soporte con acceso excesivo;
- proveedor/dependencia comprometida;
- archivo diseñado para explotar parsers;
- contenido con prompt injection dirigido a agentes o modelos.

## Trust boundaries

~~~mermaid
flowchart LR
    Internet --> Edge
    Edge --> Web
    Web --> API
    Web -. Authorization Code + PKCE .-> Google[Google OIDC]
    Google -. callback GET .-> API
    Web -. autorización limitada .-> Storage
    API --> DB
    API --> Storage
    Dispatcher --> DB
    Dispatcher --> Queue
    Queue --> Worker
    Storage --> Worker
    Worker --> DB
    Worker --> Sandbox[Parsers / OCR aislados]
    Worker -. PDF completo con fallback habilitado .-> Vendor[GLM-OCR externo]
    Worker -. serie pública + rango .-> Economic[Datos Argentina]
    FinancialFile[Archivo financiero local] --> Web
    API -. referencia pública fija .-> FX[DolarAPI]
    API --> Telemetry[Logs / métricas sanitizados]
    Worker --> Telemetry
~~~

Nada que cruce desde Internet, navegador, storage, documento o proveedor económico se considera confiable. Un resultado OCR o LLM tampoco es una instrucción ni un dato verificado.

## Amenazas y controles

| Amenaza | Controles requeridos | Verificación |
| --- | --- | --- |
| Exposición de un ticket al proveedor o uso sin permiso | Autorización adicional por vínculo, descarte de indicios salariales, dos lecturas locales coincidentes, máscara acotada de cifras, trabajo cifrado y presupuesto compartido | La [integración](../../apps/api/test/integration/telegram-ticket-ocr.integration.ts) comprueba el cuerpo exacto, el aislamiento, la limpieza y la ausencia de documentos salariales |
| Contacto ajeno, exposición de token o foto maliciosa | Verificación del identificador del contacto y HMAC del teléfono, credencial cifrada ligada al dueño y al secreto del webhook, destino fijo sin redirección, JPEG acotado y OCR en subprocesos con límites | [Pruebas de fotos](../../apps/api/test/telegram-photos.test.ts), [lector](../../apps/api/test/telegram-receipt.test.ts) e [integración](../../apps/api/test/integration/finance-telegram.integration.ts) verifican identidad, caducidad, tamaño, totales y confirmación |
| Suplantación del bot, cruce de chats o doble confirmación | Origen HTTPS fijo, secreto por bot, vínculo temporal de un solo uso, HMAC del chat privado, remitente humano, bloqueo del vínculo y revisión del libro | [Integración](../../apps/api/test/integration/finance-telegram.integration.ts) cubre chat ajeno, grupo, titular suspendido, desconexión, reintento simultáneo y revisión obsoleta |
| Cruce de libros, referencias ajenas o cambio de sesión en otra pestaña | La sesión determina el dueño. La API verifica coincidencia con el usuario esperado en la web, referencias financieras locales y titular del recibo | [Integración](../../apps/api/test/integration/finance.integration.ts) con dos titulares, mismo UUID de registro, sesión cambiada, historial, recibos, exportación y borrado |
| Pago repetido, edición concurrente o conciliación duplicada | Bloqueo por titular, revisión, identificador y huella de operación, pago corregido por reversión y filas únicas por archivo y ubicación | Reintentos, solicitudes simultáneas, reversión y reimportación en la integración financiera |
| Reserva ajena o conciliación de saldo incoherente | La API verifica la cuenta y moneda de la reserva. Un ajuste admite un pago vigente ya reflejado en esa cuenta por la diferencia registrada. La reversión reabre la revisión del ajuste y preserva el corte | [Pruebas de validación](../../apps/api/test/finance-validation.test.ts) e [integración de dos titulares](../../apps/api/test/integration/finance.integration.ts) |
| Archivo financiero no confiable | [Lectura local](../../apps/web/app/finance-import-read.ts) de hasta 10 MiB, PDF.js con límite de páginas y rechazo de acciones JavaScript y adjuntos detectados, XLSX con límites de expansión y XML sin DTD ni ejecución de fórmulas. La API valida los registros aun si el cliente omite la revisión | [Fixtures de importación](../../apps/web/test/finance-import.test.ts) y pruebas de validación en la API. El proceso del navegador sigue expuesto al costo de archivos complejos y a defectos del parser |
| PDF oculto en un contenedor ambiguo | Se admite un PDF directo o un sobre MIME bancario de dos partes. Se descarta la línea XML de hasta 4 MiB sin interpretarla. Se limitan los encabezados a 128 bytes por línea y se controla la apertura, separación y cierre del sobre antes de entregar únicamente los bytes del PDF al lector | [Pruebas sintéticas](../../apps/web/test/finance-import-pdf.test.ts) con separadores inconsistentes, partes adicionales, documentos concatenados, firmas ZIP y huellas normalizadas |
| Cotización externa manipulada o filtración a través de la consulta | La API usa un destino fijo de DolarAPI sin redirecciones, limita tiempo y bytes, valida precios y fecha y omite los datos del usuario | [Pruebas de proveedor](../../apps/api/test/finance-quote.test.ts) con respuestas sintéticas válidas, excesivas e inválidas |
| IDOR / broken access control | ownership server-side en servicio, scopes mínimos, IDs opacos, RLS opcional; el método de login nunca altera el owner UUID | usuario Google A lee/edita/borra recurso de usuario Google B |
| Enumeración / deduplicación lateral | respuestas uniformes, checksum consultado por userId, sin dedup observable global | mismo hash entre usuarios no revela existencia |
| Malware | scanner privado antes de extracción, cuarentena fail closed | archivo de prueba antivirus no avanza |
| Explotación de parser | proceso sin privilegios, filesystem efímero, CPU/RAM/timeouts, sin red ni credenciales | PDF malformado termina sin afectar worker/API |
| JavaScript, adjuntos o acciones PDF | inspección estructural y política deny-active sobre allowlist PDF | fixture activo se rechaza |
| Path traversal | object key generada por servidor, filename sólo metadata, paths temporales internos | filenames con rutas no escapan del sandbox |
| SSRF | worker sin red por defecto, destinos externos allowlisted, no seguir URLs del documento | URLs embebidas nunca se solicitan |
| Proveedor económico manipulado, indisponible o usado para exfiltrar | origen/path/series allowlisted, sin redirects, timeout y body acotados, AbortSignal, validación de status/content-type/schema/metadata/fecha/valor/frecuencia, hash del payload y revisiones append-only; el request contiene sólo identificador de serie, rango y opciones técnicas fijas | host o serie no esperados, redirect, body excesivo, metadata/valor inválidos y timeout fallan sin enviar usuario, salario, documento u OCR; last-known-good permanece |
| Bucket público, cifrado o policy en drift | proveedor explícito; R2 Standard con AES-256-GCM administrado por Cloudflare, `r2.dev` y custom domains deshabilitados, CORS/lifecycle exactos y comprobación read-only fail-closed al arrancar; AWS conserva SSE-KMS, versioning ausente y Public Access Block | API y worker rechazan storage class, dominio, CORS o lifecycle R2 divergente y configuración AWS insegura |
| Artefacto textual reutilizado por otro owner, alterado o confirmado tarde tras timeout | key opaca server-side, metadata owner-scoped `PENDING` antes del PUT, checksum antes de parsear, sin URL/API pública; tombstone conserva writes inciertos a través de cascades y exige DELETE + HEAD ausente | artefacto ajeno, parcial o con checksum distinto falla cerrado; un write incierto bloquea el cierre del borrado |
| URL firmada filtrada/reutilizada | TTL breve, método/key/tamaño limitados, autorización previa, no loguear URL | expiración, método incorrecto y otra key fallan |
| Robo de sesión | cookies HttpOnly/Secure/SameSite, validación de Origin, primer enrolamiento limitado a una sesión primaria de 15 minutos, listado owner-only, revocación individual/masiva con step-up, rotación y MFA de sesión; la vista inline del original exige esa MFA en la sesión exacta y la descarga attachment conserva step-up reciente | sesión primaria antigua no inicia MFA, lista no cruza owners, sesión ajena/actual no se revoca, sesión revocada falla, inline sin MFA se rechaza y attachment sin step-up se rechaza |
| Fingerprinting desde gestión de sesiones | reducción inmediata del user-agent a categorías allowlisted; no persistir valor crudo, versiones, IP, ubicación ni nombre de dispositivo | parser devuelve sólo enums y la migración no agrega campos raw/geo |
| Login CSRF, callback replay o intercepción OIDC | Authorization Code + PKCE, `state` y `nonce`; intento breve/de un solo uso ligado por cookie al navegador; callback `GET` sin query string en access logs; validación de issuer/audience/código; redirects internos allowlisted | cookie ausente/ajena, state/nonce/código repetido, PKCE inválido y redirect externo fallan cerrados |
| Account takeover por email o linking confuso | identidad externa sólo por `(provider, sub)`; email no identifica ni auto-vincula; conflicto uniforme sin detalles ante colisión | mismo email en cuenta local y Google no crea vínculo, sesión ni expone detalles de la cuenta |
| Fuga de tokens OAuth | canje server-side; access, refresh e ID tokens sólo en memoria durante la validación y nunca en DB, cookie, URL, logs o auditoría | inspección de persistencia/logs y errores del callback no encuentra tokens, código, nonce ni verifier |
| Bypass de step-up Google-only | nueva autorización con selección explícita, mismo `sub`, purpose y sesión origen en el intento; rotación de la sesión al completar | login previo, otra cuenta, intento de otra sesión y replay no elevan garantía |
| Usuario externo bloqueado o suspendido | estado interno revalidado antes de emitir/aceptar sesión; `BLOCKED` y `SUSPENDED` fallan cerrados | callback válido del IdP no inicia sesión para ambos estados |
| Credential stuffing | rate limit local por identidad/IP, respuestas uniformes, MFA obligatorio para admin y opcional para usuario | tests de rate limit y enumeración; store distribuido antes de múltiples réplicas |
| XSS desde documento/OCR | nunca renderizar HTML; output como texto escapado; CSP | payload OCR no ejecuta código |
| DoS de CPU/RAM/storage/DB | límites tempranos, streaming, lote activo único, cuotas, timeout, backpressure y máximo local de dos exports | lote/archivo excesivo se rechaza antes de emitir uploads y la concurrencia por usuario no agota workers ni pool DB |
| Ataque económico OCR/LLM/storage | clasificación barata, budget por documento/user/batch, LLM último, reserva transaccional y tope R2 global fijo de 8.000.000.000 bytes | batch inválido no dispara OCR/LLM masivo y uploads concurrentes no superan el tope global |
| Monopolio de workers | concurrencia global y por usuario, fairness | usuario grande no bloquea uno pequeño |
| Mensajes duplicados/retries | idempotency keys, constraints y state transitions transaccionales | delivery duplicado produce un resultado |
| Fuga por logs/APM | sanitizer central, allowlist de campos, redacción en errores/traces | test captura logs y busca PII sintética |
| Exposición accidental al compartir pantalla | modo privacidad visual global y cliente-only; importes, porcentajes y valores de gráficos se reemplazan sin dejarlos en texto, `title`, nombres accesibles, tooltips, popovers o copiado; el PDF original exige advertencia y confirmación explícita | activar el modo, recorrer y refrescar las vistas financieras, inspeccionar DOM y accesibilidad, abrir tooltips/gráficos y comprobar que el visor no abre el original sin la advertencia |
| Secretos expuestos | secret manager, rotación, scanning y no incluirlos en imágenes/repositorio | secret scanning y revisión de config |
| Insider o soporte con acceso excesivo | roles por función, capacidades allowlisted, DTO admin separados, contacto completo sólo con permiso + step-up + motivo/referencia, sin acceso a PDF/OCR/salario | roles inferiores reciben 403, la lista sólo contiene contacto enmascarado y toda lectura excepcional deja evento atómico |
| Escalamiento a admin | rol sólo en DB, nunca desde registro/cookie; coherencia `role`/`admin_role`; MFA obligatorio; deny-by-default y guard por capacidad en cada ruta | rol/capacidad desconocidos no autorizan, USER recibe 403 y la revocación aplica al siguiente request |
| IDOR administrativo o payload excesivo | endpoints/queries transversales explícitos, schemas mínimos, paginación, IDs validados y prohibición de reutilizar rutas owner-only con bypass | cambiar UUID no amplía capacidad y las respuestas no incluyen filename, key, hash, OCR, importes, CUIT/CUIL ni tokens |
| Publicación legal abusiva, incompleta o regresiva | `legal.manage` sólo para `SUPER_ADMIN`, MFA y step-up; lote atómico, aprobación explícita, vigencia futura acotada y no regresiva, versión creciente como desempate, preview protegido, append-only y auditoría sin contenido | rol inferior, falta de step-up, borrador, versión o vigencia inválida fallan; un lote conjunto y su auditoría se confirman o revierten completos |
| Fuga o colisión de CUIT administrativo | sólo `SUPER_ADMIN` con step-up; checksum AR server-side; AES-256-GCM y HMAC-SHA-256 con claves dedicadas distintas de MFA; respuesta enmascarada; unicidad por huella y por Employer/país/tipo | checksum inválido, rol inferior, falta de step-up, conflicto entre Employers y merge incompatible fallan; DB, respuesta, logs y auditoría no contienen el CUIT en claro |
| Carrera o abuso en comandos admin | step-up, motivo tipado, locks y precondiciones dentro de la misma transacción; no self-change ni remoción del último SUPER_ADMIN; no cancelar RUNNING ni retry permanente | requests concurrentes producen una transición válida y un único resultado auditable |
| Alteración de auditoría administrativa | tabla append-only sin FK destructiva, metadata allowlisted y escritura atómica con la mutación | UPDATE/DELETE fallan y una cascada de cuenta no elimina la evidencia |
| Reidentificación en benchmark futuro | feature apagada; antes de habilitar: cohortes amplias predefinidas, k mínimo, redondeo, demora, anti-differencing, query budget, mitigación Sybil/poisoning y opt-in separado | ataques de membership inference y consultas diferenciales no recuperan aportes individuales |
| Supply chain | lockfile, versiones evaluadas, SCA/SAST, imágenes/versiones reproducibles | scans bloqueantes y actualización controlada |
| Borrado incompleto | orquestación idempotente sobre DB/storage/cache/cola/temporales/backups; marcador de ejecución hasta limpiar temporales | prueba de account deletion, job activo y reconciliación |
| Prompt injection / exfiltración OCR | documentos como datos, endpoint/modelo allowlisted, sin seguir URLs ni ejecutar instrucciones; respuesta acotada y validada antes del parser | fixture con órdenes no cambia flujo ni herramientas y URLs del proveedor no se solicitan |

## Riesgos de privacidad específicos

- El original contiene más datos que los necesarios para analytics.
- Un error puede incluir OCR o metadata sensible.
- Un proveedor externo puede retener payload.
- Datos Argentina conoce los identificadores de series públicas y los rangos solicitados sin contexto de cuenta; no debe recibir PII, salarios, empleos ni documentos.
- El IdP conoce cada autenticación Google; Salarivo minimiza scopes y no usa el email para correlacionar cuentas locales.
- Una métrica con labels libres puede filtrar salario o identidad.
- Un export o share puede sobrevivir a una revocación si no se coordina el cleanup.

La configuración por defecto mantiene OCR local. Habilitar GLM-OCR permite enviar el PDF completo sin redacción previa, sólo como fallback tras seguridad y clasificación barata, con aceptación legal vigente del propietario comprobada en la admisión del worker. El reproceso administrativo no sustituye esa aceptación. Presupuesto diario/mensual, concurrencia compartida, límites, cache privada y revalidación reducen costo y exposición; no eliminan el contenido sensible del PDF enviado. La copia local sigue el lifecycle del original. Retención, región, entrenamiento, subprocesadores y borrado remoto requieren evaluación del proveedor; la evidencia que falta sigue siendo un riesgo activo y no se acredita por la publicación legal 1.1. Ver [OCR externo](../architecture/ocr.md).

## Alertas mínimas

- incrementos anormales de uploads/rechazos;
- detección de malware;
- múltiples fallos de ownership o enumeración;
- anomalías sanitizadas de intentos/callbacks OIDC, colisiones y replays;
- retries y timeouts crecientes;
- profundidad de cola sostenida;
- OCR/proveedor degradado;
- gaps, retries, leases vencidos o fallos sostenidos de sincronización económica;
- cuota o storage cerca del límite;
- Budget Alerts account-wide a USD 1 y USD 3; se procesan diariamente y sólo informan, no frenan gasto;
- fallos de eliminación;
- marcadores de ejecución huérfanos que bloquean una baja;
- errores de sanitizer o secret scan.

Las alertas sólo incluyen IDs internos y códigos.

## Riesgos abiertos

- Procedimiento operativo probado de alta inicial, recuperación y revisión periódica de administradores; la consola sólo implementa cambio/revocación bajo un `SUPER_ADMIN` activo.
- Validación operativa de Google OIDC y rotación del client secret pendiente en producción; la versión legal inicial 1.0 no cubre la operación multiusuario actual.
- Store distribuido de rate limiting antes de escalar la API a múltiples réplicas; el proxy productivo normaliza la IP cliente antes de que la API la use como clave local.
- Auditoría durable y alertas sanitizadas para intentos MFA denegados o bloqueados.
- Alerta y procedimiento verificado para recuperar un `execution_owner` huérfano sin borrar temporales de un proceso vivo.
- Evidencia operativa de R2, ubicación efectiva, contrato/subencargados y respuesta ante drift o indisponibilidad de su API de configuración; el cifrado queda bajo claves administradas por Cloudflare, no KMS propio.
- Cloudflare no ofrece un hard spending cap: el tope de bytes reduce crecimiento normal, pero operaciones R2 y uso ajeno a Salarivo aún pueden superar el free tier antes de que una Budget Alert diaria notifique.
- Parser PDF y perfil exacto de sandbox.
- SLA, budgets y límites numéricos.
- Plazos legales de retención y backup.
- Condiciones contractuales de OCR/IA.
- Cambios de disponibilidad, licencia o metodología en Datos Argentina/BCRA/INDEC; un adapter BCRA directo permanece bloqueado hasta confirmar autorización de reutilización comercial.

Ninguno puede marcarse como mitigado hasta existir configuración, test y evidencia operativa.

## Cuándo actualizar

Actualizar este archivo al agregar un tipo documental, proveedor, flujo de descarga/export/share, privilegio, superficie de red, parser, feature de IA o cambio de retención. Una amenaza nueva material puede requerir ADR.

## Simulador y revisión de jurisdicción

El simulador exige sesión válida, ownership de empleo/documentos y lecturas consistentes de corridas activas. Fecha, ISO, subdivisión, régimen, importes exactos y fuente/vigencia de overrides se validan en servidor. No se consulta ninguna URL entregada como fuente de convenio. Cambiar el país principal no modifica la jurisdicción del empleo; cambiar el empleo no reescribe snapshots históricos. La corrección explícita de país documental exige corrida/país esperados, ausencia de trabajo activo y compatibilidad con el empleo confirmado; deja historia append-only y auditoría sin valores salariales.

El país detectado no autoriza parsers ni legislación. Conflictos quedan revisables; reglas desconocidas y períodos normativos no cubiertos no producen totales. El límite configurable de liquidaciones y rate limit restringen costo de cálculo. Tests de integración cubren IDOR, CSRF existente, respuestas no-store, datos incompletos y exclusión de países/períodos incompatibles; el smoke de navegador cubre privacidad de resultados y overrides.
