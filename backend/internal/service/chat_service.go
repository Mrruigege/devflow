package service

import (
	"bufio"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"time"

	"github.com/Mrruigege/devflow/backend/internal/config"
	"github.com/Mrruigege/devflow/backend/internal/model"
	"gorm.io/gorm"
)

type ChatService struct {
	db    *gorm.DB
	cfg   *config.Config
	ccSvc *CcConnectService
}

func NewChatService(db *gorm.DB, cfg *config.Config, ccSvc *CcConnectService) *ChatService {
	return &ChatService{db: db, cfg: cfg, ccSvc: ccSvc}
}

func (s *ChatService) ListAvailableBots() ([]map[string]any, error) {
	var bots []model.BotRole
	if err := s.db.Preload("McpServers").Preload("Skills").Order("id ASC").Find(&bots).Error; err != nil {
		return nil, err
	}
	out := make([]map[string]any, 0, len(bots))
	for _, b := range bots {
		if !strings.EqualFold(b.BotType, "WORKER") {
			continue
		}
		out = append(out, map[string]any{
			"id":          b.ID,
			"roleKey":     b.RoleKey,
			"name":        b.Name,
			"avatarUrl":   b.AvatarURL,
			"agentType":   nonEmpty(b.AgentType, "claudecode"),
			"agentModel":  b.AgentModel,
			"description": b.Description,
			"mcpCount":    len(b.McpServers),
			"skillCount":  len(b.Skills),
		})
	}
	return out, nil
}

func (s *ChatService) ListSessions(username string, botRoleID *uint64) ([]map[string]any, error) {
	var u model.SysUser
	if err := s.db.Where("username = ?", username).First(&u).Error; err != nil {
		return nil, errors.New("用户不存在")
	}
	q := s.db.Where("user_id = ?", u.ID)
	if botRoleID != nil && *botRoleID > 0 {
		q = q.Where("bot_role_id = ?", *botRoleID)
	}
	var sessions []model.BotChatSession
	if err := q.Order("last_message_at DESC, id DESC").Find(&sessions).Error; err != nil {
		return nil, err
	}
	botMap := map[uint64]model.BotRole{}
	var bots []model.BotRole
	s.db.Find(&bots)
	for _, b := range bots {
		botMap[b.ID] = b
	}
	out := make([]map[string]any, 0, len(sessions))
	for i := range sessions {
		b := botMap[sessions[i].BotRoleID]
		out = append(out, toSessionView(&sessions[i], &b))
	}
	return out, nil
}

func (s *ChatService) CreateSession(username string, botRoleID uint64, title string) (map[string]any, error) {
	var u model.SysUser
	if err := s.db.Where("username = ?", username).First(&u).Error; err != nil {
		return nil, errors.New("用户不存在")
	}
	var bot model.BotRole
	if err := s.db.First(&bot, botRoleID).Error; err != nil {
		return nil, errors.New("机器人不存在")
	}
	now := time.Now()
	sess := &model.BotChatSession{
		UserID:        u.ID,
		BotRoleID:     bot.ID,
		Title:         nonEmpty(truncateStr(strings.TrimSpace(title), 60), "新对话"),
		MessageCount:  0,
		LastMessageAt: &now,
	}
	if err := s.db.Create(sess).Error; err != nil {
		return nil, err
	}
	return toSessionView(sess, &bot), nil
}

func (s *ChatService) RenameSession(username string, sessionID uint64, title string) (map[string]any, error) {
	sess, err := s.requireOwnedSession(username, sessionID)
	if err != nil {
		return nil, err
	}
	if strings.TrimSpace(title) != "" {
		sess.Title = truncateStr(strings.TrimSpace(title), 80)
		s.db.Save(sess)
	}
	var bot model.BotRole
	s.db.First(&bot, sess.BotRoleID)
	return toSessionView(sess, &bot), nil
}

func (s *ChatService) DeleteSession(username string, sessionID uint64) error {
	sess, err := s.requireOwnedSession(username, sessionID)
	if err != nil {
		return err
	}
	s.db.Where("session_id = ?", sess.ID).Delete(&model.BotChatMessage{})
	return s.db.Delete(sess).Error
}

