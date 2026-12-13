package service

import (
	"bufio"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"time"

	"github.com/Mrruigege/devflow/backend/internal/config"
	"github.com/Mrruigege/devflow/backend/internal/model"
	"github.com/robfig/cron/v3"
	"gorm.io/gorm"
)

var cronParser = cron.NewParser(cron.Second | cron.Minute | cron.Hour | cron.Dom | cron.Month | cron.Dow)

type AutopilotService struct {
	db        *gorm.DB
	cfg       *config.Config
	orchSvc   *OrchestratorService
	inboxSvc  *InboxService
	feishuSvc *FeishuService
}

func NewAutopilotService(db *gorm.DB, cfg *config.Config, orchSvc *OrchestratorService, inboxSvc *InboxService, feishuSvc *FeishuService) *AutopilotService {
	return &AutopilotService{
		db:        db,
		cfg:       cfg,
		orchSvc:   orchSvc,
		inboxSvc:  inboxSvc,
		feishuSvc: feishuSvc,
	}
}

type AutopilotJobInput struct {
	Name               string  `json:"name"`
	Description        string  `json:"description"`
	Runbook            string  `json:"runbook"`
	BotRoleID          uint64  `json:"botRoleId"`
	ProjectID          *uint64 `json:"projectId"`
	TemplateID         *uint64 `json:"templateId"`
	ExecutionMode      string  `json:"executionMode"`
	TriggerType        string  `json:"triggerType"`
	CronExpr           string  `json:"cronExpr"`
	NotifyFeishuChatID string  `json:"notifyFeishuChatId"`
	Enabled            *bool   `json:"enabled"`
}

func NormalizeCronExpr(raw string) string {
	fields := strings.Fields(strings.TrimSpace(raw))
	if len(fields) == 5 {
		return "0 " + strings.Join(fields, " ")
	}
	return strings.Join(fields, " ")
}

func ComputeNextCronTime(raw string) (*time.Time, error) {
	norm := NormalizeCronExpr(raw)
	sched, err := cronParser.Parse(norm)
	if err != nil {
		return nil, fmt.Errorf("Cron 表达式无效（支持 5 位或 6 位）：%w", err)
	}
	loc, _ := time.LoadLocation("Asia/Shanghai")
	next := sched.Next(time.Now().In(loc))
	return &next, nil
}

func EstimateCostUSD(inputTokens, outputTokens int64) float64 {
	raw := (float64(inputTokens)*3.0 + float64(outputTokens)*15.0) / 1_000_000.0
	return math.Round(raw*10000) / 10000
}

func (s *AutopilotService) StartScheduler(ctx context.Context) {
	go func() {
		ticker := time.NewTicker(30 * time.Second)
		defer ticker.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case <-ticker.C:
				s.pollScheduledJobs()
			}
		}
	}()
}

func (s *AutopilotService) pollScheduledJobs() {
	var jobs []model.AutopilotJob
	if err := s.db.Where("enabled = ? AND trigger_type = ?", true, "CRON").Find(&jobs).Error; err != nil {
		return
	}
	now := time.Now()
	for i := range jobs {
		j := &jobs[i]
		if strings.TrimSpace(j.CronExpr) == "" {
			continue
		}
		if j.NextRunAt == nil {
			if next, err := ComputeNextCronTime(j.CronExpr); err == nil {
				s.db.Model(j).Update("next_run_at", next)
			}
			continue
		}
		if !j.NextRunAt.After(now) {
			if next, err := ComputeNextCronTime(j.CronExpr); err == nil {
				s.db.Model(j).Update("next_run_at", next)
			}
			_, _ = s.triggerInternal(j, "CRON", "", j.CreatedBy)
		}
	}
}

