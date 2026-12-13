package main

import (
	"context"
	"fmt"
	"log"
	"net/http"
	"os"
	"os/signal"
	"path/filepath"
	"strings"
	"syscall"
	"time"

	"github.com/Mrruigege/devflow/backend/internal/config"
	"github.com/Mrruigege/devflow/backend/internal/handler"
	"github.com/Mrruigege/devflow/backend/internal/middleware"
	"github.com/Mrruigege/devflow/backend/internal/model"
	"github.com/Mrruigege/devflow/backend/internal/pkg/crypto"
	jwtpkg "github.com/Mrruigege/devflow/backend/internal/pkg/jwt"
	"github.com/Mrruigege/devflow/backend/internal/service"
	"github.com/gin-gonic/gin"
	"github.com/glebarez/sqlite"
	"github.com/redis/go-redis/v9"
	"gorm.io/driver/mysql"
	"gorm.io/gorm"
	"gorm.io/gorm/logger"
)

func main() {
	cfg, err := config.Load()
	if err != nil {
		log.Fatalf("load config failed: %v", err)
	}

	db, err := openDB(cfg)
	if err != nil {
		log.Fatalf("open database failed: %v", err)
	}

	var rdb *redis.Client
	if strings.TrimSpace(cfg.Redis.Addr) != "" {
		rdb = redis.NewClient(&redis.Options{
			Addr:     cfg.Redis.Addr,
			Password: cfg.Redis.Password,
			DB:       cfg.Redis.DB,
		})
		pingCtx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
		if err := rdb.Ping(pingCtx).Err(); err != nil {
			log.Printf("[redis] unavailable (%v); JWT blacklist falls back to in-memory store", err)
			rdb = nil
		}
		cancel()
	}

	router, bgStart := BuildApp(cfg, db, rdb)

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	bgStart(ctx)

	addr := fmt.Sprintf(":%d", cfg.Server.Port)
	srv := &http.Server{
		Addr:              addr,
		Handler:           router,
		ReadHeaderTimeout: 15 * time.Second,
	}

	go func() {
		log.Printf("[dev-flow-go] listening on %s (driver=%s)", addr, cfg.Database.Driver)
		if err := srv.ListenAndServe(); err != nil && err != http.ErrServerClosed {
			log.Fatalf("listen failed: %v", err)
		}
	}()

	<-ctx.Done()
	log.Println("[dev-flow-go] shutting down gracefully...")
	shutCtx, cancel := context.WithTimeout(context.Background(), 8*time.Second)
	defer cancel()
	_ = srv.Shutdown(shutCtx)
}

func openDB(cfg *config.Config) (*gorm.DB, error) {
	gormCfg := &gorm.Config{
		Logger: logger.New(log.New(os.Stdout, "\r\n", log.LstdFlags), logger.Config{
			SlowThreshold:             500 * time.Millisecond,
			LogLevel:                  logger.Warn,
			IgnoreRecordNotFoundError: true,
			Colorful:                  false,
		}),
	}
	if strings.EqualFold(cfg.Database.Driver, "sqlite") {
		if !strings.HasPrefix(cfg.Database.DSN, ":") && !strings.HasPrefix(cfg.Database.DSN, "file:") {
			if dir := filepath.Dir(cfg.Database.DSN); dir != "" && dir != "." {
				_ = os.MkdirAll(dir, 0o755)
			}
		}
		db, err := gorm.Open(sqlite.Open(cfg.Database.DSN), gormCfg)
		if err != nil {
			return nil, err
		}
		if err := model.AutoMigrate(db); err != nil {
			return nil, err
		}
		return db, nil
	}
	return gorm.Open(mysql.Open(cfg.Database.DSN), gormCfg)
}

