package config

import (
	"os"
	"path/filepath"
	"strconv"
	"strings"

	"gopkg.in/yaml.v3"
)

type Config struct {
	Server    ServerConfig    `yaml:"server"`
	Database  DatabaseConfig  `yaml:"database"`
	Redis     RedisConfig     `yaml:"redis"`
	Workspace WorkspaceConfig `yaml:"workspace"`
	Auth      AuthConfig      `yaml:"auth"`
	Crypto    CryptoConfig    `yaml:"crypto"`
	MCP       MCPConfig       `yaml:"mcp"`
	CcConnect CcConnectConfig `yaml:"cc_connect"`
	Feishu    FeishuConfig    `yaml:"feishu"`
	Jenkins   JenkinsConfig   `yaml:"jenkins"`
}

type ServerConfig struct {
	Port               int      `yaml:"port"`
	BaseURL            string   `yaml:"base_url"`
	CorsAllowedOrigins []string `yaml:"cors_allowed_origins"`
}

type DatabaseConfig struct {
	Driver string `yaml:"driver"`
	DSN    string `yaml:"dsn"`
}

type RedisConfig struct {
	Addr     string `yaml:"addr"`
	Password string `yaml:"password"`
	DB       int    `yaml:"db"`
}

type WorkspaceConfig struct {
	BaseDir string `yaml:"base_dir"`
}

type AuthConfig struct {
	JWTSecret            string `yaml:"jwt_secret"`
	JWTExpirationSeconds int64  `yaml:"jwt_expiration_seconds"`
	DefaultAdminUsername string `yaml:"default_admin_username"`
	DefaultAdminPassword string `yaml:"default_admin_password"`
}

type CryptoConfig struct {
	SecretKey string `yaml:"secret_key"`
}

type MCPConfig struct {
	BearerToken string `yaml:"bearer_token"`
}

type CcConnectConfig struct {
	Binary           string `yaml:"binary"`
	ConfigPath       string `yaml:"config_path"`
	WorkspaceBaseDir string `yaml:"workspace_base_dir"`
	WebhookURL       string `yaml:"webhook_url"`
	ManagementURL    string `yaml:"management_url"`
	ManagementToken  string `yaml:"management_token"`
	HookSecret       string `yaml:"hook_secret"`
}

type FeishuConfig struct {
	Enabled     bool   `yaml:"enabled"`
	AdminOpenID string `yaml:"admin_open_id"`
}

type JenkinsConfig struct {
	Enabled              bool   `yaml:"enabled"`
	URL                  string `yaml:"url"`
	Username             string `yaml:"username"`
	APIToken             string `yaml:"api_token"`
	DefaultCredentialsID string `yaml:"default_credentials_id"`
}

func Default() *Config {
	home, _ := os.UserHomeDir()
	return &Config{
		Server: ServerConfig{
			Port:               8080,
			BaseURL:            "http://127.0.0.1:8080",
			CorsAllowedOrigins: []string{"http://localhost:5173", "http://127.0.0.1:5173"},
		},
		Database: DatabaseConfig{
			Driver: "mysql",
			DSN:    "root:@tcp(127.0.0.1:3306)/dev_flow?charset=utf8mb4&parseTime=True&loc=Asia%2FShanghai",
		},
		Redis: RedisConfig{
			Addr: "127.0.0.1:6379",
		},
		Workspace: WorkspaceConfig{
			BaseDir: filepath.Join(home, ".dev-flow"),
		},
		Auth: AuthConfig{
			JWTSecret:            "dev-flow-local-jwt-secret-key-please-change-in-local-yml-2026",
			JWTExpirationSeconds: 86400,
			DefaultAdminUsername: "admin",
		},
		Crypto: CryptoConfig{
			SecretKey: "devflow-aes-256-secret-key-2026!",
		},
		MCP: MCPConfig{
			BearerToken: "devflow-mcp-local-token-2026",
		},
		CcConnect: CcConnectConfig{
			Binary:        "/opt/homebrew/bin/cc-connect",
			ConfigPath:    filepath.Join(home, ".cc-connect", "config.toml"),
			WebhookURL:    "http://127.0.0.1:9111/hook",
			ManagementURL: "http://127.0.0.1:9820",
			HookSecret:    "devflow-hook-secret-2026",
		},
	}
}

func Load(paths ...string) (*Config, error) {
	cfg := Default()
	if len(paths) == 0 {
		if envPath := strings.TrimSpace(os.Getenv("DEVFLOW_CONFIG_FILE")); envPath != "" {
			paths = []string{envPath}
		} else {
			paths = []string{"config.yaml", "config.local.yaml"}
		}
	}
	for _, p := range paths {
		raw, err := os.ReadFile(p)
		if err != nil {
			if os.IsNotExist(err) {
				continue
			}
			return nil, err
		}
		if err := yaml.Unmarshal(raw, cfg); err != nil {
			return nil, err
		}
	}
	applyEnvOverrides(cfg)
	cfg.Workspace.BaseDir = expandHome(cfg.Workspace.BaseDir)
	cfg.CcConnect.ConfigPath = expandHome(cfg.CcConnect.ConfigPath)
	cfg.CcConnect.WorkspaceBaseDir = expandHome(cfg.CcConnect.WorkspaceBaseDir)
	cfg.Server.BaseURL = strings.TrimRight(cfg.Server.BaseURL, "/")
	cfg.Jenkins.URL = strings.TrimRight(cfg.Jenkins.URL, "/")
	return cfg, nil
}