func (s *AutopilotService) ListJobs() ([]map[string]any, error) {
	var jobs []model.AutopilotJob
	if err := s.db.Order("id DESC").Find(&jobs).Error; err != nil {
		return nil, err
	}
	botMap := map[uint64]model.BotRole{}
	var bots []model.BotRole
	s.db.Find(&bots)
	for _, b := range bots {
		botMap[b.ID] = b
	}
	projMap := map[uint64]string{}
	var projs []model.DevProject
	s.db.Find(&projs)
	for _, p := range projs {
		projMap[p.ID] = p.Name
	}
	tplMap := map[uint64]string{}
	var tpls []model.PipelineTemplate
	s.db.Find(&tpls)
	for _, t := range tpls {
		tplMap[t.ID] = t.Name
	}
	out := make([]map[string]any, 0, len(jobs))
	for i := range jobs {
		out = append(out, s.toJobView(&jobs[i], botMap, projMap, tplMap))
	}
	return out, nil
}

func (s *AutopilotService) GetJobDetail(id uint64) (map[string]any, error) {
	var job model.AutopilotJob
	if err := s.db.First(&job, id).Error; err != nil {
		return nil, errors.New("自动化任务不存在")
	}
	runs := make([]model.AutopilotRun, 0)
	s.db.Where("job_id = ?", job.ID).Order("id DESC").Limit(30).Find(&runs)

	botMap := map[uint64]model.BotRole{}
	var b model.BotRole
	if s.db.First(&b, job.BotRoleID).Error == nil {
		botMap[b.ID] = b
	}
	projMap := map[uint64]string{}
	if job.ProjectID != nil {
		var p model.DevProject
		if s.db.First(&p, *job.ProjectID).Error == nil {
			projMap[p.ID] = p.Name
		}
	}
	tplMap := map[uint64]string{}
	if job.TemplateID != nil {
		var t model.PipelineTemplate
		if s.db.First(&t, *job.TemplateID).Error == nil {
			tplMap[t.ID] = t.Name
		}
	}
	return map[string]any{
		"job":  s.toJobView(&job, botMap, projMap, tplMap),
		"runs": runs,
	}, nil
}

func (s *AutopilotService) CreateJob(in AutopilotJobInput, creator string) (map[string]any, error) {
	job := &model.AutopilotJob{
		Code:          generatePrefixedToken("ap_", 4),
		WebhookSecret: generatePrefixedToken("df_wh_", 18),
		CreatedBy:     nonEmpty(creator, "admin"),
		Enabled:       true,
	}
	if err := applyAutopilotInput(job, in); err != nil {
		return nil, err
	}
	if err := s.db.Create(job).Error; err != nil {
		return nil, err
	}
	return s.GetJobDetail(job.ID)
}

func (s *AutopilotService) UpdateJob(id uint64, in AutopilotJobInput) (map[string]any, error) {
	var job model.AutopilotJob
	if err := s.db.First(&job, id).Error; err != nil {
		return nil, errors.New("自动化任务不存在")
	}
	if err := applyAutopilotInput(&job, in); err != nil {
		return nil, err
	}
	if job.WebhookSecret == "" {
		job.WebhookSecret = generatePrefixedToken("df_wh_", 18)
	}
	if err := s.db.Save(&job).Error; err != nil {
		return nil, err
	}
	return s.GetJobDetail(job.ID)
}

func (s *AutopilotService) ToggleEnabled(id uint64, enabled bool) (map[string]any, error) {
	var job model.AutopilotJob
	if err := s.db.First(&job, id).Error; err != nil {
		return nil, errors.New("自动化任务不存在")
	}
	job.Enabled = enabled
	if enabled && job.TriggerType == "CRON" && job.CronExpr != "" {
		if next, err := ComputeNextCronTime(job.CronExpr); err == nil {
			job.NextRunAt = next
		}
	} else {
		job.NextRunAt = nil
	}
	s.db.Save(&job)
	return s.GetJobDetail(job.ID)
}

func (s *AutopilotService) RotateSecret(id uint64) (map[string]any, error) {
	sec := generatePrefixedToken("df_wh_", 18)
	if err := s.db.Model(&model.AutopilotJob{}).Where("id = ?", id).Update("webhook_secret", sec).Error; err != nil {
		return nil, err
	}
	return s.GetJobDetail(id)
}

func (s *AutopilotService) DeleteJob(id uint64) error {
	s.db.Where("job_id = ?", id).Delete(&model.AutopilotRun{})
	return s.db.Delete(&model.AutopilotJob{}, id).Error
}

