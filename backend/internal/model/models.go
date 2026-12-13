package model

import (
	"time"

	"gorm.io/gorm"
)

type SysUser struct {
	ID                uint64    `gorm:"column:id;primaryKey;autoIncrement" json:"id"`
	Username          string    `gorm:"column:username;size:64;uniqueIndex;not null" json:"username"`
	DisplayName       *string   `gorm:"column:display_name;size:128" json:"displayName"`
	AvatarURL         *string   `gorm:"column:avatar_url;size:512" json:"avatarUrl"`
	Email             *string   `gorm:"column:email;size:255" json:"email"`
	PasswordHash      *string   `gorm:"column:password_hash;size:255" json:"-"`
	Role              string    `gorm:"column:role;size:32;default:ADMIN;not null" json:"role"`
	Enabled           bool      `gorm:"column:enabled;default:true;not null" json:"enabled"`
	Status            string    `gorm:"column:status;size:32;default:ACTIVE;not null" json:"status"`
	FeishuOpenID      *string   `gorm:"column:feishu_open_id;size:128;uniqueIndex" json:"feishuOpenId"`
	FeishuUnionID     *string   `gorm:"column:feishu_union_id;size:128" json:"feishuUnionId"`
	ThemePreference   string    `gorm:"column:theme_preference;size:16;default:system;not null" json:"themePreference"`
	DefaultTemplateID *uint64   `gorm:"column:default_template_id" json:"defaultTemplateId"`
	McpAccessToken    *string   `gorm:"column:mcp_access_token;size:128;uniqueIndex" json:"-"`
	CreatedAt         time.Time `gorm:"column:created_at;autoCreateTime" json:"createdAt"`
	UpdatedAt         time.Time `gorm:"column:updated_at;autoUpdateTime" json:"updatedAt"`
}

func (SysUser) TableName() string { return "sys_user" }

type UserGitAccount struct {
	ID             uint64     `gorm:"column:id;primaryKey;autoIncrement" json:"id"`
	UserID         uint64     `gorm:"column:user_id;not null;index" json:"userId"`
	Provider       string     `gorm:"column:provider;size:16;not null" json:"provider"`
	ServerURL      string     `gorm:"column:server_url;size:255;not null" json:"serverUrl"`
	AccountLabel   *string    `gorm:"column:account_label;size:128" json:"accountLabel"`
	GitUsername    *string    `gorm:"column:git_username;size:128" json:"gitUsername"`
	GitName        *string    `gorm:"column:git_name;size:128" json:"gitName"`
	GitEmail       *string    `gorm:"column:git_email;size:255" json:"gitEmail"`
	AvatarURL      *string    `gorm:"column:avatar_url;size:512" json:"avatarUrl"`
	AccessTokenEnc string     `gorm:"column:access_token_enc;size:512;not null" json:"-"`
	Scopes         *string    `gorm:"column:scopes;size:255" json:"scopes"`
	DefaultAccount bool       `gorm:"column:is_default;default:false;not null" json:"defaultAccount"`
	Verified       bool       `gorm:"column:verified;default:true;not null" json:"verified"`
	LastVerifiedAt *time.Time `gorm:"column:last_verified_at" json:"lastVerifiedAt"`
	CreatedAt      time.Time  `gorm:"column:created_at;autoCreateTime" json:"createdAt"`
	UpdatedAt      time.Time  `gorm:"column:updated_at;autoUpdateTime" json:"updatedAt"`
}

func (UserGitAccount) TableName() string { return "user_git_account" }

type GlobalSetting struct {
	ID           uint64    `gorm:"column:id;primaryKey;autoIncrement" json:"id"`
	SettingKey   string    `gorm:"column:setting_key;size:64;uniqueIndex;not null" json:"settingKey"`
	SettingValue string    `gorm:"column:setting_value;type:longtext" json:"settingValue"`
	Category     string    `gorm:"column:category;size:32;default:GENERAL;not null" json:"category"`
	Description  string    `gorm:"column:description;size:255" json:"description"`
	UpdatedBy    string    `gorm:"column:updated_by;size:64" json:"updatedBy"`
	CreatedAt    time.Time `gorm:"column:created_at;autoCreateTime" json:"createdAt"`
	UpdatedAt    time.Time `gorm:"column:updated_at;autoUpdateTime" json:"updatedAt"`
}

func (GlobalSetting) TableName() string { return "global_setting" }

