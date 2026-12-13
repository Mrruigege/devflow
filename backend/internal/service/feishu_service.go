package service

import (
	"context"
	"encoding/json"
	"fmt"
	"log"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/Mrruigege/devflow/backend/internal/config"
	"github.com/Mrruigege/devflow/backend/internal/model"
	"github.com/Mrruigege/devflow/backend/internal/pkg/crypto"
	lark "github.com/larksuite/oapi-sdk-go/v3"
	larkcore "github.com/larksuite/oapi-sdk-go/v3/core"
	"github.com/larksuite/oapi-sdk-go/v3/event/dispatcher"
	"github.com/larksuite/oapi-sdk-go/v3/event/dispatcher/callback"
	larkim "github.com/larksuite/oapi-sdk-go/v3/service/im/v1"
	larkws "github.com/larksuite/oapi-sdk-go/v3/ws"
	"gorm.io/gorm"
)

type FeishuEventHandler interface {
	HandleFeishuGroupCommand(chatID, cmdText string)
	HandleFeishuCardAction(action, runCode, targetStageKey, comment string) (string, error)
	RecordIncomingFeishuMessage(chatID, msgID, msgType, senderID, senderType, content string)
}

type FeishuService struct {
	db          *gorm.DB
	cfg         *config.Config
	crypto      *crypto.Service
	wsConnected atomic.Bool

	mu      sync.RWMutex
	handler FeishuEventHandler
	cancel  context.CancelFunc
}

func NewFeishuService(db *gorm.DB, cfg *config.Config, cryptoSvc *crypto.Service) *FeishuService {
	return &FeishuService{db: db, cfg: cfg, crypto: cryptoSvc}
}

func (s *FeishuService) SetEventHandler(h FeishuEventHandler) {
	s.mu.Lock()
	s.handler = h
	s.mu.Unlock()
}

func (s *FeishuService) IsWsConnected() bool {
	return s.wsConnected.Load()
}

func (s *FeishuService) resolveOrchestratorCredentials() (appID, appSecret, roleKey string) {
	var bot model.BotRole
	if err := s.db.Where("bot_type = ? AND app_id <> ''", "ORCHESTRATOR").First(&bot).Error; err == nil {
		sec, _ := s.crypto.Decrypt(bot.AppSecretEnc)
		return bot.AppID, sec, bot.RoleKey
	}
	if err := s.db.Where("role_key = ? AND app_id <> ''", "pmo").First(&bot).Error; err == nil {
		sec, _ := s.crypto.Decrypt(bot.AppSecretEnc)
		return bot.AppID, sec, bot.RoleKey
	}
	if err := s.db.Where("app_id <> ''").Order("id ASC").First(&bot).Error; err == nil {
		sec, _ := s.crypto.Decrypt(bot.AppSecretEnc)
		return bot.AppID, sec, bot.RoleKey
	}
	return "", "", ""
}

func (s *FeishuService) newClient() (*lark.Client, bool) {
	if !s.cfg.Feishu.Enabled {
		return nil, false
	}
	appID, appSecret, _ := s.resolveOrchestratorCredentials()
	if appID == "" || appSecret == "" {
		return nil, false
	}
	return lark.NewClient(appID, appSecret), true
}