func (s *AutopilotService) ListRuns(jobID uint64) ([]model.AutopilotRun, error) {
	runs := make([]model.AutopilotRun, 0)
	err := s.db.Where("job_id = ?", jobID).Order("id DESC").Limit(40).Find(&runs).Error
	return runs, err
}

func (s *AutopilotService) TriggerManual(jobID uint64, operator, payload string) (*model.AutopilotRun, error) {
	var job model.AutopilotJob
	if err := s.db.First(&job, jobID).Error; err != nil {
		return nil, errors.New("自动化任务不存在")
	}
	return s.triggerInternal(&job, "MANUAL", payload, operator)
}

func (s *AutopilotService) TriggerWebhook(code, secret, payload string) (*model.AutopilotRun, error) {
	var job model.AutopilotJob
	if err := s.db.Where("code = ?", code).First(&job).Error; err != nil {
		return nil, errors.New("未找到对应的自动化任务")
	}
	if !job.Enabled {
		return nil, errors.New("该自动化任务当前已停用")
	}
	if secret == "" || secret != job.WebhookSecret {
		return nil, errors.New("Webhook Secret 校验失败")
	}
	return s.triggerInternal(&job, "WEBHOOK", payload, job.CreatedBy)
}

func (s *AutopilotService) triggerInternal(job *model.AutopilotJob, source, payload, operator string) (*model.AutopilotRun, error) {
	now := time.Now()
	run := &model.AutopilotRun{
		JobID:          job.ID,
		TriggerSource:  source,
		Status:         "RUNNING",
		TriggerPayload: payload,
		StartedAt:      &now,
	}
	if err := s.db.Create(run).Error; err != nil {
		return nil, err
	}
	s.db.Model(job).Updates(map[string]any{"last_run_at": now, "last_status": "RUNNING"})
	jobCopy := *job
	runCopy := *run
	go s.executeAsync(&jobCopy, &runCopy, operator)
	return run, nil
}

