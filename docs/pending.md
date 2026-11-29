# Mason — Puntos pendientes

Última actualización: 28 nov 2026. Estado del servicio `services/catalog`.

## Pendiente de auth

| Punto | Detalle |
|---|---|
| Lectura de entornos | `GET /apis/{slug}/environments` devuelve las *referencias* a secretos (no los secretos) a cualquier autenticado. |
| Sincronización con el directorio | Los equipos se gestionan en Mason; no se sincronizan con grupos del IdP. |

## Pendiente: consola de la UI

| Punto | Detalle |
|---|---|
| Cuerpos no JSON | La consola solo envía cuerpos JSON; formulario, multipart y raw siguen siendo de muestra (los campos no se leen). El proxy ya los admite. |
| Parámetros | La consola deriva los parámetros de la ruta (`{id}`) y de un ejemplo; no lee `parameters` del contrato. |
| Variables en cabeceras, parámetros y cuerpo | Hoy `{{KEY}}` solo se resuelve en la URL base. Falta decidir si se amplía. |
| Editar políticas de lint | Son código (`lint-policies.yaml`) y la UI las muestra en solo lectura con `GET /lint-policies`. Editarlas desde la UI exigiría guardarlas en BD y perder el versionado en git: decisión de producto pendiente. |

## Limitaciones conocidas

| Punto | Detalle |
|---|---|
| Secretos | `env://` y `vault://` (KV v2). Faltan gestores cloud (AWS/GCP/Azure) detrás del mismo puerto `SecretResolver`. |
| Auditoría | Se registra tras la llamada: si el registro falla, la petición ya se envió. Sin retención ni rotación. |
| Proxy: ficheros grandes | Los ficheros multipart viajan en base64 dentro del JSON y quedan limitados por `MASON_PROXY_MAX_REQUEST_BYTES` (256 KB por defecto). Para ficheros grandes haría falta aceptar `multipart/form-data` directamente en Mason y reenviarlo sin pasar por base64. |
| Entornos | Sin gestión de variantes por entorno (p. ej. credenciales distintas por operación). Solo se ejecutan los esquemas de seguridad declarados en el contrato. |
| Búsqueda de operaciones | Solo indexa la última versión **publicada** de cada API (no `deprecated`: una API cuya última publicada pasa a deprecada deja de aparecer). Sin auth, no distingue visibilidad. |
| Visibilidad | Sin auth, búsqueda y docs muestran también las APIs/versiones en `draft`. Con auth, filtrar por estado y equipo. |
| Docs generadas | Los textos se muestran sin Markdown (solo escapados). Los esquemas se enseñan como ejemplo JSON, sin tabla de campos. No hay «probar» (depende de la consola con proxy). |
| Docs: `$ref` | Solo se resuelven referencias locales (`#/...`), con límite de profundidad y de tamaño; las externas quedan sin resolver. |
| `GET /apis` | Cambió la forma de la respuesta: ahora es `{items, total, limit, offset}` en vez de una lista. Sin consumidores todavía. |
| Pruebas en Postgres/Redis | Requieren `TEST_DATABASE_URL` y `TEST_REDIS_URL`; sin ellas se saltan 78 tests (el CI no permite saltos). |

## Resueltos

- **Consola real y políticas en la UI** (29 nov 2026): en modo API la consola envía por `/try` y `/try/stream` (errores del proxy traducidos: 403 `readonly`, 409 variable o credencial sin valor, 429, 502/504…; el servicio audita, la UI solo refresca). `GET /lint-policies` (solo lectura) alimenta la página de políticas. `make dev` arranca el backend con `MASON_PROXY_ENABLED`, `MASON_INSECURE_DEV` y `MASON_PROXY_ALLOWED_NETWORKS=127.0.0.0/8` (solo desarrollo local).

