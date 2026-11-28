# Mason — Visión y fases

> Borrador para discusión. Complementa `docs/product-spec.md` (especificación amplia) y `README.md` (estado actual).

## 1. Qué es Mason

**Mason es un portal interno de APIs con gobierno, potenciado por IA.** Ayuda a los equipos a construir y evolucionar APIs
de forma ordenada, y a toda la organización a descubrirlas, entenderlas y probarlas sin tener que preguntar a nadie.

No es un cliente de APIs (tipo Postman). Probar, simular y generar código son funciones al servicio del catálogo y del ciclo
de vida, no el producto.

### El problema

En grandes organizaciones, crear una API y hacerla utilizable por toda la empresa es difícil:

- Cada equipo diseña distinto: contratos inconsistentes, buenas prácticas desiguales.
- Evolucionar una API sin romper a sus consumidores exige disciplina que nadie puede vigilar a mano.
- Los consumidores no saben qué APIs existen, quién las mantiene ni cómo se usan (auth, ejemplos, límites).
- Cada API es "un mundo": su propia autenticación, secretos y particularidades.

### Principios

1. **El contrato es la fuente de verdad** (OpenAPI 3.1); código, mock, tests y documentación se derivan de él.
2. **Git es la fuente de verdad del trabajo**: cada API tiene un repo asociado. Mason no sustituye al IDE del desarrollador.
3. **Autodocumentada**: toda API publica lo necesario para usarla sin contactar a nadie. El responsable es el último recurso.
4. **Evolución sin breaking changes**: ningún cambio llega al catálogo sin pasar por el control de compatibilidad.
5. **IA con autonomía graduada**: actúa sola en lo reversible y de bajo riesgo; propone diffs/PRs en lo demás. Nunca
   modifica un contrato en silencio.
6. **Secretos fuera de Mason**: se referencian en un gestor externo; Mason no los almacena.

## 2. Usuarios

| Rol | Qué necesita |
|---|---|
| **Productor** (equipo que construye la API) | Crear/adoptar una API con buenas prácticas, evolucionarla sin romper, publicarla. |
| **Consumidor** (cualquier equipo de la organización) | Descubrir APIs, entender cómo usarlas, probarlas con credenciales válidas, saber a quién contactar. |
| **Plataforma / gobierno** | Definir políticas, ver el estado del catálogo, garantizar consistencia. |

## 3. Dos vías de entrada

- **APIs nuevas:** se diseñan en Mason (formularios, IA o editor de contrato), con plantilla y generación hexagonal.
- **APIs existentes:** se *adoptan*. Se importa su OpenAPI al catálogo; si no tienen contrato, la IA propone uno inferido
  desde código o tráfico, que el equipo revisa. Una vez adoptadas, se les aplican las mismas políticas y el mismo ciclo
  de vida que a las nuevas.

## 4. Capacidades de la plataforma

### 4.1 Catálogo
Registro único de APIs con: responsable (equipo y contacto), descripción, versión, estado del ciclo de vida
(`draft → published → deprecated → retired`), etiquetas, dependencias y repo asociado. Búsqueda y descubrimiento.

### 4.2 Gobierno
- Linter de diseño y políticas como código, configurables por organización.
- **Control de breaking changes** en cada cambio de contrato (diff semántico entre versiones).
- Versionado y política de deprecación, con aviso a consumidores.
- Responsable obligatorio por API, sincronizable con el directorio corporativo (SSO).

### 4.3 Portal del consumidor
- Documentación generada del contrato, con ejemplos y guías de autenticación.
- **Consola de pruebas** vía **proxy de Mason**: resuelve CORS, inyecta credenciales desde el gestor de secretos y deja
  auditoría de uso.
- Mock disponible para integrar antes de que la API esté desplegada.
- Datos de contacto del responsable visibles, como respaldo.

### 4.4 Ciclo de desarrollo del productor
- Repo git asociado a cada API (contrato, código, configuración de Mason).
- CI con los checks de gobierno (lint, breaking changes, contract tests).
- Editor web ligero para el contrato; el código se trabaja en el IDE habitual.
- Cambios de contrato mediante PR, generados a mano o por IA.

