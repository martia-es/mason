# Mason: todo el entorno local con un comando.
#
#   make dev     Postgres (Docker, persistente) + backend + UI   <- lo normal
#   make dev-mem igual pero con el backend en memoria (se pierde todo al parar)
#   make seed    (opcional) siembra datos de demo en un backend ya arrancado
#   make mock    solo la UI, con datos en memoria (no necesita backend)
#   make help    lista de comandos
#
# Los puertos se pueden cambiar:  make dev API_PORT=9000 UI_PORT=3000
# (8765 y no 8000 por defecto para no chocar con otros servicios locales.)

API_PORT ?= 8765
# Postgres en 5455 y no 5432/5433, que suelen estar ocupados (los comentarios en línea meten espacios en el valor).
PG_PORT  ?= 5455
UI_PORT  ?= 5173
API_URL  := http://localhost:$(API_PORT)
RUN_DIR  := .run
# Local development only: the test console (proxy) on, without sign-in, allowed to reach this machine.
DB_URL   := postgresql+psycopg://mason:mason@localhost:$(PG_PORT)/catalog
DB_ENV   := DATABASE_URL=$(DB_URL) MASON_AUTO_MIGRATE=true
KC_PORT  ?= 8180
COMPOSE  := POSTGRES_PORT=$(PG_PORT) KEYCLOAK_PORT=$(KC_PORT) docker compose -f infra/docker-compose.yml
DEV_ENV  := MASON_PROXY_ENABLED=true MASON_INSECURE_DEV=true MASON_PROXY_ALLOWED_NETWORKS=127.0.0.0/8

# `make dev` arranca con login (Keycloak, realm `mason`: alice/alice, bob/bob, root/root admin). Sin login: `make dev AUTH=off`.
AUTH     ?= oidc
ifeq ($(AUTH),oidc)
KC_ISSUER := http://localhost:$(KC_PORT)/realms/mason
AUTH_ENV  := MASON_AUTH_MODE=oidc MASON_OIDC_ISSUER=$(KC_ISSUER) MASON_OIDC_AUDIENCE=mason MASON_OIDC_JWKS_URL=$(KC_ISSUER)/protocol/openid-connect/certs MASON_OIDC_ADMIN_ROLE=mason-admin
UI_ENV    := VITE_AUTH=oidc VITE_OIDC_AUTHORITY=$(KC_ISSUER)
# Keycloak tarda ~20 s: sin esperar, la UI cargaría antes de que el IdP responda.
KC_START  := $(COMPOSE) up -d keycloak && printf "Esperando a Keycloak " && for i in $$(seq 1 120); do curl -sf $(KC_ISSUER)/.well-known/openid-configuration >/dev/null && break; printf "."; sleep 1; done; curl -sf $(KC_ISSUER)/.well-known/openid-configuration >/dev/null && echo " listo ($(KC_ISSUER))" || { echo " Keycloak no responde"; exit 1; }
else
KC_START  := true
endif

.DEFAULT_GOAL := help
.PHONY: help dev dev-mem db db-reset mock api seed install test check build stop clean

help: ## Muestra esta ayuda
	@echo "Uso: make <comando>   (API_PORT=$(API_PORT) UI_PORT=$(UI_PORT))\n"
	@grep -E '^[a-z-]+:.*## ' $(MAKEFILE_LIST) | awk 'BEGIN {FS = ":.*## "}; {printf "  \033[1m%-9s\033[0m %s\n", $$1, $$2}'

# ---------- dependencias (solo se reinstalan si cambian los lockfiles) ----------
ui/node_modules: ui/package-lock.json
	cd ui && npm install
	@touch $@

services/catalog/.venv: services/catalog/uv.lock
	cd services/catalog && uv sync
	@touch $@

install: ui/node_modules services/catalog/.venv ## Instala las dependencias de la UI y del backend

# ---------- ejecución ----------
db: ## Levanta Postgres en Docker (volumen persistente)
	$(COMPOSE) up -d --wait postgres

db-reset: ## Borra la base de datos local (volumen incluido)
	$(COMPOSE) down -v