type GlobalMemory struct {
	ID        uint64    `gorm:"column:id;primaryKey;autoIncrement" json:"id"`
	Category  string    `gorm:"column:category;size:32;default:PITFALL;not null" json:"category"`
	Title     string    `gorm:"column:title;size:160;not null" json:"title"`
	Content   string    `gorm:"column:content;type:longtext;not null" json:"content"`
	Source    string    `gorm:"column:source;size:64;default:HUMAN;not null" json:"source"`
	Pinned    bool      `gorm:"column:pinned;default:true;not null" json:"pinned"`
	CreatedAt time.Time `gorm:"column:created_at;autoCreateTime" json:"createdAt"`
	UpdatedAt time.Time `gorm:"column:updated_at;autoUpdateTime" json:"updatedAt"`
}

func (GlobalMemory) TableName() string { return "global_memory" }

type McpServer struct {
	ID            uint64    `gorm:"column:id;primaryKey;autoIncrement" json:"id"`
	Code          string    `gorm:"column:code;size:64;uniqueIndex;not null" json:"code"`
	Name          string    `gorm:"column:name;size:128;not null" json:"name"`
	Description   string    `gorm:"column:description;size:512" json:"description"`
	SourceType    string    `gorm:"column:source_type;size:32;default:EXTERNAL;not null" json:"sourceType"`
	TransportType string    `gorm:"column:transport_type;size:32;not null" json:"transportType"`
	ConfigJSON    string    `gorm:"column:config_json;type:text;not null" json:"configJson"`
	Builtin       bool      `gorm:"column:is_builtin;default:false;not null" json:"builtin"`
	Enabled       bool      `gorm:"column:enabled;default:true;not null" json:"enabled"`
	PublicVisible bool      `gorm:"column:public_visible;default:true;not null" json:"publicVisible"`
	CreatedAt     time.Time `gorm:"column:created_at;autoCreateTime" json:"createdAt"`
	UpdatedAt     time.Time `gorm:"column:updated_at;autoUpdateTime" json:"updatedAt"`
}

func (McpServer) TableName() string { return "mcp_server" }

type McpCustomTool struct {
	ID                  uint64    `gorm:"column:id;primaryKey;autoIncrement" json:"id"`
	McpServerID         uint64    `gorm:"column:mcp_server_id;not null;index" json:"mcpServerId"`
	ToolName            string    `gorm:"column:tool_name;size:128;not null" json:"toolName"`
	Description         string    `gorm:"column:description;size:1024;not null" json:"description"`
	InputSchemaJSON     string    `gorm:"column:input_schema_json;type:longtext;not null" json:"inputSchemaJson"`
	HTTPMethod          string    `gorm:"column:http_method;size:16;default:GET;not null" json:"httpMethod"`
	PathTemplate        string    `gorm:"column:path_template;size:512;not null" json:"pathTemplate"`
	QueryTemplateJSON   string    `gorm:"column:query_template_json;type:text" json:"queryTemplateJson"`
	HeadersTemplateJSON string    `gorm:"column:headers_template_json;type:text" json:"headersTemplateJson"`
	BodyTemplate        string    `gorm:"column:body_template;type:longtext" json:"bodyTemplate"`
	ResponseExtractPath string    `gorm:"column:response_extract_path;size:255" json:"responseExtractPath"`
	TimeoutMs           int       `gorm:"column:timeout_ms;default:10000;not null" json:"timeoutMs"`
	Enabled             bool      `gorm:"column:enabled;default:true;not null" json:"enabled"`
	CreatedAt           time.Time `gorm:"column:created_at;autoCreateTime" json:"createdAt"`
	UpdatedAt           time.Time `gorm:"column:updated_at;autoUpdateTime" json:"updatedAt"`
}

func (McpCustomTool) TableName() string { return "mcp_custom_tool" }