- **Variables y secretos por entorno** (29 nov 2026): `GET/PUT/DELETE /variables` (globales, solo admins escriben) y `/apis/{slug}/variables` (equipo propietario). Cada clave existe en todos los entornos (los valores vacíos no se guardan; un entorno nuevo aparece vacío) y la de la API gana sobre la global. Un secreto guarda solo la referencia (`env://`, `vault://`), validada al guardar. `{{KEY}}` se resuelve en la URL base en cada petición del proxy: sin valor → 409 sin salir a la red, URL resultante inválida → 422, y los secretos resueltos se enmascaran en respuesta, cabeceras, URL y auditoría. `GET /apis/{slug}/environments/{name}/resolved` da la vista previa con los secretos enmascarados. Migración 0012 (`env_variable`, `env_variable_value`); borrar un entorno global borra sus valores. La UI en modo API ya usa estos endpoints y `/environments` (el seed los siembra por la API real).

- **Entornos globales** (29 nov 2026): `GET/PUT/DELETE /environments` (descripción y regla de consola `open`/`confirm`/`readonly`); escribir y borrar es solo de admins, leer de cualquier autenticado. Un entorno de API cuyo nombre no exista como global se **adopta** automáticamente (regla `open`), y la migración 0010 agrupa por nombre los existentes. La BD lo impone con FK `ON DELETE RESTRICT`, y la API devuelve 409 si se borra uno con APIs vinculadas. El proxy aplica `readonly` en servidor: solo GET/HEAD, el resto da 403 y se audita como `blocked` sin tocar el upstream (`confirm` es solo de UI). Se mantiene la tabla `environment` por API (no se renombra a `api_environment`).

- **Importar desde URL** (29 nov 2026): `contract_url` en `POST /apis/import` y vista previa en `POST /contracts/fetch`. Acepta el enlace directo a la spec (JSON/YAML) o a una página de docs (Swagger UI, Redoc, `/docs`), de la que extrae la spec; si no hay pista, prueba rutas habituales (máx. 12 peticiones). Usa el forwarder con protección SSRF (redirecciones revalidadas, solo http/https, 5 MB, 10 s) y comparte `MASON_PROXY_ALLOWED_NETWORKS`, así que para APIs internas hay que añadir su red. Se autoriza antes de descargar. UI: pestaña “From URL” en Import. Pendiente: `/contracts/fetch` no tiene rate limit propio y no soporta specs que exijan autenticación.

- **Deprecación con sunset** (28 nov 2026): al deprecar una versión se indica `sunset` (futuro) y `successor` (publicada); no se retira antes del sunset salvo admin con `force`. Docs con cabeceras `Deprecation`/`Sunset`/`Link`, y `GET /me/migrations` lista qué dependencias de tus APIs se están retirando. No hay canal de notificación activo (email/webhook).

- **Vault, binarios y SSE nativo** (28 nov 2026): `vault://<mount>/<ruta>#<campo>` (KV v2, solo bajo `MASON_VAULT_PREFIX`, caché corta, https salvo loopback, el token no sale en errores; probado contra Vault real). `/try` devuelve `body_encoding: base64` para binarios, enmascarando los bytes antes de codificar. `/try/stream?format=raw` reenvía el cuerpo del upstream tal cual, como `text/plain` o `text/event-stream` con `nosniff` y CSP `sandbox`. WebSocket sigue sin soporte.

- **Búsqueda con ranking y linter con `$ref`** (28 nov 2026): resultados por relevancia (slug exacto > prefijo > contiene > nombre > etiquetas > descripción; en operaciones, ruta/operationId exactos primero), idéntico en memoria y Postgres, con índices trigram (migración 0008). El linter resuelve `$ref` locales. Se mantiene la semántica de subcadena (no `tsvector`) para no perder búsquedas parciales como `/orders/{id}`.
- **Políticas de lint como código** (28 nov 2026): reglas versionadas por equipo, con severidad configurable, activación/desactivación y umbral opcional para bloquear importaciones. Ver `docs/lint-policies.md`.

- **Metadatos, repo y dependencias** (28 nov 2026): `PATCH /apis/{slug}` (nombre, descripción, etiquetas, `repo_url` validado y visible en docs), `api_dependency` con `PUT/DELETE /apis/{slug}/dependencies/{target}`, `GET .../dependencies` y `.../dependents` (sin filtrar borradores ajenos).