func applyEnvOverrides(cfg *Config) {
	if v := os.Getenv("DEVFLOW_DB_DRIVER"); v != "" {
		cfg.Database.Driver = v
	}
	if v := os.Getenv("DEVFLOW_DB_DSN"); v != "" {
		cfg.Database.DSN = v
	}
	if v := os.Getenv("DEVFLOW_REDIS_ADDR"); v != "" {
		cfg.Redis.Addr = v
	}
	if v := os.Getenv("DEVFLOW_REDIS_PASSWORD"); v != "" {
		cfg.Redis.Password = v
	}
	if v := os.Getenv("DEVFLOW_SERVER_PORT"); v != "" {
		if p, err := strconv.Atoi(v); err == nil && p > 0 {
			cfg.Server.Port = p
		}
	}
	if v := os.Getenv("DEVFLOW_FEISHU_ENABLED"); v != "" {
		cfg.Feishu.Enabled = strings.EqualFold(v, "true") || v == "1"
	}
	if v := os.Getenv("DEVFLOW_SERVER_BASE_URL"); v != "" {
		cfg.Server.BaseURL = v
	}
	if v := os.Getenv("DEVFLOW_JWT_SECRET"); v != "" {
		cfg.Auth.JWTSecret = v
	}
	if v := os.Getenv("DEVFLOW_CRYPTO_KEY"); v != "" {
		cfg.Crypto.SecretKey = v
	}
	if v := os.Getenv("DEVFLOW_MCP_TOKEN"); v != "" {
		cfg.MCP.BearerToken = v
	}
	if v := os.Getenv("DEVFLOW_CORS_ORIGINS"); v != "" {
		parts := strings.Split(v, ",")
		out := make([]string, 0, len(parts))
		for _, p := range parts {
			if t := strings.TrimSpace(p); t != "" {
				out = append(out, t)
			}
		}
		if len(out) > 0 {
			cfg.Server.CorsAllowedOrigins = out
		}
	}
	if v := os.Getenv("DEVFLOW_JENKINS_URL"); v != "" {
		cfg.Jenkins.URL = v
	}
	if v := os.Getenv("DEVFLOW_JENKINS_USERNAME"); v != "" {
		cfg.Jenkins.Username = v
	}
	if v := os.Getenv("DEVFLOW_JENKINS_API_TOKEN"); v != "" {
		cfg.Jenkins.APIToken = v
	}
	if v := os.Getenv("DEVFLOW_ADMIN_USERNAME"); v != "" {
		cfg.Auth.DefaultAdminUsername = v
	}
	if v := os.Getenv("DEVFLOW_ADMIN_PASSWORD"); v != "" {
		cfg.Auth.DefaultAdminPassword = v
	}
	if v := os.Getenv("DEVFLOW_WORKSPACE_DIR"); v != "" {
		cfg.Workspace.BaseDir = v
	}
	if v := os.Getenv("DEVFLOW_CC_CONNECT_BINARY"); v != "" {
		cfg.CcConnect.Binary = v
	}
	if v := os.Getenv("DEVFLOW_CC_CONNECT_CONFIG_PATH"); v != "" {
		cfg.CcConnect.ConfigPath = v
	}
	if v := os.Getenv("DEVFLOW_CC_CONNECT_WORKSPACE_DIR"); v != "" {
		cfg.CcConnect.WorkspaceBaseDir = v
	} else if v := os.Getenv("DEVFLOW_HOST_WORKSPACE_DIR"); v != "" && (strings.HasPrefix(v, "/") || strings.HasPrefix(v, "~/")) {
		cfg.CcConnect.WorkspaceBaseDir = v
	}
	if v := os.Getenv("DEVFLOW_CC_CONNECT_WEBHOOK_URL"); v != "" {
		cfg.CcConnect.WebhookURL = v
	}
	if v := os.Getenv("DEVFLOW_CC_CONNECT_MANAGEMENT_URL"); v != "" {
		cfg.CcConnect.ManagementURL = v
	}
	if v := os.Getenv("DEVFLOW_CC_CONNECT_MANAGEMENT_TOKEN"); v != "" {
		cfg.CcConnect.ManagementToken = v
	}
	if v := os.Getenv("DEVFLOW_CC_CONNECT_HOOK_SECRET"); v != "" {
		cfg.CcConnect.HookSecret = v
	}
}

func expandHome(p string) string {
	if strings.HasPrefix(p, "~/") {
		if home, err := os.UserHomeDir(); err == nil {
			return filepath.Join(home, p[2:])
		}
	}
	return p
}