dev: install db ## Postgres + backend + UI (los datos persisten; Ctrl+C apaga backend y UI). con login de Keycloak por defecto (AUTH=off lo desactiva)
	@$(KC_START)
	@for p in $(API_PORT) $(UI_PORT); do \
	  if lsof -ti tcp:$$p -sTCP:LISTEN >/dev/null 2>&1; then \
	    echo "El puerto $$p ya está en uso. Libéralo, usa 'make stop', o elige otro: make dev API_PORT=9000 UI_PORT=3000"; exit 1; \
	  fi; \
	done
	@mkdir -p $(RUN_DIR)
	@set -e; \
	( cd services/catalog && exec env $(DEV_ENV) $(DB_ENV) $(AUTH_ENV) uv run uvicorn catalog.main:app --port $(API_PORT) ) > $(RUN_DIR)/backend.log 2>&1 & \
	BACK=$$!; \
	trap 'kill $$BACK 2>/dev/null; wait $$BACK 2>/dev/null; echo "\nApagado."' EXIT INT TERM; \
	printf "Arrancando el backend en $(API_URL) "; \
	for i in $$(seq 1 60); do \
	  if curl -sf $(API_URL)/health >/dev/null 2>&1; then break; fi; \
	  if ! kill -0 $$BACK 2>/dev/null; then echo "\nEl backend no arrancó:"; tail -15 $(RUN_DIR)/backend.log; exit 1; fi; \
	  printf "."; sleep 0.5; \
	done; \
	curl -sf $(API_URL)/health >/dev/null || { echo "\nEl backend no responde. Mira $(RUN_DIR)/backend.log"; exit 1; }; \
	echo " listo"; \
	echo "\n  UI       http://localhost:$(UI_PORT)\n  Backend  $(API_URL)  (logs: $(RUN_DIR)/backend.log)\n"; \
	cd ui && $(UI_ENV) MASON_API_URL=$(API_URL) npx vite --mode api --port $(UI_PORT) --strictPort

dev-mem: install ## Como dev pero con el backend en memoria (vacío, no persiste)
	@for p in $(API_PORT) $(UI_PORT); do \
	  if lsof -ti tcp:$$p -sTCP:LISTEN >/dev/null 2>&1; then \
	    echo "El puerto $$p ya está en uso. Libéralo, usa 'make stop', o elige otro: make dev API_PORT=9000 UI_PORT=3000"; exit 1; \
	  fi; \
	done
	@mkdir -p $(RUN_DIR)
	@set -e; \
	( cd services/catalog && exec env $(DEV_ENV) uv run uvicorn catalog.main:app --port $(API_PORT) ) > $(RUN_DIR)/backend.log 2>&1 & \
	BACK=$$!; \
	trap 'kill $$BACK 2>/dev/null; wait $$BACK 2>/dev/null; echo "\nApagado."' EXIT INT TERM; \
	printf "Arrancando el backend en $(API_URL) "; \
	for i in $$(seq 1 60); do \
	  if curl -sf $(API_URL)/health >/dev/null 2>&1; then break; fi; \
	  if ! kill -0 $$BACK 2>/dev/null; then echo "\nEl backend no arrancó:"; tail -15 $(RUN_DIR)/backend.log; exit 1; fi; \
	  printf "."; sleep 0.5; \
	done; \
	curl -sf $(API_URL)/health >/dev/null || { echo "\nEl backend no responde. Mira $(RUN_DIR)/backend.log"; exit 1; }; \
	echo " listo"; \
	echo "\n  UI       http://localhost:$(UI_PORT)\n  Backend  $(API_URL)  (logs: $(RUN_DIR)/backend.log)\n"; \
	cd ui && MASON_API_URL=$(API_URL) npx vite --mode api --port $(UI_PORT) --strictPort

mock: install ## Solo la UI, con los datos en memoria del mock
	cd ui && npx vite --port $(UI_PORT) --strictPort

api: install db ## Solo el backend contra Postgres
	cd services/catalog && env $(DEV_ENV) $(DB_ENV) uv run uvicorn catalog.main:app --port $(API_PORT)

seed: ## Siembra datos de demo en un backend ya arrancado (con AUTH=oidc entra como root y añade a alice y bob a los equipos)
	cd ui && $(if $(KC_ISSUER),MASON_TOKEN_URL=$(KC_ISSUER)/protocol/openid-connect/token) MASON_API_URL=$(API_URL) node scripts/seed-backend.ts

# ---------- calidad ----------
test: install ## Tests de la UI y del backend
	cd ui && npm test
	cd services/catalog && uv run pytest -q

check: install ## Tipos + lint + tests + build de la UI
	cd ui && npm run typecheck && npm run lint && npm test && npm run build

build: install ## Build de producción de la UI (ui/dist)
	cd ui && npm run build

# ---------- limpieza ----------
stop: ## Para lo que *escuche* en API_PORT y UI_PORT (no toca al navegador)
	@for p in $(API_PORT) $(UI_PORT); do \
	  pids=$$(lsof -ti tcp:$$p -sTCP:LISTEN 2>/dev/null); \
	  if [ -n "$$pids" ]; then echo "Parando el puerto $$p (pid $$pids)"; kill $$pids; fi; \
	done

clean: ## Borra logs y el build de la UI (no toca node_modules)
	rm -rf $(RUN_DIR) ui/dist
