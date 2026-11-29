# Mason UI

Portal web de Mason: Vite + React 19 + TypeScript. Sustituye al mock estático (`../ui-mock`), con el mismo diseño.

```bash
npm install
npm run dev        # http://localhost:5173
npm test           # vitest (dominio, repositorio y recorridos de UI)
npm run typecheck && npm run lint && npm run build
```

## Cómo está montado

| Capa | Dónde | Qué hace |
|---|---|---|
| Rutas | `src/router.tsx` | Layouts anidados: `AppShell` (menú + breadcrumb) y `ApiLayout` (header y tabs de una API). Las pantallas poco usadas se cargan bajo demanda. |
| Datos | `src/data/` | `Repository` (interfaz) con una implementación en memoria sembrada con los datos del mock. TanStack Query la consume: caché, actualizaciones optimistas con rollback y refetch para confirmar. |
| Dominio | `src/domain/` | Reglas puras y sin React: lint, entornos y variables, parser de OpenAPI, ejemplos de código. Es lo más cubierto por tests. |
| Funcionalidades | `src/features/` | `console/` (Try API) y `environments/` (gestor de entornos, variables y secretos). |
| Páginas | `src/pages/` | Una por pantalla. |

Decisiones que conviene conocer:

- **Todas las tabs de una API comparten layout.** Header, menú lateral (siempre "Catalog") y breadcrumb salen de `ApiLayout`; solo cambia el contenido. Try API es la única que ocupa todo el ancho (`handle.raw`).
- **El estado vive en la URL** cuando es compartible: búsqueda del catálogo (`?q=`), endpoint elegido (`?sel=slug:índice`), versión (`?v=`), entorno (`?env=`).
- **Entornos en dos niveles.** Globales (`/environments`: descripción y protección de la consola) y por API (URL base y credenciales). Las variables y secretos son una matriz clave × entorno: crear una clave la crea en todos; crear un entorno rellena todas las claves. Un secreto guarda solo una referencia (`env://MASON_SECRET_…`).

## Conectar con el backend

Dos modos, con la misma UI:

```bash
npm run dev        # datos en memoria (los del mock); recargar reinicia todo

# 1. Arranca el catálogo (sin DATABASE_URL usa memoria y empieza vacío)
cd ../services/catalog && uv run uvicorn catalog.main:app --port 8000
# 2. Siembra datos de demo por su API real (una vez por arranque)
cd ../../ui && MASON_API_URL=http://localhost:8000 node scripts/seed-backend.ts
# 3. La UI contra el servicio
MASON_API_URL=http://localhost:8000 npm run dev:api
```

`MASON_API_URL` es donde escucha el servicio (por defecto `http://localhost:8000`, como en `infra/docker-compose.yml`); Vite reenvía `/api/*` allí.

**Qué va al servicio:** APIs y su ciclo de vida, versiones (con el sucesor como versión de la misma API), import de contratos (el servidor valida y sus errores se muestran), entornos globales (con su regla de consola) y por API (URL base con `{{KEY}}` y referencias a secretos), variables y secretos, equipos, dependencias y auditoría.

**Qué sigue en el navegador** (`localStorage`): solo el registro de envíos simulados, y únicamente con los datos en memoria. En modo API todo va al servicio.

La consola envía por el proxy del servicio (`/try`, `/try/stream`), que aplica la regla `readonly`, inyecta credenciales y audita; con los datos en memoria sigue simulando. Las políticas de lint se muestran en solo lectura (son código: `lint-policies.yaml`). Límites: la consola solo envía cuerpos JSON; en equipos, el "nombre" que se escribe al añadir a alguien es su *username* (subject), y esa persona debe haber entrado antes. La URL base se guarda con sus `{{KEY}}` y el servicio las rellena en cada petición.

El código vive en `src/data/http/` (`client`, `mappers`, `repository`) y se elige en `src/data/select.ts` según `VITE_DATA`.
