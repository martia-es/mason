# Mason — Consola de pruebas (proxy)

Permite a un consumidor probar una operación de una API del catálogo **a través de Mason**: resuelve CORS,
inyecta credenciales desde referencias a secretos y deja auditoría.

> **Apagado por defecto.** Sin autenticación, cualquiera podría registrar un entorno que apunte a su servidor y
> hacer que Mason le envíe credenciales. No se debe activar fuera de local/desarrollo hasta que exista auth
> (ver `docs/pending.md`).

## Uso

1. Registrar un entorno: `PUT /apis/{slug}/environments/{nombre}`
   `{"base_url": "https://api.interna", "credentials": {"<esquema del contrato>": "env://MASON_SECRET_X"}}`
2. Probar: `POST /apis/{slug}/versions/{version}/try`
   `{"environment": "dev", "method": "GET", "path": "/orders/{id}", "path_params": {"id": "42"}, "query": {}, "headers": {}, "body": null}`
   - `path` es la **plantilla del contrato**, no la URL concreta.
   - Respuesta: `status`, `headers`, `body` (texto), `truncated`, `duration_ms` y el eco de la petición con secretos como `***`.
3. Streaming: `POST /apis/{slug}/versions/{version}/try/stream` (mismo cuerpo que `/try`). Ver más abajo.
4. Auditoría: `GET /audit-events?api=&limit=`.

### Cuerpos de la petición (`/try` y `/try/stream`)

Solo uno de estos campos por petición:

| Campo | Se envía como | Notas |
|---|---|---|
| `body` | JSON (si es objeto/lista/número) o texto plano (si es string) | `Content-Type` por defecto; el tuyo se respeta. |
| `form` | `application/x-www-form-urlencoded` | `{"q": "a b", "tag": ["x", "y"]}` |
| `multipart` | `multipart/form-data` | Lista de partes: `{"name", "value"}` (texto) o `{"name", "content_base64", "filename", "content_type"}` (fichero). El `Content-Type` del llamante se descarta (el *boundary* lo genera Mason). |

Los ficheros viajan en base64 dentro del JSON, así que **su tamaño total está limitado por `MASON_PROXY_MAX_REQUEST_BYTES`** (256 KB por defecto; súbelo si necesitas ficheros mayores).

### Streaming (`/try/stream`)

Para respuestas que llegan poco a poco (SSE, *chunked*, tokens de un LLM). Los errores previos al primer byte (404, 422, 403, 429…) son errores HTTP normales. Después, la respuesta es un `text/event-stream` con eventos de Mason:

```
event: start   data: {"status": 200, "headers": {...}, "request": {"method", "url", "headers"}}
event: chunk   data: {"text": "..."}            (tantos como lleguen)
event: end     data: {"truncated": false, "reason": null, "duration_ms": 123, "bytes": 456}
event: error   data: {"message": "upstream timed out"}   (en lugar de `end`, si el upstream falla)
```

`reason` de un `end` truncado: `max_bytes` o `max_seconds`. Los datos son JSON de una sola línea: cualquier salto de línea del contenido viaja escapado. El cuerpo se entrega como texto UTF-8 (un binario se vería con caracteres de sustitución).

## Configuración (variables de entorno, validadas al arrancar)

| Variable | Por defecto | Qué hace |
|---|---|---|
| `MASON_PROXY_ENABLED` | `false` | Activa el proxy. |
| `MASON_PROXY_ALLOWED_NETWORKS` | vacío | CIDRs permitidos además de las IP públicas, p. ej. `10.0.0.0/8,127.0.0.1`. Necesario para APIs internas. |
| `MASON_PROXY_RATE_PER_CLIENT` | `30` | Peticiones/minuto por IP de cliente. |
| `MASON_PROXY_RATE_PER_API` | `60` | Peticiones/minuto por API. |
| `MASON_PROXY_TIMEOUT_S` | `10` | Plazo total por petición. |
| `MASON_PROXY_MAX_RESPONSE_BYTES` | `1048576` | La respuesta se trunca (`truncated: true`). |
| `MASON_PROXY_MAX_REQUEST_BYTES` | `262144` | Tamaño máximo del cuerpo reenviado (incluye ficheros multipart ya decodificados). |
| `MASON_PROXY_STREAM_MAX_SECONDS` | `60` | Duración total máxima de una respuesta en streaming. |
| `MASON_PROXY_STREAM_MAX_BYTES` | `10485760` | Bytes máximos de una respuesta en streaming. |
| `MASON_REDIS_URL` | vacío | `redis://host:6379/0`. Si se define, el rate limit es **compartido entre réplicas** (ver abajo). Vacío = contador en memoria de un proceso. |
| `MASON_SECRET_<NOMBRE>` | — | Valor de un secreto, referenciado como `env://MASON_SECRET_<NOMBRE>`. |

