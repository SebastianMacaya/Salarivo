# Frontend mobile y PWA

## Superficies existentes e inventario

La web usa React 19, Vinext/Vite, CSS global y módulos CSS para revisión, visor y privacidad. La navegación del titular vive en `/` con parámetros validados; administración usa `/admin/[[...path]]`. No existen pantallas independientes de login por contraseña, empresas del titular o actividad del titular: el acceso es Google, empresas forman parte de empleos y actividad se muestra en sesiones. No se habilitan capacidades futuras al adaptar el frontend.

| Superficie | Estados y flujos revisados | Problema de partida |
| --- | --- | --- |
| Acceso | Google, registro legal, MFA, onboarding, reaceptación, constancia de baja | Historia promocional antes del ingreso, alturas `100vh`, padding acumulado, tokens largos |
| Resumen | Indicadores, evolución, documentos recientes, carga/error/vacío | CSS desktop, montos sin límite de ancho, encabezados grandes y saltos durante cargas lentas |
| Finanzas | Resumen mensual, movimientos, pagos, cuentas, tarjetas, préstamos, presupuestos, proyección, categorías, importación y ajustes | Separar información confirmada, estimaciones y pendientes en pantallas pequeñas |
| Empleos | Lista, detecciones, detalle, favoritos, alta/edición/asociación | Título truncado junto al estado, grillas rígidas, dialogs sin aislamiento nativo y borradores perdidos al volver |
| Importación | Selector PDF múltiple, lote recuperado, progreso/errores/cancelación | Copy de drag-and-drop, mensajes truncados y exceso de altura |
| Historial | Resumen/comparación, evolución nominal/USD, poder adquisitivo, anual, conceptos | Tablas mobile específicas repetidas, celdas con montos largos, tooltip fijo |
| Documentos | Filtros, tipos/estados, selección/asociación, paginación, revisión/reproceso | Filtros extensos siempre visibles, lectura comprimida a 320px |
| Revisión y PDF | Campos, conceptos, evidencia, versiones, zoom, privacidad, borrado | Header de cuatro columnas, controles de 28px, footer sticky, zoom centrado |
| Configuración | MFA, recovery codes, sesiones, exportación, eliminación | Grillas anchas, tabs con margen negativo, acciones pequeñas, saltos al cargar MFA y vacío de sesiones mostrado tras error |
| Legal y errores | `/terms`, `/privacy`, errores de carga, rutas desconocidas | Padding excesivo, falta de 404 propio y reintento legal |
| Administración | Panel, usuarios/detalle, documentos/detalle, empleadores/detalle, procesamiento, storage, privacidad, seguridad, auditoría, políticas, accesos, sistema | Sidebar larga sin scroll, filtros extensos, strings operativas largas, drawer sin foco modal |
| Transversal | Shell, navegación, dialogs, teclado y estados | `body { overflow-x: hidden }` oculta fallos; breakpoints dispares; faltan safe areas |
| PWA | Instalación, standalone, offline, actualización | No existen manifest, service worker ni política de caché; sólo icono SVG |

Este inventario describe la base inspeccionada antes de normalizarla. Los cambios siguientes existen en el código local; no acreditan despliegue en producción.

## Patrones implementados

La base CSS es una columna desde 320px, sin `overflow-x: hidden` en la página. Los saltos compartidos son 768px (grillas y formularios), 1024px (navegación lateral y revisión dividida) y 1280px (tablas densas del titular). La revisión mantiene una sola columna cuando la altura no alcanza, aunque el teléfono esté horizontal. Los contenedores limitan la lectura a 1400px para el titular y 1440px en administración.

