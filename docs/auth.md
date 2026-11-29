# Authentication, teams, and authorization

Status: implemented in `services/catalog` (November 28, 2026).

## Modes

| `MASON_AUTH_MODE` | Behavior |
|---|---|
| `off` (default) | No authentication. Everyone is a local admin (`dev`). Development only. |
| `oidc` | All routes (except `/health`) require a valid `Authorization: Bearer <JWT>`. |

With `oidc`, `MASON_OIDC_ISSUER`, `MASON_OIDC_AUDIENCE`, and `MASON_OIDC_JWKS_URL` are required.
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

Mason speaks standard OIDC: each customer brings their own IdP, selected using `MASON_OIDC_PROVIDER` (backend) and
`VITE_OIDC_PROVIDER` (UI). Each profile supplies JWKS, roles, and other settings; explicit `MASON_OIDC_*` values take precedence.

| | Entra ID | Okta | Google Workspace | Keycloak (dev / self-hosted) |
|---|---|---|---|---|
| `MASON_OIDC_PROVIDER` | `entra` | `okta` | `google` | `keycloak` |
| Backend, required | `MASON_OIDC_TENANT`, `MASON_OIDC_AUDIENCE` (client ID) | `MASON_OIDC_ISSUER` (authorization server, e.g. `https://acme.okta.com/oauth2/default`) | `MASON_OIDC_AUDIENCE` (client ID), **`MASON_OIDC_ALLOWED_DOMAINS`** | `MASON_OIDC_ISSUER`, `MASON_OIDC_AUDIENCE` |
| Automatically derived | v2 issuer, JWKS, `roles` claim | JWKS (`/v1/keys`), `api://default` audience, `groups` claim | issuer, JWKS, `hd` restriction | JWKS |
| Platform admin | App role → `MASON_OIDC_ADMIN_ROLE=<role value>` | Group → `MASON_OIDC_ADMIN_ROLE=<group>` | `MASON_OIDC_ADMIN_EMAILS` (email must be verified) | Realm role |
| Token validated by service | access token | access token | **ID token** (Google does not issue JWT access tokens) | access token |
| UI, required | `VITE_OIDC_TENANT`, `VITE_OIDC_CLIENT_ID`, `VITE_OIDC_API_SCOPE` | `VITE_OIDC_AUTHORITY`, `VITE_OIDC_CLIENT_ID` | `VITE_OIDC_CLIENT_ID`, `VITE_OIDC_CLIENT_SECRET` | `VITE_OIDC_AUTHORITY` |

Set up each provider in the IdP:
- **Entra ID**: register a *Single-page application* with the UI redirect URI. Under “Expose an API”, create the
  `access_as_user` scope and set `accessTokenAcceptedVersion: 2` in the manifest (otherwise the issuer is v1 and the
  service rejects it). For admins, create and assign an *app role*. `MASON_OIDC_TENANT` must be a single tenant: the
  `common` and `organizations` aliases are rejected because they issue tokens with a tenant-specific issuer.
- **Okta**: create an *OIDC – Single-Page Application* (PKCE) and an authorization server (`default` is sufficient). For admins,
  add a `groups` claim to the access token (filtered by group). To show a user's name and email in Mason, also add
  `email` and `name` claims to the access token: Okta does not include them by default.
- **Google**: create a *Web* OAuth client. Google **requires `client_secret` even when using PKCE**, and it cannot be secret
  in a browser; therefore, the service requires `MASON_OIDC_ALLOWED_DOMAINS` (checks the `hd` claim, which only Workspace
  accounts have) and the audience. Without a reliable refresh token, when the session expires (after one hour) the user
  goes through Google again; Google will not prompt if its session is still active.
- **Keycloak**: see below.

Verification against real Entra, Okta, and Google IdPs is still pending (currently tested with signed test tokens and Keycloak).

## UI login

With `VITE_AUTH=oidc`, the UI requires a session; without it (the default), it uses a local mock identity.
Flow: Authorization Code + PKCE (S256) as a public client (`mason-portal`), using `oidc-client-ts`.

- Variables: `VITE_OIDC_PROVIDER` (`keycloak` by default, `entra`, `okta`, `google`) and the settings for each provider (see
  “Identity providers”). `VITE_OIDC_SCOPE` overrides the profile's scope.
- The admin flag and permissions always come from the service (`GET /me`), never from browser token claims.
- **The token is held only in memory** (never in `localStorage`). It is lost on reload, and the UI goes through the IdP again,
  which restores the session without asking for credentials while its cookie remains valid. Only the `state` and *code verifier*
  for an in-progress login are stored in `sessionStorage`.
- Tokens are renewed using the *refresh token* only (no iframes). A 401 triggers a refresh and one retry; if it fails, the UI
  returns to login. A 403 displays the service's reason (“you do not have permission…”).
- Identity (name, email, admin) is read from the token **for display only**; authorization is always decided by the service.
- `make dev` (defaults to `AUTH=oidc`; `make dev AUTH=off` disables it) starts Keycloak (`KC_PORT`, default 8180 to avoid
  conflicts with other tools on 8080), the backend in `oidc` mode, and the UI with login. The realm client needs
  `pkce.code.challenge.method=S256` and `post.logout.redirect.uris`; if you already imported the realm, recreate it
  (`make db-reset` or `docker compose down -v`), because Keycloak imports the JSON only the first time.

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