func (s *AutopilotService) executeAsync(job *model.AutopilotJob, run *model.AutopilotRun, operator string) {
	start := time.Now()
	finish := func(status, summary, errMsg string, reqCode string, inTok, outTok int64, cost float64, tools []map[string]any) {
		end := time.Now()
		run.Status = status
		run.OutputSummary = summary
		run.ErrorMessage = truncateStr(errMsg, 2000)
		run.RequirementRunCode = reqCode
		run.InputTokens = inTok
		run.OutputTokens = outTok
		run.CostUSD = cost
		run.DurationMs = end.Sub(start).Milliseconds()
		run.FinishedAt = &end
		if len(tools) > 0 {
			if b, err := json.Marshal(tools); err == nil {
				run.ToolEventsJSON = string(b)
			}
		}
		s.db.Save(run)
		s.db.Model(&model.AutopilotJob{}).Where("id = ?", job.ID).Update("last_status", status)
	}

	if strings.EqualFold(job.ExecutionMode, "CREATE_REQUIREMENT") {
		if job.ProjectID == nil || job.TemplateID == nil {
			finish("FAILED", "", "「自动创建需求」模式需要配置目标项目与流程模板", "", 0, 0, 0, nil)
			return
		}
		loc, _ := time.LoadLocation("Asia/Shanghai")
		title := fmt.Sprintf("[自动] %s (%s)", job.Name, time.Now().In(loc).Format("01-02 15:04"))
		desc := fmt.Sprintf("## 自动化任务触发\n- 任务：`%s` (`%s`)\n- 来源：`%s`\n\n## Runbook\n%s", job.Name, job.Code, run.TriggerSource, job.Runbook)
		if run.TriggerPayload != "" {
			desc += "\n\n## Webhook Payload\n```json\n" + truncateStr(run.TriggerPayload, 4000) + "\n```"
		}
		created, err := s.orchSvc.CreateRun(*job.ProjectID, *job.TemplateID, title, desc, nonEmpty(operator, job.CreatedBy), false, nil, nil)
		if err != nil {
			finish("FAILED", "", err.Error(), "", 0, 0, 0, nil)
			return
		}
		summary := fmt.Sprintf("已自动创建需求 **%s**（%s）。", created.RunCode, created.Title)
		finish("SUCCESS", summary, "", created.RunCode, 0, 0, 0, nil)
		s.inboxSvc.NotifyAdminsAndCreator(job.CreatedBy, "AUTOPILOT", "SUCCESS",
			"自动化任务已创建需求 · "+job.Name, summary, "REQUIREMENT", created.RunCode, job.ProjectID,
			fmt.Sprintf("/projects/%d/runs/%s", created.ProjectID, created.RunCode), fmt.Sprintf("autopilot:run:%d", run.ID))
		if job.NotifyFeishuChatID != "" {
			_, _ = s.feishuSvc.SendGroupTextMessage(job.NotifyFeishuChatID, "✅ 自动化任务「"+job.Name+"」已创建需求 "+created.RunCode)
		}
		return
	}

	var bot model.BotRole
	if err := s.db.First(&bot, job.BotRoleID).Error; err != nil {
		finish("FAILED", "", "执行机器人不存在", "", 0, 0, 0, nil)
		return
	}
	workDir := strings.TrimSpace(bot.WorkDir)
	if workDir == "" {
		workDir = filepath.Join(s.cfg.Workspace.BaseDir, "roles", bot.RoleKey)
	}
	if job.ProjectID != nil {
		var p model.DevProject
		if s.db.First(&p, *job.ProjectID).Error == nil && p.RepoPath != "" {
			if st, err := os.Stat(p.RepoPath); err == nil && st.IsDir() {
				workDir = p.RepoPath
			}
		}
	}
	_ = os.MkdirAll(workDir, 0o755)

	prompt := fmt.Sprintf("请全程使用简体中文输出结构化 Markdown 报告。\n当前执行自动化任务「%s」（来源：%s）。\n\n## Runbook\n%s",
		job.Name, run.TriggerSource, job.Runbook)
	if run.TriggerPayload != "" {
		prompt += "\n\n## 触发载荷\n" + truncateStr(run.TriggerPayload, 4000)
	}

	out, errMsg, tools, inTok, outTok, cost := runAgentCLIHeadless(&bot, workDir, prompt)
	if errMsg != "" {
		finish("FAILED", out, errMsg, "", inTok, outTok, cost, tools)
		s.inboxSvc.NotifyAdminsAndCreator(job.CreatedBy, "AUTOPILOT", "DANGER",
			"自动化任务执行失败 · "+job.Name, truncateStr(errMsg, 220), "AUTOPILOT", job.Code, job.ProjectID, "/autopilots", fmt.Sprintf("autopilot:run:%d", run.ID))
		return
	}
	summary := nonEmpty(out, "执行完成（无文本输出）")
	finish("SUCCESS", summary, "", "", inTok, outTok, cost, tools)
	s.inboxSvc.NotifyAdminsAndCreator(job.CreatedBy, "AUTOPILOT", "SUCCESS",
		"自动化任务执行完成 · "+job.Name, truncateStr(summary, 220), "AUTOPILOT", job.Code, job.ProjectID, "/autopilots", fmt.Sprintf("autopilot:run:%d", run.ID))
	if job.NotifyFeishuChatID != "" {
		_, _ = s.feishuSvc.SendGroupTextMessage(job.NotifyFeishuChatID, "✅ 自动化任务「"+job.Name+"」报告：\n\n"+truncateStr(summary, 1500))
	}
}

