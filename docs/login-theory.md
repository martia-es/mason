# Autenticación moderna en aplicaciones web: OAuth 2.0, OpenID Connect y JWT


## 1. El problema: identidad en la web

### 1.1 HTTP no tiene memoria
HTTP es un protocolo **sin estado** (*stateless*): cada petición es independiente y el servidor no sabe, por sí mismo, que dos
peticiones vienen de la misma persona. Para “recordar” quién eres, el cliente tiene que enviar en **cada petición** algo que
lo identifique: una **credencial** (una cookie de sesión, un token…).

### 1.2 La solución ingenua: cada aplicación con sus contraseñas
Históricamente cada aplicación tenía su tabla `users(email, password_hash)` y su formulario de login. Problemas:

- **Seguridad**: cada aplicación debe almacenar contraseñas correctamente (hash lento con sal, p. ej. bcrypt/argon2),
  implementar bloqueo por intentos, recuperación de contraseña, MFA… Cada implementación es una oportunidad de error.
- **Reutilización de contraseñas**: los usuarios repiten contraseña; si una app se filtra, caen todas.
- **Gestión empresarial**: cuando un empleado se va de la empresa hay que darlo de baja en *N* sistemas.
- **Experiencia de usuario**: *N* contraseñas, *N* logins.

### 1.3 La idea clave: delegar
En lugar de que cada aplicación verifique contraseñas, se **delega** esa tarea en un sistema especializado (el
**Identity Provider**). La aplicación ya no ve la contraseña: recibe una **prueba firmada** de que el usuario se ha
autenticado. Esa prueba es un **token**. Todo lo que sigue en esta clase son los protocolos y formatos que estandarizan
esa delegación.

---

## 2. Vocabulario básico

| Concepto | Pregunta que responde | Ejemplo |
|---|---|---|
| **Identidad** | ¿Quién es esta entidad? | “Alice, id `8f3c…`, alice@acme.com” |
| **Autenticación (AuthN)** | ¿Demuestras ser quien dices? | Contraseña + código del móvil |
| **Autorización (AuthZ)** | ¿Qué te está permitido hacer? | “Alice puede editar las APIs del equipo Pagos” |
| **Credencial** | ¿Qué presentas como prueba? | Contraseña, certificado, token |
| **Sesión** | ¿Cómo evito autenticarme en cada clic? | Cookie o token válido durante un tiempo |
| **Principal** | ¿Cómo representa el servidor al autenticado? | Objeto `{subject, email, roles}` |

**Regla de oro:** autenticación y autorización son problemas distintos. Muchos fallos de seguridad vienen de mezclarlos
(“tiene un token válido, luego puede hacer cualquier cosa”).

### 2.1 Factores de autenticación
- **Algo que sabes**: contraseña, PIN.
- **Algo que tienes**: móvil (TOTP, push), llave FIDO2/WebAuthn.
- **Algo que eres**: huella, cara.

**MFA** (*Multi-Factor Authentication*) combina al menos dos categorías distintas. Una ventaja de delegar en un IdP es que la
MFA se configura **una vez** allí y la heredan todas las aplicaciones.

### 2.2 Sesión con cookie vs. sesión con token
- **Sesión con cookie (stateful)**: el servidor guarda la sesión en memoria/BD y da al navegador una cookie con un id
  opaco (`session_id=abc123`). En cada petición busca ese id. Fácil de revocar, pero exige estado compartido entre servidores.
- **Sesión con token (stateless)**: el servidor entrega un token **autocontenido y firmado** con los datos del usuario.
  Cualquier servidor puede validarlo sin consultar nada. Escala bien, pero es difícil de revocar antes de que caduque.

---

## 3. Criptografía mínima necesaria

### 3.1 Función hash
Función que transforma cualquier entrada en una huella de tamaño fijo, de forma **determinista**, **irreversible** y
**resistente a colisiones**. Ejemplo: `SHA-256("hola") = b221d9db…`. Se usa en PKCE (§9) y dentro de las firmas.

### 3.2 Codificación Base64URL
**No es cifrado**: es una forma de representar bytes como texto seguro para URLs (usa `-` y `_` en lugar de `+` y `/`,
sin `=` de relleno). Cualquiera puede decodificarlo. Los JWT van en Base64URL, por eso **un JWT no es secreto**: su
contenido es legible por quien lo tenga.

### 3.3 Firma digital: integridad y autenticidad
Una firma garantiza dos cosas:
- **Integridad**: el mensaje no se ha modificado.
- **Autenticidad**: lo emitió quien posee la clave de firma.

Una firma **no oculta** el contenido; para eso está el cifrado.

### 3.4 Criptografía simétrica: HMAC
Una única **clave secreta compartida** sirve para firmar y verificar (`HS256` = HMAC con SHA-256).
- ✅ Rápido y simple.
- ❌ Quien puede verificar también puede **firmar**. Si diez servicios verifican tokens, los diez podrían fabricarlos.

### 3.5 Criptografía asimétrica: RSA y curvas elípticas
Un **par de claves**:
- **Clave privada**: solo la tiene el emisor; sirve para **firmar**.
- **Clave pública**: se publica; sirve para **verificar**.