type McpToolCallLog struct {
	ID              uint64    `gorm:"column:id;primaryKey;autoIncrement" json:"id"`
	McpServerID     uint64    `gorm:"column:mcp_server_id;not null;index" json:"mcpServerId"`
	McpServerCode   string    `gorm:"column:mcp_server_code;size:64;not null" json:"mcpServerCode"`
	ToolName        string    `gorm:"column:tool_name;size:128;not null" json:"toolName"`
	CallerSource    string    `gorm:"column:caller_source;size:32;default:MCP_RPC;not null" json:"callerSource"`
	HTTPMethod      string    `gorm:"column:http_method;size:16" json:"httpMethod"`
	ResolvedURL     string    `gorm:"column:resolved_url;size:1024" json:"resolvedUrl"`
	RequestArgsJSON string    `gorm:"column:request_args_json;type:text" json:"requestArgsJson"`
	StatusCode      int       `gorm:"column:status_code;default:0;not null" json:"statusCode"`
	Success         bool      `gorm:"column:success;default:false;not null" json:"success"`
	ElapsedMs       int64     `gorm:"column:elapsed_ms;default:0;not null" json:"elapsedMs"`
	Truncated       bool      `gorm:"column:truncated;default:false;not null" json:"truncated"`
	ErrorMessage    string    `gorm:"column:error_message;size:1024" json:"errorMessage"`
	ResponsePreview string    `gorm:"column:response_preview;type:text" json:"responsePreview"`
	CreatedAt       time.Time `gorm:"column:created_at;autoCreateTime" json:"createdAt"`
}

func (McpToolCallLog) TableName() string { return "mcp_tool_call_log" }

type SkillDefinition struct {
	ID            uint64    `gorm:"column:id;primaryKey;autoIncrement" json:"id"`
	Code          string    `gorm:"column:code;size:64;uniqueIndex;not null" json:"code"`
	Name          string    `gorm:"column:name;size:128;not null" json:"name"`
	Description   string    `gorm:"column:description;size:512" json:"description"`
	ContentMd     string    `gorm:"column:content_md;type:longtext;not null" json:"contentMd"`
	SourceType    string    `gorm:"column:source_type;size:32;default:INLINE;not null" json:"sourceType"`
	SourcePath    string    `gorm:"column:source_path;size:512" json:"sourcePath"`
	Builtin       bool      `gorm:"column:is_builtin;default:false;not null" json:"builtin"`
	Enabled       bool      `gorm:"column:enabled;default:true;not null" json:"enabled"`
	PublicVisible bool      `gorm:"column:public_visible;default:true;not null" json:"publicVisible"`
	CreatedAt     time.Time `gorm:"column:created_at;autoCreateTime" json:"createdAt"`
	UpdatedAt     time.Time `gorm:"column:updated_at;autoUpdateTime" json:"updatedAt"`
}

func (SkillDefinition) TableName() string { return "skill_definition" }

type BotRole struct {
	ID              uint64            `gorm:"column:id;primaryKey;autoIncrement" json:"id"`
	RoleKey         string            `gorm:"column:role_key;size:64;uniqueIndex;not null" json:"roleKey"`
	Name            string            `gorm:"column:name;size:128;not null" json:"name"`
	BotType         string            `gorm:"column:bot_type;size:32;default:WORKER;not null" json:"botType"`
	Description     string            `gorm:"column:description;size:512" json:"description"`
	AppID           string            `gorm:"column:app_id;size:128" json:"appId"`
	AppSecretEnc    string            `gorm:"column:app_secret_enc;size:512" json:"-"`
	FeishuBotOpenID string            `gorm:"column:feishu_bot_open_id;size:128" json:"feishuBotOpenId"`
	AvatarURL       string            `gorm:"column:avatar_url;size:512" json:"avatarUrl"`
	SystemPrompt    string            `gorm:"column:system_prompt;type:longtext" json:"systemPrompt"`
	AgentType       string            `gorm:"column:agent_type;size:32;default:claudecode;not null" json:"agentType"`
	AgentModel      string            `gorm:"column:agent_model;size:128" json:"agentModel"`
	ModelProvider   string            `gorm:"column:model_provider;size:128" json:"modelProvider"`
	WorkDir         string            `gorm:"column:work_dir;size:512" json:"workDir"`
	Status          string            `gorm:"column:status;size:32;default:CONFIGURED;not null" json:"status"`
	CreatedAt       time.Time         `gorm:"column:created_at;autoCreateTime" json:"createdAt"`
	UpdatedAt       time.Time         `gorm:"column:updated_at;autoUpdateTime" json:"updatedAt"`
	McpServers      []McpServer       `gorm:"many2many:bot_role_mcp;joinForeignKey:BotRoleID;joinReferences:McpServerID" json:"mcpServers"`
	Skills          []SkillDefinition `gorm:"many2many:bot_role_skill;joinForeignKey:BotRoleID;joinReferences:SkillID" json:"skills"`
}

func (BotRole) TableName() string { return "bot_role" }

type BotRoleMcp struct {
	BotRoleID   uint64 `gorm:"column:bot_role_id;primaryKey"`
	McpServerID uint64 `gorm:"column:mcp_server_id;primaryKey"`
}