### 4.5 Autenticación y secretos
- Esquemas de auth declarados por API (API key, OAuth2, mTLS, etc.).
- Integración con gestores de secretos externos (Vault, secretos de cloud). Mason guarda solo referencias.
- Entornos por API (dev/staging/prod) con sus propias credenciales y URLs.

### 4.6 IA transversal
| Momento | Qué hace la IA | Autonomía |
|---|---|---|
| Diseño | Del lenguaje natural a contrato; sugiere mejoras de diseño. | Propone diff |
| Adopción | Infiere contratos de APIs existentes. | Propone, el equipo revisa |
| Evolución | Propone cambios compatibles; si no es posible, propone nueva versión mayor y plan de migración. | Propone PR |
| Mantenimiento | Detecta drift entre contrato e implementación; mantiene docs, ejemplos y tests al día. | Actúa solo en docs/tests; propone en el resto |
| Consumo | Ayuda al consumidor a escribir la integración y responde dudas sobre la API usando su documentación. | Autónoma (solo lectura) |

## 5. Fases

### Fase 1 — Cimientos *(hecha, en gran parte)*
Contrato OpenAPI 3.1, validación, mock determinista, generador hexagonal, contract tests, linter de diseño, Studio local.
**Límite actual:** un usuario, local, sin catálogo, sin ciclo de vida, sin IA operativa.

### Fase 2 — Catálogo y portal de consumo
Servicio multiusuario con SSO. Catálogo con responsable, versiones y estado. Documentación y consola de pruebas con
proxy. Importación de APIs existentes (vía de adopción, sin IA aún).
**Resultado:** una organización puede publicar APIs y otros equipos las pueden encontrar y probar.

### Fase 3 — Gobierno y evolución segura
Repo git por API y CI de Mason. Políticas como código. Control de breaking changes. Ciclo de vida y deprecación con
notificación a consumidores. Integración con gestores de secretos.
**Resultado:** las APIs evolucionan sin romper a nadie y bajo las mismas reglas.

### Fase 4 — IA operativa
Asistente de diseño y de evolución (diffs/PRs). Inferencia de contratos para adopción. Detección de drift. Asistente para
consumidores.
**Resultado:** desarrollo ágil sin perder las buenas prácticas.

### Fase 5 — Agentes y ecosistema de IA
Agentes y servidores MCP como recursos de primera clase del catálogo. Playground multi-modelo, evals y trazas
(OpenTelemetry). Analítica de uso y costes.

> El orden de las fases 4 y 5 es discutible; la IA puede adelantarse si aporta valor antes de que el gobierno esté completo.

## 6. Qué cambia respecto al producto actual

| Hoy | Objetivo |
|---|---|
| Local, un usuario | Servicio de equipo con SSO y catálogo central |
| El proyecto es una carpeta | El proyecto es un repo git conectado al catálogo |
| Probar = mock/servicio propio | Probar vía proxy, con auth y secretos gestionados |
| Studio como producto | Studio como cliente del portal |
| Sin ciclo de vida | Versiones, estados, deprecación y ownership |
| IA solo en roadmap | IA integrada en cada etapa, con autonomía graduada |

## 7. Preguntas abiertas

1. **Cuña de entrada:** ¿qué tipo de organización y equipo adoptan primero? (afecta a qué fase 2 construimos).
2. **Modelo de despliegue:** hosted, self-hosted o ambos. Con proxy y secretos de por medio, probablemente self-hosted
   primero en grandes organizaciones.
3. **Proxy:** alcance de la auditoría, límites de uso y protección frente a abuso.
4. **Alcance de las APIs:** ¿solo REST/OpenAPI al principio, o también async (AsyncAPI), gRPC, GraphQL?
5. **Integración con lo existente:** ¿convivir con gateways (Kong, Apigee…) y portales (Backstage) o sustituirlos?
6. **Qué se hace con el código generado** para APIs adoptadas: ¿solo contrato y gobierno, o también scaffolding?
7. **Modelo comercial** y qué parte es abierta.