Algoritmos habituales en JWT: `RS256` (RSA + SHA-256), `PS256` (RSA-PSS), `ES256` (ECDSA sobre P-256).
- ✅ Cualquiera puede verificar, **nadie más que el emisor puede firmar**. Ideal cuando un IdP emite tokens que consumen
  muchas aplicaciones.
- La clave pública puede distribuirse libremente (§8).

> **Idea para recordar:** en identidad federada se usa firma **asimétrica** porque el IdP firma y muchas aplicaciones
> verifican, sin que ninguna pueda falsificar tokens.

---

## 4. Identidad federada e Identity Provider (IdP)

### 4.1 Definición
Un **Identity Provider (IdP)** es un servicio cuya responsabilidad es:
1. **Almacenar identidades** (usuarios, grupos, roles) o conectarse a un directorio existente (LDAP, Active Directory).
2. **Autenticar** al usuario (formulario, MFA, WebAuthn…).
3. **Emitir tokens firmados** que afirman quién es el usuario y para qué aplicación.

Ejemplos: Keycloak (open source, autoalojado), Microsoft Entra ID (antes Azure AD), Okta, Auth0, Google, Ping Identity.

### 4.2 Relying Party / Service Provider
La aplicación que **confía** en el IdP se llama **Relying Party (RP)** en OIDC (o *Service Provider* en SAML). La relación
de confianza se establece **registrando** la aplicación en el IdP, que le asigna un **client_id** y le autoriza unas
**redirect URIs**.

### 4.3 Federación y SSO
- **Identidad federada**: varias aplicaciones (incluso de organizaciones distintas) aceptan la identidad emitida por un IdP.
- **Single Sign-On (SSO)**: el usuario se autentica una vez en el IdP; el IdP guarda **su propia sesión** (una cookie en su
  dominio) y las siguientes aplicaciones obtienen tokens **sin pedir credenciales de nuevo**.
- **Single Logout**: cerrar sesión en el IdP y, opcionalmente, en las aplicaciones.

### 4.4 Conceptos de organización dentro de un IdP
- **Realm / tenant**: espacio aislado de usuarios y configuración (una empresa, un entorno). Keycloak los llama *realms*,
  Entra *tenants*, Okta *orgs*.
- **Client / application**: registro de cada aplicación.
- **Roles y grupos**: agrupaciones que el IdP puede incluir en los tokens.

### 4.5 Protocolos de federación
- **SAML 2.0** (2005): XML, muy extendido en entornos corporativos y aplicaciones web clásicas.
- **OAuth 2.0** (2012): delegación de acceso; base de las APIs modernas.
- **OpenID Connect** (2014): identidad sobre OAuth 2.0 con JSON/JWT; estándar de facto en aplicaciones web y móviles actuales.

---

## 5. OAuth 2.0: delegación de acceso

### 5.1 El problema original
“Quiero que la aplicación X lea mis fotos de Google **sin darle mi contraseña de Google**”. OAuth 2.0 (RFC 6749) resuelve
esto: el usuario autoriza, y X recibe un **access token** con permisos limitados.

> **Importante:** OAuth 2.0 es un protocolo de **autorización delegada**, no de autenticación. Un access token dice “el
> portador puede hacer *esto*”, pero el estándar no define cómo saber *quién* es el usuario. Eso lo añade OIDC.

### 5.2 Los cuatro roles

| Rol | Descripción | En una SPA típica |
|---|---|---|
| **Resource Owner** | Dueño de los datos; normalmente el usuario | La persona |
| **Client** | Aplicación que quiere acceder en nombre del usuario | El frontend en el navegador |
| **Authorization Server (AS)** | Autentica al usuario y emite tokens | El IdP |
| **Resource Server (RS)** | API que guarda los recursos y acepta tokens | El backend |

### 5.3 Endpoints del Authorization Server
- **`/authorize`**: donde se redirige el **navegador** del usuario para autenticarse y dar consentimiento.
- **`/token`**: donde el **cliente** canjea un código (o un refresh token) por tokens. Es una llamada directa, no por
  redirección.
- Otros: `/revoke` (revocar), `/introspect` (preguntar si un token opaco es válido), `/logout` (OIDC).

### 5.4 Grants (tipos de concesión)
Un *grant* es la forma en la que el cliente obtiene el token:

| Grant | Uso | Estado actual |
|---|---|---|
| **Authorization Code** (+PKCE) | Usuarios en web, SPA y móvil | ✅ Recomendado |
| **Client Credentials** | Máquina a máquina, sin usuario | ✅ Recomendado para servicios |
| **Refresh Token** | Renovar tokens sin volver a pedir login | ✅ |
| **Device Code** | TVs, CLIs sin navegador | ✅ |
| Implicit | SPA antiguas (token en la URL) | ❌ Obsoleto |
| Resource Owner Password | El cliente pide la contraseña | ❌ Obsoleto |

### 5.5 Scopes
Un **scope** es un permiso con nombre que el cliente solicita: `read:photos`, `openid`, `email`… El AS puede conceder menos
de lo pedido. Los scopes limitan **lo que el cliente puede hacer en nombre del usuario**, no lo que el usuario puede hacer
en general.

### 5.6 Tokens de OAuth
- **Access token**: credencial de corta duración (minutos) que se envía al Resource Server. Puede ser **opaco** (cadena
  aleatoria que el RS valida preguntando al AS) o **autocontenido** (un JWT que el RS valida localmente).
