# Mason: todo el entorno local con un comando.
#
#   make dev     backend (en memoria, vacío) + UI contra el backend   <- lo normal
#   make seed    (opcional) siembra datos de demo en un backend ya arrancado
#   make mock    solo la UI, con datos en memoria (no necesita backend)
#   make help    lista de comandos
#
# Los puertos se pueden cambiar:  make dev API_PORT=9000 UI_PORT=3000
# (8765 y no 8000 por defecto para no chocar con otros servicios locales.)

API_PORT ?= 8765
UI_PORT  ?= 5173
API_URL  := http://localhost:$(API_PORT)
RUN_DIR  := .run
# Local development only: the test console (proxy) on, without sign-in, allowed to reach this machine.
DEV_ENV  := MASON_PROXY_ENABLED=true MASON_INSECURE_DEV=true MASON_PROXY_ALLOWED_NETWORKS=127.0.0.0/8

.DEFAULT_GOAL := help
.PHONY: help dev mock api seed install test check build stop clean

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
dev: install ## Backend vacío + UI contra el backend (Ctrl+C lo apaga todo)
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

api: install ## Solo el backend en memoria (sin datos)
	cd services/catalog && env $(DEV_ENV) uv run uvicorn catalog.main:app --port $(API_PORT)

seed: ## Siembra datos de demo en un backend ya arrancado
	cd ui && MASON_API_URL=$(API_URL) node scripts/seed-backend.ts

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
