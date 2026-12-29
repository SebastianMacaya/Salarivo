# Finanzas personales

La [guía de uso](../finanzas.md) describe el recorrido diario. El [ADR 0021](../adr/0021-personal-finance.md) documenta las decisiones de diseño y sus límites.

## Flujo y límites de acceso

La ruta `/?section=finance` monta el módulo React bajo la identidad de la sesión. La API Fastify exige la misma autenticación que las demás pantallas del titular. Para leer o escribir el libro, la web adjunta el UUID de la cuenta que abrió el formulario en `X-Finance-Owner`. La API lo contrasta con la sesión antes de usar el UUID autenticado en las consultas. Si cambia la sesión, la operación se rechaza. Un ID recibido en el cuerpo nunca elige al propietario.

- `GET /api/v1/finance` devuelve una vista consistente de los registros vigentes, referencias de recibos propios aptos e índices públicos disponibles.
- `POST /api/v1/finance` recibe la revisión conocida, un identificador único de solicitud y los registros que cambian. Una validación de esquema y relaciones precede a la escritura. Repetir exactamente un comando confirmado devuelve el estado vigente. Una edición concurrente produce conflicto y exige recargar.
- `GET /api/v1/finance/history/:id` permite paginar versiones previas del registro propio.
- `GET /api/v1/finance/quotes/blue` consulta, a pedido, una URL pública fija con caché breve y límites de frecuencia, tamaño y tiempo. El proveedor no recibe datos del libro. La cotización puede ingresarse manualmente.

La migración 034 crea `finance_books`, `finance_changes` y `finance_records`. La sesión y las claves de usuario delimitan los datos. El conjunto se valida dentro de la misma transacción que marca versiones anteriores y agrega las nuevas. Se conserva el historial de correcciones. La eliminación de la cuenta alcanza las tres tablas. Los vínculos con documentos pueden desaparecer sin borrar los movimientos. Ver [retención](../privacy/data-retention.md).

## Cálculos y fuentes

El paquete compartido `@salarivo/finance` opera con centavos enteros y cadenas decimales. El saldo de una cuenta parte del último corte aplicable y considera únicamente movimientos de caja posteriores sin conciliar. Una transferencia propia afecta las dos cuentas. Para analizar el consumo se usan las líneas del resumen. Para calcular compromisos se usa el saldo pendiente del resumen y se agregan por separado las compras aún sin liquidar. El presupuesto sólo reserva la diferencia pendiente de consumir.

La proyección distingue importes desconocidos, referencias, estimaciones y datos confirmados. El período presupuestario puede diferir del mes de vencimiento. Los indicadores de categoría, moneda y tarjeta se calculan sobre la misma cuenta. Las reglas se guardan de forma explícita y las sugerencias se resuelven en ese conjunto de datos.

## Importación y operación

El navegador lee un archivo de hasta 10 MiB por vez. El lector de XLSX limita el tamaño expandido y omite fórmulas. El lector de PDF admite hasta 32 páginas de texto digital, con dos formatos de columnas Visa y una detección genérica que requiere revisión. El formato antiguo reconstruye la fecha a partir del último año y mes impresos y separa las columnas facturadas del precio de referencia. Los controles por plástico se suman por moneda. El formato moderno distingue los pagos y créditos anteriores del bloque de consumos. Los documentos escaneados sin texto requieren otra fuente. El archivo y su texto completo permanecen en el dispositivo.

Sólo se guardan las filas seleccionadas, junto con su procedencia. Los archivos equivalentes y las coincidencias entre fuentes se revisan antes de confirmar. Los límites del lector se centralizan en `finance-import-xlsx.ts`. El JSON inicial se restringe en la interfaz a una cuenta vacía, 248 KiB y 1000 registros, dentro del límite HTTP general. Las operaciones posteriores admiten hasta 300 registros. El exportador JSON puede producir archivos mayores que la carga inicial.

Para verificar la implementación se usan las pruebas de los paquetes, la integración de la API con PostgreSQL aislado y `npm run test:browser:finance --workspace @salarivo/web` contra la web local. El recorrido de navegador usa documentos y cuentas sintéticos. El arranque de API y worker informa la versión del esquema para comprobar el despliegue sin consultar datos personales.