- **Refresh token**: credencial de larga duración que solo se envía al **AS** para obtener nuevos access tokens.

### 5.7 Bearer tokens
OAuth usa normalmente tokens **bearer** (RFC 6750): “quien porta el token tiene acceso”. Se envían así:

```http
GET /api/orders HTTP/1.1
Host: api.example.com
Authorization: Bearer eyJhbGciOiJSUzI1NiIsImtpZCI6...
```

Consecuencia: un token robado es utilizable por el ladrón hasta que caduque. Por eso importan la **duración corta**,
**HTTPS siempre** y el **almacenamiento seguro** (§12).

---

## 6. OpenID Connect: identidad sobre OAuth

### 6.1 Qué añade OIDC
OpenID Connect 1.0 es una **capa fina sobre OAuth 2.0** que estandariza la autenticación:

1. **ID token**: un JWT dirigido **al cliente** que dice quién se ha autenticado, cuándo y ante qué IdP.
2. **Scope `openid`**: incluirlo en la petición convierte un flujo OAuth en un flujo OIDC.
3. **Scopes estándar de perfil**: `profile` (nombre…), `email`, `address`, `phone`, `offline_access` (pedir refresh token).
4. **Claims estándar**: `sub`, `name`, `email`, `email_verified`…
5. **Endpoint UserInfo**: devuelve los datos del usuario a cambio de un access token.
6. **Discovery**: metadatos autodescriptivos del proveedor.
7. **Logout** estandarizado (*RP-Initiated Logout*).

### 6.2 Access token vs. ID token

| | ID token | Access token |
|---|---|---|
| Destinatario (`aud`) | El **cliente** (client_id) | La **API** (resource server) |
| Propósito | Saber quién ha iniciado sesión | Llamar a la API |
| Formato | Siempre JWT | JWT u opaco (depende del IdP) |
| ¿Enviarlo a la API? | En principio no | Sí |

Error frecuente: usar el ID token como credencial para la API. Funciona técnicamente, pero su audiencia es el cliente, no la
API. Algunos proveedores (p. ej. Google para aplicaciones propias) no emiten access tokens JWT, y entonces se acepta el ID
token **validando estrictamente `aud`** y restricciones adicionales.

### 6.3 Discovery
Todo proveedor OIDC publica un documento en:

```
https://<issuer>/.well-known/openid-configuration
```

Ejemplo (resumido):

```json
{
  "issuer": "https://idp.example.com/realms/acme",
  "authorization_endpoint": "https://idp.example.com/realms/acme/protocol/openid-connect/auth",
  "token_endpoint": "https://idp.example.com/realms/acme/protocol/openid-connect/token",
  "jwks_uri": "https://idp.example.com/realms/acme/protocol/openid-connect/certs",
  "end_session_endpoint": "https://idp.example.com/realms/acme/protocol/openid-connect/logout",
  "code_challenge_methods_supported": ["S256"],
  "id_token_signing_alg_values_supported": ["RS256", "ES256"]
}
```

Gracias a esto, una librería cliente solo necesita la URL del **issuer** (también llamada *authority*) para descubrir todo lo
demás.

### 6.4 Issuer
El **issuer** es la URL que identifica de forma única a quien emite los tokens. Aparece en el claim `iss` de cada token y
debe coincidir **exactamente** con el valor configurado en quien valida.

---

## 7. JSON Web Token (JWT)

### 7.1 Familia JOSE
- **JWT** (RFC 7519): formato de *claims* en JSON.
- **JWS** (RFC 7515): JWT **firmado** (el caso habitual).
- **JWE** (RFC 7516): JWT **cifrado** (menos común).
- **JWK** (RFC 7517): formato JSON para representar claves (§8).
- **JWA** (RFC 7518): lista de algoritmos.

Cuando se dice “JWT” casi siempre se quiere decir “JWS con claims JSON”.

### 7.2 Estructura
Tres partes en Base64URL separadas por puntos:

```
eyJhbGciOiJSUzI1NiIsImtpZCI6ImsxIn0 . eyJzdWIiOiI4ZjNjIiwiaXNzIjoi... . SflKxwRJSMeKKF2QT4fwpMeJf36...
└──────────── header ────────────┘   └──────────── payload ──────────┘   └──────── signature ────────┘
```

**Header** (decodificado):
```json
{ "alg": "RS256", "typ": "JWT", "kid": "k1" }
```
- `alg`: algoritmo de firma.
- `kid` (*key id*): qué clave del emisor se usó. Clave para la rotación (§8).

**Payload** (decodificado):
```json
{
  "iss": "https://idp.example.com/realms/acme",
  "sub": "8f3c2a1e-...",
  "aud": "orders-api",
  "exp": 1764950400,
  "iat": 1764950100,
  "nbf": 1764950100,
  "email": "alice@acme.com",
  "email_verified": true,
  "name": "Alice",
  "roles": ["admin"]
}
```

**Signature**:
```
RSA_SHA256_sign( clave_privada, base64url(header) + "." + base64url(payload) )
```

### 7.3 Claims registrados