func (BotRoleMcp) TableName() string { return "bot_role_mcp" }

type BotRoleSkill struct {
	BotRoleID uint64 `gorm:"column:bot_role_id;primaryKey"`
	SkillID   uint64 `gorm:"column:skill_id;primaryKey"`
}

func (BotRoleSkill) TableName() string { return "bot_role_skill" }

type DevProject struct {
	ID               uint64              `gorm:"column:id;primaryKey;autoIncrement" json:"id"`
	Code             string              `gorm:"column:code;size:64;uniqueIndex;not null" json:"code"`
	Name             string              `gorm:"column:name;size:128;not null" json:"name"`
	RepoPath         string              `gorm:"column:repo_path;size:512;not null" json:"repoPath"`
	GitRemoteURL     string              `gorm:"column:git_remote_url;size:512" json:"gitRemoteUrl"`
	BaseBranch       string              `gorm:"column:base_branch;size:128;default:main;not null" json:"baseBranch"`
	GitMergeStrategy string              `gorm:"column:git_merge_strategy;size:32;default:CREATE_MR;not null" json:"gitMergeStrategy"`
	BranchPrefix     string              `gorm:"column:branch_prefix;size:64;default:feat/;not null" json:"branchPrefix"`
	TagEnabled       bool                `gorm:"column:tag_enabled;default:false;not null" json:"tagEnabled"`
	TagPattern       string              `gorm:"column:tag_pattern;size:128;default:v{yyyyMMdd}-{run_code}" json:"tagPattern"`
	TagStrategy      string              `gorm:"column:tag_strategy;size:32;default:MANUAL;not null" json:"tagStrategy"`
	WorktreeRoot     string              `gorm:"column:worktree_root;size:512;not null" json:"worktreeRoot"`
	ProjectRules     string              `gorm:"column:project_rules;type:longtext" json:"projectRules"`
	OwnerUserIDsJSON string              `gorm:"column:owner_user_ids_json;size:512" json:"ownerUserIdsJson"`
	CreatedAt        time.Time           `gorm:"column:created_at;autoCreateTime" json:"createdAt"`
	UpdatedAt        time.Time           `gorm:"column:updated_at;autoUpdateTime" json:"updatedAt"`
	Repositories     []ProjectRepository `gorm:"foreignKey:ProjectID" json:"repositories"`
	OwnerUserIDs     []uint64            `gorm:"-" json:"ownerUserIds"`
	Owners           []map[string]any    `gorm:"-" json:"owners"`
	Accessible       bool                `gorm:"-" json:"accessible"`
	RunStats         map[string]any      `gorm:"-" json:"runStats,omitempty"`
}

func (DevProject) TableName() string { return "dev_project" }

type ProjectRepository struct {
	ID                uint64    `gorm:"column:id;primaryKey;autoIncrement" json:"id"`
	ProjectID         uint64    `gorm:"column:project_id;not null;index" json:"projectId"`
	Name              string    `gorm:"column:name;size:128;not null" json:"name"`
	RepoRole          string    `gorm:"column:repo_role;size:32;default:GENERAL;not null" json:"repoRole"`
	RepoPath          string    `gorm:"column:repo_path;size:512;not null" json:"repoPath"`
	GitRemoteURL      string    `gorm:"column:git_remote_url;size:512" json:"gitRemoteUrl"`
	BaseBranch        string    `gorm:"column:base_branch;size:128;default:main;not null" json:"baseBranch"`
	GitMergeStrategy  string    `gorm:"column:git_merge_strategy;size:32;default:CREATE_MR;not null" json:"gitMergeStrategy"`
	JenkinsJobName    string    `gorm:"column:jenkins_job_name;size:128" json:"jenkinsJobName"`
	JenkinsParamsJSON string    `gorm:"column:jenkins_params_json;type:text" json:"jenkinsParamsJson"`
	DeploySpec        string    `gorm:"column:deploy_spec;type:longtext" json:"deploySpec"`
	Description       string    `gorm:"column:description;type:longtext" json:"description"`
	PrimaryRepo       bool      `gorm:"column:is_primary;default:false;not null" json:"primaryRepo"`
	SortOrder         int       `gorm:"column:sort_order;default:0;not null" json:"sortOrder"`
	CreatedAt         time.Time `gorm:"column:created_at;autoCreateTime" json:"createdAt"`
	UpdatedAt         time.Time `gorm:"column:updated_at;autoUpdateTime" json:"updatedAt"`
}

