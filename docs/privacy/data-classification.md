# Clasificación de datos

> Estado: política Proposed. Los controles deben demostrarse antes de comunicar garantías al usuario.

## Clases

| Clase | Ejemplos | Manejo |
| --- | --- | --- |
| Restricted | PDFs, OCR, salarios, equivalentes USD y valores/variaciones reales derivados, feedback libre sobre tipos no soportados, salud/obra social, afiliación sindical, futura contribución/mapping de benchmark, CUIT/CUIL/DNI, banco, email, correcciones, exports, cookies/tokens, códigos OIDC, PKCE verifier, `state`, `nonce`, URLs firmadas, claves | cifrado, acceso mínimo, no logs, no fixtures reales, sharing explícito |
| Confidential | userId interno, documentId, relación `(provider, sub)`, categorías coarse de dispositivo/navegador/SO y timestamps de sesión, rol admin, aceptación legal, employment metadata y empresas favoritas, audit events sanitizados, configuración no secreta | acceso por rol/servicio, logs limitados, retención definida |
| Internal | métricas agregadas sin cardinalidad sensible, health, versiones, error codes | uso operativo, sin vínculo innecesario a persona |
| Public | documentación pública aprobada, contenido de marketing y series/observaciones económicas oficiales globales con atribución | sin datos derivados de usuarios |

Un dato derivado mantiene la clase del origen si permite inferir información Restricted. Una cotización o variación de IPC global puede ser Public; al combinarla con un salario, el equivalente, ajuste y cambio resultantes son Restricted. Hashes de documentos e identificadores pseudónimos no se consideran anónimos.

## Finanzas personales

Son `Restricted` los saldos, ajustes, ingresos, consumos, tarjetas, préstamos, transferencias, reservas, inversiones, previsiones, hábitos, límites personales, referencias de comparación, resultados, marcas individuales, categorías, reglas personales, notas, etiquetas, referencias de comprobantes, archivos, filas de origen, huellas de importación y versiones del titular. La cuenta identifica tarjetas por alias. Se rechazan secuencias largas de dígitos en sus alias y titulares. Los campos libres no deben contener números de tarjeta, códigos ni credenciales. La referencia de comprobante es texto breve y no adjunta un archivo. El modo privacidad reduce exposición en pantalla. Los archivos descargados conservan los valores sin enmascarar.

El navegador lee Excel y resúmenes Visa locales para revisión, sin enviarlos al OCR salarial. La API recibe los registros elegidos y su procedencia para conciliación. La consulta opcional de DolarAPI usa una URL pública fija y no incluye datos personales. Las reglas de clasificación permanecen en la cuenta y quedan fuera de entrenamiento y telemetría.

También son `Restricted` los contratos de alquiler, ubicación, partes y contactos, condiciones económicas, depósitos, garantías, ajustes, vencimientos, liquidaciones, referencias documentales y recordatorios. Los registros confirmados y su historial pertenecen al titular. Las direcciones y contactos pueden involucrar a terceros. Se deben limitar a lo necesario.

Adjuntar un archivo es una acción independiente de escribir una referencia. La API acepta el PDF de la factura, comprobante o documentación vinculada al contrato mediante una autorización de subida a storage privado. La web puede convertir una foto en un PDF antes de subirlo. Se conserva el PDF resultante sin el nombre del archivo fuente. Cada versión del libro mantiene su ciclo de vida separado del archivo.

Para leer un contrato o liquidación, la web puede obtener sugerencias del PDF digital local. A pedido del titular también puede adjuntarlo y solicitar lectura en el worker con herramientas locales. La selección de líneas es heurística y puede contener información privada. Las líneas candidatas, su número de página, la huella y las marcas de lectura parcial son datos restringidos. Las [reglas de retención](data-retention.md) limitan su acceso a 15 minutos. La exportación de privacidad v7 incluye el tipo, estado, tamaño y fecha de los adjuntos confirmados, sin binarios, claves de storage, URLs o líneas temporales. La información que se confirmó como parte del libro se exporta por separado con sus versiones.

Los ADR [0021](../adr/0021-personal-finance.md) y [0022](../adr/0022-finance-attachments.md) identifican la diferencia entre este tratamiento y el alcance documentado en los textos 1.1. Queda pendiente la revisión por el responsable. No se modifica la evidencia de aceptación existente.

## Minimización

Antes de persistir un campo:

1. definir qué función de producto lo usa;
2. definir owner y retención;
3. clasificarlo;
4. demostrar que no basta una versión menos precisa o redactada.

No se guarda una dirección, banco, familiar u otro dato sólo porque aparece en el PDF. Toda línea individual de tipo deducción se materializa únicamente con su importe y la etiqueta genérica `Deducción`: no conserva descripción, código, recurrencia ni campo de origen. El PDF original continúa siendo Restricted y puede contener señales de salud, afiliación sindical u otros datos incidentales.

Para Google se conserva sólo la relación necesaria entre el UUID interno y `(provider, sub)`, junto con el perfil mínimo requerido por el producto. El email puede mostrarse o usarse como dato de contacto, pero no identifica ni vincula cuentas. Access, refresh e ID tokens nunca se persisten.

Para reconocer sesiones se persisten únicamente categorías allowlisted de dispositivo, navegador y sistema operativo. El user-agent se trata como entrada no confiable y se reduce antes de persistir; se descartan valor crudo, versiones, IP, ubicación, fingerprint y nombre de dispositivo.

## Enmascarado visual de privacidad

El modo privacidad de la interfaz reduce la exposición accidental al compartir pantalla; no es anonimización, redacción del origen ni un límite de autorización. Salarios nominales, equivalentes USD, poder adquisitivo, porcentajes derivados y sus gráficos conservan su clase `Restricted`, y la API continúa aplicando los mismos controles y entregando los mismos datos autorizados al navegador. El nivel o cambio del índice público por sí solo no se reclasifica como salario.

La preferencia vive sólo en el cliente, nunca viaja en la URL ni se persiste en el backend, y no crea ni modifica registros o copias censuradas. Mientras está activa, la interfaz reemplaza importes y porcentajes por marcadores estables y no conserva el valor visible en `title`, nombres o descripciones accesibles, tooltips, popovers, labels de gráficos, mensajes o acciones de copiado. La alternativa accesible describe que el valor está oculto, sin repetirlo. Los gráficos no muestran escalas ni valores exactos reconstruibles; conservar una forma relativa no reclasifica los datos ni permite presentarla como anónima.

El PDF original permanece `Restricted` y sin alteraciones. Antes de abrirlo con el modo activo, la interfaz advierte que su contenido no puede enmascararse automáticamente y exige una decisión explícita del titular.

## Reglas por sistema

### PostgreSQL

Metadata necesaria y datos estructurados. Las tablas económicas globales conservan sólo series públicas, observaciones revisionadas, rangos de sync y errores sanitizados; no tienen userId, documentId ni salarios. El CUIT se persiste sólo cifrado con AES-256-GCM, fingerprint HMAC-SHA-256 y sufijo enmascarado; las claves de cifrado y fingerprint son separadas y no reutilizan MFA ni storage. El binario no se almacena en DB. Los intentos OIDC conservan sólo estado breve y de un uso; cualquier secreto comparable se guarda hasheado cuando el protocolo lo permite.

### Object storage

Originales, artefactos de texto reutilizables y temporales privados, cifrados y con policy/lifecycle. Keys opacas sin nombre, CUIL, empleador ni período. El artefacto reutilizable conserva la clase Restricted del PDF, no tiene endpoint de descarga y se elimina durablemente con el original.

### Cola

Sólo IDs internos, stage, versión e idempotency key. Nunca PDF, OCR, salario ni credenciales.

### Navegador y PWA

La caché del service worker admite únicamente una allowlist generada desde código/estilos/fuentes públicos del build, iconos, manifest y una página offline sin información privada. API, HTML/RSC de la aplicación, originales, URLs firmadas, exportaciones, datos salariales/personales y credenciales quedan fuera. No se agrega almacenamiento privado para instalar la PWA. Al perder conexión, la interfaz y sus dialogs se ocultan e inhabilitan; los borradores siguen sólo en memoria de la página hasta continuar o cerrarla. Ver [ADR 0018](../adr/0018-private-pwa.md).

### Logs, traces, métricas y errores

Allowlist:

- userId interno cuando sea imprescindible;
- documentId, batchId y jobId;
- evento, stage y versión;
- duración, resultado y errorCode.

Prohibido:

- request/response bodies genéricos;
- contenido/documento/OCR;
- salario y conceptos;
- saldos, pagos, movimientos, categorías, referencias de importación y proyecciones privadas;
- CUIT/CUIL/DNI completos;
- cookies, tokens, contraseñas y claves;
- códigos OIDC, `state`, `nonce`, PKCE verifier y `sub` del proveedor;
- URL firmada completa;
- labels de métricas con texto libre.

El sanitizer se aplica antes de serializar y se prueba con PII sintética.

La sincronización económica puede registrar código interno de serie, rango, job, duración, conteo y errorCode. Nunca registra monto nominal o derivado, usuario, empleo, documento, PDF, OCR ni body genérico del proveedor.

## IA y proveedores externos

Datos Argentina recibe exclusivamente el identificador de una serie pública, fechas `start`/`end` y opciones técnicas fijas de respuesta. La conversión y el ajuste ocurren dentro de Salarivo: usuario, PII, empleador, salario, documento y OCR nunca forman parte del request. Fuente, atribución y licencia CC BY 4.0 se conservan con la observación.

La configuración por defecto conserva Tesseract local. El fallback opcional GLM-OCR envía el PDF completo a Z.ai, sin redacción previa: conserva su clase Restricted y puede contener datos personales o sensibles incidentales. Sólo se utiliza cuando el procesamiento local requiere recuperación. Una llamada externa debe:

- tener finalidad de OCR, configuración habilitada y constancias de los Términos y el Aviso vigentes del propietario, comprobadas por el worker antes de reservar presupuesto;
- pasar seguridad y clasificación barata; un scan ambiguo admite recuperación sólo después de descartar señales no salariales reconocidas y debe volver a clasificarse;
- limitarse al PDF requerido, sin agregar filename, userId ni URL firmada al payload; el endpoint y el modelo son allowlisted;
- registrar proveedor, versión, purpose, costo e IDs internos, no el payload;
- respetar budget y timeout;
- permitir deshabilitar el proveedor sin tumbar el producto.

El resultado externo es entrada no confiable, vuelve al parser determinístico y no autoriza por sí solo promoción ni reemplazo de correcciones humanas. La cache privada evita repetir transferencias compatibles y se elimina con el original. La evaluación de región, retención, entrenamiento y borrado del proveedor requiere evidencia propia: la integración y la publicación legal 1.1 no acreditan DPA, ubicación efectiva, no entrenamiento ni eliminación remota. Ver [OCR externo](../architecture/ocr.md).

Google recibe únicamente los parámetros y scopes necesarios para autenticar. El canje de código y la validación de tokens ocurren server-side; Salarivo no reutiliza esos tokens para acceder a otros productos de Google ni los conserva para uso posterior.

## Entrenamiento

Salarivo no usa documentos, datos salariales ni correcciones para entrenar modelos por defecto. Los aliases de formatos son configuración genérica escrita y aprobada por un operador, no aprendizaje automático de documentos. Cualquier aprendizaje futuro usa datos sintéticos o anonimización irreversible; un consentimiento separado, explícito y revocable requiere revisión legal y de producto. Esta regla interna no acredita las condiciones de entrenamiento o retención de un proveedor externo.

## Entornos y fixtures

Producción no se copia a desarrollo. Tests usan personas, empresas, importes y PDFs sintéticos. Un dump requiere anonimización irreversible y autorización específica antes de salir de producción.

## Comunicación al usuario

La UI puede afirmar sólo lo que la implementación demuestra. Debe explicar de forma comprensible:

- quién controla los datos;
- si se conserva el original;
- para qué se usa un proveedor;
- que Google autentica, pero el UUID y la sesión siguen siendo internos y el email no auto-vincula cuentas;
- cómo eliminar/exportar;
- qué queda temporalmente en backups.

## Jurisdicciones y simulaciones

País principal/candidato, confirmaciones, jurisdicción del empleo y snapshot/corrección de país documental son datos privados del titular. Google sólo aporta un código regional candidato cuando existe locale; no se guardan scopes adicionales, IP, timezone ni locale del navegador. La exportación incluye preferencias de país, metadata jurisdiccional y sus correcciones; la eliminación de cuenta conserva sus cascadas habituales.

La simulación de desvinculación contiene datos salariales altamente sensibles. La primera versión es una proyección en memoria con respuesta no-store; no hay tabla de simulaciones, caché ni envío externo. Auditoría y logs no incluyen base, desglose, overrides o totales. Las fuentes normativas y el catálogo CCT son configuración pública sin documentos ni usuarios.