| Claim | Nombre | Significado |
|---|---|---|
| `iss` | Issuer | Quién emitió el token |
| `sub` | Subject | Identificador **estable y único** del usuario dentro del issuer |
| `aud` | Audience | Para quién está destinado el token |
| `exp` | Expiration | Instante (segundos Unix) a partir del cual es inválido |
| `nbf` | Not Before | Instante antes del cual no es válido |
| `iat` | Issued At | Cuándo se emitió |
| `jti` | JWT ID | Identificador único del token (útil contra reutilización) |

Claims OIDC frecuentes: `name`, `email`, `email_verified`, `preferred_username`, `nonce`, `auth_time`, `amr` (métodos de
autenticación usados), `azp` (parte autorizada).

Claims propietarios habituales: roles (`realm_access.roles` en Keycloak, `roles` en Entra, `groups` en Okta), dominio
(`hd` en Google Workspace), tenant (`tid` en Entra).

> **¿Por qué identificar por `sub` y no por `email`?** El email puede cambiar o reasignarse a otra persona. El `sub` es
> estable. El identificador global correcto es el par `(iss, sub)`.

### 7.4 Validación de un JWT: el algoritmo completo
Quien recibe un JWT (normalmente el Resource Server) debe:

1. **Parsear** las tres partes y decodificar el header.
2. **Comprobar `alg`** contra una **lista blanca** configurada (nunca confiar en lo que dice el token).
3. **Obtener la clave pública** correspondiente al `kid` desde el JWKS del issuer de confianza.
4. **Verificar la firma**. Si falla → rechazar.
5. **Validar `iss`**: igual al issuer esperado.
6. **Validar `aud`**: contiene mi identificador. Sin esto, un token emitido para *otra* aplicación del mismo IdP me serviría.
7. **Validar tiempos**: `exp` > ahora, `nbf` ≤ ahora, con un pequeño margen (*leeway*, p. ej. 30 s) por desfase de relojes.
8. **Exigir claims obligatorios**, como `sub`.
9. Aplicar **reglas propias**: dominio permitido, `email_verified`, etc.

Solo entonces se construye el *principal* y se pasa a la autorización.

### 7.5 Ventajas e inconvenientes del JWT autocontenido
- ✅ Validación **local** y rápida: no hay llamada al IdP por petición.
- ✅ Escala horizontalmente: no hay estado de sesión compartido.
- ❌ **No se puede revocar** fácilmente: un token es válido hasta `exp`. Mitigación: access tokens cortos (5–15 min) y
  refresh tokens revocables.
- ❌ Puede crecer mucho si se meten demasiados claims (cabeceras HTTP grandes).
- ❌ Su contenido es legible: **no poner secretos** en el payload.

---

## 8. JWK y JWKS: publicar claves públicas

### 8.1 El problema
El Resource Server necesita la **clave pública** del IdP para verificar firmas. ¿Cómo la obtiene? ¿Y qué pasa cuando el IdP
cambia de clave?

### 8.2 JWK (JSON Web Key)
Representación de una clave criptográfica en JSON. Una clave pública RSA:

```json
{
  "kty": "RSA",
  "kid": "k1",
  "use": "sig",
  "alg": "RS256",
  "n": "0vx7agoebGcQSuuPiLJXZptN9nndrQmbXEps2aiAFbWhM78LhWx4cbbf...",
  "e": "AQAB"
}
```

| Campo | Significado |
|---|---|
| `kty` | Tipo de clave: `RSA`, `EC`, `OKP` |
| `kid` | Identificador de la clave |
| `use` | Uso: `sig` (firma) o `enc` (cifrado) |
| `alg` | Algoritmo previsto |
| `n`, `e` | Módulo y exponente públicos RSA (en EC serían `crv`, `x`, `y`) |

### 8.3 JWKS (JSON Web Key Set)
Un documento con **varias** JWK, publicado por el IdP en la URL `jwks_uri` del discovery:

```json
{ "keys": [ { "kid": "k1", ... }, { "kid": "k2", ... } ] }
```

### 8.4 Cómo se usa
```
JWT llega ─▶ leer header.kid = "k2"
          ─▶ ¿tengo "k2" en caché? no ─▶ GET jwks_uri ─▶ guardar en caché
          ─▶ verificar firma con la clave "k2"
```

### 8.5 Rotación de claves
Las claves de firma deben cambiarse periódicamente (o de urgencia si se comprometen). Gracias al JWKS:
1. El IdP **publica** la nueva clave `k2` junto a la antigua `k1`.
2. Empieza a firmar con `k2`.
3. Los tokens viejos (firmados con `k1`) siguen validando hasta que caducan.
4. El IdP **retira** `k1`.

Los consumidores no necesitan redeploy: el `kid` desconocido provoca una recarga del JWKS.

### 8.6 Consideraciones de seguridad
- El JWKS **debe** obtenerse por **HTTPS** desde una URL **configurada** (no desde una URL indicada en el propio token,
  como el header `jku`): quien controla el JWKS controla qué tokens son válidos.
- Cachear con un tiempo de vida razonable (minutos) para no saturar al IdP y tolerar caídas breves.

---

## 9. El flujo Authorization Code + PKCE paso a paso

Es el flujo recomendado hoy (OAuth 2.1 lo hace obligatorio) para cualquier aplicación con usuario, incluidas SPAs y móviles.

### 9.1 Diagrama de secuencia