| Patrón existente o compartido | Uso al agregar pantallas |
| --- | --- |
| `.page`, `.page-header`, `PageHeader` | Contenedor con safe areas, título y una acción principal; no definir otro ancho fijo |
| `.panel`, `.panel-heading`, `.metric-grid` | Secciones con `min-width: 0`, padding común y expansión progresiva |
| `AppNavigation` | Un solo contenido para sidebar no modal en desktop y drawer modal nativo en mobile; aislamiento, Escape y foco del navegador |
| `.mobile-navigation` | Inicio, Recibos, Subir, Historial y Más; el drawer completa empleos/cuenta. Sólo mobile/tablet, sin duplicar la lógica de navegación |
| `.responsive-data` | La misma tabla pasa a filas tipo card con `data-label`; conservar encabezados, `scope`, semántica de tabla y una sola fuente de datos |
| `.admin-table` | Cards operativas en mobile y tabla en desktop; IDs y metadata pueden envolver sin perder el valor |
| `DocumentsFilters`, `QueryFilters` admin | Panel plegable en mobile, contador de filtros aplicados, Aplicar/Limpiar/Cancelar; sólo el submit aplica los valores |
| `ResponsiveDialog` | Formularios compartidos con `showModal`, Escape, fondo aislado y scroll interno; pasar `busy` durante mutaciones |
| `DocumentReview`, `DocumentViewer` | Revisión fullscreen con tabs Datos/PDF mobile y dos paneles desktop; datos completos, zoom y desplazamiento dentro del visor |
| `EmptyState`, `ErrorState`, estados de carga | Explicar el siguiente paso, ofrecer reintento cuando existe y reservar el contenedor de la operación |
| `MoneyValue`, `PercentageValue`, `SensitiveValue`, `PrivacyToggle` | Reutilizar el enmascarado existente también en cards, etiquetas y contenido accesible; jamás duplicar el salario en `title` |

La escala principal es 4/8/12/16/24/32px en variables de `globals.css`. Inputs y selects usan al menos 16px; controles táctiles principales miden al menos 44px. Las alturas usan `dvh`, y headers, navegación inferior y dialogs consideran las cuatro safe areas. La navegación inferior reserva espacio de contenido y se retira al enfocar un campo para no competir con el teclado. Los dialogs nativos mantienen el foco dentro y evitan interacción con el fondo.

El historial conserva datos completos: las series usan un gráfico desplazable dentro de su contenedor, selección de período y tabla exacta desplegable. Resumen e Historial muestran básico comparable, bruto habitual y neto habitual con una escala común; SAC y otros pagos no inflan las barras del sueldo habitual. Las perspectivas económicas usan los importes regulares proyectados disponibles, sin reemplazarlos por el total ni completar ausencias. La lectura de poder adquisitivo y la tabla económica comparan netos habituales; el comparador explícito agrega filas separadas para habitual, SAC y otros netos, conservando los totales y su explicación. El desglose visible del mes presenta bruto y neto de sueldo habitual, aguinaldo/SAC, otros pagos y total, en la perspectiva elegida. Si `regularMixed` identifica un recibo con sueldo y extras integrados, explica por qué el neto habitual queda sin discriminar. Los importes del mes y su desglose quedan fuera del área desplazable; hover y foco los actualizan y, al salir, vuelven al mes seleccionado o al último disponible. El modo privacidad oculta importes, variaciones salariales y la forma reconstruible del gráfico. Nombres de empresa, importes y metadata envuelven; el encabezado compacto del recibo tiene el nombre completo disponible en sus datos.

Los tabs conservan una fila desplazable local y llevan la opción seleccionada a la vista. El PDF requiere una acción explícita de Mostrar PDF, con autorización de servidor y confirmación adicional si está activo el modo privacidad. El zoom mantiene accesible el borde izquierdo; las herramientas secundarias se despliegan y pantalla completa se ofrece sólo si existe la API. La carga sigue aceptando exclusivamente PDFs, uno o varios, con progreso y errores por archivo.

**Historial → Documentos** permite alternar entre el empleo y la moneda seleccionados, **Toda mi cuenta** y **Sin asociar**. En la vista de cuenta la web omite los filtros laborales al consultar el listado privado paginado. La última opción filtra por documentos cuyo empleo está vacío, incluso cuando se detectó la empresa. Así se pueden localizar archivos sin liquidación activa. En **Recibos** se puede revisar la selección y cambiar la asociación a un empleo propio. El alcance del listado se conserva al abrir y cerrar el detalle, sin combinar contextos en los cálculos salariales.

**Documentos recientes** y **Revisar pendientes** abren el listado de la cuenta. En **Importar**, tras el descarte de un duplicado exacto, se puede buscar el documento existente desde **Ver documentos de toda mi cuenta**. Si el período no se detectó, conviene quitar los filtros de fecha y buscar por nombre. El lote conserva el conteo de descartes según la [política de retención](../privacy/data-retention.md). La navegación no necesita vincular el archivo descartado con el original.

