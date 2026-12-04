# Casas crawler

[🌐 Abrir el sitio web con los resultados](https://casas-crawler.web.app)

Crawler configurable para monitorear publicaciones inmobiliarias y exportarlas a Excel con:

- `inmobiliaria`
- `direccion`
- `metros`
- `metros_totales`: superficie total informada por la inmobiliaria (en JSON: `metrosTotales`). Se conserva separada de la superficie cubierta. El selector configurable es `totalArea` en `detailFields`, o `totalAreaM2` en `jsonFields` para catálogos JSON.
- `ambientes`
- `cochera`: `Sí`, `No`, `Opcional` o `No informado`. Incluye garage/garaje. No se interpreta la falta de informacion como ausencia de cochera. Se prioriza la ficha tecnica; tambien se reconocen afirmaciones explicitas en el titulo o la descripcion del inmueble. Se puede configurar el selector `parking` en `fields` y `detailFields`.
- `precio`
- `moneda`
- `link`
- `fecha_extraccion`

## Uso

1. Instalar dependencias:

```powershell
npm install
```

2. Revisar la configuracion:

```powershell
notepad config.yml
```

3. Editar `config.yml` si queres cambiar fuentes, barrios o precio.

4. Ejecutar:

```powershell
npm run crawl
```

El Excel se genera en `outputs/publicaciones.xlsx`.

## Dashboard web

El filtro **Superficie mínima (m²)** usa el mayor valor entre la superficie cubierta y la total. Si la ficha informa solo una de esas superficies, usa la disponible. En terrenos y lotes también cuenta la superficie del terreno. El valor mínimo es inclusivo. Vacío o en cero muestra todos los avisos.

### Agregar URLs sin recorrer las anteriores

En la web, **Agregar URL** abre un formulario donde podés pegar el enlace de una inmobiliaria o un aviso sin iniciar sesión. Los pedidos se procesan cada hora. **Mis enlaces** muestra el historial reciente y el estado de los envíos guardados en el mismo navegador. Las inmobiliarias o rutas nuevas se marcan para revisión. **Recargar listado** vuelve a leer los avisos publicados.

El flujo manual con **Run workflow** sigue disponible en GitHub para incorporar nuevas fuentes. Acepta una o varias URLs separadas por espacios o comas, de **Inmobiliarias** o **Publicaciones**.

La accion consulta solo esas fuentes, combina sus publicaciones con las que estan publicadas y conserva las anteriores. Una misma URL y operacion se actualiza sin duplicarse. Las nuevas fuentes con resultados se guardan en `config.extra.yml` para las actualizaciones completas futuras. El Excel combinado se descarga desde el artifact **publicaciones-incrementales** de esa ejecucion.

Si una inmobiliaria nueva no muestra fichas en su portada, el crawler busca los listados de venta del mismo sitio. La carga incremental combina los avisos guardados en el repositorio con los publicados y aplica los filtros de operación y barrios al historial.

Si una inmobiliaria nueva necesita selectores especificos o no devuelve fichas, la accion lo informa en el registro. Si no obtiene ninguna publicacion valida, se detiene sin cambiar los resultados actuales.

Un HTTP 403 significa que el sitio rechazo la solicitud. El resumen de la accion identifica esas fuentes y conserva los resultados. Si desde tu computadora el sitio responde, podes usar el comando local indicado abajo; luego guardar `config.extra.yml` y `web/publicaciones.json` en GitHub para publicar esas incorporaciones. El despliegue combina esas adiciones con los datos actuales de la web.

Los filtros de operación, barrios, precio y tipo también se aplican a las fichas individuales agregadas por URL. Los sitios y listados aplican además el filtro de ciudad.

Desde la terminal:

```powershell
npm run crawl:add -- https://www.inmobiliaria.com
```

Para fichas individuales, usa `$env:CRAWLER_URL_KIND = "Publicaciones"` antes del comando. Las URLs tambien se pueden pasar en la variable `CRAWLER_URLS`.

Los filtros de barrios y ambientes permiten marcar varias opciones en un dropdown. El filtro de cochera separa incluida, opcional, sin cochera y sin dato. El catálogo incluye casas, chalets, terrenos y lotes en venta.

Las tarjetas muestran una foto de portada tomada del aviso original cuando está disponible. Una actualización completa incorpora las fotos de los avisos que ya estaban guardados.

Para generar el Excel y el JSON que lee la web:

```powershell
npm run crawl:web
```

Eso actualiza:

- `outputs/publicaciones.xlsx`
- `web/publicaciones.json`

Para publicar manualmente en Firebase Hosting:

```powershell
firebase deploy --only hosting
```

La carpeta publicada por Firebase es `web`.

## Ejecucion online con GitHub Actions

El workflow `.github/workflows/deploy-firebase.yml` permite actualizar la web desde GitHub:

- manualmente desde la pestaña **Actions** con **Run workflow**
- automaticamente todos los dias a las 10:00 UTC
- al subir cambios de `web/` a `master`, publica los datos guardados sin ejecutar nuevamente el crawler.

Cada corrida completa combina las fichas nuevas con el JSON guardado en GitHub y el ya publicado. Las fichas históricas se conservan con su fecha de extracción original si cumplen los filtros de operación y barrios. La web permite refinar los resultados por barrio, tipo y otros atributos.

Para que funcione, el repositorio de GitHub necesita el secret `FIREBASE_SERVICE_ACCOUNT` con el JSON de la cuenta de servicio autorizada a publicar en Firebase Hosting. El workflow usa un archivo temporal de credenciales y lo elimina al terminar. GitHub corre:

```powershell
npm ci
npm run crawl:web
npx firebase-tools@15.33.0 deploy --only hosting --project casas-crawler
```

## Filtro por precio

La configuración actual incluye ventas con precio publicado en dólares de hasta USD 700.000 inclusive. Cuando una ficha ofrece venta y alquiler, se incluye si se identifica la venta por separado.

La columna `ambientes` contiene la cantidad total de ambientes publicada, sin confundirla con dormitorios. Se extrae de los campos de la ficha, del catalogo, de JSON-LD (`numberOfRooms`) o del titulo cuando indica explicitamente ambientes. Si no se informa, queda vacia en Excel y como `null` en JSON. Se puede configurar el selector `rooms` en `fields` y `detailFields` de cada fuente.

El filtro se configura en `config.yml`. Puede ser global:

```yml
filters:
  price:
    min: 50000
    max: 250000
    currency: "USD"
```

Tambien puede definirse dentro de una inmobiliaria para pisar el filtro global de esa fuente:

```yml
sources:
  - name: "Inmobiliaria de ejemplo"
    filters:
      price:
        min: 80000
        max: 180000
        currency: "USD"
```

El filtro se aplica sobre el precio extraído de cada publicación, incluidas las fichas individuales y las guardadas de ejecuciones anteriores. Con `filters.price.requireKnown: true`, solo se incluyen las fichas que informan importe y moneda.

## Filtros de tipo y ubicacion

Tambien se pueden filtrar tipo de propiedad, ciudad y barrios:

```yml
filters:
  propertyTypes:
    - "Casa"
  city: "Mar del Plata"
  neighborhoods: [] # Todos los barrios
```

Con `neighborhoods: []` se incluyen todos los barrios, incluso publicaciones sin barrio informado. Para limitar la búsqueda, agregá cada barrio permitido como un elemento de la lista `filters.neighborhoods`. El filtro compara el nombre completo del barrio e ignora mayúsculas y tildes. Con una lista configurada, las fichas sin barrio identificado quedan fuera.

## Ejecucion manual o diaria

Manual:

```powershell
npm run crawl
```

Una vez por dia, dejando el proceso corriendo:

```powershell
npm run crawl:daily
```

Tambien se puede programar con el Programador de tareas de Windows ejecutando `npm run crawl` una vez por dia. Esa opcion suele ser mas robusta que dejar una terminal abierta.

## Configuracion por inmobiliaria

`adincoCatalog` consulta el catálogo público de Saforcada y verifica cada inmueble con los datos estructurados de su ficha. Respeta precios y direcciones ocultos; toma ambientes, cochera y ciudad de campos propios del inmueble. La cantidad de páginas se controla con `pagination.maxPages`.

Las fuentes con `format: mardelCatalog` consultan el catálogo público de Mar del Inmueble y sus webs de inmobiliarias, con paginación. `catalogUrl` identifica el catálogo; la ficha del reporte enlaza al sitio solicitado. Se extraen ambientes, cochera, superficie, moneda y precio desde campos estructurados; se respeta `no_publicar_precio`. El portal general se identifica como **Mardel Inmueble** en el filtro de fuentes.

Las fuentes nuevas quedan registradas con `website` (la URL original solicitada) y `startUrls` (los listados que consulta el crawler). Se evitan duplicados entre dominios con y sin `www`. `preferConfiguredFields: true` permite priorizar los selectores especificos de una fuente ante encabezados genericos como "Detalle". Las fuentes que requieren un adaptador cliente se identifican en `notes`; estar configurada no garantiza que una inmobiliaria entregue publicaciones en HTML.

Cada fuente del `config.yml` tiene:

- `name`: nombre de la inmobiliaria.
- `enabled`: `true` o `false`; si es `false`, el crawler la ignora.
- `startUrls`: paginas de listado o busqueda.
- `listingSelector`: selector CSS de cada tarjeta de propiedad.
- `linkSelector`: selector CSS del link dentro de la tarjeta.
- `publicationUrlRegex`: filtro opcional para evitar links irrelevantes.
- `fields`: selectores dentro de la tarjeta.
- `detailFields`: selectores dentro de la publicacion individual.
- Los selectores separados por comas se prueban en orden; se usa el primer texto no vacio, sin concatenar duplicados ni propiedades similares. Direccion, titulo y tipo rechazan textos demasiado largos y el elemento `body`.
- Direccion, precio, superficie, barrio, operacion y tipo se extraen de elementos especificos de la propiedad. No se usa `body` ni la descripcion como respaldo para campos estructurados. Los adaptadores reconocen las variantes Tokko, Houzez, Wasi y el catalogo Robles.

## Validacion de campos

`operacion` se normaliza como Venta, Alquiler, Alquiler temporario o Venta / Alquiler. Si hay precios de venta y alquiler, se elige el bloque que corresponde a la operacion del enlace. Si no se puede determinar, el precio queda vacio y se marca para revision.

`barrio` prioriza la ubicacion explicita del inmueble. Los nombres mencionados como lugares cercanos en la descripcion no se usan. `tipo` contiene una categoria y `metros` un numero, con `superficieTipo` para distinguir cubierta, total o terreno. No se reemplaza una direccion desconocida por el titulo.

El JSON incluye `revision` para campos faltantes o inciertos y `evidencia` con el elemento o dato estructurado usado. La web muestra **Datos incompletos** cuando hay campos pendientes. Eso permite revisar incertidumbres; no implica que cada publicacion haya sido comprobada manualmente.

Para descargar nuevamente las publicaciones actuales, auditarlas y actualizar el JSON:

```powershell
npm run audit:fields -- --refresh --update
```

Sin `--update`, solo se genera `outputs/field-audit.json`. Sin `--refresh`, se reutilizan las paginas guardadas en `outputs/pages`. El proceso conserva una copia del JSON anterior en `outputs/publicaciones-before-field-audit.json` antes de actualizarlo. `web/auditoria.json` registra las correcciones, evidencia y fuentes sin ejemplos disponibles; estas ultimas quedan como no verificadas. La auditoria conserva las publicaciones existentes y señala cuales no cumplen los filtros actuales, sin descartarlas.
- `filters.price.min`: precio minimo opcional.
- `filters.price.max`: precio maximo opcional.
- `filters.price.currency`: moneda opcional, por ejemplo `USD` o `$`.
- `pagination.nextSelector`: selector del boton de pagina siguiente.
- `pagination.maxPages`: limite de paginas por listado.

Si un sitio publica datos estructurados JSON-LD, el crawler tambien intenta usarlos como respaldo.

## Plataformas con proteccion anti-bot

Algunas plataformas, como ZonaProp, pueden devolver una pantalla de verificacion de Cloudflare en vez del HTML de publicaciones. En esos casos el crawler HTML simple no puede extraer datos de forma confiable.

ZonaProp queda agregado en `config.yml` como fuente deshabilitada (`enabled: false`) para documentarlo sin romper las corridas actuales. Para activarlo haria falta un adaptador aparte con navegador real y cookies de sesion, o usar una fuente autorizada/exportable de esa plataforma si esta disponible.

## Notas

Para comprobar el acceso, el descubrimiento de fichas y una muestra de extracción por inmobiliaria, incluyendo las fuentes desactivadas:

```powershell
node scripts/audit_sources.mjs --exclude=reports/auditoria-exclusiones-2026-10-23.json --refresh
```

La lista de exclusiones contiene las 51 fuentes indicadas como operativas por el usuario. El informe se guarda en `outputs/source-audit/report.json`, junto con páginas y resultados por fuente. Sin `--refresh`, se reutilizan las páginas guardadas; `--only=Suarez` permite revisar una fuente. Se examinan tres fichas por operación y se amplía la muestra hasta doce cuando no aparece ninguna que cumpla los filtros. Una muestra válida no garantiza que todas las publicaciones o páginas del sitio sean extraíbles. Esta auditoría no reemplaza los resultados publicados.

El informe de la revisión del 23 de octubre está en [reports/auditoria-fuentes-2026-10-23.md](reports/auditoria-fuentes-2026-10-23.md). Los catálogos de Zulma Castillo y Potente se consultan mediante los datos públicos que utiliza cada sitio. Las fuentes pueden ajustar su ritmo con `source.request.delayMs`; ante un HTTP 429 en una ficha se detiene esa fuente y se conservan las publicaciones obtenidas.

Los listados AJAX que necesitan página y desplazamiento pueden configurar `pagination.offsetParam` y `pagination.pageSize` junto con `pageParam` y `firstPage`.

Los sitios inmobiliarios no tienen todos el mismo HTML. Para cada link real conviene ajustar los selectores una vez y luego dejar corriendo el monitoreo. El crawler evita duplicados por link y deja vacio cualquier campo que no pueda extraer con confianza.
