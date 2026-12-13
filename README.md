# DevFlow — AI 研发协同工作台

<p align="center">
  <strong>让多角色 AI Agent 像真正的研发团队一样协同交付：需求编排 · 飞书群协同 · 人工卡点审批 · MCP & Skills 生态 · 自动化任务</strong>
</p>

<p align="center">
  <img alt="Go" src="https://img.shields.io/badge/Backend-Go%201.25%20%2B%20Gin%20%2B%20GORM-00ADD8?logo=go&logoColor=white" />
  <img alt="React" src="https://img.shields.io/badge/Frontend-React%2018%20%2B%20TypeScript%20%2B%20Vite-61DAFB?logo=react&logoColor=black" />
  <img alt="Database" src="https://img.shields.io/badge/DB-MySQL%208%20%7C%20SQLite-4479A1?logo=mysql&logoColor=white" />
  <img alt="License" src="https://img.shields.io/badge/License-MIT-green" />
</p>

---

## 为什么做 DevFlow？

在使用 Claude Code / Codex 等 AI 编程工具进行真实团队开发时，常见的痛点是：
- 单个终端会话各自为战，**需求上下文、技术方案、代码产物、部署记录难以沉淀**；
- 缺少清晰的**阶段流转与人工审批卡点**，AI 直接改代码难以把控质量边界；
- 踩过的坑和项目规范每次都要重新给 AI 讲一遍，缺少**全局 + 项目级记忆库**；
- 内部接口、Jenkins 发布、业务系统能力分散，难以统一通过 **MCP / Skills** 暴露给机器人和团队复用。

**DevFlow** 将 **多角色 AI 机器人（PMO / 产品 / 架构 / 开发 / 测试 / 运维）**、**可视化多阶段研发流水线**、**飞书群实时协同**、**Git Worktree 隔离开发**、**HTTP→MCP 网关** 以及 **定时自动化任务** 整合进一个开箱即用的轻量工作台。

---

## 核心特性

- **研发总览 & 交付效能**：集中处理待审批/待拉群卡点，支持一键切换「交付效能」复盘完成率、端到端耗时、近 14 天吞吐与各阶段返工瓶颈。
- **可视化流程模板**：支持自由编排多阶段研发流水线（如 PRD 评审 → 技术方案 → 编码实现 → 测试验收 → 发布部署），支持人工审批门禁、跨阶段驳回回退可视化链路与每个阶段绑定不同 AI 角色。
- **飞书群协同 + 网页端实时联动**：发起需求后由 PMO 编排机器人自动拉群，在群内推送互动卡片（支持 `/card`、`/status` 快捷指令），同时可在网页端实时查看群聊消息、审阅各阶段 Markdown 产物并直接通过/驳回。
- **多底层 Agent 引擎切换**：每个 AI 角色可独立配置底层引擎（支持 **Claude Code** 与 **Codex**），打通飞书群执行面（`cc-connect`）与网页端「AI 对话」流式交互。
- **全局记忆库 + 项目记忆库**：沉淀跨项目通用规范/踩坑记录与单项目上下文，机器人执行阶段任务时自动读取。
- **MCP 中心 & Skills 中心**：
  - 内置平台 MCP（`devflow-platform`），机器人可直接录需求、读上下文、写记忆、上报阶段结果；
  - 支持接入外部 MCP Server（Streamable HTTP / SSE / Stdio），并提供 **HTTP API 零代码转自定义 MCP 工具**（含 OpenAPI 导入、动态 Token 刷新、在线工具调试与调用日志）；
  - 支持一键生成配置并分享给外部业务系统接入。
- **自动化任务 & 统一收件箱**：支持 Cron 定时巡检与 Webhook 触发 AI 任务（如定时代码审查、构建告警分析），统一汇总审批、异常与回执通知。
- **管理员运行监控与 AI 成本分析**：实时监控 `cc-connect` 在线节点与 MCP 网关健康度，统计各机器人调用量、Token 消耗、估算费用与异常归因。

---

## 系统架构

```mermaid
flowchart LR
    User["研发成员 / 管理员"] --> Web["Frontend (React 18 + Vite)"]
    User --> Feishu["飞书群 / 审批卡片"]

    Web -->|"REST API / SSE"| Backend["Backend (Go + Gin + GORM)"]
    Feishu <-->|"WebSocket 长连接 / 卡片回调"| Backend

    Backend --> DB["MySQL 8 / SQLite"]
    Backend --> Redis["Redis (可选，降级内存)"]
    Backend <-->|"内置 MCP & HTTP 网关"| MCP["MCP Tools / Jenkins / 业务 API"]
    Backend <-->|"同步角色配置 & 派发任务"| CC["cc-connect 执行面"]
    CC --> Agents["Claude Code / Codex 角色机器人"]
    Agents -->|"Git Worktree & 读写记忆"| Repo["GitHub / Gitee 代码仓库"]
```

---

## 快速开始（3 种接入方式）