```
 Usuario     Navegador/SPA                    IdP (Authorization Server)          API (Resource Server)
   │              │                                       │                                 │
   │ abre la app  │                                       │                                 │
   │─────────────▶│ 1. genera code_verifier, state, nonce │                                 │
   │              │    code_challenge = SHA256(verifier)  │                                 │
   │              │ 2. redirect ─────────────────────────▶│ /authorize                      │
   │              │                                       │ 3. ¿sesión SSO? si no, login    │
   │◀─────────────────────── formulario de login ─────────│                                 │
   │── credenciales + MFA ───────────────────────────────▶│                                 │
   │              │◀──────── 4. redirect ?code=…&state=… ─│                                 │
   │              │ 5. comprueba state                    │                                 │
   │              │ 6. POST /token (code + verifier) ────▶│ 7. SHA256(verifier)==challenge? │
   │              │◀──── 8. access_token, id_token, refresh_token                           │
   │              │ 9. valida id_token (firma, nonce…)    │                                 │
   │              │ 10. GET /api/... Authorization: Bearer <access_token> ─────────────────▶│
   │              │                                       │◀── 11. JWKS (cacheado) ─────────│
   │              │◀───────────────────────────────────────────── 12. 200 / 401 / 403 ──────│
```

### 9.2 Paso 1–2: petición de autorización
La aplicación redirige el navegador a:

```
GET https://idp.example.com/authorize
    ?response_type=code
    &client_id=my-spa
    &redirect_uri=https://app.example.com/
    &scope=openid%20profile%20email
    &state=af0ifjsldkj
    &nonce=n-0S6_WzA2Mj
    &code_challenge=E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM
    &code_challenge_method=S256
```

| Parámetro | Para qué sirve |
|---|---|
| `response_type=code` | Pide un **código de autorización**, no un token directamente |
| `client_id` | Qué aplicación registrada pide acceso |
| `redirect_uri` | A dónde volver; debe coincidir **exactamente** con una registrada (evita robar el código redirigiéndolo a un atacante) |
| `scope` | Qué se solicita; `openid` activa OIDC |
| `state` | Valor aleatorio anti-CSRF (§9.5) |
| `nonce` | Valor aleatorio que volverá dentro del ID token: liga token y petición, evita *replay* |
| `code_challenge` / `_method` | PKCE (§9.4) |

### 9.3 Pasos 3–4: autenticación y vuelta
El IdP autentica al usuario (o reutiliza su sesión SSO sin preguntar) y redirige a:

```
https://app.example.com/?code=SplxlOBeZQQYbYS6WxSbIA&state=af0ifjsldkj
```

El **código de autorización** es de **un solo uso** y caduca en segundos. Por sí mismo no da acceso a nada.

### 9.4 PKCE (Proof Key for Code Exchange, RFC 7636)
**Problema que resuelve:** una SPA no puede guardar un `client_secret` (cualquiera puede leer el código JavaScript). Sin
secreto, si un atacante intercepta el `code` (extensión maliciosa, app que registra el mismo esquema de URL en un móvil,
logs…), podría canjearlo él mismo.

**Solución:**
1. El cliente genera un secreto aleatorio de un solo uso, el **`code_verifier`** (43–128 caracteres).
2. Calcula **`code_challenge = BASE64URL(SHA-256(code_verifier))`** y lo envía en `/authorize`.
3. El IdP guarda el challenge asociado al código.
4. Al canjear el código, el cliente envía el **verifier original**.
5. El IdP recalcula el hash y comprueba que coincide.

Como el hash es irreversible, ver el challenge no permite deducir el verifier. Solo quien inició el flujo puede terminarlo.
El método `plain` (sin hash) existe pero no debe usarse: siempre **`S256`**.

### 9.5 `state`: protección CSRF
Sin `state`, un atacante podría hacer que tu navegador complete un login con **su** código (*login CSRF*), y acabarías
operando en la cuenta del atacante. El cliente guarda `state` antes de redirigir y, a la vuelta, **rechaza** respuestas cuyo
`state` no coincida. A menudo `state` también transporta (o referencia) la ruta a la que volver tras el login; esa ruta debe
validarse para no crear un *open redirect*.

### 9.6 Pasos 6–8: canje del código

```http
POST /token HTTP/1.1
Host: idp.example.com
Content-Type: application/x-www-form-urlencoded

grant_type=authorization_code
&code=SplxlOBeZQQYbYS6WxSbIA
&redirect_uri=https://app.example.com/
&client_id=my-spa
&code_verifier=dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk
```

Respuesta:

```json
{
  "access_token": "eyJhbGciOi...",
  "id_token": "eyJhbGciOi...",
  "refresh_token": "8xLOxBtZp8...",
  "token_type": "Bearer",
  "expires_in": 300
}
```

### 9.7 Pasos 10–12: uso del token
El cliente envía el access token en cada llamada; la API lo valida (§7.4) y responde:
- **401 Unauthorized** → no autenticado: falta el token o no es válido.
- **403 Forbidden** → autenticado, pero sin permiso para esa acción.

---

## 10. Tipos de cliente y flujos obsoletos

### 10.1 Cliente público vs. confidencial
- **Confidencial**: puede guardar un secreto de forma segura (un backend en un servidor). Se autentica ante el IdP con
  `client_secret` o, mejor, con una clave privada (`private_key_jwt`) o mTLS.
