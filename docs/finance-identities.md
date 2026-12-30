# Entidades financieras y redes de pago

El [catálogo local](../packages/finance/src/institutions.ts) contiene 36 entidades, 10 opciones genéricas y un listado independiente de redes. El país identifica el mercado de uso. El estado activo controla la selección en la aplicación. El catálogo sugiere nombres y productos, sin abrir cuentas, conectar con proveedores ni deducir saldos. Los identificadores se mantienen estables aunque cambie el nombre comercial.

La búsqueda admite siglas, marcas anteriores, tildes y variaciones en espacios y puntuación. Para los títulos de los resúmenes se comparan palabras completas. Cuando hay dos entidades distintas se omite la sugerencia. Una corrección manual o una selección explícita tiene prioridad.

## Identidad de las operaciones

El [componente de recorrido](../apps/web/app/finance-route.tsx) presenta ambos extremos con el mismo catálogo y las preferencias del titular. Las tarjetas conservan la marca de la red. El [reconocimiento local](../apps/web/app/finance-route-data.ts) separa los prefijos de procesadores y reconoce alias públicos sin transmitir descripciones. Cuando el catálogo no tiene un recurso de marca reutilizable se muestran iniciales o símbolos locales. Un alias solo afecta la presentación. Nunca asigna automáticamente categorías ni vincula operaciones.

## Referencias de la oferta en Argentina

Revisión de diciembre de 2026. Las opciones representan usos frecuentes y permanecen editables. Las condiciones de contratación dependen de cada entidad.

