# Cómo funciona el login en Mason (teoría)

Documento de aprendizaje: explica **qué tecnologías** usa el login de Mason, **cómo encajan** y **cada concepto técnico**
necesario para entenderlo. La referencia operativa (variables, tabla de permisos) está en [`auth.md`](auth.md).

---

## 1. Visión general en una frase

Mason **no gestiona contraseñas**: delega el login en un **Identity Provider (IdP)** externo mediante **OpenID Connect (OIDC)**.
La UI obtiene un **token JWT** del IdP con el flujo **Authorization Code + PKCE**, y lo envía al backend en cada petición
(`Authorization: Bearer <jwt>`). El backend **verifica la firma** del JWT con las claves públicas del IdP (**JWKS**) y decide
permisos con su propio modelo (equipos, owners, admin).

```
┌────────┐ 1. redirect /authorize (PKCE) ┌──────────────┐
│  UI    │ ─────────────────────────────▶│     IdP      │  Keycloak / Entra ID / Okta / Google
│ (SPA)  │ ◀──── 2. ?code=...&state=...  │ (login page) │
│        │ ── 3. POST /token (code+verifier) ──▶        │
│        │ ◀── 4. access_token, id_token, refresh_token │
└───┬────┘                               └──────┬───────┘
    │ 5. GET /api/... Authorization: Bearer <JWT>│ JWKS (claves públicas)
    ▼                                            ▼
┌──────────────────────────────────────────────────────┐
│ Backend catalog (FastAPI)                            │
│  6. verifica firma + iss + aud + exp  → Principal     │
│  7. autoriza con equipos/roles propios → 200/403      │
└──────────────────────────────────────────────────────┘
```

## 2. Stack tecnológico

| Pieza | Tecnología | Dónde |
|---|---|---|
| Protocolo | OAuth 2.0 + OpenID Connect | — |
| IdP en desarrollo | **Keycloak** (realm `mason`, tema de login propio) | `infra/keycloak/`, `infra/docker-compose.yml` |
| IdPs soportados | Keycloak, Microsoft Entra ID, Okta, Google Workspace | perfiles en `settings.py` y `auth.ts` |
| Cliente OIDC en la UI | **`oidc-client-ts`** (`UserManager`) + **zustand** para el estado | `ui/src/auth/auth.ts` |
| Llamadas HTTP de la UI | `fetch` con cabecera Bearer + reintento en 401 | `ui/src/data/http/client.ts` |
| Verificación en backend | **PyJWT** (`jwt.decode`, `PyJWKClient`) | `adapters/outbound/auth/oidc.py` |
| Integración HTTP | dependencia FastAPI `current_principal` | `adapters/inbound/http/dependencies.py` |
| Autorización | caso de uso `Access` (equipos, owners, admin) | `application/use_cases/access.py` |
| Persistencia de usuarios/equipos | Postgres (`app_user`, `team`, `team_member`) | adaptadores SQL |

## 3. Conceptos fundamentales

### 3.1 Autenticación vs. autorización
- **Autenticación (AuthN)**: *¿quién eres?* → lo resuelve el IdP; Mason solo comprueba que el token es auténtico.
- **Autorización (AuthZ)**: *¿qué puedes hacer?* → lo decide **siempre el backend de Mason** con sus propios datos.
  La UI nunca confía en claims del token para permisos (el flag admin se pide a `GET /me`).

### 3.2 OAuth 2.0
Framework de **delegación de acceso**: un cliente (la UI) obtiene un **access token** de un **authorization server** (el IdP)
para llamar a un **resource server** (el backend). Roles:
- **Resource owner**: el usuario.
- **Client**: la SPA (`mason-portal` en Keycloak).
- **Authorization server**: el IdP.
- **Resource server**: el servicio `catalog`.

OAuth por sí solo no define *identidad*, solo acceso.

### 3.3 OpenID Connect (OIDC)
Capa de **identidad** sobre OAuth 2.0. Añade:
- **ID token**: JWT que describe al usuario autenticado (para el cliente).
- **Scopes estándar**: `openid` (obligatorio), `profile`, `email`, `offline_access` (pide refresh token).
- **Discovery**: `<issuer>/.well-known/openid-configuration` publica endpoints (`authorize`, `token`, `jwks_uri`…).
  `oidc-client-ts` lo usa a partir de la `authority`.

### 3.4 Identity Provider (IdP)
Sistema que autentica usuarios y emite tokens. Mason es **IdP‑agnóstico**: cada cliente trae el suyo y se selecciona con
`MASON_OIDC_PROVIDER` / `VITE_OIDC_PROVIDER`. Cada perfil deriva automáticamente issuer, JWKS y claim de roles.

### 3.5 Tipos de token
| Token | Para quién | Uso en Mason |
|---|---|---|
| **Access token** | el resource server (API) | lo que se envía al backend (Keycloak, Entra, Okta) |
| **ID token** | el cliente | solo con Google, porque Google no emite access tokens JWT |
| **Refresh token** | el cliente, contra el IdP | renovar sesión sin volver a pedir credenciales |

