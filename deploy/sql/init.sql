-- DevFlow V1 Initial Schema (MySQL 8.4 compatible, also H2 MySQL-mode compatible for tests)

CREATE TABLE IF NOT EXISTS sys_user (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    username VARCHAR(64) NOT NULL UNIQUE,
    display_name VARCHAR(128) NULL,
    avatar_url VARCHAR(512) NULL,
    email VARCHAR(255) NULL,
    password_hash VARCHAR(255) NULL,
    role VARCHAR(32) NOT NULL DEFAULT 'ADMIN',
    enabled BOOLEAN NOT NULL DEFAULT TRUE,
    status VARCHAR(32) NOT NULL DEFAULT 'ACTIVE',
    feishu_open_id VARCHAR(128) NULL UNIQUE,
    feishu_union_id VARCHAR(128) NULL,
    theme_preference VARCHAR(16) NOT NULL DEFAULT 'system',
    default_template_id BIGINT NULL,
    mcp_access_token VARCHAR(128) NULL UNIQUE,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS user_git_account (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    user_id BIGINT NOT NULL,
    provider VARCHAR(16) NOT NULL,
    server_url VARCHAR(255) NOT NULL,
    account_label VARCHAR(128) NULL,
    git_username VARCHAR(128) NULL,
    git_name VARCHAR(128) NULL,
    git_email VARCHAR(255) NULL,
    avatar_url VARCHAR(512) NULL,
    access_token_enc VARCHAR(512) NOT NULL,
    scopes VARCHAR(255) NULL,
    is_default BOOLEAN NOT NULL DEFAULT FALSE,
    verified BOOLEAN NOT NULL DEFAULT TRUE,
    last_verified_at TIMESTAMP NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    CONSTRAINT fk_user_git_account_user FOREIGN KEY (user_id) REFERENCES sys_user (id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS global_setting (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    setting_key VARCHAR(64) NOT NULL UNIQUE,
    setting_value LONGTEXT NULL,
    category VARCHAR(32) NOT NULL DEFAULT 'GENERAL',
    description VARCHAR(255) NULL,
    updated_by VARCHAR(64) NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS global_memory (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    category VARCHAR(32) NOT NULL DEFAULT 'PITFALL',
    title VARCHAR(160) NOT NULL,
    content LONGTEXT NOT NULL,
    source VARCHAR(64) NOT NULL DEFAULT 'HUMAN',
    pinned BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS mcp_server (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    code VARCHAR(64) NOT NULL UNIQUE,
    name VARCHAR(128) NOT NULL,
    description VARCHAR(512) NULL,
    source_type VARCHAR(32) NOT NULL DEFAULT 'EXTERNAL',
    transport_type VARCHAR(32) NOT NULL,
    config_json TEXT NOT NULL,
    is_builtin BOOLEAN NOT NULL DEFAULT FALSE,
    enabled BOOLEAN NOT NULL DEFAULT TRUE,
    public_visible BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS mcp_custom_tool (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    mcp_server_id BIGINT NOT NULL,
    tool_name VARCHAR(128) NOT NULL,
    description VARCHAR(1024) NOT NULL,
    input_schema_json LONGTEXT NOT NULL,
    http_method VARCHAR(16) NOT NULL DEFAULT 'GET',
    path_template VARCHAR(512) NOT NULL,
    query_template_json TEXT NULL,
    headers_template_json TEXT NULL,
    body_template LONGTEXT NULL,
    response_extract_path VARCHAR(255) NULL,
    timeout_ms INT NOT NULL DEFAULT 10000,
    enabled BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    CONSTRAINT uk_mcp_custom_tool_name UNIQUE (mcp_server_id, tool_name),
    CONSTRAINT fk_mcp_custom_tool_server FOREIGN KEY (mcp_server_id) REFERENCES mcp_server (id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS mcp_tool_call_log (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    mcp_server_id BIGINT NOT NULL,
    mcp_server_code VARCHAR(64) NOT NULL,
    tool_name VARCHAR(128) NOT NULL,
    caller_source VARCHAR(32) NOT NULL DEFAULT 'MCP_RPC',
    http_method VARCHAR(16) NULL,
    resolved_url VARCHAR(1024) NULL,
    request_args_json TEXT NULL,
    status_code INT NOT NULL DEFAULT 0,
    success BOOLEAN NOT NULL DEFAULT FALSE,
    elapsed_ms BIGINT NOT NULL DEFAULT 0,
    truncated BOOLEAN NOT NULL DEFAULT FALSE,
    error_message VARCHAR(1024) NULL,
    response_preview TEXT NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT fk_mcp_call_log_server FOREIGN KEY (mcp_server_id) REFERENCES mcp_server (id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS skill_definition (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    code VARCHAR(64) NOT NULL UNIQUE,
    name VARCHAR(128) NOT NULL,
    description VARCHAR(512) NULL,
    content_md LONGTEXT NOT NULL,
    source_type VARCHAR(32) NOT NULL DEFAULT 'INLINE',
    source_path VARCHAR(512) NULL,
    is_builtin BOOLEAN NOT NULL DEFAULT FALSE,
    enabled BOOLEAN NOT NULL DEFAULT TRUE,
    public_visible BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS bot_role (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    role_key VARCHAR(64) NOT NULL UNIQUE,
    name VARCHAR(128) NOT NULL,
    bot_type VARCHAR(32) NOT NULL DEFAULT 'WORKER',
    description VARCHAR(512) NULL,
    app_id VARCHAR(128) NULL,
    app_secret_enc VARCHAR(512) NULL,
    feishu_bot_open_id VARCHAR(128) NULL,
    avatar_url VARCHAR(512) NULL,
    system_prompt LONGTEXT NULL,
    agent_type VARCHAR(32) NOT NULL DEFAULT 'claudecode',
    agent_model VARCHAR(128) NULL,
    model_provider VARCHAR(128) NULL,
    work_dir VARCHAR(512) NULL,
    status VARCHAR(32) NOT NULL DEFAULT 'CONFIGURED',
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS bot_role_mcp (
    bot_role_id BIGINT NOT NULL,
    mcp_server_id BIGINT NOT NULL,
    PRIMARY KEY (bot_role_id, mcp_server_id),
    CONSTRAINT fk_bot_role_mcp_role FOREIGN KEY (bot_role_id) REFERENCES bot_role (id) ON DELETE CASCADE,
    CONSTRAINT fk_bot_role_mcp_mcp FOREIGN KEY (mcp_server_id) REFERENCES mcp_server (id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS bot_role_skill (
    bot_role_id BIGINT NOT NULL,
    skill_id BIGINT NOT NULL,
    PRIMARY KEY (bot_role_id, skill_id),
    CONSTRAINT fk_bot_role_skill_role FOREIGN KEY (bot_role_id) REFERENCES bot_role (id) ON DELETE CASCADE,
    CONSTRAINT fk_bot_role_skill_skill FOREIGN KEY (skill_id) REFERENCES skill_definition (id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS dev_project (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    code VARCHAR(64) NOT NULL UNIQUE,
    name VARCHAR(128) NOT NULL,
    repo_path VARCHAR(512) NOT NULL,
    git_remote_url VARCHAR(512) NULL,
    base_branch VARCHAR(128) NOT NULL DEFAULT 'main',
    git_merge_strategy VARCHAR(32) NOT NULL DEFAULT 'CREATE_MR',
    branch_prefix VARCHAR(64) NOT NULL DEFAULT 'feat/',
    tag_enabled BOOLEAN NOT NULL DEFAULT FALSE,
    tag_pattern VARCHAR(128) NULL DEFAULT 'v{yyyyMMdd}-{run_code}',
    tag_strategy VARCHAR(32) NOT NULL DEFAULT 'MANUAL',
    worktree_root VARCHAR(512) NOT NULL,
    project_rules LONGTEXT NULL,
    owner_user_ids_json VARCHAR(512) NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS project_repository (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    project_id BIGINT NOT NULL,
    name VARCHAR(128) NOT NULL,
    repo_role VARCHAR(32) NOT NULL DEFAULT 'GENERAL',
    repo_path VARCHAR(512) NOT NULL,
    git_remote_url VARCHAR(512) NULL,
    base_branch VARCHAR(128) NOT NULL DEFAULT 'main',
    git_merge_strategy VARCHAR(32) NOT NULL DEFAULT 'CREATE_MR',
    jenkins_job_name VARCHAR(128) NULL,
    jenkins_params_json TEXT NULL,
    deploy_spec LONGTEXT NULL,
    description LONGTEXT NULL,
    is_primary BOOLEAN NOT NULL DEFAULT FALSE,
    sort_order INT NOT NULL DEFAULT 0,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    CONSTRAINT fk_project_repo_project FOREIGN KEY (project_id) REFERENCES dev_project (id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS project_memory (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    project_id BIGINT NOT NULL,
    category VARCHAR(32) NOT NULL DEFAULT 'CONVENTION',
    title VARCHAR(160) NOT NULL,
    content LONGTEXT NOT NULL,
    source VARCHAR(64) NOT NULL DEFAULT 'HUMAN',
    pinned BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    CONSTRAINT fk_project_memory_project FOREIGN KEY (project_id) REFERENCES dev_project (id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS pipeline_template (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    code VARCHAR(64) NOT NULL UNIQUE,
    name VARCHAR(128) NOT NULL,
    description VARCHAR(512) NULL,
    is_default BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS pipeline_stage (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    template_id BIGINT NOT NULL,
    stage_order INT NOT NULL,
    stage_key VARCHAR(64) NOT NULL,
    name VARCHAR(128) NOT NULL,
    bot_role_id BIGINT NOT NULL,
    owner_user_id BIGINT NULL,
    prompt_template LONGTEXT NOT NULL,
    require_approval BOOLEAN NOT NULL DEFAULT FALSE,
    reject_target_stage_key VARCHAR(64) NULL,
    timeout_minutes INT NOT NULL DEFAULT 60,
    CONSTRAINT uk_pipeline_stage_key UNIQUE (template_id, stage_key),
    CONSTRAINT fk_pipeline_stage_template FOREIGN KEY (template_id) REFERENCES pipeline_template (id) ON DELETE CASCADE,
    CONSTRAINT fk_pipeline_stage_role FOREIGN KEY (bot_role_id) REFERENCES bot_role (id),
    CONSTRAINT fk_pipeline_stage_owner FOREIGN KEY (owner_user_id) REFERENCES sys_user (id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS requirement_run (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    run_code VARCHAR(64) NOT NULL UNIQUE,
    project_id BIGINT NOT NULL,
    template_id BIGINT NOT NULL,
    title VARCHAR(255) NOT NULL,
    description LONGTEXT NULL,
    status VARCHAR(32) NOT NULL DEFAULT 'PENDING',
    current_stage_key VARCHAR(64) NULL,
    feishu_chat_id VARCHAR(128) NULL,
    git_branch VARCHAR(128) NULL,
    worktree_path VARCHAR(512) NULL,
    worktrees_json TEXT NULL,
    artifacts_dir VARCHAR(512) NULL,
    created_by VARCHAR(64) NOT NULL DEFAULT 'admin',
    owner_user_id BIGINT NULL,
    stage_owners_json TEXT NULL,
    delivery_result_json TEXT NULL,
    memory_candidates_json LONGTEXT NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    CONSTRAINT fk_req_run_project FOREIGN KEY (project_id) REFERENCES dev_project (id) ON DELETE CASCADE,
    CONSTRAINT fk_req_run_template FOREIGN KEY (template_id) REFERENCES pipeline_template (id),
    CONSTRAINT fk_req_run_owner FOREIGN KEY (owner_user_id) REFERENCES sys_user (id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS stage_execution (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    run_id BIGINT NOT NULL,
    stage_key VARCHAR(64) NOT NULL,
    attempt_no INT NOT NULL DEFAULT 1,
    bot_role_id BIGINT NOT NULL,
    status VARCHAR(32) NOT NULL DEFAULT 'PENDING',
    summary LONGTEXT NULL,
    artifacts_json TEXT NULL,
    progress_log LONGTEXT NULL,
    tool_events_json LONGTEXT NULL,
    input_tokens BIGINT NOT NULL DEFAULT 0,
    output_tokens BIGINT NOT NULL DEFAULT 0,
    cost_usd DOUBLE NOT NULL DEFAULT 0,
    error_category VARCHAR(64) NULL,
    approval_card_msg_id VARCHAR(128) NULL,
    reviewer_comment TEXT NULL,
    started_at TIMESTAMP NULL,
    finished_at TIMESTAMP NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    CONSTRAINT fk_stage_exec_run FOREIGN KEY (run_id) REFERENCES requirement_run (id) ON DELETE CASCADE,
    CONSTRAINT fk_stage_exec_role FOREIGN KEY (bot_role_id) REFERENCES bot_role (id)
);

-- Built-in DevFlow Platform MCP Server (read-only, automatically bound to all worker bots)
INSERT INTO mcp_server (code, name, description, source_type, transport_type, config_json, is_builtin, enabled)
SELECT 'devflow-platform',
       'DevFlow Platform MCP',
       '内置平台能力：录入需求、获取上下文、上报阶段结果与进度（支持发版期间重试）',
       'BUILTIN',
       'streamable_http',
       '{"url":"http://127.0.0.1:8080/mcp","headers":{"Authorization":"Bearer ${DEVFLOW_MCP_TOKEN}"}}',
       TRUE,
       TRUE
WHERE NOT EXISTS (SELECT 1 FROM mcp_server WHERE code = 'devflow-platform');

-- Built-in DevFlow Protocol Skill (teaches role bots how to interact with DevFlow MCP & retry on restart)
INSERT INTO skill_definition (code, name, description, content_md, source_type, is_builtin, enabled)
SELECT 'devflow-protocol',
       'DevFlow 协同协议',
       '内置通用规范：指导各角色机器人如何调用 DevFlow MCP 获取上下文、写产物、上报结果并在平台重启时重试',
       '---\nname: devflow-protocol\ndescription: Standard collaboration protocol for DevFlow role bots\n---\n\n# DevFlow 角色协同规范\n\n1. 开始执行任何阶段任务前，先调用 `devflow-platform` 的 `get_requirement_context` 获取最新需求原文、`worktree_path`、上游阶段产物和最新驳回意见。\n2. 所有代码改动必须在指定的 `worktree_path` 内完成，阶段文档产物写入指定的 `artifacts_dir`。\n3. 重要里程碑可调用 `log_stage_progress` 同步进度到看板。\n4. 本阶段工作全部完成后，必须调用 `report_stage_result` 提交结构化摘要和产物文件路径列表。\n5. **容错重试**：若调用 `devflow-platform` MCP 遇到连接拒绝或 5xx（平台可能正在发版重启），请等待 10 秒后重试，最多重试 6 次。\n',
       'INLINE',
       TRUE,
       TRUE
WHERE NOT EXISTS (SELECT 1 FROM skill_definition WHERE code = 'devflow-protocol');

-- Built-in DevOps Jenkins CI/CD Skill
INSERT INTO skill_definition (code, name, description, content_md, source_type, is_builtin, enabled)
SELECT 'devflow-jenkins-cicd',
       'Jenkins CI/CD 自动发布规范',
       '内置 DevOps 规范：指导发布/运维机器人复用已有 Jenkins Job，或在项目未绑定时自动生成 Jenkinsfile 并创建 Pipeline Job 完成部署',
       '---\nname: devflow-jenkins-cicd\ndescription: Jenkins CI/CD deployment workflow for DevFlow bots\n---\n\n# Jenkins CI/CD 自动发布规范\n\n进入服务发布 / 部署阶段时，请严格按以下顺序操作：\n1. 先调用 `get_requirement_context` 查看每个仓库的 `jenkinsJobName`、`jenkinsParamsJson`、`deploySpec` 与 `worktrees`。\n2. **如果仓库已绑定 `jenkinsJobName`**：\n   - 调用 `jenkins_get_job_info` 确认 Job 状态与参数；\n   - 按既有部署规范调用 `jenkins_trigger_build` 触发构建（分支参数优先传当前需求分支或目标发布分支）；\n   - 调用 `jenkins_get_build_log` 跟踪构建结果与控制台日志。\n3. **如果仓库尚未绑定 `jenkinsJobName`**：\n   - 先调用 `jenkins_list_jobs` 检查 Jenkins 上是否已存在对应项目的旧 Job；若存在，调用 `bind_repo_jenkins_job` 绑定后直接触发；\n   - 若确实不存在：\n     1. 分析仓库技术栈（Maven/Gradle/Node/Docker 等），在对应 worktree 根目录生成标准 `Jenkinsfile` 并提交推送；\n     2. 调用 `jenkins_create_pipeline_job` 自动创建 Jenkins Pipeline Job（支持从 Git SCM 读取 `Jenkinsfile` 或直接写入 Pipeline 脚本）并自动绑定到当前仓库；\n     3. 调用 `save_project_memory` 将部署规范（环境、端口、健康检查、回滚方式）沉淀到项目记忆库；\n     4. 调用 `jenkins_trigger_build` 触发首次构建并校验结果。\n4. 构建成功后，调用 `report_stage_result` 上报构建编号、Jenkins 链接、部署结果与验证结论；若失败，基于 `jenkins_get_build_log` 分析根因并在摘要中清晰说明。\n',
       'INLINE',
       TRUE,
       TRUE
WHERE NOT EXISTS (SELECT 1 FROM skill_definition WHERE code = 'devflow-jenkins-cicd');

CREATE TABLE IF NOT EXISTS bot_chat_session (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    user_id BIGINT NOT NULL,
    bot_role_id BIGINT NOT NULL,
    title VARCHAR(200) NOT NULL DEFAULT '新对话',
    claude_session_id VARCHAR(128) NULL,
    message_count INT NOT NULL DEFAULT 0,
    last_message_at TIMESTAMP NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    CONSTRAINT fk_chat_session_user FOREIGN KEY (user_id) REFERENCES sys_user (id) ON DELETE CASCADE,
    CONSTRAINT fk_chat_session_bot FOREIGN KEY (bot_role_id) REFERENCES bot_role (id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS bot_chat_message (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    session_id BIGINT NOT NULL,
    role VARCHAR(16) NOT NULL,
    content LONGTEXT NOT NULL,
    tool_events_json LONGTEXT NULL,
    elapsed_ms BIGINT NOT NULL DEFAULT 0,
    input_tokens BIGINT NOT NULL DEFAULT 0,
    output_tokens BIGINT NOT NULL DEFAULT 0,
    cost_usd DOUBLE NOT NULL DEFAULT 0,
    model_name VARCHAR(128) NULL,
    status VARCHAR(16) NOT NULL DEFAULT 'DONE',
    error_message VARCHAR(1024) NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT fk_chat_msg_session FOREIGN KEY (session_id) REFERENCES bot_chat_session (id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS requirement_group_message (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    run_code VARCHAR(64) NULL,
    feishu_chat_id VARCHAR(128) NOT NULL,
    feishu_message_id VARCHAR(128) NULL,
    msg_type VARCHAR(32) NOT NULL DEFAULT 'text',
    sender_type VARCHAR(32) NOT NULL DEFAULT 'user',
    sender_id VARCHAR(128) NULL,
    sender_name VARCHAR(128) NULL,
    sender_avatar VARCHAR(512) NULL,
    sender_role_key VARCHAR(64) NULL,
    card_title VARCHAR(255) NULL,
    content_text LONGTEXT NOT NULL,
    raw_content LONGTEXT NULL,
    is_key_event TINYINT(1) NOT NULL DEFAULT 0,
    sent_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE KEY uk_req_group_msg_feishu_id (feishu_message_id),
    KEY idx_req_group_msg_chat_sent (feishu_chat_id, sent_at),
    KEY idx_req_group_msg_run_sent (run_code, sent_at)
);

CREATE TABLE IF NOT EXISTS inbox_notification (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    user_id BIGINT NOT NULL,
    category VARCHAR(32) NOT NULL DEFAULT 'APPROVAL',
    severity VARCHAR(16) NOT NULL DEFAULT 'INFO',
    title VARCHAR(200) NOT NULL,
    body TEXT NULL,
    ref_type VARCHAR(32) NULL,
    ref_code VARCHAR(128) NULL,
    project_id BIGINT NULL,
    link_url VARCHAR(255) NULL,
    status VARCHAR(16) NOT NULL DEFAULT 'UNREAD',
    snoozed_until TIMESTAMP NULL,
    dedupe_key VARCHAR(160) NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    CONSTRAINT fk_inbox_user FOREIGN KEY (user_id) REFERENCES sys_user (id) ON DELETE CASCADE,
    KEY idx_inbox_user_status (user_id, status),
    KEY idx_inbox_dedupe (user_id, dedupe_key)
);

CREATE TABLE IF NOT EXISTS autopilot_job (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    code VARCHAR(64) NOT NULL UNIQUE,
    name VARCHAR(160) NOT NULL,
    description VARCHAR(512) NULL,
    runbook LONGTEXT NOT NULL,
    bot_role_id BIGINT NOT NULL,
    project_id BIGINT NULL,
    template_id BIGINT NULL,
    execution_mode VARCHAR(32) NOT NULL DEFAULT 'RUN_ONLY',
    trigger_type VARCHAR(24) NOT NULL DEFAULT 'CRON',
    cron_expr VARCHAR(64) NULL,
    webhook_secret VARCHAR(128) NULL UNIQUE,
    notify_feishu_chat_id VARCHAR(128) NULL,
    enabled BOOLEAN NOT NULL DEFAULT TRUE,
    last_run_at TIMESTAMP NULL,
    last_status VARCHAR(32) NULL,
    next_run_at TIMESTAMP NULL,
    created_by VARCHAR(64) NOT NULL DEFAULT 'admin',
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    CONSTRAINT fk_autopilot_bot FOREIGN KEY (bot_role_id) REFERENCES bot_role (id),
    CONSTRAINT fk_autopilot_project FOREIGN KEY (project_id) REFERENCES dev_project (id) ON DELETE SET NULL,
    CONSTRAINT fk_autopilot_template FOREIGN KEY (template_id) REFERENCES pipeline_template (id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS autopilot_run (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    job_id BIGINT NOT NULL,
    trigger_source VARCHAR(24) NOT NULL DEFAULT 'MANUAL',
    status VARCHAR(24) NOT NULL DEFAULT 'RUNNING',
    trigger_payload LONGTEXT NULL,
    requirement_run_code VARCHAR(64) NULL,
    output_summary LONGTEXT NULL,
    tool_events_json LONGTEXT NULL,
    error_message TEXT NULL,
    input_tokens BIGINT NOT NULL DEFAULT 0,
    output_tokens BIGINT NOT NULL DEFAULT 0,
    cost_usd DOUBLE NOT NULL DEFAULT 0,
    duration_ms BIGINT NOT NULL DEFAULT 0,
    started_at TIMESTAMP NULL,
    finished_at TIMESTAMP NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT fk_autopilot_run_job FOREIGN KEY (job_id) REFERENCES autopilot_job (id) ON DELETE CASCADE,
    KEY idx_autopilot_run_job_created (job_id, created_at)
);