// BuildApp wires all services, middlewares, and Gin routes (also reused by integration tests).
func BuildApp(cfg *config.Config, db *gorm.DB, rdb *redis.Client) (*gin.Engine, func(context.Context)) {
	cryptoSvc, err := crypto.New(cfg.Crypto.SecretKey)
	if err != nil {
		log.Fatalf("init crypto failed: %v", err)
	}
	jwtSvc := jwtpkg.New(cfg.Auth.JWTSecret, cfg.Auth.JWTExpirationSeconds, rdb)

	// Services
	authSvc := service.NewAuthService(db, cfg, cryptoSvc, jwtSvc)
	_ = authSvc.EnsureDefaultAdmin()

	settingsSvc := service.NewSettingsService(db)
	projSvc := service.NewProjectPipelineService(db, cfg)
	jenkinsSvc := service.NewJenkinsService(db, cfg, settingsSvc)
	gitSvc := service.NewGitWorktreeService(db, cryptoSvc, jenkinsSvc)
	ccSvc := service.NewCcConnectService(db, cfg, cryptoSvc, settingsSvc)
	feishuSvc := service.NewFeishuService(db, cfg, cryptoSvc)
	botSvc := service.NewBotService(db, cryptoSvc, ccSvc)
	orchSvc := service.NewOrchestratorService(db, cfg, projSvc, gitSvc, ccSvc, feishuSvc, settingsSvc)
	inboxSvc := service.NewInboxService(db, projSvc)
	autopilotSvc := service.NewAutopilotService(db, cfg, orchSvc, inboxSvc, feishuSvc)
	analyticsSvc := service.NewAnalyticsService(db, cfg, projSvc, ccSvc, feishuSvc)
	chatSvc := service.NewChatService(db, cfg, ccSvc)
	capSvc := service.NewCapabilityService(db, cfg, cryptoSvc, projSvc, orchSvc, settingsSvc)

	// Handlers
	authH := handler.NewAuthHandler(authSvc)
	settingsH := handler.NewSettingsHandler(settingsSvc, botSvc, ccSvc)
	projectH := handler.NewProjectHandler(projSvc)
	reqH := handler.NewRequirementHandler(orchSvc, projSvc, gitSvc)
	dashH := handler.NewDashboardHandler(analyticsSvc, ccSvc, botSvc)
	inboxH := handler.NewInboxHandler(inboxSvc)
	autoH := handler.NewAutopilotHandler(autopilotSvc)
	botH := handler.NewBotHandler(botSvc)
	chatH := handler.NewChatHandler(chatSvc)
	capH := handler.NewCapabilityHandler(capSvc)
	jenkinsH := handler.NewJenkinsHandler(jenkinsSvc)

	r := gin.New()
	r.Use(gin.Recovery(), middleware.CORS(cfg.Server.CorsAllowedOrigins))

	// MCP Streamable HTTP JSON-RPC endpoints (/mcp & /mcp/custom/:serverCode)
	capH.RegisterMCPProtocol(r)

	// Public /api routes
	pub := r.Group("/api")
	dashH.RegisterPublic(pub)
	authH.RegisterPublic(pub)
	autoH.RegisterPublic(pub)
	botH.RegisterPublic(pub)

	// Authenticated /api routes
	authed := r.Group("/api", middleware.JWTAuth(jwtSvc))
	authH.RegisterAuthed(authed)
	settingsH.RegisterAuthed(authed)
	projectH.RegisterAuthed(authed)
	reqH.RegisterAuthed(authed)
	dashH.RegisterAuthed(authed)
	inboxH.RegisterAuthed(authed)
	autoH.RegisterAuthed(authed)
	botH.RegisterAuthed(authed)
	chatH.RegisterAuthed(authed)
	capH.RegisterAuthed(authed)
	jenkinsH.RegisterAuthed(authed)

	// Admin-only /api routes
	admin := r.Group("/api", middleware.JWTAuth(jwtSvc), middleware.RequireAdmin())
	authH.RegisterAdmin(admin)
	settingsH.RegisterAdmin(admin)
	projectH.RegisterAdmin(admin)
	dashH.RegisterAdmin(admin)
	botH.RegisterAdmin(admin)
	capH.RegisterAdmin(admin)

	bgStart := func(ctx context.Context) {
		autopilotSvc.StartScheduler(ctx)
		feishuSvc.StartWebSocket(ctx)
	}
	return r, bgStart
}