func (s *ChatService) ListMessages(username string, sessionID uint64) ([]map[string]any, error) {
	if _, err := s.requireOwnedSession(username, sessionID); err != nil {
		return nil, err
	}
	var msgs []model.BotChatMessage
	s.db.Where("session_id = ?", sessionID).Order("id ASC").Find(&msgs)
	out := make([]map[string]any, 0, len(msgs))
	for i := range msgs {
		out = append(out, toChatMsgView(&msgs[i]))
	}
	return out, nil
}

// StreamMessage executes Claude Code or Codex CLI and streams SSE events via emit(eventName, payload).
func (s *ChatService) StreamMessage(ctx context.Context, username string, sessionID uint64, content string, emit func(event string, data any)) error {
	trimmed := strings.TrimSpace(content)
	if trimmed == "" {
		return errors.New("消息内容不能为空")
	}
	sess, err := s.requireOwnedSession(username, sessionID)
	if err != nil {
		return err
	}
	var bot model.BotRole
	if err := s.db.Preload("McpServers").Preload("Skills").First(&bot, sess.BotRoleID).Error; err != nil {
		return errors.New("机器人不存在")
	}

	userMsg := &model.BotChatMessage{
		SessionID: sess.ID,
		Role:      "USER",
		Content:   trimmed,
		Status:    "DONE",
	}
	s.db.Create(userMsg)
	if sess.Title == "新对话" || sess.MessageCount == 0 {
		sess.Title = truncateStr(strings.Join(strings.Fields(trimmed), " "), 36)
	}
	now := time.Now()
	sess.MessageCount++
	sess.LastMessageAt = &now
	s.db.Save(sess)

	emit("start", map[string]any{
		"userMessage":  toChatMsgView(userMsg),
		"sessionTitle": sess.Title,
	})

	startMs := time.Now()
	workDir := strings.TrimSpace(bot.WorkDir)
	if workDir == "" {
		workDir = filepath.Join(s.cfg.Workspace.BaseDir, "roles", bot.RoleKey)
	}
	if _, err := os.Stat(filepath.Join(workDir, "CLAUDE.md")); err != nil {
		_, _ = s.ccSvc.SyncRoleWorkspace(&bot)
	}
	_ = os.MkdirAll(workDir, 0o755)

	isCodex := strings.EqualFold(bot.AgentType, "codex")
	roleModel := strings.TrimSpace(bot.AgentModel)
	capturedSID := sess.ClaudeSessionID

	var bin string
	var args []string
	if isCodex {
		bin = resolveCLIBinary("codex")
		if strings.HasPrefix(capturedSID, "codex:") {
			tid := strings.TrimPrefix(capturedSID, "codex:")
			args = []string{"exec", "resume", "--json", "--skip-git-repo-check", "--dangerously-bypass-approvals-and-sandbox"}
			if roleModel != "" {
				args = append(args, "-m", roleModel)
			}
			args = append(args, tid, trimmed)
		} else {
			args = []string{"exec", "--json", "--skip-git-repo-check", "--dangerously-bypass-approvals-and-sandbox", "-C", workDir}
			if roleModel != "" {
				args = append(args, "-m", roleModel)
			}
			args = append(args, "请全程使用简体中文回复用户。当前你在 DevFlow 网页端与用户直接一对一对话，请清晰、简洁、有条理地使用 Markdown 回答。\n\n用户问题：\n"+trimmed)
		}
	} else {
		bin = resolveCLIBinary("claude")
		args = []string{"-p", trimmed, "--output-format", "stream-json", "--verbose", "--include-partial-messages", "--permission-mode", "bypassPermissions"}
		if roleModel != "" {
			args = append(args, "--model", roleModel)
		}
		if capturedSID != "" && !strings.HasPrefix(capturedSID, "codex:") {
			args = append(args, "--resume", capturedSID)
		}
		args = append(args, "--append-system-prompt", "请全程使用简体中文回复用户。当前你在 DevFlow 网页端与用户直接一对一对话，请清晰、简洁、有条理地使用 Markdown 回答。")
	}

	runCtx, cancel := context.WithTimeout(ctx, 4*time.Minute)
	defer cancel()
	cmd := exec.CommandContext(runCtx, bin, args...)
	cmd.Dir = workDir
	home, _ := os.UserHomeDir()
	cmd.Env = append(os.Environ(), "PATH="+home+"/.local/bin:/opt/homebrew/bin:/usr/local/bin:"+os.Getenv("PATH"))

	stdout, err := cmd.StdoutPipe()
	var replyBuf strings.Builder
	var finalResult, errMsg string
	var toolEvents []map[string]any
	var inTok, outTok int64
	var costUSD float64
	receivedDeltas := false

	if err != nil {
		errMsg = err.Error()
	} else if err := cmd.Start(); err != nil {
		errMsg = "启动 CLI 失败: " + err.Error()
	} else {
		scanner := bufio.NewScanner(stdout)
		scanner.Buffer(make([]byte, 64*1024), 4*1024*1024)
		for scanner.Scan() {
			line := strings.TrimSpace(scanner.Text())
			if !strings.HasPrefix(line, "{") {
				continue
			}
			var node map[string]any
			if json.Unmarshal([]byte(line), &node) != nil {
				continue
			}
			typ := fmt.Sprint(node["type"])
			if isCodex {
				switch typ {
				case "thread.started":
					if tid, ok := node["thread_id"].(string); ok && tid != "" {
						capturedSID = "codex:" + tid
					}
				case "item.started":
					if item, ok := node["item"].(map[string]any); ok {
						it := fmt.Sprint(item["type"])
						if it == "command_execution" || it == "mcp_tool_call" || it == "file_change" || it == "web_search" {
							te := map[string]any{"name": it, "status": "called"}
							toolEvents = append(toolEvents, te)
							emit("tool", te)
						}
					}
				case "item.completed":
					if item, ok := node["item"].(map[string]any); ok && fmt.Sprint(item["type"]) == "agent_message" {
						if txt, ok := item["text"].(string); ok && txt != "" {
							if replyBuf.Len() > 0 {
								replyBuf.WriteString("\n\n")
							}
							replyBuf.WriteString(txt)
							emit("delta", map[string]any{"text": txt})
						}
					}
				case "turn.completed":
					if u, ok := node["usage"].(map[string]any); ok {
						inTok += int64(toFloat(u["input_tokens"]))
						outTok += int64(toFloat(u["output_tokens"]))
					}
				case "turn.failed", "error":
					errMsg = "Codex 执行失败"
					if m, ok := node["message"].(string); ok && m != "" {
						errMsg = m
					}
				}
				continue
			}

			if sid, ok := node["session_id"].(string); ok && sid != "" {
				capturedSID = sid
			}
			switch typ {
			case "stream_event":
				if ev, ok := node["event"].(map[string]any); ok {
					et := fmt.Sprint(ev["type"])
					if et == "content_block_delta" {
						if d, ok := ev["delta"].(map[string]any); ok && fmt.Sprint(d["type"]) == "text_delta" {
							if chunk, ok := d["text"].(string); ok && chunk != "" {
								receivedDeltas = true
								replyBuf.WriteString(chunk)
								emit("delta", map[string]any{"text": chunk})
							}
						}
					} else if et == "content_block_start" {
						if cb, ok := ev["content_block"].(map[string]any); ok && fmt.Sprint(cb["type"]) == "tool_use" {
							if tn, ok := cb["name"].(string); ok && tn != "" {
								te := map[string]any{"name": tn, "status": "called"}
								toolEvents = append(toolEvents, te)
								emit("tool", te)
							}
						}
					}
				}
			case "assistant":
				if msg, ok := node["message"].(map[string]any); ok {
					if arr, ok := msg["content"].([]any); ok {
						for _, rawB := range arr {
							if b, ok := rawB.(map[string]any); ok {
								if fmt.Sprint(b["type"]) == "text" && !receivedDeltas {
									if txt, ok := b["text"].(string); ok && txt != "" {
										if replyBuf.Len() > 0 {
											replyBuf.WriteString("\n\n")
										}
										replyBuf.WriteString(txt)
										emit("delta", map[string]any{"text": txt})
									}
								}
							}
						}
					}
				}
			case "result":
				if isErr, _ := node["is_error"].(bool); isErr {
					errMsg = nonEmpty(fmt.Sprint(node["result"]), "机器人执行返回错误")
				} else if r, ok := node["result"].(string); ok && r != "" {
					finalResult = r
				}
				if u, ok := node["usage"].(map[string]any); ok {
					inTok = int64(toFloat(u["input_tokens"]) + toFloat(u["cache_read_input_tokens"]))
					outTok = int64(toFloat(u["output_tokens"]))
				}
				if c := toFloat(node["total_cost_usd"]); c > 0 {
					costUSD = c
				}
			}
		}
		_ = cmd.Wait()
	}

	if costUSD <= 0 && (inTok > 0 || outTok > 0) {
		costUSD = EstimateCostUSD(inTok, outTok)
	}
	finalContent := replyBuf.String()
	if finalContent == "" {
		if finalResult != "" {
			finalContent = finalResult
		} else if errMsg != "" {
			finalContent = "执行失败：" + errMsg
		} else {
			finalContent = "（机器人未返回内容）"
		}
	}
	toolJSON := "[]"
	if len(toolEvents) > 0 {
		if b, err := json.Marshal(toolEvents); err == nil {
			toolJSON = string(b)
		}
	}
	status := "DONE"
	if errMsg != "" {
		status = "ERROR"
	}
	assistantMsg := &model.BotChatMessage{
		SessionID:      sess.ID,
		Role:           "ASSISTANT",
		Content:        finalContent,
		ToolEventsJSON: toolJSON,
		ElapsedMs:      time.Since(startMs).Milliseconds(),
		InputTokens:    inTok,
		OutputTokens:   outTok,
		CostUSD:        costUSD,
		ModelName:      nonEmpty(roleModel, nonEmpty(bot.AgentType, "claudecode")),
		Status:         status,
		ErrorMessage:   truncateStr(errMsg, 1000),
	}
	s.db.Create(assistantMsg)

	if capturedSID != "" {
		sess.ClaudeSessionID = capturedSID
	}
	endNow := time.Now()
	sess.MessageCount++
	sess.LastMessageAt = &endNow
	s.db.Save(sess)

	emit("done", map[string]any{
		"assistantMessage": toChatMsgView(assistantMsg),
		"claudeSessionId":  capturedSID,
	})
	return nil
}