Alta, edición y asociación de empleos comparan los campos con sus valores iniciales: cerrar, Escape, Atrás o recargar protegen los cambios sin guardar. Mientras una transferencia está activa, Atrás conserva la pantalla de importación y su progreso. Estos borradores viven únicamente en memoria. Los placeholders de Resumen y MFA reutilizan las grillas finales; un error al consultar sesiones ofrece reintento sin afirmar que la lista está vacía.

La lista de empleos usa filas compactas agrupadas en actuales, anteriores y continuidad por confirmar, por fecha de ingreso descendente dentro de cada grupo (favoritas e ID desempatan). Búsqueda por empresa, puesto, fechas o estado, insensible a tildes, y filtro por estado trabajan sobre los empleos ya autorizados en memoria. Conserva episodios simultáneos y reingresos separados por ID, sin combinar antigüedades, monedas ni recibos. Los filtros no se guardan en URL ni almacenamiento. A 1280px cada fila alinea empresa/fechas, hitos y salario; tablet y móvil apilan esos bloques. Nombres largos envuelven, cada fila abre su detalle y el menú conserva un control independiente de 44px.

Las filas y el detalle muestran antigüedad calendario y próximo aniversario a partir de las fechas registradas; la fecha actual se toma en Buenos Aires. Un empleo con fecha de salida muestra su duración hasta ese día, sin aniversario futuro. Fechas inválidas, futuras o una continuidad desconocida sin fecha final no producen hitos. Se muestran años y meses completos, o días durante el primer mes; los aniversarios del 29 de febrero se presentan el último día de febrero en años no bisiestos. Estos hitos describen el episodio laboral registrado, sin reemplazar la antigüedad del simulador legal. Cada fila agrega bruto y neto del último período con sueldo normal recurrente disponible, período y cobertura en períodos/documentos; ambos importes reutilizan el modo privacidad. No se persisten hitos ni se agregan consultas o notificaciones. La prueba browser cubre doce empleos, estados mixtos, reingresos, búsqueda, filtro/vacío, menú, detalle y privacidad entre 320 y 1440px.

Cada documento reciente abre directamente su revisión desde el nombre o el estado, conservando el empleo y un ID opaco en la URL. “Revisar nueva lectura” indica una propuesta pendiente: el visor explica la comparación y permite confirmar juntos los recibos del grupo compatible ya validado por servidor. Esa acción conserva ownership, versiones esperadas y precedencia humana, y es transaccional; cambios distintos se revisan por separado. Los borradores sin guardar bloquean la decisión y, después de confirmar, se puede avanzar al siguiente pendiente o volver al listado.

La revisión de recibos muestra los motivos que impiden reconstruir la base indemnizatoria, incluso si la extracción está lista. Los enlaces del simulador abren Datos con el concepto seleccionado. Cada observación de clasificación permite ir al renglón por nombre e importe, protegidos por el modo privacidad. El diagnóstico y los códigos derivados para la simulación provienen del detalle autorizado de la extracción activa. Los haberes negativos conservan su signo y sólo las deducciones negativas se presentan como créditos. Los parámetros `review=termination` y `lineItem` sólo conservan el contexto y un ID validado y se retiran al cambiar de documento o cerrar. Las acciones de edición se limitan a los campos ya admitidos y el reproceso conserva su comparación versionada.

La vista agrupa las alertas de lectura y completitud del básico en un único aviso. Si el recibo sólo identifica un mínimo conformado, explica esa distinción sin pedir que se invente un básico ni sugerir otro análisis. Omite la ausencia de básico en liquidaciones especiales o cuando ya hay un importe vigente. Un valor ilegible sin resolver conserva su advertencia. Los diagnósticos técnicos originales se mantienen.

## Resumen mensual y preparación de un aumento

Resumen incorpora una tarjeta que consulta el comparador owner-only existente para los dos últimos períodos disponibles del contexto seleccionado. Identifica ambos períodos, incluso cuando no son meses consecutivos, separa el cambio del neto habitual del total cobrado y muestra los cambios identificados, la cobertura económica y su procedencia. La tarjeta se reinicia al cambiar contexto o períodos, cancela la consulta anterior y ofrece reintento ante error. Un único período invita a importar otro; un dato ausente o mixto no se convierte en cero. La conclusión y los resultados derivados respetan el modo privacidad.