### 3.6 JWT (JSON Web Token)
Formato `header.payload.signature` en Base64URL.
- **Header**: `alg` (algoritmo de firma) y `kid` (id de la clave usada).
- **Payload (claims)**: datos sobre el usuario y el token.
- **Signature**: firma con la clave **privada** del IdP; cualquiera la verifica con la **pública**.

Un JWT es **autocontenido**: el backend lo valida sin llamar al IdP (solo necesita sus claves públicas). Contrapartida:
no se puede revocar antes de `exp`, por eso los access tokens duran poco.

### 3.7 Claims relevantes
| Claim | Significado | Validación en Mason |
|---|---|---|
| `iss` | issuer (quién lo emitió) | debe coincidir con `MASON_OIDC_ISSUER` |
| `aud` | audience (para quién es) | debe coincidir con `MASON_OIDC_AUDIENCE` → evita aceptar tokens emitidos para otra app |
| `exp` | expiración | obligatorio, con `leeway` de 30 s por desfase de relojes |
| `sub` | subject: id estable del usuario | obligatorio; es la identidad interna en Mason |
| `email`, `email_verified`, `name`, `preferred_username`, `upn` | datos de presentación | el email solo cuenta para admin si está verificado |
| `realm_access.roles` / `roles` / `groups` | roles del IdP | se usan para detectar **platform admin** |
| `hd` | dominio Workspace (Google) | restringe a `MASON_OIDC_ALLOWED_DOMAINS` |

### 3.8 JWKS (JSON Web Key Set)
Documento JSON con las **claves públicas** del IdP (`/protocol/openid-connect/certs` en Keycloak,
`/discovery/v2.0/keys` en Entra…). El backend usa `PyJWKClient`, que:
1. Lee el `kid` del header del JWT.
2. Busca la clave con ese `kid` en el JWKS (cacheado 300 s).
3. Permite **rotación de claves** sin redeploy: el IdP publica una nueva clave y el `kid` la selecciona.

El JWKS debe ir por **HTTPS** (http solo en localhost o con `MASON_INSECURE_DEV`), porque quien controla el JWKS controla
qué tokens son válidos.

### 3.9 Firma asimétrica y lista blanca de algoritmos
Solo se aceptan `RS256/384/512`, `ES256/384`, `PS256`. Se rechazan:
- **`none`**: token sin firma → cualquiera podría fabricarlo.
- **`HS*` (HMAC, simétrico)**: ataque de *algorithm confusion*: si el servidor aceptara HS256, un atacante firmaría con la
  clave **pública** (que es conocida) como si fuera el secreto HMAC.

### 3.10 Authorization Code Flow + PKCE
Flujo recomendado para **SPAs (clientes públicos)**, que no pueden guardar secretos:
1. La UI genera un **code_verifier** aleatorio y su hash **code_challenge = BASE64URL(SHA256(verifier))** (método `S256`).
2. Redirige al IdP (`/authorize?response_type=code&code_challenge=...&state=...`).
3. El usuario se autentica en la página del IdP (Mason nunca ve la contraseña).
4. El IdP vuelve a la UI con `?code=...&state=...`.
5. La UI canjea `code` + `code_verifier` en `/token` y recibe los tokens.

**PKCE** evita que un `code` interceptado sirva de algo: sin el verifier original no se puede canjear.
En el código: `response_type: 'code'` en `UserManager` y `pkce.code.challenge.method=S256` en el realm de Keycloak.

### 3.11 `state` (anti‑CSRF)
Valor aleatorio enviado al IdP y comprobado a la vuelta: garantiza que la respuesta corresponde a un login que inició
esta pestaña. Mason además guarda en él `returnTo` para volver a la ruta donde estaba el usuario
(solo rutas que empiezan por `/`, para evitar *open redirects*).

### 3.12 Cliente público vs. confidencial
- **Público** (SPA): no tiene secreto fiable → usa PKCE. Es el caso de `mason-portal`.
- **Confidencial** (backend): guarda un `client_secret`.
- Caso Google: exige `client_secret` incluso con PKCE, pero en un navegador **no es secreto**; por eso el backend obliga a
  restringir por dominio (`MASON_OIDC_ALLOWED_DOMAINS`) y audience.

### 3.13 Bearer token
Esquema HTTP `Authorization: Bearer <token>`: “quien porta el token tiene acceso”. Por eso es crítico dónde se guarda.

## 4. Lado UI (`ui/src/auth/auth.ts`)

1. **`readConfig()`**: con `VITE_AUTH=oidc` construye la config según el proveedor (authority, client_id, scope, qué token
   usar). Sin ella, la UI funciona con identidad mock local.
2. **`initAuth()`** se ejecuta **antes del primer render** (`main.tsx`):
   - Si la URL trae `?code&state` → `signinCallback()` (canje de código) y limpia la URL con `history.replaceState`.
   - Si hay usuario válido en memoria → `ready`.
   - Si no → `signinRedirect()` al IdP → `redirecting` (no se renderiza la app).
3. **Almacenamiento**:
   - Tokens: **solo en memoria** (`InMemoryWebStorage`). Nunca en `localStorage` → mitiga robo por **XSS**.
   - `state` y `code_verifier`: en `sessionStorage`, porque deben sobrevivir a la redirección al IdP.
   - Al recargar se pierde el token, pero el IdP tiene su **propia cookie de sesión** (SSO) y devuelve un código sin pedir
     credenciales.