### 方式一：30 秒零依赖极速体验（SQLite，无需 MySQL / Redis / Docker）

适合本地快速预览界面与完整功能，仅需 **Go 1.24+** 与 **Node.js 20+**。

```bash
# 1. 克隆仓库
git clone https://github.com/Mrruigege/devflow.git
cd devflow

# 2. 启动 Go 后端（自动创建 SQLite 库、自动建表并初始化默认管理员）
make dev-sqlite
# 或手动运行：
# cd backend && DEVFLOW_CONFIG_FILE=config.sqlite.yaml go run ./cmd/server
```

新开一个终端启动前端：

```bash
make dev-frontend
# 或手动运行：
# cd frontend && npm install && npm run dev
```

打开浏览器访问 **http://localhost:5173**，使用默认管理员账号登录：
- 用户名：`admin`
- 默认密码：`admin123`（首次登录后建议在「个人中心」修改密码）

---

### 方式二：Docker Compose 一键部署（推荐团队 / 生产使用）

自动拉起 **MySQL 8（含自动初始化表结构）+ Redis + Go 后端 + Nginx 前端（含 SSE 流式反代）**。

```bash
# 1. 克隆仓库
git clone https://github.com/Mrruigege/devflow.git
cd devflow

# 2. 复制环境变量文件（生产环境请务必修改其中的密钥与密码）
cp .env.example .env

# 3. 一键构建并启动
docker compose up -d --build
```

启动完成后：
- Web 控制台：**http://localhost:3000**
- 后端健康检查：`curl http://localhost:8080/api/health`
- 初始管理员：`admin` / `admin123`（可通过 `.env` 中的 `DEVFLOW_ADMIN_USERNAME` / `DEVFLOW_ADMIN_PASSWORD` 自定义）

---

### 方式三：本地源码连接已有 MySQL / Redis

1. 在 MySQL 8 中创建数据库并导入建表脚本：
   ```sql
   CREATE DATABASE IF NOT EXISTS dev_flow DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
   ```
   ```bash
   mysql -u root -p dev_flow < deploy/sql/init.sql
   ```
2. 创建本地配置覆盖文件（已被 `.gitignore` 忽略，不会被提交）：
   ```bash
   cp backend/config.yaml backend/config.local.yaml
   # 编辑 backend/config.local.yaml，填写你的 MySQL DSN、Redis 地址及随机密钥
   ```
3. 启动后端与前端：
   ```bash
   make dev-backend
   make dev-frontend
   ```

---

## 进阶接入指南

完成基础启动后，可按需在管理后台逐步开启完整能力：

### 1. 接入 GitHub / Gitee 仓库
1. 点击左下角头像进入 **个人中心 → Git 账号凭证**，绑定你的 GitHub 或 Gitee Personal Access Token；
2. 在 **研发项目** 中新建项目并关联代码仓库，配置分支前缀与 Tag 规范；
3. 在 **系统管理 → 全局规范** 中设置本地代码仓库根目录（默认 `~/projects`）。