func (ProjectRepository) TableName() string { return "project_repository" }

type ProjectMemory struct {
	ID        uint64    `gorm:"column:id;primaryKey;autoIncrement" json:"id"`
	ProjectID uint64    `gorm:"column:project_id;not null;index" json:"projectId"`
	Category  string    `gorm:"column:category;size:32;default:CONVENTION;not null" json:"category"`
	Title     string    `gorm:"column:title;size:160;not null" json:"title"`
	Content   string    `gorm:"column:content;type:longtext;not null" json:"content"`
	Source    string    `gorm:"column:source;size:64;default:HUMAN;not null" json:"source"`
	Pinned    bool      `gorm:"column:pinned;default:true;not null" json:"pinned"`
	CreatedAt time.Time `gorm:"column:created_at;autoCreateTime" json:"createdAt"`
	UpdatedAt time.Time `gorm:"column:updated_at;autoUpdateTime" json:"updatedAt"`
}

func (ProjectMemory) TableName() string { return "project_memory" }

type PipelineTemplate struct {
	ID              uint64          `gorm:"column:id;primaryKey;autoIncrement" json:"id"`
	Code            string          `gorm:"column:code;size:64;uniqueIndex;not null" json:"code"`
	Name            string          `gorm:"column:name;size:128;not null" json:"name"`
	Description     string          `gorm:"column:description;size:512" json:"description"`
	DefaultTemplate bool            `gorm:"column:is_default;default:false;not null" json:"defaultTemplate"`
	CreatedAt       time.Time       `gorm:"column:created_at;autoCreateTime" json:"createdAt"`
	UpdatedAt       time.Time       `gorm:"column:updated_at;autoUpdateTime" json:"updatedAt"`
	Stages          []PipelineStage `gorm:"foreignKey:TemplateID" json:"stages"`
}

func (PipelineTemplate) TableName() string { return "pipeline_template" }

type PipelineStage struct {
	ID                   uint64  `gorm:"column:id;primaryKey;autoIncrement" json:"id"`
	TemplateID           uint64  `gorm:"column:template_id;not null;index" json:"templateId"`
	StageOrder           int     `gorm:"column:stage_order;not null" json:"stageOrder"`
	StageKey             string  `gorm:"column:stage_key;size:64;not null" json:"stageKey"`
	Name                 string  `gorm:"column:name;size:128;not null" json:"name"`
	BotRoleID            uint64  `gorm:"column:bot_role_id;not null" json:"botRoleId"`
	OwnerUserID          *uint64 `gorm:"column:owner_user_id" json:"ownerUserId"`
	PromptTemplate       string  `gorm:"column:prompt_template;type:longtext;not null" json:"promptTemplate"`
	RequireApproval      bool    `gorm:"column:require_approval;default:false;not null" json:"requireApproval"`
	RejectTargetStageKey string  `gorm:"column:reject_target_stage_key;size:64" json:"rejectTargetStageKey"`
	TimeoutMinutes       int     `gorm:"column:timeout_minutes;default:60;not null" json:"timeoutMinutes"`
}

func (PipelineStage) TableName() string { return "pipeline_stage" }

type RequirementRun struct {
	ID                   uint64    `gorm:"column:id;primaryKey;autoIncrement" json:"id"`
	RunCode              string    `gorm:"column:run_code;size:64;uniqueIndex;not null" json:"runCode"`
	ProjectID            uint64    `gorm:"column:project_id;not null;index" json:"projectId"`
	TemplateID           uint64    `gorm:"column:template_id;not null" json:"templateId"`
	Title                string    `gorm:"column:title;size:255;not null" json:"title"`
	Description          string    `gorm:"column:description;type:longtext" json:"description"`
	Status               string    `gorm:"column:status;size:32;default:PENDING;not null" json:"status"`
	CurrentStageKey      string    `gorm:"column:current_stage_key;size:64" json:"currentStageKey"`
	FeishuChatID         string    `gorm:"column:feishu_chat_id;size:128" json:"feishuChatId"`
	GitBranch            string    `gorm:"column:git_branch;size:128" json:"gitBranch"`
	WorktreePath         string    `gorm:"column:worktree_path;size:512" json:"worktreePath"`
	WorktreesJSON        string    `gorm:"column:worktrees_json;type:text" json:"worktreesJson"`
	ArtifactsDir         string    `gorm:"column:artifacts_dir;size:512" json:"artifactsDir"`
	CreatedBy            string    `gorm:"column:created_by;size:64;default:admin;not null" json:"createdBy"`
	OwnerUserID          *uint64   `gorm:"column:owner_user_id" json:"ownerUserId"`
	StageOwnersJSON      string    `gorm:"column:stage_owners_json;type:text" json:"stageOwnersJson"`
	DeliveryResultJSON   string    `gorm:"column:delivery_result_json;type:text" json:"deliveryResultJson"`
	MemoryCandidatesJSON string    `gorm:"column:memory_candidates_json;type:longtext" json:"memoryCandidatesJson"`
	CreatedAt            time.Time `gorm:"column:created_at;autoCreateTime" json:"createdAt"`
	UpdatedAt            time.Time `gorm:"column:updated_at;autoUpdateTime" json:"updatedAt"`
}

