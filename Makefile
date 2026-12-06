# Mason: the entire local environment with one command.
#
#   make dev     Postgres (Docker, persistente) + backend + UI   <- lo normal
#   make dev-mem same, but with the backend in memory (everything is lost when stopped)
#   make seed    (optional) seed demo data into a running backend
#   make mock    UI only, with in-memory data (no backend required)
#   make help    list available commands
#
# Ports can be changed:  make dev API_PORT=9000 UI_PORT=3000
# (8765 instead of 8000 by default to avoid conflicts with other local services.)

API_PORT ?= 8765
# Postgres uses 5455 instead of 5432/5433, which are often busy (inline comments add spaces to the value).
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

# `make dev` starts with login (Keycloak, realm `mason`: alice/alice, bob/bob, root/root admin). Without login: `make dev AUTH=off`.
AUTH     ?= oidc
ifeq ($(AUTH),oidc)
KC_ISSUER := http://localhost:$(KC_PORT)/realms/mason
# The service is the OIDC client (Backend for Frontend): the browser only gets an HttpOnly cookie.
AUTH_ENV  := MASON_AUTH_MODE=oidc MASON_OIDC_ISSUER=$(KC_ISSUER) MASON_OIDC_AUDIENCE=mason MASON_OIDC_JWKS_URL=$(KC_ISSUER)/protocol/openid-connect/certs MASON_OIDC_ADMIN_ROLE=mason-admin \
             MASON_OIDC_CLIENT_ID=mason-portal MASON_OIDC_CLIENT_SECRET=mason-portal-dev-secret MASON_OIDC_REDIRECT_URI=http://localhost:$(UI_PORT)/api/auth/callback
UI_ENV    := VITE_AUTH=oidc
# Keycloak takes ~20 s: without waiting, the UI would load before the IdP responds.
KC_START  := $(COMPOSE) up -d keycloak && printf "Esperando a Keycloak " && for i in $$(seq 1 120); do curl -sf $(KC_ISSUER)/.well-known/openid-configuration >/dev/null && break; printf "."; sleep 1; done; curl -sf $(KC_ISSUER)/.well-known/openid-configuration >/dev/null && echo " listo ($(KC_ISSUER))" || { echo " Keycloak no responde"; exit 1; }
else
KC_START  := true
endif

.DEFAULT_GOAL := help
.PHONY: help dev dev-mem db db-reset mock api seed install test check build stop clean

help: ## Show this help
	@echo "Uso: make <comando>   (API_PORT=$(API_PORT) UI_PORT=$(UI_PORT))\n"
	@grep -E '^[a-z-]+:.*## ' $(MAKEFILE_LIST) | awk 'BEGIN {FS = ":.*## "}; {printf "  \033[1m%-9s\033[0m %s\n", $$1, $$2}'

# ---------- dependencies (reinstalled only when lockfiles change) ----------
ui/node_modules: ui/package-lock.json
	cd ui && npm install
	@touch $@

services/catalog/.venv: services/catalog/uv.lock
	cd services/catalog && uv sync
	@touch $@

install: ui/node_modules services/catalog/.venv ## Install UI and backend dependencies

# ---------- run ----------
db: ## Start Postgres in Docker (persistent volume)
	$(COMPOSE) up -d postgres
	@printf "Esperando a Postgres "; for i in $$(seq 1 60); do nc -z localhost $(PG_PORT) 2>/dev/null && break; printf "."; sleep 1; done; nc -z localhost $(PG_PORT) && echo " listo" || { echo " Postgres no responde"; exit 1; }

db-reset: ## Delete the local database (including its volume)
	$(COMPOSE) down -v

