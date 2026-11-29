# Autenticación, equipos y autorización

Estado: implementado en `services/catalog` (28 nov 2026).

## Modos

| `MASON_AUTH_MODE` | Comportamiento |
|---|---|
| `off` (por defecto) | Sin auth. Todos son un admin local (`dev`). Solo para desarrollo. |
| `oidc` | Todas las rutas (salvo `/health`) exigen `Authorization: Bearer <JWT>` válido. |

Con `oidc` hacen falta `MASON_OIDC_ISSUER`, `MASON_OIDC_AUDIENCE` y `MASON_OIDC_JWKS_URL`.
Opcionales: `MASON_OIDC_ADMIN_ROLE` (rol que convierte a alguien en admin de plataforma) y
`MASON_OIDC_ROLES_CLAIM` (por defecto `realm_access.roles`, el de Keycloak; admite ruta con puntos).

El JWT se valida contra las claves publicadas del IdP (JWKS, con caché): firma, `iss`, `aud`, `exp`
y `sub` obligatorios. Solo algoritmos asimétricos (RS*/ES*/PS256): `HS*` y `none` se rechazan.
El JWKS debe ser `https` (http solo en `localhost` o con `MASON_INSECURE_DEV=true`).

**El proxy exige auth:** con `MASON_PROXY_ENABLED=true` y `MASON_AUTH_MODE=off` el servicio no arranca,
salvo `MASON_INSECURE_DEV=true` (solo desarrollo local).

## Modelo

- **Usuario** (`app_user`): se registra al autenticarse por primera vez (subject, email, nombre).
  Hay que haber entrado una vez para poder ser añadido a un equipo.
- **Equipo** (`team`) y **membresía** (`team_member`, rol `owner` o `member`). Quien crea un equipo es su
  primer owner. Un equipo siempre conserva al menos un owner.
- **Admin de plataforma**: rol del IdP (`MASON_OIDC_ADMIN_ROLE`); actúa sobre cualquier equipo.
- `api.owner_team_id` es el *slug* de un equipo real: se valida al registrar o importar.

## Quién puede hacer qué (con `oidc`)

| Acción | Requiere |
|---|---|
| Leer catálogo, docs, búsqueda, equipos | Estar autenticado |
| Crear equipo | Estar autenticado |
| Añadir/cambiar/quitar miembros | Owner del equipo (cualquiera puede salir él mismo) |
| Registrar o importar una API **nueva** | Miembro del equipo propietario indicado |
| Importar versión, cambiar ciclo de vida, editar entornos de una API **existente** | Miembro de su equipo propietario (el `owner_team_id` del body se ignora) |
| Cualquiera de lo anterior | Admin de plataforma |

## Auditoría y límites del proxy

`actor` en la auditoría es el `sub` del usuario (ya no la IP). El límite por cliente del proxy agrupa por
usuario, así que varios usuarios tras el mismo proxy inverso no se penalizan entre sí.

## Login en la UI

Con `VITE_AUTH=oidc` la UI exige sesión; sin ella (por defecto) sigue el modo local con identidad mock.
Flujo: Authorization Code + PKCE (S256) como cliente público (`mason-portal`), con `oidc-client-ts`.

- Variables: `VITE_OIDC_AUTHORITY` (obligatoria, el *issuer*), `VITE_OIDC_CLIENT_ID` (`mason-portal`),
  `VITE_OIDC_ADMIN_ROLE` (`mason-admin`), `VITE_OIDC_ROLES_CLAIM` (`realm_access.roles`).
- **El token vive solo en memoria** (nunca en `localStorage`). Al recargar se pierde y la UI vuelve a pasar por el IdP,
  que reabre la sesión sin pedir credenciales mientras su cookie siga viva. Solo el `state` y el *code verifier* de un
  login en curso pasan por `sessionStorage`.
- Se renueva solo con el *refresh token* (sin iframes). Un 401 intenta un refresh y reintenta una vez; si falla, va a login.
  Un 403 muestra el motivo del servicio («no tienes permiso…»).
- La identidad (nombre, email, admin) se lee del token **solo para mostrarla**; la autorización la decide siempre el servicio.
- `make dev` (por defecto `AUTH=oidc`; `make dev AUTH=off` lo desactiva) levanta Keycloak (puerto `KC_PORT`, 8180 por defecto para no chocar con el 8080 de otras herramientas), el backend en modo `oidc` y la UI con login. El client del realm necesita
  `pkce.code.challenge.method=S256` y `post.logout.redirect.uris`: si ya tenías el realm importado, recréalo
  (`make db-reset` o `docker compose down -v`), porque Keycloak solo importa el JSON la primera vez.

El login lo pinta Keycloak, con el tema `mason` (`infra/keycloak/themes/mason/login`): mismos tokens que la UI
(tipografía Host Grotesk, tinta sobre blanco, esquinas de 3 px, naranja solo como detalle). El realm lo activa con
`loginTheme`. En `start-dev` los cambios de CSS se ven al recargar, sin reiniciar.

## Despliegue

- `MASON_MAX_BODY_BYTES` (5 MiB): tope de cualquier cuerpo, aplicado mientras se recibe (413).
  `/try` tiene el suyo: `2 × MASON_PROXY_MAX_REQUEST_BYTES + 64 KiB` (base64 dentro de JSON).
- `MASON_TRUSTED_PROXY_HOPS` (0): nº de proxies inversos propios delante. Con 0 se ignora
  `X-Forwarded-For`; con N se toma la entrada N-ésima desde la derecha (lo de la izquierda lo controla el cliente).
- `MASON_AUTO_MIGRATE=true`: aplica migraciones al arrancar, con *advisory lock* (seguro con varias réplicas).
- `infra/docker-compose.yml` levanta Postgres, Redis, Keycloak (realm `mason`: alice/alice, bob/bob,
  root/root admin) y el catálogo ya configurado. Puertos: `POSTGRES_PORT`, `REDIS_PORT`,
  `KEYCLOAK_PORT`, `CATALOG_PORT`. Solo desarrollo.
