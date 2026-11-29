# Mason

**Mason es un portal interno de APIs con gobierno, potenciado por IA.** Ayuda a los equipos a construir y evolucionar APIs
de forma ordenada, y a toda la organización a descubrirlas, entenderlas y probarlas sin preguntar a nadie.

Visión, principios y fases: [`docs/vision-and-phases.md`](docs/vision-and-phases.md) (documento de referencia).
`docs/product-spec.md` es la especificación amplia anterior, solo como histórico.

## Estado

Reinicio desde cero (27 nov 2026). El código previo (Studio local y motor contract-first) se eliminó.
Se parte de la **fase 2: catálogo y portal de consumo**. Ya existe `services/catalog` (FastAPI hexagonal + PostgreSQL):
registro de APIs, importación de OpenAPI 3.1 con linter, versiones inmutables, ciclo de vida, búsqueda (APIs y endpoints),
documentación generada (JSON/HTML) y consola de pruebas con proxy (`docs/proxy.md`).

## Ejecutarlo

```bash
make dev    # backend + datos de demo + UI contra el backend → http://localhost:5173 (Ctrl+C lo apaga todo)
make mock   # solo la UI, con datos en memoria
make help   # resto de comandos: test, check, build, stop…
```

Necesita `node` y `uv`. Puertos configurables: `make dev API_PORT=9000 UI_PORT=3000`.

## Interfaz

- [`ui/`](ui/README.md): portal web real (Vite + React + TypeScript). Se ejecuta con datos en memoria hasta conectarlo a `services/catalog`.
- `ui-mock/`: mock estático original, conservado como referencia de diseño.

## Plan inmediato

1. Modelo de datos del catálogo (API, versión, responsable, estado del ciclo de vida, entorno, repo).
2. Backend multiusuario con persistencia y auth OIDC/SSO.
3. Importación de OpenAPI 3.1 al catálogo (vía de adopción, con validación y linter).
4. ~~Documentación generada y búsqueda.~~ (hecho)
5. ~~Consola de pruebas vía proxy~~ (hecho, apagado por defecto: ver `docs/proxy.md`).
6. ~~Auth OIDC/SSO y entidades `team`/`user`~~ (hecho, ver `docs/auth.md`).

## Puntos pendientes

Ver [`docs/pending.md`](docs/pending.md): limitaciones conocidas y lo que queda por hacer.

## Decisiones tomadas

- Decididos: self-hosted en Docker primero y solo REST/OpenAPI al inicio.