func runAgentCLIHeadless(bot *model.BotRole, workDir, prompt string) (output, errMsg string, tools []map[string]any, inTok, outTok int64, cost float64) {
	ctx, cancel := context.WithTimeout(context.Background(), 4*time.Minute)
	defer cancel()

	isCodex := strings.EqualFold(bot.AgentType, "codex")
	var bin string
	var args []string
	if isCodex {
		bin = resolveCLIBinary("codex")
		args = []string{"exec", "--json", "--skip-git-repo-check", "--dangerously-bypass-approvals-and-sandbox", "-C", workDir}
		if strings.TrimSpace(bot.AgentModel) != "" {
			args = append(args, "-m", strings.TrimSpace(bot.AgentModel))
		}
		args = append(args, prompt)
	} else {
		bin = resolveCLIBinary("claude")
		args = []string{"-p", prompt, "--output-format", "stream-json", "--verbose", "--permission-mode", "bypassPermissions"}
		if strings.TrimSpace(bot.AgentModel) != "" {
			args = append(args, "--model", strings.TrimSpace(bot.AgentModel))
		}
	}

	cmd := exec.CommandContext(ctx, bin, args...)
	cmd.Dir = workDir
	home, _ := os.UserHomeDir()
	cmd.Env = append(os.Environ(), "PATH="+home+"/.local/bin:/opt/homebrew/bin:/usr/local/bin:"+os.Getenv("PATH"))

	stdout, err := cmd.StdoutPipe()
	if err != nil {
		return "", err.Error(), nil, 0, 0, 0
	}
	if err := cmd.Start(); err != nil {
		return "", "启动 CLI 失败: " + err.Error(), nil, 0, 0, 0
	}

	var buf strings.Builder
	var finalResult string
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
			case "item.started":
				if item, ok := node["item"].(map[string]any); ok {
					it := fmt.Sprint(item["type"])
					if it == "command_execution" || it == "mcp_tool_call" || it == "file_change" {
						tools = append(tools, map[string]any{"name": it, "status": "called"})
					}
				}
			case "item.completed":
				if item, ok := node["item"].(map[string]any); ok && fmt.Sprint(item["type"]) == "agent_message" {
					if txt, ok := item["text"].(string); ok && txt != "" {
						if buf.Len() > 0 {
							buf.WriteString("\n\n")
						}
						buf.WriteString(txt)
					}
				}
			case "turn.completed":
				if u, ok := node["usage"].(map[string]any); ok {
					inTok += int64(toFloat(u["input_tokens"]))
					outTok += int64(toFloat(u["output_tokens"]))
				}
			case "turn.failed", "error":
				errMsg = "Codex 执行失败"
				if em, ok := node["message"].(string); ok && em != "" {
					errMsg = em
				}
			}
		} else {
			if typ == "result" {
				if isErr, _ := node["is_error"].(bool); isErr {
					errMsg = nonEmpty(fmt.Sprint(node["result"]), "Claude 执行返回错误")
				} else if r, ok := node["result"].(string); ok && r != "" {
					finalResult = r
				}
				if u, ok := node["usage"].(map[string]any); ok {
					inTok = int64(toFloat(u["input_tokens"]) + toFloat(u["cache_read_input_tokens"]))
					outTok = int64(toFloat(u["output_tokens"]))
				}
				if c := toFloat(node["total_cost_usd"]); c > 0 {
					cost = c
				}
			} else if typ == "assistant" {
				if msg, ok := node["message"].(map[string]any); ok {
					if arr, ok := msg["content"].([]any); ok {
						for _, rawB := range arr {
							if b, ok := rawB.(map[string]any); ok {
								switch fmt.Sprint(b["type"]) {
								case "tool_use":
									if tn, ok := b["name"].(string); ok && tn != "" {
										tools = append(tools, map[string]any{"name": tn, "status": "called"})
									}
								case "text":
									if txt, ok := b["text"].(string); ok && txt != "" {
										if buf.Len() > 0 {
											buf.WriteString("\n\n")
										}
										buf.WriteString(txt)
									}
								}
							}
						}
					}
				}
			}
		}
	}
	_ = cmd.Wait()
	if cost <= 0 && (inTok > 0 || outTok > 0) {
		cost = EstimateCostUSD(inTok, outTok)
	}
	if finalResult != "" {
		output = finalResult
	} else {
		output = buf.String()
	}
	return output, errMsg, tools, inTok, outTok, cost
}