func (s *ChatService) requireOwnedSession(username string, sessionID uint64) (*model.BotChatSession, error) {
	var u model.SysUser
	if err := s.db.Where("username = ?", username).First(&u).Error; err != nil {
		return nil, errors.New("用户不存在")
	}
	var sess model.BotChatSession
	if err := s.db.Where("id = ? AND user_id = ?", sessionID, u.ID).First(&sess).Error; err != nil {
		return nil, errors.New("会话不存在或无权访问")
	}
	return &sess, nil
}

func toSessionView(s *model.BotChatSession, bot *model.BotRole) map[string]any {
	return map[string]any{
		"id":              s.ID,
		"botRoleId":       s.BotRoleID,
		"botName":         nonEmpty(bot.Name, fmt.Sprintf("Bot #%d", s.BotRoleID)),
		"botRoleKey":      bot.RoleKey,
		"botAvatarUrl":    bot.AvatarURL,
		"agentType":       nonEmpty(bot.AgentType, "claudecode"),
		"title":           s.Title,
		"claudeSessionId": s.ClaudeSessionID,
		"messageCount":    s.MessageCount,
		"lastMessageAt":   s.LastMessageAt,
		"createdAt":       s.CreatedAt,
	}
}

func toChatMsgView(m *model.BotChatMessage) map[string]any {
	var toolEvents []any
	if strings.TrimSpace(m.ToolEventsJSON) != "" {
		_ = json.Unmarshal([]byte(m.ToolEventsJSON), &toolEvents)
	}
	if toolEvents == nil {
		toolEvents = []any{}
	}
	return map[string]any{
		"id":           m.ID,
		"sessionId":    m.SessionID,
		"role":         m.Role,
		"content":      m.Content,
		"toolEvents":   toolEvents,
		"elapsedMs":    m.ElapsedMs,
		"inputTokens":  m.InputTokens,
		"outputTokens": m.OutputTokens,
		"costUsd":      m.CostUSD,
		"status":       m.Status,
		"errorMessage": m.ErrorMessage,
		"createdAt":    m.CreatedAt,
	}
}