“Preparar un aumento” es un panel plegable que opera sobre el historial ya autorizado, con aritmética exacta del paquete económico compartido. Permite elegir un mes base y usa su neto habitual ajustado al último IPC disponible como objetivo. El escenario aplica un porcentaje al último neto habitual registrado; muestra su período y el período del índice, sin presentarlo como salario actual ni como predicción de inflación, bruto o retenciones. Un recibo habitual más reciente sin neto utilizable impide sustituirlo silenciosamente por otro anterior. No incorpora endpoints, almacenamiento, notificaciones ni llamadas a IA. Los importes, porcentajes editables y conclusiones se ocultan en modo privacidad.

La prueba `npm run test:browser:salary-insights --workspace @salarivo/web` utiliza el harness local y datos sintéticos de los motores salariales/económicos para verificar cálculo, estados incompletos, navegación, cambios de contexto, privacidad y diseño responsive a 320/390/1440px. Bloquea una base salarial faltante o ambigua incluso si existe un neto agregado. Los placeholders de Resumen reservan también la tarjeta mensual y el panel de aumento; con la respuesta salarial demorada 2500ms, el pase local de carga midió CLS de 0,013 a 0,022 en Resumen a 320/390/1280px. La implementación y sus pruebas locales no acreditan despliegue productivo ni validación de retención con personas reales.

## PWA, sesión y rendimiento

La decisión y la allowlist se describen en [ADR 0018](../adr/0018-private-pwa.md). `PwaControls` ofrece instalación contextual sólo en Android, iPhone e iPad, incluido iPad con user-agent de escritorio. Achicar una ventana de escritorio no habilita esa invitación. El aviso de actualización y el estado offline se conservan en todas las plataformas. El build genera el worker; no se registra en desarrollo. Se cachean únicamente código, estilos y fuentes públicas del compilador, marca, manifest y página offline. No se cachean respuestas de API, HTML/RSC de la aplicación, PDFs, salarios, metadata privada, credenciales, URLs firmadas, queries ni escrituras.

Offline oculta e inhabilita la pantalla y los dialogs, incluso si terminan de abrirse por una respuesta pendiente. Los formularios permanecen en memoria de la página; no existe persistencia privada ni cola de escrituras offline. Reintentar/reconectar permite continuar sin recargar automáticamente. La nueva versión espera una confirmación y exige cerrar otras ventanas para evitar interrumpirlas.

Las consultas autenticadas usan `cache: 'no-store'`. Titular y admin revalidan sesión al recuperar foco, visibilidad o conexión; un error `AUTHENTICATION_REQUIRED` retira la interfaz privada. Un código MFA incorrecto o una falla de red no se convierten en cierre de sesión. Google, cookies, backend y permisos conservan sus contratos.

`DocumentReview` es un import dinámico, y el PDF/worker sólo se solicitan al mostrar el original. El build inspeccionado separa aproximadamente 33KB de revisión, 431KB de PDF.js y 1,27MB de worker (tamaños sin compresión); los tres quedan fuera de la carga inicial del resumen. Una traza local de Resumen a 390px, con API sintética, recursos ya visitados y sin throttling, registró LCP de 157ms y CLS 0; no es una medición de producción. No se agregaron dependencias de runtime, fuentes remotas ni imágenes de marketing pesadas. El logo y los iconos derivan de la marca existente.

## Verificación reproducible

Con Node 24 y Chrome, Chromium o Edge instalado, compilar y servir el build local en una terminal:

~~~powershell
npm run build --workspace @salarivo/web
npm run start --workspace @salarivo/web -- --port 3040 --hostname 127.0.0.1
~~~

En otra terminal:

~~~powershell
$env:SALARIVO_TEST_URL = 'http://127.0.0.1:3040'
npm run test:browser --workspace @salarivo/web
npm run test:browser:navigation --workspace @salarivo/web
npm run test:browser:admin --workspace @salarivo/web
npm run test:browser:loading --workspace @salarivo/web
npm run test:pwa:browser --workspace @salarivo/web
~~~