func (RequirementRun) TableName() string { return "requirement_run" }

type StageExecution struct {
	ID                uint64     `gorm:"column:id;primaryKey;autoIncrement" json:"id"`
	RunID             uint64     `gorm:"column:run_id;not null;index" json:"runId"`
	StageKey          string     `gorm:"column:stage_key;size:64;not null" json:"stageKey"`
	AttemptNo         int        `gorm:"column:attempt_no;default:1;not null" json:"attemptNo"`
	BotRoleID         uint64     `gorm:"column:bot_role_id;not null" json:"botRoleId"`
	Status            string     `gorm:"column:status;size:32;default:PENDING;not null" json:"status"`
	Summary           string     `gorm:"column:summary;type:longtext" json:"summary"`
	ArtifactsJSON     string     `gorm:"column:artifacts_json;type:text" json:"artifactsJson"`
	ProgressLog       string     `gorm:"column:progress_log;type:longtext" json:"progressLog"`
	ToolEventsJSON    string     `gorm:"column:tool_events_json;type:longtext" json:"toolEventsJson"`
	InputTokens       int64      `gorm:"column:input_tokens;default:0;not null" json:"inputTokens"`
	OutputTokens      int64      `gorm:"column:output_tokens;default:0;not null" json:"outputTokens"`
	CostUSD           float64    `gorm:"column:cost_usd;default:0;not null" json:"costUsd"`
	ErrorCategory     string     `gorm:"column:error_category;size:64" json:"errorCategory"`
	ApprovalCardMsgID string     `gorm:"column:approval_card_msg_id;size:128" json:"approvalCardMsgId"`
	ReviewerComment   string     `gorm:"column:reviewer_comment;type:text" json:"reviewerComment"`
	StartedAt         *time.Time `gorm:"column:started_at" json:"startedAt"`
	FinishedAt        *time.Time `gorm:"column:finished_at" json:"finishedAt"`
	CreatedAt         time.Time  `gorm:"column:created_at;autoCreateTime" json:"createdAt"`
	UpdatedAt         time.Time  `gorm:"column:updated_at;autoUpdateTime" json:"updatedAt"`
}

func (StageExecution) TableName() string { return "stage_execution" }

type BotChatSession struct {
	ID              uint64     `gorm:"column:id;primaryKey;autoIncrement" json:"id"`
	UserID          uint64     `gorm:"column:user_id;not null;index" json:"userId"`
	BotRoleID       uint64     `gorm:"column:bot_role_id;not null;index" json:"botRoleId"`
	Title           string     `gorm:"column:title;size:200;default:新对话;not null" json:"title"`
	ClaudeSessionID string     `gorm:"column:claude_session_id;size:128" json:"claudeSessionId"`
	MessageCount    int        `gorm:"column:message_count;default:0;not null" json:"messageCount"`
	LastMessageAt   *time.Time `gorm:"column:last_message_at" json:"lastMessageAt"`
	CreatedAt       time.Time  `gorm:"column:created_at;autoCreateTime" json:"createdAt"`
	UpdatedAt       time.Time  `gorm:"column:updated_at;autoUpdateTime" json:"updatedAt"`
}

func (BotChatSession) TableName() string { return "bot_chat_session" }

