# Salarivo

Aplicación privada para convertir recibos de sueldo en un historial salarial y laboral estructurado, verificable y controlado por su dueño.

La sección opcional [Finanzas](docs/finanzas.md) permite relacionar un ingreso con el recibo del titular, consultar el disponible, registrar gastos, ajustar saldos, separar dinero, seguir inversiones, gestionar alquileres y sus comprobantes privados, revisar hábitos de consumo y proyectar compromisos en ARS y USD. Cada persona administra sus propias categorías y reglas. Ver [arquitectura y validación](docs/architecture/personal-finance.md).

> Estado operativo (2026-09-01): Salarivo está desplegado en producción en [www.salarivo.cloud](https://www.salarivo.cloud/) con web, API, worker, PostgreSQL y object storage privado activos. Existen múltiples cuentas activas de personas reales. Esta evidencia reemplaza el estado anterior de preview frontend/local-only, pero no constituye certificación de seguridad ni de cumplimiento legal y no cierra por sí sola los P0 documentados.
>
> Actualización legal (2026-09-05): los Términos y el Aviso 1.1 reemplazan la versión 1.0 mediante registros nuevos en local y producción, con reaceptación y constancias anteriores intactas. Los textos fueron provistos y autorizados para publicación por el operador; esto no acredita revisión profesional ni cierra por sí solo los riesgos legales documentados. Ver [Políticas legales](docs/legal/policies.md).

## Qué funciona

- alta e inicio de sesión exclusivamente con Google y aceptación legal versionada, onboarding, logout y gestión owner-only de sesiones activas con revocación individual o masiva;
- empleadores y empleos, con empresas favoritas owner-only;
- lotes persistentes de uno o muchos PDFs con upload directo privado;
- ownership, idempotencia, límites, expiración y cleanup;
- validación PDF, ClamAV, rechazo de contenido activo, clasificación y OCR acotado;
- extracción determinística de recibos argentinos, campos trazables, importes remunerativos/no remunerativos, liquidación, reintegros y conceptos;
- visor PDF privado por página, evidencia espacial, confirmación de tipo, correcciones humanas y recuperación versionada con comparación/promoción segura;
- historial salarial derivado con resumen, evolución, análisis anual y comparación por empleo y moneda; el contexto inicial prioriza empresas favoritas y luego el período salarial más reciente;
- contexto económico derivado para `AR` + `ARS`, con equivalente USD histórico, poder adquisitivo, inflación del período y fuente/metodología trazables;
- resumen mensual automático entre los dos últimos períodos del contexto elegido y preparación de un aumento sobre el neto habitual, con objetivo de recuperación frente al último IPC disponible y escenarios privados en memoria;
- navegación contextual entre cada empleo, su historial y sus documentos, con el contexto recuperable desde la URL;
- modo privacidad visual global para enmascarar importes y porcentajes en la interfaz autenticada, con advertencia antes de abrir el PDF original sin censurar;
- detección no persistida de empleos a partir de recibos sin asociar, siempre sujeta a confirmación;
- borrado separado de original o documento completo;
- MFA TOTP, recovery codes y step-up de acciones sensibles; MFA obligatorio para administración;
- exportación JSON legible de los datos de la persona, sin IDs internos ni metadata operativa, y eliminación durable de cuenta con constancia consultable;
- páginas públicas e historial de Términos/Privacidad, con publicación futura protegida desde la consola admin, metadata operativa, comandos acotados y auditoría append-only;
- reglas para agentes y mejora supervisada en [AGENTS.md](AGENTS.md).

El MVP prioriza extracción determinística y Tesseract local. Puede habilitar GLM-OCR como fallback externo, con aceptación legal vigente del propietario, límites y validación posterior; el envío incluye el PDF completo y no lo redacta previamente. Salarivo no usa documentos ni correcciones de usuarios para entrenar modelos. Soporta recibos argentinos y produce como máximo una liquidación por PDF; ampliar tipos, países o múltiples liquidaciones exige fixtures y tests nuevos. Ver [OCR externo](docs/architecture/ocr.md).

El historial `salary-analytics-v2` usa únicamente la corrida activa explícita de documentos `COMPLETED`; un resultado pendiente de revisión y un reproceso pendiente, fallido o dudoso no alteran los cálculos. El salario comparable inicial es sólo el básico de una liquidación `NORMAL` recurrente dentro de un contexto laboral y una moneda; ante falta o ambigüedad devuelve N/D y, si existe una recuperación compatible, la UI lo informa sin inventar un monto. Un segundo upload con el mismo SHA-256 del mismo titular se descarta por completo; los posibles duplicados estructurales siguen siendo advertencias para revisión, nunca borrados automáticos.

`economic-analytics-v2` mantiene intacto ese nominal y agrega perspectivas derivadas sólo para el perfil `AR` + `ARS`. Reutiliza series globales revisionadas de Datos Argentina —referencia USD/ARS con fuente primaria BCRA e IPC con fuente INDEC—, muestra estados parciales cuando falta cobertura y no persiste una cache de valuaciones salariales. Ver [Datos económicos](docs/architecture/economic-data.md). Esta capacidad está implementada en el código actual; esta documentación no acredita por sí sola su despliegue productivo.

Google se integra mediante OIDC Authorization Code con PKCE, `state` y `nonce`. La cuenta conserva su UUID y sus sesiones opacas internas: `auth_accounts` relaciona `(provider, sub)` con ese usuario, el email de Google no identifica ni auto-vincula cuentas y no se persisten access, refresh ni ID tokens. El callback es `GET`, sólo admite redirects internos allowlisted y completa el alta en un segundo paso atómico junto con la aceptación legal. No existen rutas de login, registro o recuperación por contraseña. El primer factor TOTP se inicia desde una sesión primaria creada en los últimos 15 minutos, sin otro redirect; el step-up sin MFA usa otra autorización Google con selección explícita de la misma cuenta, ligada a la sesión original, y rota esa sesión al completarse. Ver [ADR 0010](docs/adr/0010-google-oidc-and-external-identities.md).

La gestión de sesiones muestra únicamente categoría de dispositivo, navegador y sistema operativo inferidos en forma gruesa al iniciar sesión, junto con creación, última actividad y vencimiento. No persiste user-agent crudo, versión, IP, ubicación, fingerprint ni nombre del dispositivo.

## Jurisdicciones y desvinculación

El código actual incorpora país principal confirmado, jurisdicción independiente por empleo, snapshots documentales y simulaciones versionadas de despido sin causa. Sólo está implementado `AR_LCT_GENERAL` con liquidación mensual en ARS; otros países y regímenes muestran disponibilidad explícita sin inventar resultados. Compara con/sin preaviso y explica base, conceptos, cobertura, convenio y overrides. No guarda simulaciones ni utiliza IA para calcularlas. Las migraciones 028–030 preservan datos previos sin confirmarlos automáticamente. Esta descripción acredita implementación local, no despliegue productivo. Ver [ADR 0020](docs/adr/0020-labor-jurisdictions-and-termination-estimates.md) y [versiones, fuentes y límites legales](docs/architecture/termination-rules.md).

## Estructura

- `apps/web`: interfaz React/Vinext.
- `apps/api`: API Fastify bajo `/api/v1`.
- `apps/worker-documents`: dispatcher, reconciliadores y pipeline pesado.
- `packages/database`: migración PostgreSQL y transacciones compartidas.
- `packages/economic-data`: contratos, perfiles, resolución y aritmética económica exacta.
- `packages/jurisdictions`: catálogo ISO compartido, formatos y sugerencias de país.
- `docs`: alcance, arquitectura, seguridad, privacidad y ADR.

## Preparación local

Requiere Node.js 24+, npm y Docker Desktop. En Windows usá Node.js 24.16 o posterior: la integración reproduce un cierre nativo con 24.15 y pasa con 24.16, consistente con [Node #63620](https://github.com/nodejs/node/issues/63620). Los servicios sólo publican puertos en `127.0.0.1`.

~~~powershell
Copy-Item .env.example .env
npm install
docker compose --profile processing up -d
docker compose --profile processing ps
~~~

La API y el worker aplican la migración automáticamente. ClamAV puede tardar en quedar listo la primera vez mientras descarga firmas.

Para desarrollo local, la web se ejecuta aparte:

~~~powershell
npm run dev:web
~~~

Abrí `http://localhost:3000`. La web local llama a `http://localhost:3001/api/v1`; para otro entorno definí `NEXT_PUBLIC_API_BASE_URL` y el origen exacto de las URLs firmadas en `NEXT_PUBLIC_STORAGE_ORIGIN` al compilar.

La configuración de Google usa `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` y `GOOGLE_OAUTH_REDIRECT_URI`.

El rol `ADMIN` nunca se acepta desde registro ni desde la web. Antes de promover una cuenta local debe estar activa y tener MFA habilitado. El primer `SUPER_ADMIN` se provisiona fuera de la API mediante PostgreSQL; no expongas ese acceso de base de datos en producción:

~~~powershell
docker compose exec postgres psql -U salarivo -d salarivo -c "UPDATE users SET role = 'ADMIN', admin_role = 'SUPER_ADMIN', updated_at = now() WHERE email = 'tu-email@example.com' AND role = 'USER' AND status = 'ACTIVE' AND EXISTS (SELECT 1 FROM mfa_factors WHERE user_id = users.id AND status = 'ACTIVE');"
~~~

La versión legal 1.1 está publicada en las bases local y productiva. Las cuentas deben aceptar los nuevos Términos y confirmar el Aviso; la versión 1.0 permanece disponible como historial. Las instalaciones nuevas siguen inicializando los textos de las migraciones y requieren publicar la versión vigente mediante el mecanismo administrativo.

Para detener todo sin borrar los volúmenes:

~~~powershell
docker compose --profile processing down
~~~

Las credenciales de `.env.example` son exclusivamente locales. Antes de cualquier VPS hay que definir secretos, TLS, cifrado y backups reales; no reutilices esos valores.

## Despliegue

Producción se construye desde `main` en tres aplicaciones separadas de Coolify: `salarivo-main`, `salarivo-api` y `salarivo-worker-documents`. El repositorio usa un único webhook manual de GitHub para eventos `push`; las tres aplicaciones comparten su secreto en Coolify y tienen Auto Deploy habilitado. CI valida el código, pero no reemplaza esos despliegues. Las URLs y los secretos de webhook se configuran sólo en Coolify y GitHub, nunca en este repositorio.

La API usa en Coolify un healthcheck de tipo `Container command`: `curl --fail --silent --show-error http://127.0.0.1:3001/health`. La API y el worker ejecutan las migraciones y validan la política privada de R2 al iniciar; su CORS y lifecycle deben conservar el contrato de [seguridad de upload](docs/security/file-upload.md).

Un despliegue se considera completo únicamente cuando:

- las tres aplicaciones muestran el mismo commit completo de `main`;
- la base tiene aplicada la migración más reciente de `packages/database/migrations`;
- la API está saludable y una ruta autenticada sin sesión responde `401`, no `404`;
- el worker está ejecutándose sin errores de inicio;
- la vista principal funciona en un smoke test autenticado.

Si una aplicación queda en un commit anterior, hay que redesplegarla y corregir su webhook antes de dar el cambio por terminado. Esta mecánica acredita el estado operativo del despliegue, no el cierre de los riesgos legales, de privacidad, backups, aislamiento y operación que siguen abiertos en producción.

## Verificación

~~~powershell
npm run typecheck
npm run lint
npm test
npm run build --workspace @salarivo/web
docker compose --profile processing --env-file .env.example config --quiet
git diff --check
~~~

La prueba de integración requiere PostgreSQL, Redis y MinIO locales. Compose construye MinIO para Linux AMD64 o ARM64 con los [binarios oficiales de la versión fijada](https://github.com/minio/minio/releases/tag/RELEASE.2025-06-13T11-33-47Z) y verifica su SHA-256 en el [Dockerfile local](scripts/minio/Dockerfile). El primer arranque necesita acceso a GitHub y a la imagen base de Alpine. Esta configuración se usa solo en desarrollo y CI.

~~~powershell
npm run test:integration
~~~

## Documentación

- [Alcance](docs/product-scope.md)
- [Arquitectura](docs/architecture/overview.md)
- [Pipeline de ingestión](docs/architecture/ingestion-pipeline.md)
- [OCR externo opcional: GLM-OCR, límites, cache y diagnóstico](docs/architecture/ocr.md)
- [Modelo de dominio](docs/architecture/domain-model.md)
- [Datos económicos](docs/architecture/economic-data.md)
- [Consola administrativa](docs/architecture/admin-console.md)
- [Frontend mobile y PWA: patrones y pruebas locales](docs/architecture/frontend.md)
- [Threat model](docs/security/threat-model.md)
- [Auditoría de privacidad y seguridad 2026-08-30](docs/security/privacy-security-audit-2026-08-30.md)
- [Seguridad de upload](docs/security/file-upload.md)
- [Clasificación de datos](docs/privacy/data-classification.md)
- [Retención](docs/privacy/data-retention.md)
- [Políticas legales](docs/legal/policies.md)
- [Google OIDC e identidades externas](docs/adr/0010-google-oidc-and-external-identities.md)
- [Consola administrativa granular](docs/adr/0012-granular-admin-console.md)
- [Datos económicos globales y contexto salarial derivado](docs/adr/0016-global-economic-data-and-derived-context.md)
- [ADRs](docs/adr/README.md)