4. **Estado reactivo**: zustand (`useAuth`) guarda solo la **identidad** (nombre, email, admin), no el token.
5. **`syncAdmin()`**: pregunta a `GET /me` si el usuario es admin; la UI nunca lo deduce del token.
6. **Renovación**: `automaticSilentRenew` con **refresh token grant** (sin iframes, que los navegadores bloquean por cookies
   de terceros). Ante un **401**, el cliente HTTP llama a `refreshSession()` y reintenta **una vez**; si falla, vuelve al login.
   Un **403** muestra el motivo devuelto por el servicio.
7. **Logout**: `signoutRedirect()` cierra también la sesión en el IdP (*RP‑initiated logout*), usando `post_logout_redirect_uri`.

## 5. Lado backend (`services/catalog`)

Arquitectura **hexagonal** (puertos y adaptadores):

| Capa | Pieza | Rol |
|---|---|---|
| Puerto | `TokenVerifier` (Protocol) | contrato: `verify(token) -> Principal` o `InvalidToken` |
| Adaptador outbound | `OidcJwtVerifier` | implementación con PyJWT + JWKS |
| Adaptador inbound | `current_principal` (dependencia FastAPI) | extrae el Bearer y llama al verificador |
| Dominio | `Principal(subject, email, name, is_admin)` | “quién hace la petición”, inmutable |
| Aplicación | `Access` | reglas de autorización |
| Bootstrap | `load_auth_settings()` | lee `MASON_*`, aplica perfiles de IdP y **falla al arrancar** si falta config |

Flujo de una petición:
1. `MASON_AUTH_MODE=off` → todos son `ANONYMOUS_DEV` (admin local). Solo desarrollo.
2. Sin `Bearer` → **401**. Verificador no configurado → **401** (*fail closed*).
3. `jwt.decode` valida firma, algoritmo, `iss`, `aud`, `exp` y exige `sub`.
4. Restricción de dominio (Google), detección de admin por rol o por email **verificado**.
5. Error → al cliente solo `"Invalid token"` (sin pistas = **no oracle**); el motivo real va al log, nunca el token.
6. `_remember()` registra/actualiza el usuario en `app_user` como mucho cada 5 min (**JIT provisioning**: el usuario existe
   en Mason tras su primer login; por eso no se puede añadir a un equipo a alguien que nunca ha entrado).

### Autorización (RBAC propio)
- **Platform admin**: viene del IdP (rol/grupo/email) → puede todo.
- **Team owner / member**: viene de la BD de Mason (`team_member`).
- Reglas: leer = autenticado; modificar una API = miembro de su equipo propietario; gestionar miembros = owner.
- Errores: `NotAuthenticated` → 401, `Forbidden` → 403.

Esto separa **identidad corporativa** (IdP) de **permisos de producto** (Mason), así no hay que crear grupos en el IdP por
cada equipo.

## 6. Otros conceptos de seguridad que aparecen

- **SSO**: la cookie de sesión del IdP permite re‑login silencioso y compartir sesión entre aplicaciones.
- **Leeway / clock skew**: margen de 30 s para que relojes desincronizados no invaliden tokens recién emitidos.
- **Fail closed**: ante configuración incompleta, se deniega en vez de permitir (p. ej. proxy activo + auth off → no arranca).
- **Audit**: el `actor` del log de auditoría es el `sub`, no la IP.
- **Rate limit por usuario**: el proxy agrupa por usuario, no por IP (varios usuarios tras el mismo NAT no se penalizan).
- **Multi‑tenant (Entra)**: se rechazan `common`/`organizations` porque cada tenant firma con un `iss` distinto; aceptar
  cualquiera dejaría entrar a usuarios de otras organizaciones.

## 7. Entorno de desarrollo

`make dev` (por defecto `AUTH=oidc`) levanta Keycloak en `:8180`, el backend en modo `oidc` y la UI con login.
Usuarios del realm `mason`: `alice/alice`, `bob/bob`, `root/root` (admin). Keycloak importa el realm JSON solo la primera
vez: si se cambia, recrear con `make db-reset`. `make dev AUTH=off` desactiva el login.

## 8. Glosario rápido

| Término | Definición |
|---|---|
| IdP | Servicio que autentica y emite tokens |
| OIDC | Identidad sobre OAuth 2.0 |
| Authority / Issuer | URL base del IdP; aparece en `iss` |
| Client ID | Identificador de la app registrada en el IdP |
| Audience | Destinatario previsto del token |
| Scope | Permisos/datos solicitados (`openid profile email`…) |
| JWT / JWS | Token firmado autocontenido |
| JWKS / `kid` | Conjunto de claves públicas / id de la clave usada |
| PKCE | Prueba de que quien canjea el código es quien lo pidió |
| Refresh token | Token de larga duración para obtener nuevos access tokens |
| Principal | Representación interna del usuario autenticado |
| JIT provisioning | Alta automática del usuario en su primer login |