## Garantías (cada una tiene tests; se comprobó rompiéndolas a propósito)

- **Solo operaciones del contrato**, solo hacia la `base_url` del entorno. Parámetros de ruta codificados (`../` no escapa).
- **SSRF:** por defecto solo IP públicas. Loopback/privadas solo si están en `ALLOWED_NETWORKS`. Link-local y metadatos
  de cloud (`169.254.0.0/16`, `fd00:ec2::/32`, `100.100.100.200`…) **siempre** bloqueados. Se resuelve el DNS una vez, **todas**
  las direcciones deben ser válidas y se conecta a esa IP (anti DNS-rebinding). HTTPS verifica el certificado contra el nombre real.
  **No se siguen redirecciones.**
- **Secretos:** Mason guarda solo referencias. Solo se pueden referenciar variables `MASON_SECRET_*` (nunca `DATABASE_URL`
  u otras). Se enmascaran en el eco, cabeceras y cuerpo de la respuesta (también en base64 y URL-encoded). El llamante no puede
  pisar la credencial inyectada, ni con otra capitalización de la cabecera.
- **Auditoría:** método, plantilla de ruta, entorno, estado, duración y resultado. **Nunca** cuerpos, cabeceras, valores de
  query/ruta ni secretos.
- **Límites:** por cliente y por API (429 + `Retry-After`), tiempo total, tamaño de petición y respuesta.
- **Rate limit compartido:** con `MASON_REDIS_URL` el contador vive en Redis (ventana deslizante, script atómico, reloj del servidor Redis), por lo que varias réplicas de Mason aplican **un único** límite. **Si Redis no responde, el proxy deniega (503) y no llama al destino**: es un control de seguridad, así que falla cerrado.
- **Streaming y secretos:** un secreto puede llegar partido entre dos fragmentos de red, o quedar cortado por un tope. Se retiene el texto que podría ser el inicio de un secreto hasta poder decidir, y si el stream termina con medio secreto (≥ 4 caracteres) se enmascara en lugar de devolverlo. Vale también para `/try` cuando la respuesta se trunca. Dos secretos que se solapan en el texto se enmascaran como un único bloque.
- **Streaming y recursos:** tope de bytes y de tiempo total por respuesta; los caracteres multibyte nunca se parten; **si el consumidor se desconecta, Mason cierra la conexión con el upstream al instante** y audita `aborted` (una sola vez). Esto se verificó con un servidor real: la limpieza automática de Starlette dependía del recolector de basura y dejaba la conexión abierta, por eso `/try/stream` usa su propia respuesta ASGI (`adapters/inbound/http/sse.py`).
- **Multipart:** nombres, nombres de fichero y tipos de contenido con saltos de línea o caracteres de control se rechazan (no se puede inyectar una cabecera dentro de una parte); las comillas se codifican como `%22`; el *boundary* se regenera si apareciera en los datos.


## Binarios, SSE nativo y secretos en Vault

- **Binarios (`/try`)**: si el `Content-Type` de la respuesta no es textual (`text/*`, JSON, XML, JS, YAML, CSV,
  `+json`/`+xml`, event-stream), el cuerpo va en `body` como base64 y `body_encoding` es `"base64"`.
  El enmascarado de secretos se hace sobre los bytes **antes** de codificar. `/try/stream` sigue siendo solo texto.
- **SSE nativo (`/try/stream?format=raw`)**: reenvía el cuerpo del upstream sin envolverlo en eventos de Mason (ya
  enmascarado). Se sirve siempre como `text/event-stream` (si el upstream lo es) o `text/plain`, nunca como HTML,
  con `X-Content-Type-Options: nosniff` y CSP `default-src 'none'; sandbox`: el contenido es del upstream y sale
  desde el origen de Mason. Si el stream se corta por límite, se añade un comentario SSE (`: mason stopped the stream
  (max_bytes)`); si falla a mitad, un evento `mason-error`. El estado HTTP es el del upstream.
- **Vault**: `MASON_VAULT_ADDR`, `MASON_VAULT_TOKEN` (o `MASON_VAULT_TOKEN_FILE`) y `MASON_VAULT_PREFIX`
  (p. ej. `secret/mason`). Las referencias son `vault://secret/mason/pagos#api_key`. Solo se pueden referenciar
  rutas bajo el prefijo (el token de Mason puede leer más de lo que Mason necesita). Las respuestas se cachean 60 s.
