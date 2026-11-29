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
- `GET /users?q=&limit=` lista a quienes ya han entrado (nombre, email, `subject`), para elegirlos al añadir un miembro
  (cualquier autenticado; la UI lo usa en el diálogo «Add member»). No hay forma de añadir a alguien que nunca ha entrado.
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

## Proveedores de identidad

Mason habla OIDC estándar: cada cliente trae su IdP y se elige con `MASON_OIDC_PROVIDER` (backend) y
`VITE_OIDC_PROVIDER` (UI). Cada perfil rellena JWKS, roles y demás; lo que se pone explícito en `MASON_OIDC_*` gana.

| | Entra ID | Okta | Google Workspace | Keycloak (dev / self-hosted) |
|---|---|---|---|---|
| `MASON_OIDC_PROVIDER` | `entra` | `okta` | `google` | `keycloak` |
| Backend, obligatorio | `MASON_OIDC_TENANT`, `MASON_OIDC_AUDIENCE` (client id) | `MASON_OIDC_ISSUER` (authz server, p. ej. `https://acme.okta.com/oauth2/default`) | `MASON_OIDC_AUDIENCE` (client id), **`MASON_OIDC_ALLOWED_DOMAINS`** | `MASON_OIDC_ISSUER`, `MASON_OIDC_AUDIENCE` |
| Se deriva solo | issuer v2, JWKS, claim `roles` | JWKS (`/v1/keys`), audiencia `api://default`, claim `groups` | issuer, JWKS, restricción por `hd` | JWKS |
| Admin de plataforma | App role → `MASON_OIDC_ADMIN_ROLE=<valor del rol>` | Grupo → `MASON_OIDC_ADMIN_ROLE=<grupo>` | `MASON_OIDC_ADMIN_EMAILS` (el email debe venir verificado) | Rol de realm |
| Token que valida el servicio | access token | access token | **ID token** (Google no emite access tokens JWT) | access token |
| UI, obligatorio | `VITE_OIDC_TENANT`, `VITE_OIDC_CLIENT_ID`, `VITE_OIDC_API_SCOPE` | `VITE_OIDC_AUTHORITY`, `VITE_OIDC_CLIENT_ID` | `VITE_OIDC_CLIENT_ID`, `VITE_OIDC_CLIENT_SECRET` | `VITE_OIDC_AUTHORITY` |

Cómo se prepara cada uno en el IdP:
- **Entra ID**: registrar una app de tipo *Single-page application* con la redirect URI de la UI. En «Expose an API» crear
  el scope `access_as_user` y poner `accessTokenAcceptedVersion: 2` en el manifiesto (si no, el emisor es el v1 y el
  servicio lo rechaza). Para admins, crear un *app role* y asignarlo. `MASON_OIDC_TENANT` debe ser **un** tenant: los
  alias `common`/`organizations` se rechazan porque emiten tokens con un emisor distinto por tenant.
- **Okta**: app *OIDC – Single-Page Application* (PKCE) y un authorization server (el `default` sirve). Para admins,
  añadir un claim `groups` al access token (filtro por grupos). Para ver nombre y email en Mason, añadir también
  los claims `email` y `name` al access token: por defecto Okta no los incluye.
- **Google**: cliente OAuth de tipo *Web*. Google **exige `client_secret` aunque se use PKCE**, y en un navegador no puede
  ser secreto; por eso el servicio obliga a `MASON_OIDC_ALLOWED_DOMAINS` (comprueba el claim `hd`, que solo tienen las
  cuentas de Workspace) y la audiencia. Sin refresh token fiable, al caducar la sesión (1 h) se vuelve a pasar por Google,
  que no pide nada si la sesión sigue abierta.
- **Keycloak**: ver más abajo.

Pendiente de verificar contra cada IdP real (solo están probados con tokens firmados en tests y con Keycloak):
Entra, Okta y Google.

## Login en la UI

Con `VITE_AUTH=oidc` la UI exige sesión; sin ella (por defecto) sigue el modo local con identidad mock.
Flujo: Authorization Code + PKCE (S256) como cliente público (`mason-portal`), con `oidc-client-ts`.

- Variables: `VITE_OIDC_PROVIDER` (`keycloak` por defecto, `entra`, `okta`, `google`) y las de cada proveedor (ver
  «Proveedores de identidad»). `VITE_OIDC_SCOPE` sustituye al scope del perfil.
- El flag de admin y los permisos salen siempre del servicio (`GET /me`), nunca de los claims del token en el navegador.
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
