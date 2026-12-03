SHELL := /bin/bash
.DEFAULT_GOAL := help

# Local ports & addresses
VITE_PORT ?= 5173
PREVIEW_PORT ?= 4173
API_PORT ?= 8080
# Avoid collisions if a host Postgres/Redis/Valkey already occupies 5432/6379
DB_PORT ?= $(shell if lsof -nP -iTCP:5432 -sTCP:LISTEN 2>/dev/null | grep -vqE '^(COMMAND|com\.docke)'; then echo 5433; else echo 5432; fi)
REDIS_PORT ?= $(shell if lsof -nP -iTCP:6379 -sTCP:LISTEN 2>/dev/null | grep -vqE '^(COMMAND|com\.docke)'; then echo 6380; else echo 6379; fi)

# Live backend settings (used by dev-live, api, api-seed)
API_URL ?= http://localhost:$(API_PORT)
OIDC_ISSUER ?= $(API_URL)
OIDC_CLIENT_ID ?= csp-console
AUTH_SERVER_ENABLED ?= true
JWT_SECRET ?= local-development-secret-at-least-32-chars
# OTP echo / fixed code are opt-in per developer (export OTP_ECHO=true in
# your own shell when you need them). They are never defaulted here: a
# fixed code in the repo hands every member account to anyone who reads it.

# Cloudflare settings
CF_PROJECT ?= civil-servant-protect

# Detect `docker compose` plugin vs standalone `docker-compose`
COMPOSE := $(shell if docker compose version >/dev/null 2>&1; then echo "docker compose"; else echo "docker-compose"; fi)

.PHONY: help install dev demo dev-live build preview typecheck bundle run-bundle docker-bundle \
	test test-csv test-smoke test-phase4 test-layout test-a11y \
	services-up services-test-up services-s3-up services-down services-reset services-ps services-logs \
	api-check-java api api-seed test-api \
	mobile-install mobile-typecheck mobile-start \
	cf-login cf-dev cf-deploy cf-pages-deploy clean

help: ## Show available targets
	@echo "Civil Servant Protect — local development & Cloudflare deployment"
	@echo ""
	@grep -E '^[a-zA-Z0-9_-]+:.*?## .*$$' $(MAKEFILE_LIST) | \
		awk 'BEGIN {FS = ":.*?## "}; {printf "  \033[36m%-18s\033[0m %s\n", $$1, $$2}'

install: ## Install frontend npm dependencies
	npm install

demo: dev ## Alias for `make dev` (fixture demo, no backend needed)

dev: ## Run local frontend in fixture demo mode (no backend/Docker required)
	VITE_API_URL= npx vite --port $(VITE_PORT) --host

dev-live: ## Run local frontend wired to local API + Spring Auth Server
	VITE_API_URL=$(API_URL) \
	VITE_OIDC_ISSUER=$(OIDC_ISSUER) \
	VITE_OIDC_CLIENT_ID=$(OIDC_CLIENT_ID) \
	npx vite --port $(VITE_PORT) --host

bundle: ## Build same-origin SPA and embed it into api/src/main/resources/static
	VITE_API_URL=same-origin \
	VITE_OIDC_ISSUER=same-origin \
	VITE_OIDC_CLIENT_ID=$(OIDC_CLIENT_ID) \
	npm run build
	rm -rf api/src/main/resources/static
	mkdir -p api/src/main/resources/static
	cp -R dist/. api/src/main/resources/static/

build: ## Typecheck and build production bundle into dist/
	npm run build

preview: build ## Preview the production dist/ bundle locally
	npx vite preview --port $(PREVIEW_PORT) --host

typecheck: ## Typecheck web + mobile TypeScript
	npm run typecheck
	npm run typecheck --prefix mobile

test-csv: ## Run CSV parser unit tests
	npm run test:csv

test-smoke: build ## Run Playwright route smoke test (48 routes)
	npm run smoke

test-phase4: build ## Run Phase 4 assertions (federal-only, payroll-only, consoles, HMAC-only NIN)
	npm run test:phase4

test-layout: build ## Run Playwright responsive layout checks
	npm run test:layout

test-a11y: build ## Run Playwright accessibility audit
	npm run a11y

test: build ## Run all frontend & browser tests
	npm test

# ── Backing services & Spring Boot API ────────────────────────────────────────

services-up: ## Start Postgres only (no Redis needed for demo) via Docker Compose
	CSP_DB_PORT=$(DB_PORT) $(COMPOSE) up -d db

services-test-up: ## Start Postgres + Redis (needed for `make test-api`)
	CSP_DB_PORT=$(DB_PORT) CSP_REDIS_PORT=$(REDIS_PORT) \
		$(COMPOSE) --profile redis up -d db redis

services-s3-up: ## Start backing services plus MinIO (S3-compatible evidence store)
	CSP_DB_PORT=$(DB_PORT) CSP_REDIS_PORT=$(REDIS_PORT) \
		$(COMPOSE) --profile s3 up -d

services-down: ## Stop backing services
	$(COMPOSE) --profile redis --profile s3 down