dev: install db ## Postgres + backend + UI (data persists; Ctrl+C stops backend and UI). Keycloak login by default (AUTH=off disables it)
	@$(KC_START)
	@for p in $(API_PORT) $(UI_PORT); do \
	  if lsof -ti tcp:$$p -sTCP:LISTEN >/dev/null 2>&1; then \
	    echo "Port $$p is already in use. Free it, run 'make stop', or choose another: make dev API_PORT=9000 UI_PORT=3000"; exit 1; \
	  fi; \
	done
	@mkdir -p $(RUN_DIR)
	@set -e; \
	( cd services/catalog && exec env $(DEV_ENV) $(DB_ENV) $(AUTH_ENV) uv run uvicorn catalog.main:app --port $(API_PORT) --reload --reload-dir src ) > $(RUN_DIR)/backend.log 2>&1 & \
	BACK=$$!; \
	trap 'kill $$BACK 2>/dev/null; wait $$BACK 2>/dev/null; echo "\nApagado."' EXIT INT TERM; \
	printf "Starting backend at $(API_URL) "; \
	for i in $$(seq 1 60); do \
	  if curl -sf $(API_URL)/health >/dev/null 2>&1; then break; fi; \
	  if ! kill -0 $$BACK 2>/dev/null; then echo "\nBackend failed to start:"; tail -15 $(RUN_DIR)/backend.log; exit 1; fi; \
	  printf "."; sleep 0.5; \
	done; \
	curl -sf $(API_URL)/health >/dev/null || { echo "\nBackend is not responding. Check $(RUN_DIR)/backend.log"; exit 1; }; \
	echo " listo"; \
	echo "\n  UI       http://localhost:$(UI_PORT)\n  Backend  $(API_URL)  (logs: $(RUN_DIR)/backend.log)\n"; \
	cd ui && $(UI_ENV) MASON_API_URL=$(API_URL) npx vite --mode api --port $(UI_PORT) --strictPort

dev-mem: install ## Like dev, but with the backend in memory (empty, not persistent)
	@for p in $(API_PORT) $(UI_PORT); do \
	  if lsof -ti tcp:$$p -sTCP:LISTEN >/dev/null 2>&1; then \
	    echo "Port $$p is already in use. Free it, run 'make stop', or choose another: make dev API_PORT=9000 UI_PORT=3000"; exit 1; \
	  fi; \
	done
	@mkdir -p $(RUN_DIR)
	@set -e; \
	( cd services/catalog && exec env $(DEV_ENV) uv run uvicorn catalog.main:app --port $(API_PORT) --reload --reload-dir src ) > $(RUN_DIR)/backend.log 2>&1 & \
	BACK=$$!; \
	trap 'kill $$BACK 2>/dev/null; wait $$BACK 2>/dev/null; echo "\nApagado."' EXIT INT TERM; \
	printf "Starting backend at $(API_URL) "; \
	for i in $$(seq 1 60); do \
	  if curl -sf $(API_URL)/health >/dev/null 2>&1; then break; fi; \
	  if ! kill -0 $$BACK 2>/dev/null; then echo "\nBackend failed to start:"; tail -15 $(RUN_DIR)/backend.log; exit 1; fi; \
	  printf "."; sleep 0.5; \
	done; \
	curl -sf $(API_URL)/health >/dev/null || { echo "\nBackend is not responding. Check $(RUN_DIR)/backend.log"; exit 1; }; \
	echo " listo"; \
	echo "\n  UI       http://localhost:$(UI_PORT)\n  Backend  $(API_URL)  (logs: $(RUN_DIR)/backend.log)\n"; \
	cd ui && MASON_API_URL=$(API_URL) npx vite --mode api --port $(UI_PORT) --strictPort

mock: install ## UI only, with the mock's in-memory data
	cd ui && npx vite --port $(UI_PORT) --strictPort

api: install db ## Backend only, using Postgres
	cd services/catalog && env $(DEV_ENV) $(DB_ENV) uv run uvicorn catalog.main:app --port $(API_PORT)

seed: ## Seed demo data into a running backend
	cd ui && MASON_API_URL=$(API_URL) node scripts/seed-backend.ts

# ---------- quality ----------
test: install ## Test the UI and backend
	cd ui && npm test
	cd services/catalog && uv run pytest -q

check: install ## UI types + lint + tests + build
	cd ui && npm run typecheck && npm run lint && npm test && npm run build

build: install ## Build the UI for production (ui/dist)
	cd ui && npm run build

# ---------- cleanup ----------
stop: ## Stop anything *listening* on API_PORT and UI_PORT (does not affect the browser)
	@for p in $(API_PORT) $(UI_PORT); do \
	  pids=$$(lsof -ti tcp:$$p -sTCP:LISTEN 2>/dev/null); \
	  if [ -n "$$pids" ]; then echo "Stopping port $$p (pid $$pids)"; kill $$pids; fi; \
	done

clean: ## Delete logs and the UI build (does not affect node_modules)
	rm -rf $(RUN_DIR) ui/dist