### 2. 接入 AI 角色与 `cc-connect`（Claude Code / Codex）
1. 本地安装并配置好 [Claude Code](https://docs.anthropic.com/en/docs/claude-code) 或 [Codex CLI](https://github.com/openai/codex) 及 `cc-connect`；
2. 进入 **系统管理 → 机器人中心**，新建或编辑角色机器人（如 `pmo`、`dev`、`qa`），选择底层引擎（`Claude Code` 或 `Codex`），挂载对应的 MCP Server 与 Skills；
3. 进入 **系统管理 → 运行监控**，点击「一键同步所有机器人」，系统会自动生成 `cc-connect` 配置、注入 `devflow-platform` 内置 MCP，并平滑重载生效。

### 3. 接入飞书机器人与群协同（可选）
1. 在[飞书开放平台](https://open.feishu.cn/)创建企业自建应用，开启「机器人」能力，事件订阅方式选择 **使用长连接接收事件**（无需公网回调域名）；
2. 建议为负责统筹拉群的 **PMO 编排机器人** 配置好群聊读写、拉人建群与卡片交互权限，在 **机器人中心** 中将其设为编排机器人并填入 `App ID` / `App Secret`；
3. 将 `backend/config.local.yaml` 中 `feishu.enabled` 设为 `true`（或设置环境变量 `DEVFLOW_FEISHU_ENABLED=true`）并重启后端即可生效；
4. 在飞书群内支持直接使用 `/card` 重发当前审批卡片、`/status` 查看全量进度。

### 4. 接入外部 MCP / 将内部 HTTP API 零代码转为 MCP
- 进入 **能力集市 → MCP 中心**：
  - 点击「新增 MCP」可挂载外部 Streamable HTTP / SSE / Stdio MCP Server；
  - 选择「自建 HTTP 网关 MCP」可直接导入 OpenAPI 文档或手工配置接口映射、Header、动态 Token 刷新规则，并在详情页在线调试每个 Tool；
  - 个人用户可在 **个人中心** 生成自己的 MCP Access Token，一键复制配置接入 Cursor / Claude Desktop / 外部业务系统。

---

## 常用环境变量说明

支持通过 `backend/config.yaml`、`backend/config.local.yaml` 或环境变量覆盖（优先级：**环境变量 > `config.local.yaml` > `config.yaml`**）：

| 环境变量 | 说明 | 默认值 |
| --- | --- | --- |
| `DEVFLOW_CONFIG_FILE` | 指定配置文件路径（如 `config.sqlite.yaml`） | `config.yaml` + `config.local.yaml` |
| `DEVFLOW_SERVER_PORT` | 后端监听端口 | `8080` |
| `DEVFLOW_SERVER_BASE_URL` | 后端对外访问地址（用于生成 MCP Endpoint 等） | `http://127.0.0.1:8080` |
| `DEVFLOW_CORS_ORIGINS` | 允许跨域的前端地址（逗号分隔） | `http://localhost:5173,http://127.0.0.1:5173` |
| `DEVFLOW_DB_DRIVER` | 数据库类型：`mysql` 或 `sqlite` | `mysql` |
| `DEVFLOW_DB_DSN` | 数据库连接串或 SQLite 文件路径 | 见 `config.yaml` |
| `DEVFLOW_REDIS_ADDR` | Redis 地址（留空或不可用时自动降级内存） | `127.0.0.1:6379` |
| `DEVFLOW_JWT_SECRET` | JWT 签名密钥（生产必填高强度随机串） | 见模板 |
| `DEVFLOW_CRYPTO_KEY` | 凭证加密 AES-256 密钥（**必须为 32 字节**） | 见模板 |
| `DEVFLOW_MCP_TOKEN` | 内置平台 MCP 的 Bearer Token | 见模板 |
| `DEVFLOW_ADMIN_USERNAME` | 初始管理员用户名 | `admin` |
| `DEVFLOW_ADMIN_PASSWORD` | 初始管理员密码 | `admin123` |
| `DEVFLOW_FEISHU_ENABLED` | 是否启用飞书长连接事件监听 | `false` |
| `DEVFLOW_CC_CONNECT_MANAGEMENT_URL` | `cc-connect` 管理端口地址 | `http://127.0.0.1:9820` |

---

## 目录结构

```text
devflow/
├── README.md                   # 项目文档与接入指南
├── LICENSE                     # MIT 开源协议
├── Makefile                    # 本地开发与构建快捷命令
├── docker-compose.yml          # 全栈一键编排（MySQL + Redis + Backend + Frontend）
├── .env.example                # Docker 环境变量模板
├── deploy/
│   ├── backend.Dockerfile      # Go 后端多阶段构建镜像
│   ├── frontend.Dockerfile     # React 前端 + Nginx 镜像
│   ├── nginx.conf              # Nginx 反向代理（支持 SPA 路由与 SSE 流式响应）
│   └── sql/
│       └── init.sql            # MySQL 8 完整初始化建表脚本
├── backend/                    # Go 后端（Gin + GORM + Lark SDK + Cron）
│   ├── cmd/server/             # 启动入口与集成测试
│   ├── internal/
│   │   ├── config/             # 配置加载与环境变量覆盖
│   │   ├── handler/            # HTTP 路由与控制器
│   │   ├── middleware/         # JWT 鉴权、角色权限与 CORS
│   │   ├── model/              # 24 张核心表 GORM 模型与自动迁移
│   │   ├── service/            # 需求编排、飞书、MCP、自动化、AI 对话、效能分析等业务
│   │   └── pkg/                # AES-GCM 加密、JWT、统一响应封装
│   ├── config.yaml             # MySQL/Redis 标准配置模板
│   └── config.sqlite.yaml      # 零依赖 SQLite 体验配置
└── frontend/                   # 前端应用（React 18 + TypeScript + Vite 6）
    ├── src/
    │   ├── api/                # API 请求封装与前端缓存
    │   ├── components/         # 流水线可视化图、Markdown 渲染、效能/AI 分析面板等
    │   ├── layouts/            # 侧边栏导航、主题与字体切换
    │   └── pages/              # 工作台、研发项目、流程模板、自动化、AI 对话、收件箱、管理后台
    └── vite.config.ts
```

---

## 安全提示（生产部署必看）

1. **切勿提交** `.env` 或 `backend/config.local.yaml` 到版本库；
2. 生产环境请务必替换 `DEVFLOW_JWT_SECRET`、`DEVFLOW_CRYPTO_KEY`（32 字节）、`DEVFLOW_MCP_TOKEN` 与默认管理员密码；
3. `DEVFLOW_CRYPTO_KEY` 一旦开始写入加密凭证（Git Token / 飞书密钥等）请妥善备份，不要随意变更，否则已加密凭证将无法解密。

---

## 开源协议

本项目基于 [MIT License](./LICENSE) 开源，欢迎提 Issue、PR 与 Star 支持。