func resolveCLIBinary(name string) string {
	home, _ := os.UserHomeDir()
	candidates := []string{
		filepath.Join(home, ".local", "bin", name),
		"/opt/homebrew/bin/" + name,
		"/usr/local/bin/" + name,
	}
	for _, c := range candidates {
		if st, err := os.Stat(c); err == nil && !st.IsDir() {
			return c
		}
	}
	return name
}

func applyAutopilotInput(job *model.AutopilotJob, in AutopilotJobInput) error {
	if strings.TrimSpace(in.Name) == "" {
		return errors.New("任务名称不能为空")
	}
	if strings.TrimSpace(in.Runbook) == "" {
		return errors.New("执行指引（Runbook）不能为空")
	}
	if in.BotRoleID == 0 {
		return errors.New("请选择执行机器人")
	}
	job.Name = strings.TrimSpace(in.Name)
	job.Description = strings.TrimSpace(in.Description)
	job.Runbook = strings.TrimSpace(in.Runbook)
	job.BotRoleID = in.BotRoleID
	job.ProjectID = in.ProjectID
	job.TemplateID = in.TemplateID
	mode := strings.ToUpper(strings.TrimSpace(in.ExecutionMode))
	if mode != "CREATE_REQUIREMENT" {
		mode = "RUN_ONLY"
	}
	if mode == "CREATE_REQUIREMENT" && (in.ProjectID == nil || in.TemplateID == nil) {
		return errors.New("「自动创建需求」模式需要选择目标项目与流程模板")
	}
	job.ExecutionMode = mode

	trig := strings.ToUpper(strings.TrimSpace(in.TriggerType))
	if trig != "WEBHOOK" && trig != "MANUAL" {
		trig = "CRON"
	}
	job.TriggerType = trig
	if in.Enabled != nil {
		job.Enabled = *in.Enabled
	}
	if trig == "CRON" {
		if strings.TrimSpace(in.CronExpr) == "" {
			return errors.New("定时触发模式必须填写 Cron 表达式")
		}
		norm := NormalizeCronExpr(in.CronExpr)
		next, err := ComputeNextCronTime(norm)
		if err != nil {
			return err
		}
		job.CronExpr = norm
		if job.Enabled {
			job.NextRunAt = next
		} else {
			job.NextRunAt = nil
		}
	} else {
		job.CronExpr = strings.TrimSpace(in.CronExpr)
		job.NextRunAt = nil
	}
	job.NotifyFeishuChatID = strings.TrimSpace(in.NotifyFeishuChatID)
	return nil
}

func (s *AutopilotService) toJobView(j *model.AutopilotJob, botMap map[uint64]model.BotRole, projMap, tplMap map[uint64]string) map[string]any {
	bot := botMap[j.BotRoleID]
	botName := bot.Name
	if botName == "" {
		botName = fmt.Sprintf("Bot #%d", j.BotRoleID)
	}
	var projName, tplName any
	if j.ProjectID != nil {
		projName = projMap[*j.ProjectID]
	}
	if j.TemplateID != nil {
		tplName = tplMap[*j.TemplateID]
	}
	return map[string]any{
		"id":                 j.ID,
		"code":               j.Code,
		"name":               j.Name,
		"description":        j.Description,
		"runbook":            j.Runbook,
		"botRoleId":          j.BotRoleID,
		"botName":            botName,
		"botAgentType":       nonEmpty(bot.AgentType, "claudecode"),
		"projectId":          j.ProjectID,
		"projectName":        projName,
		"templateId":         j.TemplateID,
		"templateName":       tplName,
		"executionMode":      j.ExecutionMode,
		"triggerType":        j.TriggerType,
		"cronExpr":           j.CronExpr,
		"webhookSecret":      j.WebhookSecret,
		"webhookUrl":         s.cfg.Server.BaseURL + "/api/hooks/autopilot/" + j.Code,
		"notifyFeishuChatId": j.NotifyFeishuChatID,
		"enabled":            j.Enabled,
		"lastRunAt":          j.LastRunAt,
		"lastStatus":         j.LastStatus,
		"nextRunAt":          j.NextRunAt,
		"createdBy":          j.CreatedBy,
		"createdAt":          j.CreatedAt,
	}
}