type BotChatMessage struct {
	ID             uint64    `gorm:"column:id;primaryKey;autoIncrement" json:"id"`
	SessionID      uint64    `gorm:"column:session_id;not null;index" json:"sessionId"`
	Role           string    `gorm:"column:role;size:16;not null" json:"role"`
	Content        string    `gorm:"column:content;type:longtext;not null" json:"content"`
	ToolEventsJSON string    `gorm:"column:tool_events_json;type:longtext" json:"toolEventsJson"`
	ElapsedMs      int64     `gorm:"column:elapsed_ms;default:0;not null" json:"elapsedMs"`
	InputTokens    int64     `gorm:"column:input_tokens;default:0;not null" json:"inputTokens"`
	OutputTokens   int64     `gorm:"column:output_tokens;default:0;not null" json:"outputTokens"`
	CostUSD        float64   `gorm:"column:cost_usd;default:0;not null" json:"costUsd"`
	ModelName      string    `gorm:"column:model_name;size:128" json:"modelName"`
	Status         string    `gorm:"column:status;size:16;default:DONE;not null" json:"status"`
	ErrorMessage   string    `gorm:"column:error_message;size:1024" json:"errorMessage"`
	CreatedAt      time.Time `gorm:"column:created_at;autoCreateTime" json:"createdAt"`
}

func (BotChatMessage) TableName() string { return "bot_chat_message" }

type RequirementGroupMessage struct {
	ID              uint64    `gorm:"column:id;primaryKey;autoIncrement" json:"id"`
	RunCode         string    `gorm:"column:run_code;size:64;index" json:"runCode"`
	FeishuChatID    string    `gorm:"column:feishu_chat_id;size:128;not null;index" json:"feishuChatId"`
	FeishuMessageID *string   `gorm:"column:feishu_message_id;size:128;uniqueIndex" json:"feishuMessageId"`
	MsgType         string    `gorm:"column:msg_type;size:32;default:text;not null" json:"msgType"`
	SenderType      string    `gorm:"column:sender_type;size:32;default:user;not null" json:"senderType"`
	SenderID        string    `gorm:"column:sender_id;size:128" json:"senderId"`
	SenderName      string    `gorm:"column:sender_name;size:128" json:"senderName"`
	SenderAvatar    string    `gorm:"column:sender_avatar;size:512" json:"senderAvatar"`
	SenderRoleKey   string    `gorm:"column:sender_role_key;size:64" json:"senderRoleKey"`
	CardTitle       string    `gorm:"column:card_title;size:255" json:"cardTitle"`
	ContentText     string    `gorm:"column:content_text;type:longtext;not null" json:"contentText"`
	RawContent      string    `gorm:"column:raw_content;type:longtext" json:"rawContent"`
	IsKeyEvent      bool      `gorm:"column:is_key_event;default:false;not null" json:"isKeyEvent"`
	SentAt          time.Time `gorm:"column:sent_at" json:"sentAt"`
	CreatedAt       time.Time `gorm:"column:created_at;autoCreateTime" json:"createdAt"`
}

func (RequirementGroupMessage) TableName() string { return "requirement_group_message" }

type InboxNotification struct {
	ID           uint64     `gorm:"column:id;primaryKey;autoIncrement" json:"id"`
	UserID       uint64     `gorm:"column:user_id;not null;index" json:"userId"`
	Category     string     `gorm:"column:category;size:32;default:APPROVAL;not null" json:"category"`
	Severity     string     `gorm:"column:severity;size:16;default:INFO;not null" json:"severity"`
	Title        string     `gorm:"column:title;size:200;not null" json:"title"`
	Body         string     `gorm:"column:body;type:text" json:"body"`
	RefType      string     `gorm:"column:ref_type;size:32" json:"refType"`
	RefCode      string     `gorm:"column:ref_code;size:128" json:"refCode"`
	ProjectID    *uint64    `gorm:"column:project_id" json:"projectId"`
	LinkURL      string     `gorm:"column:link_url;size:255" json:"linkUrl"`
	Status       string     `gorm:"column:status;size:16;default:UNREAD;not null;index" json:"status"`
	SnoozedUntil *time.Time `gorm:"column:snoozed_until" json:"snoozedUntil"`
	DedupeKey    string     `gorm:"column:dedupe_key;size:160;index" json:"dedupeKey"`
	CreatedAt    time.Time  `gorm:"column:created_at;autoCreateTime" json:"createdAt"`
	UpdatedAt    time.Time  `gorm:"column:updated_at;autoUpdateTime" json:"updatedAt"`
}

func (InboxNotification) TableName() string { return "inbox_notification" }