- **Público**: no puede guardar secretos (SPA, app móvil, CLI). Debe usar **PKCE**.

Algunos IdPs exigen un `client_secret` incluso a clientes que usan PKCE; si ese secreto acaba en un navegador **deja de ser
secreto**, y la seguridad debe apoyarse en otras restricciones (audiencia, dominios permitidos, redirect URIs).

### 10.2 Por qué el Implicit Flow está obsoleto
El antiguo *implicit flow* devolvía el access token directamente en el fragmento de la URL (`#access_token=…`). Problemas:
el token queda en el historial, en cabeceras *Referer*, expuesto a extensiones, y no hay forma de ligarlo al cliente. PKCE
hizo posible usar Authorization Code en SPAs, y OAuth 2.0 Security BCP y OAuth 2.1 desaconsejan/eliminan implicit.

### 10.3 Patrón BFF (Backend For Frontend)
Alternativa aún más estricta: un backend propio del frontend actúa como **cliente confidencial**, guarda los tokens en el
servidor y al navegador solo le da una **cookie de sesión** `HttpOnly`. El JavaScript nunca toca los tokens. Más seguro
frente a XSS, a cambio de más infraestructura.

Guardar los tokens solo en memoria no basta: un script inyectado tiene los mismos permisos que la aplicación y puede
pedir tokens nuevos al IdP por su cuenta. Por eso RFC 10017 (*OAuth 2.0 for Browser-Based Applications*, BCP 212, 2026)
recomienda el BFF para aplicaciones de negocio. Es el patrón que usa Mason (§15).

---

## 11. Ciclo de vida de la sesión

### 11.1 Duraciones típicas
| Elemento | Duración típica |
|---|---|
| Código de autorización | 30–60 s, un solo uso |
| Access token | 5–60 min |
| Refresh token | Horas a días; a menudo con caducidad por inactividad |
| Sesión SSO en el IdP | Horas (configurable por la organización) |

### 11.2 Refresh token
Cuando el access token caduca, el cliente pide otro sin intervención del usuario:

```http
POST /token
grant_type=refresh_token&refresh_token=8xLOxBtZp8...&client_id=my-spa
```

- **Rotación de refresh tokens**: cada uso devuelve un refresh token **nuevo** e invalida el anterior. Si un refresh token
  viejo se reutiliza, el IdP detecta el robo y revoca toda la familia.
- `offline_access` es el scope OIDC para solicitarlo.

### 11.3 Renovación silenciosa
- **Con refresh token**: llamada directa a `/token` (lo recomendado hoy).
- **Con iframe oculto** (`prompt=none`): técnica antigua que depende de cookies de terceros, cada vez más bloqueadas por los
  navegadores.
- **Re-login por redirección**: si no hay refresh token, se redirige al IdP; si su sesión SSO sigue viva, vuelve con un código
  sin mostrar formulario. El usuario solo nota una recarga.

### 11.4 Manejo de 401 en el cliente
Patrón habitual: ante un 401, intentar **una** renovación y reintentar la petición **una** vez; si vuelve a fallar, enviar al
login. Limitar a un reintento evita bucles infinitos.

### 11.5 Logout
Cerrar sesión tiene varias capas:
1. Borrar los tokens del cliente.
2. Cerrar la sesión en el IdP (**RP-Initiated Logout**: redirigir a `end_session_endpoint` con un
   `post_logout_redirect_uri` registrado). Si no se hace, el siguiente login será silencioso gracias al SSO.
3. Opcionalmente, revocar el refresh token.

---

## 12. Dónde guardar los tokens en el navegador

| Lugar | Persiste al recargar | Accesible desde JS | Riesgo principal |
|---|---|---|---|
| `localStorage` | Sí, indefinidamente | Sí | **XSS**: cualquier script inyectado roba el token |
| `sessionStorage` | Solo en esa pestaña | Sí | XSS (algo menor exposición) |
| **Memoria** (variable JS) | No | Solo el propio código | XSS activo mientras la página está abierta; se pierde al recargar |
| Cookie `HttpOnly; Secure; SameSite` | Sí | **No** | **CSRF** si no se protege; requiere backend (BFF) |

Conceptos:
- **XSS (Cross-Site Scripting)**: un atacante consigue ejecutar JavaScript en tu página. Puede leer todo lo que JS pueda leer.
- **CSRF (Cross-Site Request Forgery)**: otro sitio hace que tu navegador envíe una petición a tu aplicación con tus
  cookies. Los tokens en cabecera `Authorization` no son vulnerables a CSRF (el navegador no los añade solo); las cookies sí
  (mitigación: `SameSite`, tokens anti-CSRF).

Compromiso habitual en SPAs sin BFF: **tokens en memoria** y solo los datos efímeros del login en curso (`state`,
`code_verifier`) en `sessionStorage`, porque deben sobrevivir a la redirección al IdP. Al recargar, la sesión SSO del IdP
restaura la sesión sin pedir credenciales. (Mason ya no hace esto: usa un BFF, así que en el navegador no hay tokens, solo
una cookie `HttpOnly`; ver §10.3 y §15.)

---

## 13. Autorización: roles y permisos

