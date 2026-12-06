# Authentication, teams, and authorization

Status: implemented in `services/catalog` (November 28, 2026). Browser sign-in moved to a Backend for Frontend on December 5, 2026.

## Modes

| `MASON_AUTH_MODE` | Behavior |
|---|---|
| `off` (default) | No authentication. Everyone is a local admin (`dev`). Development only. |
| `oidc` | All routes (except `/health` and `/auth/*`) require the browser's session cookie or a valid `Authorization: Bearer <JWT>`. |

With `oidc`, `MASON_OIDC_ISSUER`, `MASON_OIDC_AUDIENCE`, and `MASON_OIDC_JWKS_URL` are required.
Browser sign-in also needs `MASON_OIDC_CLIENT_ID`, `MASON_OIDC_CLIENT_SECRET`, and `MASON_OIDC_REDIRECT_URI` (all three or none;
without them only bearer tokens work). See “Browser sign-in (Backend for Frontend)”.
Optional: `MASON_OIDC_ADMIN_ROLE` (role that grants platform admin status) and
`MASON_OIDC_ROLES_CLAIM` (defaults to `realm_access.roles`, as used by Keycloak; dotted paths are supported).

The JWT is validated against the IdP's published keys (JWKS, cached): signature, `iss`, `aud`, and `exp`;
`sub` is required. Only asymmetric algorithms (RS*/ES*/PS256) are allowed: `HS*` and `none` are rejected.
JWKS must use `https` (`http` is allowed only on `localhost` or with `MASON_INSECURE_DEV=true`).

**The proxy requires authentication:** if `MASON_PROXY_ENABLED=true` and `MASON_AUTH_MODE=off`, the service will not start,
unless `MASON_INSECURE_DEV=true` (local development only).

## Model

- **User** (`app_user`): registered on first authentication (subject, email, name).
  A user must sign in once before they can be added to a team.
- `GET /users?q=&limit=` lists people who have signed in (name, email, `subject`) so they can be selected when adding a member
  (any authenticated user; the UI uses this in the “Add member” dialog). There is no way to add someone who has never signed in.
- **Team** (`team`) and **membership** (`team_member`, role `owner` or `member`). The person who creates a team is its
  first owner. Every team must always have at least one owner.
- **Platform admin**: IdP role (`MASON_OIDC_ADMIN_ROLE`); can act on any team.
- `api.owner_team_id` is the slug of a real team: validated on registration or import.

## Who can do what (with `oidc`)

| Action | Requirement |
|---|---|
| Read catalog, docs, search, and teams | Authenticated |
| Create a team | Authenticated |
| Add/change/remove members | Team owner (anyone can remove themselves) |
| Register or import a **new** API | Member of the specified owner team |
| Import a version, change lifecycle, or edit environments for an **existing** API | Member of its owner team (`owner_team_id` in the request body is ignored) |
| Any of the above | Platform admin |

## Audit and proxy limits

The audit `actor` is the user's `sub` (not the IP address). The proxy's per-client limit is grouped by
user, so multiple users behind the same reverse proxy do not count against each other.

## Identity providers

Mason speaks standard OIDC: each customer brings their own IdP, selected using `MASON_OIDC_PROVIDER`. Each profile supplies
JWKS, roles, scopes, and other settings; explicit `MASON_OIDC_*` values take precedence. The UI needs no IdP settings: the service
runs the sign-in.