// StartWebSocket starts the official Feishu WebSocket long-connection in a background goroutine.
func (s *FeishuService) StartWebSocket(ctx context.Context) {
	if !s.cfg.Feishu.Enabled {
		log.Println("[feishu] disabled in config; running in dry-run mode")
		return
	}
	appID, appSecret, roleKey := s.resolveOrchestratorCredentials()
	if appID == "" || appSecret == "" {
		log.Println("[feishu] no bot app_id/app_secret configured; skipping WebSocket")
		return
	}

	wsCtx, cancel := context.WithCancel(ctx)
	s.mu.Lock()
	if s.cancel != nil {
		s.cancel()
	}
	s.cancel = cancel
	s.mu.Unlock()

	eventHandler := dispatcher.NewEventDispatcher("", "").
		OnP2MessageReceiveV1(func(c context.Context, event *larkim.P2MessageReceiveV1) error {
			if event == nil || event.Event == nil || event.Event.Message == nil {
				return nil
			}
			msg := event.Event.Message
			chatID := safeStr(msg.ChatId)
			msgID := safeStr(msg.MessageId)
			msgType := safeStr(msg.MessageType)
			rawContent := safeStr(msg.Content)
			senderID := ""
			senderType := "user"
			if event.Event.Sender != nil {
				if event.Event.Sender.SenderId != nil && event.Event.Sender.SenderId.OpenId != nil {
					senderID = *event.Event.Sender.SenderId.OpenId
				}
				if event.Event.Sender.SenderType != nil {
					senderType = *event.Event.Sender.SenderType
				}
			}

			s.mu.RLock()
			h := s.handler
			s.mu.RUnlock()
			if h != nil {
				h.RecordIncomingFeishuMessage(chatID, msgID, msgType, senderID, senderType, rawContent)
				if msgType == "text" {
					var txtObj struct {
						Text string `json:"text"`
					}
					if json.Unmarshal([]byte(rawContent), &txtObj) == nil {
						cleaned := strings.TrimSpace(txtObj.Text)
						if strings.HasPrefix(cleaned, "/") {
							go h.HandleFeishuGroupCommand(chatID, cleaned)
						}
					}
				}
			}
			return nil
		}).
		OnP2CardActionTrigger(func(c context.Context, event *callback.CardActionTriggerEvent) (*callback.CardActionTriggerResponse, error) {
			if event == nil || event.Event == nil || event.Event.Action == nil {
				return &callback.CardActionTriggerResponse{}, nil
			}
			val := event.Event.Action.Value
			action := fmt.Sprint(val["action"])
			runCode := fmt.Sprint(val["runCode"])
			targetStage := fmt.Sprint(val["targetStageKey"])
			if targetStage == "<nil>" {
				targetStage = ""
			}
			comment := ""
			if event.Event.Action.FormValue != nil {
				if cv, ok := event.Event.Action.FormValue["comment"]; ok {
					comment = fmt.Sprint(cv)
				}
			}

			s.mu.RLock()
			h := s.handler
			s.mu.RUnlock()
			toastMsg := "已处理"
			if h != nil {
				msg, err := h.HandleFeishuCardAction(action, runCode, targetStage, comment)
				if err != nil {
					return &callback.CardActionTriggerResponse{
						Toast: &callback.Toast{Type: "error", Content: err.Error()},
					}, nil
				}
				if msg != "" {
					toastMsg = msg
				}
			}
			return &callback.CardActionTriggerResponse{
				Toast: &callback.Toast{Type: "success", Content: toastMsg},
			}, nil
		})

	cli := larkws.NewClient(appID, appSecret,
		larkws.WithEventHandler(eventHandler),
		larkws.WithLogLevel(larkcore.LogLevelWarn),
	)

	go func() {
		log.Printf("[feishu] starting WebSocket long-connection (role=%s, appId=%s)", roleKey, appID)
		s.wsConnected.Store(true)
		if err := cli.Start(wsCtx); err != nil {
			log.Printf("[feishu] WebSocket stopped: %v", err)
		}
		s.wsConnected.Store(false)
	}()
}

func (s *FeishuService) CreateRequirementGroup(runCode, title string, memberOpenIDs, botAppIDs []string) (string, error) {
	client, ok := s.newClient()
	if !ok {
		return "sim_chat_" + runCode, nil
	}
	chatName := fmt.Sprintf("[%s] %s", runCode, title)
	if len([]rune(chatName)) > 48 {
		chatName = string([]rune(chatName)[:47]) + "…"
	}
	reqBuilder := larkim.NewCreateChatReqBodyBuilder().
		Name(chatName).
		Description("DevFlow 需求协同群 · " + runCode).
		ChatMode("group").
		ChatType("private")
	if len(memberOpenIDs) > 0 {
		reqBuilder.UserIdList(memberOpenIDs)
	}
	if len(botAppIDs) > 0 {
		reqBuilder.BotIdList(botAppIDs)
	}
	req := larkim.NewCreateChatReqBuilder().
		UserIdType("open_id").
		Body(reqBuilder.Build()).
		Build()
	resp, err := client.Im.Chat.Create(context.Background(), req)
	if err != nil || !resp.Success() {
		if err != nil {
			return "", err
		}
		return "", fmt.Errorf("创建飞书群失败: code=%d msg=%s", resp.Code, resp.Msg)
	}
	return safeStr(resp.Data.ChatId), nil
}