### 13.1 Modelos
- **RBAC (Role-Based Access Control)**: permisos asignados a roles; usuarios con roles. Ej.: `admin`, `editor`.
- **ABAC (Attribute-Based)**: decisiones según atributos (departamento, hora, propiedad del recurso).
- **ReBAC (Relationship-Based)**: según relaciones (“es miembro del equipo dueño de este recurso”). Popularizado por
  Google Zanzibar.

### 13.2 ¿Roles en el IdP o en la aplicación?
- **En el IdP (claims del token)**: centralizado, útil para roles globales (“administrador de la plataforma”). Pero cada
  cambio requiere tocar el IdP, el token crece y los cambios no se aplican hasta el siguiente token.
- **En la aplicación (base de datos propia)**: ideal para permisos de dominio finos (“owner del equipo X”), gestionables
  por los propios usuarios desde la aplicación.

Lo más común es un **modelo híbrido**: el IdP dice *quién eres* y algún rol global; la aplicación decide el resto.

### 13.3 Principios
- **La autorización se decide en el servidor.** El frontend puede ocultar botones, pero eso es solo UX: cualquiera puede
  llamar a la API directamente.
- **Mínimo privilegio**: conceder solo lo necesario.
- **Fail closed**: ante duda o configuración incompleta, denegar.
- **Datos verificados**: un claim como `email` solo debe usarse para decisiones de seguridad si `email_verified` es verdadero.

### 13.4 Aprovisionamiento de usuarios
- **JIT (Just-In-Time) provisioning**: la aplicación crea el registro del usuario la primera vez que llega con un token válido.
  Sencillo, pero no se puede referenciar a alguien que nunca ha entrado.
- **SCIM**: protocolo estándar para que el IdP **empuje** altas/bajas de usuarios y grupos a las aplicaciones.

---

## 14. Ataques típicos y sus defensas

| Ataque | Descripción | Defensa |
|---|---|---|
| `alg: none` | Token sin firma aceptado como válido | Lista blanca de algoritmos |
| Algorithm confusion | Se cambia `RS256` por `HS256` y se firma con la clave **pública** como secreto HMAC | Solo algoritmos asimétricos; no dejar que el token elija |
| Token de otra app | Token válido del mismo IdP pero para otra audiencia | Validar `aud` |
| Token de otro IdP/tenant | Token de un issuer no confiable | Validar `iss` exacto; no aceptar alias multi-tenant genéricos |
| Robo del código | Interceptación del `code` en la redirección | PKCE + redirect URIs exactas |
| Login CSRF | Forzar a la víctima a iniciar sesión con la cuenta del atacante | `state` |
| Replay del ID token | Reutilizar un ID token antiguo | `nonce`, `exp` |
| Robo por XSS | Script inyectado lee el token | No usar `localStorage`; CSP; BFF |
| JWKS falso | Hacer que el validador descargue claves del atacante | JWKS fijo por configuración y por HTTPS; ignorar `jku`/`x5u` |
| Oráculo de errores | Mensajes detallados ayudan a fabricar tokens | Respuesta genérica (“Invalid token”); detalle solo en logs |
| Open redirect | Usar el parámetro de vuelta para enviar a un sitio malicioso | Aceptar solo rutas relativas internas |
| Desfase de relojes | Tokens recién emitidos rechazados por `nbf/iat` | *Leeway* pequeño (≈30 s) |

---

## 15. Caso práctico: cómo lo aplica Mason

Todo lo anterior es teoría general. Así se concreta en este proyecto (detalles operativos en [`auth.md`](auth.md)):

| Concepto | Decisión en Mason |
|---|---|
| IdP | Externo e intercambiable: Keycloak (desarrollo), Entra ID, Okta, Google Workspace |
| Protocolo | OIDC, flujo **Authorization Code + PKCE (S256)** con patrón **BFF** (§10.3, RFC 10017): `services/catalog` es un cliente **confidencial** (`mason-portal` + secreto) |
| Frontend | Sin librería OIDC ni tokens: pregunta `GET /me` y, si no hay sesión, navega a `/api/auth/login` (`ui/src/auth/auth.ts`) |
| Token que valida la API | Access token JWT al iniciar sesión (ID token solo con Google, restringido por dominio `hd`); los scripts y la CI pueden seguir enviando `Bearer` |
| Validación | PyJWT + JWKS cacheado 5 min; valida firma, `iss`, `aud`, `exp`, exige `sub`; leeway 30 s (`adapters/outbound/auth/oidc.py`) |
| Algoritmos | Solo asimétricos (`RS*`, `ES*`, `PS256`); `HS*` y `none` rechazados |
| JWKS | Obligatoriamente HTTPS salvo localhost |
| Almacenamiento | Los tokens **nunca llegan al navegador**. El navegador solo tiene una cookie `HttpOnly; Secure; SameSite=Lax` (`__Host-mason_session`); en Postgres se guarda su hash. `state`, `nonce` y `code_verifier` viven en el servidor |
| Sesión | Caduca tras 60 min sin actividad u 8 h en total; logout borra la sesión al instante y cierra la del IdP (RP-Initiated Logout); 401 → volver a `/api/auth/login` |
| CSRF | Cookie `SameSite=Lax` + cabecera `X-Mason-CSRF` obligatoria en escrituras con cookie |
| Identidad interna | `sub` del token → `Principal` |
| Aprovisionamiento | JIT: el usuario se registra en su primer acceso |
| Autorización | Híbrida: *platform admin* desde el IdP (rol/grupo/email verificado); equipos y owners en la BD de Mason |
| Errores | 401 genérico (“Invalid token” / “Session expired”); 403 con motivo de negocio; un login fallido vuelve con `?auth_error`, el motivo solo en logs |
| Principio | *Fail closed*: configuración incompleta → no arranca o deniega |