| | Entra ID | Okta | Google Workspace | Keycloak (dev / self-hosted) |
|---|---|---|---|---|
| `MASON_OIDC_PROVIDER` | `entra` | `okta` | `google` | `keycloak` |
| Backend, required | `MASON_OIDC_TENANT`, `MASON_OIDC_AUDIENCE` (client ID) | `MASON_OIDC_ISSUER` (authorization server, e.g. `https://acme.okta.com/oauth2/default`) | `MASON_OIDC_AUDIENCE` (client ID), **`MASON_OIDC_ALLOWED_DOMAINS`** | `MASON_OIDC_ISSUER`, `MASON_OIDC_AUDIENCE` |
| Automatically derived | v2 issuer, JWKS, `roles` claim | JWKS (`/v1/keys`), `api://default` audience, `groups` claim | issuer, JWKS, `hd` restriction | JWKS |
| Platform admin | App role → `MASON_OIDC_ADMIN_ROLE=<role value>` | Group → `MASON_OIDC_ADMIN_ROLE=<group>` | `MASON_OIDC_ADMIN_EMAILS` (email must be verified) | Realm role |
| Token validated by service | access token | access token | **ID token** (Google does not issue JWT access tokens) | access token |
| Browser sign-in, required | `MASON_OIDC_CLIENT_ID`, `MASON_OIDC_CLIENT_SECRET`, `MASON_OIDC_REDIRECT_URI` | same | same | same |
| Default scope | `openid profile email api://<audience>/access_as_user` | `openid profile email` | `openid profile email` | `openid profile email` |

Set up each provider in the IdP:
- **Entra ID**: register a *Web* application (confidential, with a client secret) whose redirect URI is
  `https://<mason>/api/auth/callback`. Under “Expose an API”, create the
  `access_as_user` scope and set `accessTokenAcceptedVersion: 2` in the manifest (otherwise the issuer is v1 and the
  service rejects it). For admins, create and assign an *app role*. `MASON_OIDC_TENANT` must be a single tenant: the
  `common` and `organizations` aliases are rejected because they issue tokens with a tenant-specific issuer.
- **Okta**: create an *OIDC – Web Application* (client secret + PKCE) with the same redirect URI, and an authorization server (`default` is sufficient). For admins,
  add a `groups` claim to the access token (filtered by group). To show a user's name and email in Mason, also add
  `email` and `name` claims to the access token: Okta does not include them by default.
- **Google**: create a *Web* OAuth client with the same redirect URI. The secret now stays in the service. The service still
  requires `MASON_OIDC_ALLOWED_DOMAINS` (checks the `hd` claim, which only Workspace accounts have): any Google account can
  sign in to any client, so the domain is the gate. Google has no RP-initiated logout: signing out ends Mason's session only.
- **Keycloak**: see below.

Verification against real Entra, Okta, and Google IdPs is still pending (currently tested with signed test tokens and Keycloak).

## Browser sign-in (Backend for Frontend)

Mason follows RFC 10017 (*OAuth 2.0 for Browser-Based Applications*, BCP 212), which recommends a Backend for Frontend
for business applications: **the IdP's tokens never reach the browser.** `services/catalog` is a *confidential* client that runs
Authorization Code + PKCE (S256) itself and gives the browser only an opaque session cookie.

1. The UI calls `GET /me`. Without a session (401) it navigates to `/api/auth/login?return_to=<current page>`.
2. `GET /auth/login` creates `state`, `nonce`, and a PKCE `code_verifier`, stores them server-side (`login_attempt`, 10 minutes,
   one use), sets a short-lived `HttpOnly` cookie with the `state`, and redirects to the IdP.
3. The IdP sends the browser back to `GET /auth/callback?code&state`. The service checks that the `state` matches the
   cookie (login CSRF), redeems the code at the token endpoint with its client secret and the `code_verifier`, verifies the
   ID token (signature, `iss`, `aud` = client id, `nonce`), and validates the access token exactly like a bearer token
   (Google: the ID token), which yields the principal and the admin flag.
4. It creates a row in `web_session` and sets the session cookie, then redirects to `return_to` (only internal paths:
   anything else becomes `/`). On any failure it redirects to `/?auth_error=sign_in_failed`; the reason goes to the log only.

The session cookie is `__Host-mason_session` over https (`mason_session` on `http://localhost`): `HttpOnly`, `Secure`,
`SameSite=Lax`, `Path=/`. Only its SHA-256 is stored, so a database leak gives no usable cookie. The IdP's tokens are not kept,
except the ID token as `id_token_hint` for logout.