`SALARIVO_TEST_BROWSER` selecciona el ejecutable; `SALARIVO_TEST_OUTPUT` permite elegir una carpeta local para capturas. El harness CDP usa WebSocket y asserts de Node, un perfil efímero y sólo orígenes loopback. Los fixtures interceptan la API con personas, importes, empresas y PDFs sintéticos. No reemplazan una integración real de backend, Google ni object storage. Las capturas y resultados van a temporales, no al repositorio.

La verificación del 2026-09-05 incluye 113 comprobaciones del titular en Chrome y 113 en Edge y 65 combinaciones ruta/ancho de administración en Chrome y Edge, además de sus interacciones. Se cubren 320, 360, 375, 390, 414, 430, 768, 1024, 1280/1440, 1920 y 2560px, y orientación horizontal. Se prueban formularios con altura reducida, navegación/foco/Escape, filtros, errores/vacíos, privacidad, revisión/zoom, carga PDF sintética, MFA y retiro de metadata al expirar/revocar sesión. La suite PWA verifica worker instalado, ausencia de errores de instalabilidad en Chromium, caché pública real, probes privados excluidos, offline con dialogs previos y tardíos, borrador preservado y actualización entre ventanas.

La suite de navegación agrega 13 casos, aprobados en Chrome y Edge, con historial real del navegador y señal standalone emulada: Atrás/Adelante/refresh, deep links, descarte de borradores, transferencia activa, MFA y gestión de sesiones. La suite de carga demora 2500ms las respuestas de historial o MFA y mide nueve combinaciones a 320/390/1280px. En el build local, todas registraron CLS menor a 0,01; a 390px Resumen pasó de 0,4609 a 0 y MFA activo de 0,2182 a 0. También prueba error y reintento de sesiones. Son mediciones sintéticas de esos escenarios, no garantías para cualquier contenido o red.