services-reset: ## Stop backing services and wipe volumes (re-runs init-db.sql)
	$(COMPOSE) --profile redis --profile s3 down -v
	CSP_DB_PORT=$(DB_PORT) $(COMPOSE) up -d db

services-ps: ## Show Docker Compose service status
	$(COMPOSE) ps

services-logs: ## Tail Docker Compose logs
	$(COMPOSE) logs -f --tail=100

api-check-java:
	@if [ -n "$(JAVA25_HOME)" ]; then \
		echo "Using JDK 25: $(JAVA25_HOME)"; \
	elif java -version 2>&1 | head -n 1 | grep -qE '"25(\.|")'; then \
		echo "Using JDK 25 from PATH"; \
	else \
		ver=$$(java -version 2>&1 | head -n 1); \
		echo "Error: api/ requires JDK 25 (--release 25 in api/pom.xml). Found: $$ver"; \
		echo "Install JDK 25 (e.g. 'sdk install java 25-tem' or 'brew install openjdk@25') and re-run."; \
		exit 1; \
	fi

# Auto-detect JDK 25 (SDKMAN or Homebrew) even if system default java is older
JAVA25_HOME ?= $(shell \
	for d in \
		"$(JAVA_HOME)" \
		"$(HOME)"/.sdkman/candidates/java/25* \
		/opt/homebrew/opt/openjdk@25/libexec/openjdk.jdk/Contents/Home \
		/opt/homebrew/opt/openjdk/libexec/openjdk.jdk/Contents/Home \
		/usr/local/opt/openjdk@25/libexec/openjdk.jdk/Contents/Home; do \
		if [ -n "$$d" ] && [ -x "$$d/bin/java" ] && "$$d/bin/java" -version 2>&1 | head -n 1 | grep -qE '"25(\.|")'; then \
			echo "$$d"; break; \
		fi; \
	done)

API_ENV = \
	$(if $(JAVA25_HOME),JAVA_HOME="$(JAVA25_HOME)" PATH="$(JAVA25_HOME)/bin:$$PATH") \
	DATABASE_URL="jdbc:postgresql://127.0.0.1:$(DB_PORT)/csp" \
	SPRING_DATA_REDIS_PORT="$(REDIS_PORT)" \
	PORT="$(API_PORT)" \
	JWT_SECRET="$(JWT_SECRET)" \
	CSP_OTP_STORE="$${CSP_OTP_STORE:-memory}" \
	CSP_AUTH_SERVER_ENABLED="$(AUTH_SERVER_ENABLED)" \
	CSP_AUTH_SERVER_ISSUER_URI="$(API_URL)" \
	CSP_OIDC_ISSUER_URI="$(OIDC_ISSUER)"

api-seed: api-check-java ## Run Spring Boot API and seed demo data (first run)
	cd api && $(API_ENV) mvn spring-boot:run -Dspring-boot.run.profiles=seed

api: api-check-java ## Run Spring Boot API against existing database
	cd api && $(API_ENV) mvn spring-boot:run

run-bundle: bundle api-check-java ## Bundle SPA + API + Auth Server on port 8080 (no Redis needed)
	cd api && \
	$(API_ENV) \
	EVIDENCE_BASE_URL="same-origin" \
	CSP_AUTH_SERVER_ISSUER_URI="auto" \
	CSP_OIDC_ISSUER_URI="" \
	mvn spring-boot:run -Dspring-boot.run.profiles=seed

docker-bundle: ## Build the single-container production/demo Docker image
	docker build -t $(CF_PROJECT)-bundle .

test-api: api-check-java ## Run backend integration tests (requires Postgres + Redis)
	cd api && \
	$(if $(JAVA25_HOME),JAVA_HOME="$(JAVA25_HOME)" PATH="$(JAVA25_HOME)/bin:$$PATH") \
	TEST_DATABASE_URL="jdbc:postgresql://127.0.0.1:$(DB_PORT)/csp_test" \
	TEST_REDIS_PORT="$(REDIS_PORT)" \
	mvn -B -ntp verify

# ── Mobile (React Native) ─────────────────────────────────────────────────────

mobile-install: ## Install mobile npm dependencies
	npm install --prefix mobile

mobile-typecheck: ## Typecheck mobile app against shared src/
	npm run typecheck --prefix mobile

mobile-start: ## Start Metro bundler for mobile app
	npm run start --prefix mobile

# ── Cloudflare deployment ─────────────────────────────────────────────────────

cf-login: ## Authenticate Wrangler with your Cloudflare account
	npx --yes wrangler login

cf-dev: build ## Build and test locally inside Cloudflare Workers runtime
	npx --yes wrangler dev

cf-deploy: build ## Build dist/ and deploy to Cloudflare Workers Static Assets
	npx --yes wrangler deploy

cf-pages-deploy: build ## Build dist/ and deploy to Cloudflare Pages
	npx --yes wrangler pages deploy dist --project-name="$(CF_PROJECT)"

clean: ## Remove build artifacts
	rm -rf dist tsconfig.tsbuildinfo api/src/main/resources/static