- **Lifetime:** `MASON_SESSION_IDLE_MINUTES` (60) without activity, and `MASON_SESSION_MAX_HOURS` (8) in total, whatever the
  activity. Then the UI goes through the IdP again, silently while the IdP's own session lives. Roles and the admin flag
  are read at sign-in, so IdP changes apply at the next sign-in (at most `MASON_SESSION_MAX_HOURS` later).
- **Revocation:** `POST /auth/logout` deletes the session at once and returns the IdP's `end_session_endpoint` URL
  (RP-initiated logout) for the UI to follow. Deleting rows from `web_session` signs people out immediately.
- **CSRF:** a request authenticated by the cookie that changes something (`POST`, `PUT`, `PATCH`, `DELETE`) must carry
  `X-Mason-CSRF: 1`, which the UI always sends and a cross-site form cannot (403 otherwise). `SameSite=Lax` is the
  second layer.
- **Same site:** the UI and the API must be served from the same origin (`/api` behind the same host, as the dev server
  and the reverse proxy do), or the browser will not send the cookie.
- **Scripts and CI** keep using `Authorization: Bearer <JWT>`; a request with a bearer token ignores the cookie.
- `MASON_OIDC_REDIRECT_URI` must be `https` (http only on `localhost` or with `MASON_INSECURE_DEV`): the cookie is
  `Secure` exactly when it is. `MASON_OIDC_SCOPE` overrides the provider's default scope.

## UI login

With `VITE_AUTH=oidc`, the UI requires a session; without it (the default), it uses a local mock identity. The UI has no
OIDC library and no token: it asks `GET /me` who is signed in (name, email, admin flag, decided by the service) and
sends every request with the session cookie and `X-Mason-CSRF`. A 401 means the session ended: the UI goes back
through `/api/auth/login` and returns to the same page. A 403 displays the service's reason (“you do not have
permission…”). “Sign out” calls `POST /api/auth/logout` and follows the IdP's logout page.

`make dev` (defaults to `AUTH=oidc`; `make dev AUTH=off` disables it) starts Keycloak (`KC_PORT`, default 8180 to avoid
conflicts with other tools on 8080), the backend in `oidc` mode with browser sign-in, and the UI. The realm client
`mason-portal` is confidential (secret `mason-portal-dev-secret`, development only) with `pkce.code.challenge.method=S256`
and `post.logout.redirect.uris`; if you already imported the realm, recreate it (`make db-reset` or
`docker compose down -v`), because Keycloak imports the JSON only the first time.

Keycloak renders the login page using the `mason` theme (`infra/keycloak/themes/mason/login`): same tokens as the UI
(Host Grotesk typeface, ink on white, 3 px corners, orange only as an accent). The realm enables it with `loginTheme`.
In `start-dev`, CSS changes appear on reload without restarting.

## Deployment

- `MASON_MAX_BODY_BYTES` (5 MiB): maximum size for any body, enforced while receiving it (413).
  `/try` has its own limit: `2 × MASON_PROXY_MAX_REQUEST_BYTES + 64 KiB` (base64 inside JSON).
- `MASON_TRUSTED_PROXY_HOPS` (0): number of trusted reverse proxies in front. At 0, `X-Forwarded-For` is ignored;
  at N, the Nth entry from the right is used (the entries to the left are controlled by the client).
- `MASON_AUTO_MIGRATE=true`: applies migrations at startup, using an *advisory lock* (safe with multiple replicas).
- `infra/docker-compose.yml` starts Postgres, Redis, Keycloak (realm `mason`: alice/alice, bob/bob,
  root/root admin), and the configured catalog. Ports: `POSTGRES_PORT`, `REDIS_PORT`,
  `KEYCLOAK_PORT`, `CATALOG_PORT`. Development only.