---

## 16. Glosario

| Término | Definición |
|---|---|
| **Access token** | Credencial de corta duración para llamar a una API |
| **Audience (`aud`)** | Destinatario previsto de un token |
| **Authority** | URL base del IdP usada por los clientes; equivale al issuer |
| **Authorization Code** | Código temporal y de un solo uso que se canjea por tokens |
| **Authorization Server** | Componente que autentica y emite tokens (el IdP en OAuth) |
| **Bearer token** | Token que concede acceso a quien lo porte |
| **BFF** | Backend For Frontend: backend que guarda tokens y da cookie al navegador |
| **Claim** | Afirmación (par clave-valor) dentro de un token |
| **Client ID** | Identificador público de una aplicación registrada en el IdP |
| **Client secret** | Secreto de un cliente confidencial |
| **CSRF** | Ataque que fuerza peticiones desde el navegador de la víctima |
| **Discovery** | Documento `.well-known/openid-configuration` con los metadatos del IdP |
| **Grant** | Mecanismo por el que un cliente obtiene un token |
| **ID token** | JWT de OIDC que describe la autenticación, dirigido al cliente |
| **IdP** | Identity Provider: sistema que autentica y emite identidades |
| **Issuer (`iss`)** | Identificador del emisor del token |
| **JIT provisioning** | Alta del usuario en la app en su primer login |
| **JWK / JWKS** | Clave en formato JSON / conjunto de claves públicas publicado por el IdP |
| **JWT / JWS / JWE** | Token JSON / firmado / cifrado |
| **`kid`** | Identificador de la clave usada para firmar |
| **Leeway** | Margen de tolerancia por desfase de relojes |
| **MFA** | Autenticación con varios factores |
| **Nonce** | Valor aleatorio que liga una petición con el ID token resultante |
| **OAuth 2.0** | Protocolo de autorización delegada |
| **OIDC** | OpenID Connect: capa de identidad sobre OAuth 2.0 |
| **PKCE** | Mecanismo que prueba que quien canjea un código es quien lo pidió |
| **Principal** | Representación interna del usuario autenticado en el servidor |
| **RBAC / ABAC / ReBAC** | Control de acceso por roles / atributos / relaciones |
| **Realm / Tenant** | Espacio aislado de usuarios y configuración en un IdP |
| **Redirect URI** | URL registrada a la que el IdP devuelve al usuario |
| **Refresh token** | Credencial de larga duración para obtener nuevos access tokens |
| **Relying Party** | Aplicación que confía en un IdP OIDC |
| **Resource Server** | API que acepta access tokens |
| **SAML** | Protocolo de federación basado en XML, anterior a OIDC |
| **SCIM** | Protocolo de aprovisionamiento de usuarios entre IdP y aplicaciones |
| **Scope** | Permiso con nombre solicitado por el cliente |
| **SSO** | Single Sign-On: una autenticación sirve para varias aplicaciones |
| **State** | Valor aleatorio anti-CSRF en el flujo de autorización |
| **Subject (`sub`)** | Identificador estable del usuario dentro del issuer |
| **XSS** | Inyección de scripts en una página |

---

## 17. Preguntas de repaso

1. ¿Por qué OAuth 2.0 por sí solo no sirve para “iniciar sesión”? ¿Qué añade OIDC exactamente?
2. ¿Qué diferencia hay entre un ID token y un access token? ¿Cuál debería recibir una API?
3. Un JWT está en Base64URL. ¿Es confidencial su contenido? ¿Qué garantiza la firma y qué no?
4. ¿Por qué un IdP firma con RSA/ECDSA en lugar de HMAC? Describe el ataque de *algorithm confusion*.
5. Enumera los pasos para validar un JWT. ¿Qué pasaría si omitieras la validación de `aud`?
6. Explica cómo un JWKS y el `kid` permiten rotar claves sin desplegar de nuevo las APIs.
7. ¿Qué problema resuelve PKCE? ¿Por qué el `code_challenge` puede viajar por el navegador sin riesgo?
8. ¿Qué ataque evita el parámetro `state`? ¿Y el `nonce`?
9. Compara `localStorage`, memoria y cookie `HttpOnly` para guardar tokens frente a XSS y CSRF.
10. ¿Por qué no se puede revocar un JWT fácilmente y cómo se mitiga?
11. ¿Cuándo pondrías roles en el IdP y cuándo en la base de datos de la aplicación?
12. Si el usuario recarga la página y el token estaba solo en memoria, ¿por qué normalmente no tiene que volver a escribir su
    contraseña?

### Referencias
- RFC 6749 — OAuth 2.0 · RFC 6750 — Bearer Token Usage · RFC 7636 — PKCE
- RFC 7515/7517/7518/7519 — JWS, JWK, JWA, JWT
- OpenID Connect Core 1.0 y OpenID Connect Discovery 1.0
- RFC 9700 — OAuth 2.0 Security Best Current Practice · borrador OAuth 2.1
- RFC 8725 — JWT Best Current Practices