- Para los 18 bancos se consultó la [nómina del BCRA con datos de octubre de 2026](https://www.bcra.gob.ar/sistema-financiero-nomina-de-entidades/?bco=AAA00&tipo=1). Se usan nombres comerciales, por ejemplo BPN para Banco Provincia del Neuquén y Bancor para Banco de la Provincia de Córdoba. Para las cuentas digitales se consultaron los productos de [Brubank](https://help.brubank.com/es/articles/3360111-que-productos-y-servicios-tiene-brubank) y [Banco del Sol](https://www.bancodelsol.com/productos).
- El grupo de billeteras incluye aplicaciones con servicios bancarios. Se contrastaron los nombres con el [registro de billeteras interoperables del BCRA](https://www.bcra.gob.ar/billeteras-digitales-interoperables/) y las páginas de [Ualá](https://www.uala.com.ar/inversiones/cuenta-remunerada), [Naranja X](https://www.naranjax.com/cuenta-remunerada), [Reba](https://www.reba.com.ar/cuenta/) y [Cuenta DNI](https://www.bancoprovincia.com.ar/cuentadni/). [MODO](https://www.modo.com.ar/ayuda/preguntas-frecuentes/Agregar-una-cuenta-bancaria-a-MODO) permite vincular cuentas bancarias. Registrar además el mismo saldo en una billetera podría duplicar el total.
- Para las demás billeteras se consultaron las páginas de [Mercado Pago](https://www.mercadopago.com.ar/cuenta), [Personal Pay](https://www.personalpay.com.ar/), [Prex](https://www.prexcard.com.ar/), [AstroPay](https://www.astropay.com/es/cuenta-multidivisa), [Belo](https://www.belo.app/ar) y [Lemon](https://www.lemon.me/).
- [IOL](https://www.invertironline.com/quienes-somos-iol), [Balanz](https://balanz.com/abrir-cuenta/) y [Bull Market Brokers](https://help.bullmarketbrokers.com/empezar/primer-deposito/) se agrupan en inversiones. [Cocos](https://cocos.capital/niveles) aparece una sola vez y también sugiere billetera por sus [servicios de pago](https://cocos.capital/pagos/pix).
- Las opciones de criptoactivos contemplan [Binance](https://www.binance.com/es-AR/support/faq/detail/e0a8f58b65364bf092a2afdc05435a55), [Ripio](https://help-ar.ripio.com/) y [Nexo](https://nexo.com/blog/nexo-major-expansion-latin-america). La búsqueda por Buenbit lleva a Nexo por la [transición anunciada por Buenbit](https://otc.buenbit.com/). El alias permite encontrar la opción sin modificar el historial ni dar por hecha una migración personal.

## Origen y uso de los logos

Los [archivos gráficos](../apps/web/public/finance/) se distribuyen desde el propio sitio. Las direcciones de este documento son referencias de mantenimiento. La interfaz usa rutas locales fijas y muestra iniciales o el nombre de la red cuando falta el recurso. Las marcas pertenecen a sus titulares y se usan para distinguir los registros privados de la persona. Su presencia no implica patrocinio, afiliación ni aceptación de pagos.

| Archivo | Procedencia y condiciones |
| --- | --- |
| `mercado-pago.svg` | [Descarga oficial de Mercado Pago](https://www.mercadopago.com.ar/mp/logo-oficial). Del paquete de 2025 se conserva íntegro el SVG vertical a color para uso digital en RGB, según la guía incluida. |
| `belo.svg` | [Kit de marca de Belo](https://esbiensimple.com/mediakit). Se usa el [icono de aplicación a color](https://assets.belo.app/media/iso-favicom-belo/color/svg/app-icon.svg) sin cambios, con el violeta y el turquesa originales. |
| `santander.svg` | [Santander, Interbrand, 2018](https://commons.wikimedia.org/wiki/File:Banco_Santander_Logotipo.svg). Se reutiliza el trazado de la llama, sin el nombre y con su color y proporciones originales. |
| `galicia.webp` | [Banco Galicia, 2025](https://commons.wikimedia.org/wiki/File:Banco_galicia_logo.webp). |
| `uala.png` | [Ualá, 2023](https://commons.wikimedia.org/wiki/File:Ual%C3%A1_%282023%29.png), contrastado con el [anuncio de cambio de imagen](https://www.uala.com.ar/prensa/uala-renueva-su-imagen-de-marca). |
| `bbva.svg` | [BBVA, 2019](https://commons.wikimedia.org/wiki/File:BBVA_2019.svg). |
| `icbc.png` | [ICBC Argentina](https://commons.wikimedia.org/wiki/File:ICBC_Argentina.png). |
| `naranja-x.png` | [Naranja Compañía Financiera, 2024](https://commons.wikimedia.org/wiki/File:Naranja_X.png). |
| `binance.svg` | [Binance, 2021](https://commons.wikimedia.org/wiki/File:Binance_Logo.svg). |
| `visa.svg` | [Visa Inc., Nikon1803, Gameposo y Tokyoship, 2021](https://commons.wikimedia.org/wiki/File:Visa_2021.svg). |
| `mastercard.svg` | [Mastercard Incorporated, símbolo de 2019](https://commons.wikimedia.org/wiki/File:Mastercard_2019_logo.svg). |
| `amex.svg` | [American Express, Pentagram Studio, 2018](https://commons.wikimedia.org/wiki/File:American_Express_logo_%282018%29.svg). |
| `maestro.svg` | [Mastercard y Pentagram Design](https://commons.wikimedia.org/wiki/File:Maestro_2016.svg). |

Las fichas de Wikimedia Commons citadas para estos archivos los identifican como gráficos de dominio público por simplicidad de formas o texto y advierten que pueden intervenir otros derechos de marca. Se retiraron metadatos de edición y declaraciones externas de los SVG de Commons cuando correspondía. Se añadió la caja de visualización a los que solo declaraban ancho y alto.

Los colores de las tarjetas son una adaptación para la interfaz. Se tomaron como referencia los archivos, las páginas de cada entidad y [Fintech Icons Argentina](https://icons.com.ar/) para contrastar paletas. Los tonos secundarios permiten distinguir fondos y conservar legibilidad. Los recursos gráficos de esa colección no se distribuyen en la aplicación.

Para incorporar otro logo se debe comprobar la marca vigente y la posibilidad de reutilizarlo, registrar su procedencia, mantener sus proporciones y descartar scripts y referencias externas. Las [pruebas del catálogo](../apps/web/test/finance-institutions.test.ts) verifican rutas, archivos, contraste, alias y coincidencias ambiguas con datos sintéticos.
