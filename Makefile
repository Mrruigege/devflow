.PHONY: help dev-sqlite dev-backend dev-frontend build test docker-up docker-down clean

help:
	@echo "DevFlow 常用命令："
	@echo "  make dev-sqlite    - 零依赖 SQLite 模式启动后端（无需 MySQL/Redis）"
	@echo "  make dev-backend   - 使用 backend/config.yaml 启动后端（MySQL/Redis）"
	@echo "  make dev-frontend  - 启动前端 Vite 开发服务器（http://localhost:5173）"
	@echo "  make build         - 编译前后端生产产物"
	@echo "  make test          - 运行后端单元测试与前端类型检查"
	@echo "  make docker-up     - 使用 Docker Compose 一键启动完整环境"
	@echo "  make docker-down   - 停止并移除 Docker Compose 容器"

dev-sqlite:
	cd backend && DEVFLOW_CONFIG_FILE=config.sqlite.yaml go run ./cmd/server

dev-backend:
	cd backend && go run ./cmd/server

dev-frontend:
	cd frontend && npm install && npm run dev

build:
	cd backend && go build -trimpath -o bin/devflow-server ./cmd/server
	cd frontend && npm ci && npm run build

test:
	cd backend && go test ./... -v
	cd frontend && npm run build

docker-up:
	docker compose up -d --build

docker-down:
	docker compose down

clean:
	rm -rf backend/bin backend/data frontend/dist