func (s *FeishuService) SendGroupTextMessage(chatID, text string) (string, error) {
	if strings.TrimSpace(chatID) == "" {
		return "", nil
	}
	client, ok := s.newClient()
	if !ok {
		log.Printf("[feishu dry-run] send text to %s: %s", chatID, text)
		return fmt.Sprintf("sim_msg_%d", time.Now().UnixNano()), nil
	}
	contentBytes, _ := json.Marshal(map[string]string{"text": text})
	req := larkim.NewCreateMessageReqBuilder().
		ReceiveIdType("chat_id").
		Body(larkim.NewCreateMessageReqBodyBuilder().
			ReceiveId(chatID).
			MsgType("text").
			Content(string(contentBytes)).
			Build()).
		Build()
	resp, err := client.Im.Message.Create(context.Background(), req)
	if err != nil || !resp.Success() {
		if err != nil {
			return "", err
		}
		return "", fmt.Errorf("发送飞书消息失败: code=%d msg=%s", resp.Code, resp.Msg)
	}
	return safeStr(resp.Data.MessageId), nil
}

func (s *FeishuService) SendInteractiveCard(chatID, cardJSON string) (string, error) {
	if strings.TrimSpace(chatID) == "" {
		return "", nil
	}
	client, ok := s.newClient()
	if !ok {
		log.Printf("[feishu dry-run] send card to %s", chatID)
		return fmt.Sprintf("sim_card_%d", time.Now().UnixNano()), nil
	}
	req := larkim.NewCreateMessageReqBuilder().
		ReceiveIdType("chat_id").
		Body(larkim.NewCreateMessageReqBodyBuilder().
			ReceiveId(chatID).
			MsgType("interactive").
			Content(cardJSON).
			Build()).
		Build()
	resp, err := client.Im.Message.Create(context.Background(), req)
	if err != nil || !resp.Success() {
		if err != nil {
			return "", err
		}
		return "", fmt.Errorf("发送飞书卡片失败: code=%d msg=%s", resp.Code, resp.Msg)
	}
	return safeStr(resp.Data.MessageId), nil
}

func BuildApprovalCard(runCode, title, stageName, summary, webURL string) string {
	card := map[string]any{
		"config": map[string]any{"wide_screen_mode": true},
		"header": map[string]any{
			"template": "blue",
			"title": map[string]any{
				"tag":     "plain_text",
				"content": fmt.Sprintf("卡点确认 · %s (%s)", stageName, runCode),
			},
		},
		"elements": []any{
			map[string]any{
				"tag": "markdown",
				"content": fmt.Sprintf("**需求**：%s\n**当前阶段**：%s\n\n%s", title, stageName, nonEmpty(summary, "机器人已提交本阶段结果，请确认是否进入下一步。")),
			},
			map[string]any{
				"tag": "action",
				"actions": []any{
					map[string]any{
						"tag":  "button",
						"type": "primary",
						"text": map[string]any{"tag": "plain_text", "content": "确认通过并进入下一步"},
						"value": map[string]any{"action": "approve", "runCode": runCode},
					},
					map[string]any{
						"tag":  "button",
						"type": "danger",
						"text": map[string]any{"tag": "plain_text", "content": "驳回返工"},
						"value": map[string]any{"action": "reject", "runCode": runCode},
					},
					map[string]any{
						"tag":  "button",
						"type": "default",
						"text": map[string]any{"tag": "plain_text", "content": "打开工作台详情"},
						"url":  webURL,
					},
				},
			},
		},
	}
	b, _ := json.Marshal(card)
	return string(b)
}

func safeStr(p *string) string {
	if p == nil {
		return ""
	}
	return *p
}