El pase opcional de WebKit requiere un runtime Playwright existente y su navegador WebKit instalado; no se incorpora como dependencia de Salarivo. Servir el build mediante HTTPS en loopback, conservando los headers originales: WebKit aplica `upgrade-insecure-requests` también en localhost. Con `SALARIVO_TEST_URL` apuntando a ese origen HTTPS y `SALARIVO_PLAYWRIGHT_MODULE` a la ruta absoluta del módulo `playwright/index.mjs`, ejecutar `npm run test:browser:webkit --workspace @salarivo/web`. El test acepta certificados locales de prueba únicamente en loopback. El pase con WebKit 26.5 completó 72 comprobaciones a 320/390/768/1440px, incluyendo rutas, dialogs, PDF, upload y reconexión, sin errores de runtime ni overflow global. Este motor de prueba no acredita Safari/iOS instalado; ver [navegadores de Playwright](https://playwright.dev/docs/browsers).

La prueba opcional `npm run test:pwa:install --workspace @salarivo/web` verifica instalación nativa mediante el canal pipe oficial de Playwright/CDP. Requiere `SALARIVO_PLAYWRIGHT_MODULE` y `SALARIVO_TEST_BROWSER` con la ruta absoluta del ejecutable Chrome o Edge; `PWA_BASE_URL` permite otro build loopback, por defecto en el puerto 3040. Crea un perfil temporal y un origen exclusivo, cambia sólo los nombres del manifest servido por el proxy a una etiqueta QA única y utiliza el instalador del navegador, incluida su integración temporal con el sistema operativo. Selecciona la preferencia nativa Abrir como ventana y comprueba `display-mode` sin emularlo. Al terminar desinstala exclusivamente esa identidad, verifica su ausencia y elimina el perfil; si no puede confirmar la desinstalación, conserva el perfil e informa el fallo para permitir recuperación.

En Windows, Chrome 152 aprobó instalación, apertura standalone, deep link documental, Atrás y recarga, con sesión sintética. Edge 152 aprobó instalación y desinstalación, pero `PWA.launch` devolvió `Failed to launch`; la alternativa oficial `PWA.openCurrentPageInApp` tampoco activó standalone en el proceso headless. El test mantiene ese fallo explícito: falta comprobar apertura instalada en Edge interactivo. Ambos navegadores confirmaron desinstalación y eliminación de sus perfiles de prueba. Estas comprobaciones no acreditan Google real, splash ni teclado de teléfono.

También se ejecutan las verificaciones de los manifests: typecheck, lint, tests, build web, validación de Docker Compose y `git diff --check`. La revisión visual complementa los asserts de overflow con capturas de acceso, dashboard, documentos/PDF, filtros, diálogos y admin. El último pase completo de Chrome incluye las regresiones de etiquetas del gráfico sin scroll vertical y hover de campos sin saltos de lectura; Edge cubre la matriz previa. Lighthouse snapshot del build evaluado obtuvo 100 en accesibilidad, sin fallos automáticos, en Resumen mobile y Documentos desktop; se usa como comprobación adicional, no como certificación de toda la aplicación.

## Límites y deuda existente

El alcance de esta entrega es la web responsive y la implementación PWA con las verificaciones locales descritas. Android no se registra como validado: el usuario probará la app instalada después del despliegue. La validación en dispositivos y la apertura standalone en Edge interactivo quedan fuera del cierre de esta entrega local; se conserva el fallo de automatización headless como límite de la evidencia. Un despliegue posterior debe cumplir los checks de VPS/Coolify descritos en README; no publicar en Sites.

El frontend del titular sigue concentrando lógica en `salarivo-app.tsx`; los patrones compartidos permiten extender la presentación sin duplicarla, pero separar sus módulos por dominio corresponde a cambios que realmente los necesiten. Vinext continúa en versión beta y reporta rutas cuya clasificación estática no puede inferir; los headers privados se verifican en el servidor real del build. Las mediciones de localhost y fixtures no permiten prometer tiempos de carga de producción ni rendimiento con redes/dispositivos reales. No se agregó lectura salarial offline, background sync, soporte de fotografías ni otro proveedor de autenticación.

## País y simulador de desvinculación

`CountrySelect` combina filtro por nombre/código localizado con select nativo; el valor enviado siempre es ISO. La sugerencia no bloquea navegación ni se confirma automáticamente. Perfil/onboarding/configuración, alta/edición del empleo y revisión documental reutilizan el catálogo. La moneda y el locale del perfil sólo proponen defaults; el contexto del empleo y la moneda de cada importe se conservan.

La sección `termination` es accesible desde empleos e historial. Prioriza el último empleo ACTIVE/DEPENDENT y ofrece confirmación para UNKNOWN. Fechas de ingreso/egreso, sueldo bruto habitual y vacaciones pendientes quedan visibles; los ajustes de aportes, retenciones, convenio y análisis documental son opcionales. La estimación simple usa el sueldo indicado constante. Cada escenario muestra bruto y neto orientativo juntos, con el desglose plegado; mobile apila las tarjetas y desktop compara columnas. Los datos utilizados, diagnósticos y fuentes quedan desplegables. Se reutilizan MoneyValue y privacidad visual, incluyendo campos de importe y porcentaje protegidos. Todo viaja por POST y permanece en memoria; no se guardan salarios en URL, localStorage ni cachés de PWA.

`npm run test:browser:jurisdictions --workspace @salarivo/web` verifica con fixtures sintéticos 320/390/1440, países, estado, fechas históricas/futuras, overrides, teclado, ausencia/error, privacidad y revisión del país documental. Las fórmulas se ejecutan en el motor real del fixture, nunca en React.

Al elegir empleo o fecha, el simulador consulta el endpoint existente para precargar la referencia del último recibo normal único elegible: total remunerativo positivo o, si falta, bruto positivo. Importe, período y procedencia corresponden al mismo recibo; no se reemplazan por un mes anterior conciliado. Esta consulta no presenta un resultado final. El botón Calcular envía el sueldo visible para estimar sin exigir revisión de conceptos; si no existe referencia, permite completarlo manualmente. Un cambio del formulario retira el resultado anterior, y la precarga no pisa un sueldo editado. El modo documental conserva sus diagnósticos y enlaces de revisión. Los días pendientes reemplazan el saldo automático, incluido cero. Los aportes se ajustan sólo sobre sueldo/SAC y el neto explica que no calcula Ganancias ni topes automáticamente. La prueba de jurisdicciones cubre estos recorridos con el motor real y recibos sintéticos ambiguos.