- **Control de breaking changes y semver** (28 nov 2026): `info.version` debe ser semver; al importar se compara con la versión publicada/deprecada inmediatamente anterior y, si rompe sin subir major (en 0.x, sin subir minor), se rechaza con 409 y el detalle de cambios. `GET /apis/{slug}/diff?from=&to=`. Ver `docs/compatibility.md`.
- **Visibilidad de borradores** (28 nov 2026): APIs y versiones en `draft` solo las ven su equipo y los admins (el resto recibe 404); también en búsqueda, docs, proxy y auditoría (la auditoría se consulta por API, o entera solo siendo admin).

- **Auth OIDC, equipos y autorización** (28 nov 2026): JWT validado por JWKS, `team`/`app_user`/`team_member`, autorización por equipo propietario (incluye importar sobre una API existente), admin de plataforma, auditoría y rate limit por usuario, el proxy no arranca sin auth. Verificado contra Keycloak real. Ver `docs/auth.md`.
- **Hardening del proxy** (28 nov 2026): límite de cuerpo mientras se recibe (413, también en chunked) y `X-Forwarded-For` solo con `MASON_TRUSTED_PROXY_HOPS`.
- **Inmutabilidad en BD** (28 nov 2026): trigger que impide cambiar contrato, hash, versión o fecha aunque se use SQL directo (migración 0006).
- **Migraciones al arrancar, Docker, CI** (28 nov 2026): `MASON_AUTO_MIGRATE` con advisory lock (probado con 4 procesos), Dockerfile con lock, no-root y migraciones, imagen y compose probados con Keycloak, workflow de CI sin tests saltados.

- **Rate limit compartido con Redis** (27 nov 2026): `MASON_REDIS_URL`. Ventana deslizante atómica (script Lua, reloj del servidor), una única cuota para todas las réplicas. Falla cerrado si Redis cae. Tests contra Redis real: réplicas, concurrencia (40 hilos, 10 permitidos), expiración, caída.
- **Streaming en el proxy** (27 nov 2026): `POST .../try/stream` (SSE con eventos de Mason). Secretos partidos entre fragmentos, UTF-8 partido, topes de bytes/tiempo, errores a mitad, auditoría exacta y liberación inmediata del upstream si el consumidor se desconecta (probado con servidor real).
- **Multipart y formularios** (27 nov 2026): `multipart` (texto y ficheros en base64) y `form` (urlencoded) en `/try` y `/try/stream`. Sin inyección de cabeceras, boundary seguro, límite de tamaño antes de decodificar.
- **Hueco de enmascarado al truncar** (27 nov 2026): si el tope de tamaño cortaba una respuesta en mitad de un secreto, el trozo quedaba sin enmascarar (también en `/try`). Corregido.
- **Consola de pruebas con proxy** (27 nov 2026): entornos por API (`environment`), inyección de credenciales por referencia, SSRF, rate limit, auditoría y límites. Ver `docs/proxy.md`. Apagado por defecto. 97 tests propios; 11 defensas verificadas por mutación.
- **Búsqueda por endpoints** (27 nov 2026): `GET /operations?q=&method=&tag=&api=&limit=&offset=`. Índice `api_operation` escrito en la misma transacción que la versión; la migración `0003` rellena las versiones existentes (con test). Mismos resultados en memoria y Postgres.
- **Búsqueda del catálogo** (27 nov 2026): `GET /apis?q=&tag=&lifecycle=&owner_team_id=&limit=&offset=` con total y paginación. Escapa `%` y `_`; mismo comportamiento en memoria y en Postgres (tests de contrato compartidos).
- **Documentación generada** (27 nov 2026): `GET /apis/{slug}/docs` (última versión publicada) y `/apis/{slug}/versions/{v}/docs`, en JSON y en `.html`. Incluye guía de autenticación, parámetros, ejemplos (del contrato o generados, marcados) y `curl` con marcadores (`$API_KEY`), nunca secretos. El HTML escapa todo lo que viene del contrato y lleva CSP.
- **Transacción única en el import** (27 nov 2026): `UnitOfWork` (puerto + adaptadores SQL y en memoria). Si falla cualquier paso no queda una API huérfana. Las carreras entre imports simultáneos devuelven 409 en vez de 500. Cubierto con tests, incluida una carrera real con dos hilos.
