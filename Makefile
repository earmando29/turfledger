.PHONY: help sqlc test test-api test-web build-web build-api dev-api dev-web docker-up docker-down

help: ## Show available targets
	@grep -E '^[a-zA-Z_-]+:.*?## .*$$' $(MAKEFILE_LIST) | awk 'BEGIN {FS = ":.*?## "}; {printf "  \033[36m%-14s\033[0m %s\n", $$1, $$2}'

sqlc: ## Regenerate type-safe Go queries from SQL
	cd api && sqlc generate

test-api: ## Run Go unit tests with race detector
	cd api && go test -race -v ./...

test-web: ## Typecheck and run frontend tests
	cd web && npm run typecheck && npm run build

test: test-api test-web ## Run all backend and frontend checks

build-web: ## Build Vite PWA into Go embed directory
	cd web && npm run build

build-api: build-web ## Build single static Go binary with embedded PWA
	cd api && CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o bin/turfledger ./cmd/turfledger

dev-api: ## Run Go API locally (expects PostgreSQL via DATABASE_URL)
	cd api && go run ./cmd/turfledger

dev-web: ## Run Vite dev server (proxies /api to :8080)
	cd web && npm run dev

docker-dev-up: ## Start local PostgreSQL container for development
	docker compose -f docker-compose.dev.yml up -d

docker-dev-down: ## Stop local dev PostgreSQL container
	docker compose -f docker-compose.dev.yml down