type AutopilotJob struct {
	ID                 uint64     `gorm:"column:id;primaryKey;autoIncrement" json:"id"`
	Code               string     `gorm:"column:code;size:64;uniqueIndex;not null" json:"code"`
	Name               string     `gorm:"column:name;size:160;not null" json:"name"`
	Description        string     `gorm:"column:description;size:512" json:"description"`
	Runbook            string     `gorm:"column:runbook;type:longtext;not null" json:"runbook"`
	BotRoleID          uint64     `gorm:"column:bot_role_id;not null" json:"botRoleId"`
	ProjectID          *uint64    `gorm:"column:project_id" json:"projectId"`
	TemplateID         *uint64    `gorm:"column:template_id" json:"templateId"`
	ExecutionMode      string     `gorm:"column:execution_mode;size:32;default:RUN_ONLY;not null" json:"executionMode"`
	TriggerType        string     `gorm:"column:trigger_type;size:24;default:CRON;not null" json:"triggerType"`
	CronExpr           string     `gorm:"column:cron_expr;size:64" json:"cronExpr"`
	WebhookSecret      string     `gorm:"column:webhook_secret;size:128;uniqueIndex" json:"webhookSecret"`
	NotifyFeishuChatID string     `gorm:"column:notify_feishu_chat_id;size:128" json:"notifyFeishuChatId"`
	Enabled            bool       `gorm:"column:enabled;default:true;not null" json:"enabled"`
	LastRunAt          *time.Time `gorm:"column:last_run_at" json:"lastRunAt"`
	LastStatus         string     `gorm:"column:last_status;size:32" json:"lastStatus"`
	NextRunAt          *time.Time `gorm:"column:next_run_at" json:"nextRunAt"`
	CreatedBy          string     `gorm:"column:created_by;size:64;default:admin;not null" json:"createdBy"`
	CreatedAt          time.Time  `gorm:"column:created_at;autoCreateTime" json:"createdAt"`
	UpdatedAt          time.Time  `gorm:"column:updated_at;autoUpdateTime" json:"updatedAt"`
}

func (AutopilotJob) TableName() string { return "autopilot_job" }

type AutopilotRun struct {
	ID                 uint64     `gorm:"column:id;primaryKey;autoIncrement" json:"id"`
	JobID              uint64     `gorm:"column:job_id;not null;index" json:"jobId"`
	TriggerSource      string     `gorm:"column:trigger_source;size:24;default:MANUAL;not null" json:"triggerSource"`
	Status             string     `gorm:"column:status;size:24;default:RUNNING;not null" json:"status"`
	TriggerPayload     string     `gorm:"column:trigger_payload;type:longtext" json:"triggerPayload"`
	RequirementRunCode string     `gorm:"column:requirement_run_code;size:64" json:"requirementRunCode"`
	OutputSummary      string     `gorm:"column:output_summary;type:longtext" json:"outputSummary"`
	ToolEventsJSON     string     `gorm:"column:tool_events_json;type:longtext" json:"toolEventsJson"`
	ErrorMessage       string     `gorm:"column:error_message;type:text" json:"errorMessage"`
	InputTokens        int64      `gorm:"column:input_tokens;default:0;not null" json:"inputTokens"`
	OutputTokens       int64      `gorm:"column:output_tokens;default:0;not null" json:"outputTokens"`
	CostUSD            float64    `gorm:"column:cost_usd;default:0;not null" json:"costUsd"`
	DurationMs         int64      `gorm:"column:duration_ms;default:0;not null" json:"durationMs"`
	StartedAt          *time.Time `gorm:"column:started_at" json:"startedAt"`
	FinishedAt         *time.Time `gorm:"column:finished_at" json:"finishedAt"`
	CreatedAt          time.Time  `gorm:"column:created_at;autoCreateTime" json:"createdAt"`
}

func (AutopilotRun) TableName() string { return "autopilot_run" }

// AutoMigrate creates tables safely when running against SQLite (tests) or fresh MySQL.
func AutoMigrate(db *gorm.DB) error {
	return db.AutoMigrate(
		&SysUser{},
		&UserGitAccount{},
		&GlobalSetting{},
		&GlobalMemory{},
		&McpServer{},
		&McpCustomTool{},
		&McpToolCallLog{},
		&SkillDefinition{},
		&BotRole{},
		&BotRoleMcp{},
		&BotRoleSkill{},
		&DevProject{},
		&ProjectRepository{},
		&ProjectMemory{},
		&PipelineTemplate{},
		&PipelineStage{},
		&RequirementRun{},
		&StageExecution{},
		&BotChatSession{},
		&BotChatMessage{},
		&RequirementGroupMessage{},
		&InboxNotification{},
		&AutopilotJob{},
		&AutopilotRun{},
	)
}
