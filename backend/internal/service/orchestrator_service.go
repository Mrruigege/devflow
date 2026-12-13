package service

import (
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"time"

	"github.com/Mrruigege/devflow/backend/internal/config"
	"github.com/Mrruigege/devflow/backend/internal/model"
	"gorm.io/gorm"
)

type OrchestratorService struct {
	db          *gorm.DB
	cfg         *config.Config
	projSvc     *ProjectPipelineService
	gitSvc      *GitWorktreeService
	ccSvc       *CcConnectService
	feishuSvc   *FeishuService
	settingsSvc *SettingsService
}

func NewOrchestratorService(db *gorm.DB, cfg *config.Config, projSvc *ProjectPipelineService,
	gitSvc *GitWorktreeService, ccSvc *CcConnectService, feishuSvc *FeishuService, settingsSvc *SettingsService) *OrchestratorService {
	svc := &OrchestratorService{
		db:          db,
		cfg:         cfg,
		projSvc:     projSvc,
		gitSvc:      gitSvc,
		ccSvc:       ccSvc,
		feishuSvc:   feishuSvc,
		settingsSvc: settingsSvc,
	}
	feishuSvc.SetEventHandler(svc)
	return svc
}

func (s *OrchestratorService) ListRuns() ([]model.RequirementRun, error) {
	list := make([]model.RequirementRun, 0)
	err := s.db.Order("id DESC").Find(&list).Error
	return list, err
}

func (s *OrchestratorService) GetByRunCode(runCode string) (*model.RequirementRun, error) {
	var r model.RequirementRun
	if err := s.db.Where("run_code = ?", runCode).First(&r).Error; err != nil {
		return nil, fmt.Errorf("需求不存在: %s", runCode)
	}
	return &r, nil
}

func (s *OrchestratorService) ListExecutions(runID uint64) ([]model.StageExecution, error) {
	list := make([]model.StageExecution, 0)
	err := s.db.Where("run_id = ?", runID).Order("id ASC").Find(&list).Error
	return list, err
}

func (s *OrchestratorService) CreateRun(projectID, templateID uint64, title, description, creator string,
	autoLaunch bool, ownerUserID *uint64, stageOwners map[string]uint64) (*model.RequirementRun, error) {
	proj, err := s.projSvc.GetProject(projectID)
	if err != nil {
		return nil, err
	}
	tpl, err := s.projSvc.GetTemplate(templateID)
	if err != nil {
		return nil, err
	}
	runCode := s.generateRunCode()
	branchPrefix := nonEmpty(proj.BranchPrefix, "feat/")
	branch := branchPrefix + strings.ToLower(runCode)
	artifactsDir := filepath.Join(s.cfg.Workspace.BaseDir, "artifacts", runCode)
	_ = os.MkdirAll(artifactsDir, 0o755)

	// Default creator fallback for owner & unspecified stage owners
	var creatorUser model.SysUser
	var creatorUID uint64
	if creator != "" && s.db.Where("username = ?", creator).First(&creatorUser).Error == nil {
		creatorUID = creatorUser.ID
	}
	if ownerUserID == nil && creatorUID > 0 {
		ownerUserID = &creatorUID
	}
	effectiveStageOwners := map[string]uint64{}
	for k, v := range stageOwners {
		if v > 0 {
			effectiveStageOwners[k] = v
		}
	}
	for _, st := range tpl.Stages {
		if _, ok := effectiveStageOwners[st.StageKey]; !ok {
			if st.OwnerUserID != nil && *st.OwnerUserID > 0 {
				effectiveStageOwners[st.StageKey] = *st.OwnerUserID
			} else if creatorUID > 0 {
				effectiveStageOwners[st.StageKey] = creatorUID
			}
		}
	}
	soBytes, _ := json.Marshal(effectiveStageOwners)

	firstStageKey := ""
	if len(tpl.Stages) > 0 {
		firstStageKey = tpl.Stages[0].StageKey
	}

	run := &model.RequirementRun{
		RunCode:         runCode,
		ProjectID:       proj.ID,
		TemplateID:      tpl.ID,
		Title:           strings.TrimSpace(title),
		Description:     description,
		Status:          "PENDING_LAUNCH",
		CurrentStageKey: firstStageKey,
		GitBranch:       branch,
		ArtifactsDir:    artifactsDir,
		CreatedBy:       nonEmpty(creator, "admin"),
		OwnerUserID:     ownerUserID,
		StageOwnersJSON: string(soBytes),
	}
	if err := s.db.Create(run).Error; err != nil {
		return nil, err
	}
	if autoLaunch {
		return s.LaunchRun(run.RunCode)
	}
	return run, nil
}

func (s *OrchestratorService) LaunchRun(runCode string) (*model.RequirementRun, error) {
	run, err := s.GetByRunCode(runCode)
	if err != nil {
		return nil, err
	}
	proj, err := s.projSvc.GetProject(run.ProjectID)
	if err != nil {
		return nil, err
	}

	// Prepare worktrees (best-effort)
	_, _ = s.PrepareWorktree(runCode)
	run, _ = s.GetByRunCode(runCode)

	// Collect Feishu members & bots for group
	memberOpenIDs := make([]string, 0)
	if s.cfg.Feishu.AdminOpenID != "" {
		memberOpenIDs = append(memberOpenIDs, s.cfg.Feishu.AdminOpenID)
	}
	var users []model.SysUser
	s.db.Where("feishu_open_id IS NOT NULL AND feishu_open_id <> ''").Find(&users)
	for _, u := range users {
		if u.Username == run.CreatedBy || (run.OwnerUserID != nil && *run.OwnerUserID == u.ID) {
			if u.FeishuOpenID != nil && *u.FeishuOpenID != "" {
				memberOpenIDs = append(memberOpenIDs, *u.FeishuOpenID)
			}
		}
	}
	var bots []model.BotRole
	s.db.Where("app_id <> '' AND bot_type = ?", "WORKER").Find(&bots)
	botAppIDs := make([]string, 0, len(bots))
	for _, b := range bots {
		botAppIDs = append(botAppIDs, b.AppID)
	}

	chatID, err := s.feishuSvc.CreateRequirementGroup(run.RunCode, run.Title, dedupeStrings(memberOpenIDs), dedupeStrings(botAppIDs))
	if err != nil {
		return nil, err
	}
	run.FeishuChatID = chatID
	run.Status = "GROUP_READY"
	if err := s.db.Save(run).Error; err != nil {
		return nil, err
	}

	webURL := fmt.Sprintf("%s/projects/%d/runs/%s", s.cfg.Server.BaseURL, proj.ID, run.RunCode)
	card := BuildApprovalCard(run.RunCode, run.Title, "需求启动确认", run.Description, webURL)
	_, _ = s.feishuSvc.SendInteractiveCard(chatID, card)
	return run, nil
}

func (s *OrchestratorService) StartFirstStage(runCode string) (map[string]any, error) {
	run, err := s.GetByRunCode(runCode)
	if err != nil {
		return nil, err
	}
	tpl, err := s.projSvc.GetTemplate(run.TemplateID)
	if err != nil || len(tpl.Stages) == 0 {
		return nil, errors.New("流程模板未配置任何阶段")
	}
	first := tpl.Stages[0]
	exec, err := s.startStage(run, &first)
	if err != nil {
		return nil, err
	}
	return map[string]any{"run": run, "execution": exec}, nil
}

func (s *OrchestratorService) ApproveAndJumpToStage(runCode, targetStageKey, comment string) (map[string]any, error) {
	run, err := s.GetByRunCode(runCode)
	if err != nil {
		return nil, err
	}
	tpl, err := s.projSvc.GetTemplate(run.TemplateID)
	if err != nil {
		return nil, err
	}

	now := time.Now()
	var latest model.StageExecution
	if s.db.Where("run_id = ? AND stage_key = ?", run.ID, run.CurrentStageKey).Order("id DESC").First(&latest).Error == nil {
		latest.Status = "APPROVED"
		latest.ReviewerComment = comment
		if latest.FinishedAt == nil {
			latest.FinishedAt = &now
		}
		s.db.Save(&latest)
	}

	if targetStageKey == "__COMPLETE__" {
		run.Status = "COMPLETED"
		s.db.Save(run)
		_, _ = s.feishuSvc.SendGroupTextMessage(run.FeishuChatID, fmt.Sprintf("✅ 需求 %s「%s」已完成全部交付！", run.RunCode, run.Title))
		return map[string]any{"run": run, "completed": true}, nil
	}

	// Determine next stage
	var nextStage *model.PipelineStage
	if strings.TrimSpace(targetStageKey) != "" {
		for i := range tpl.Stages {
			if tpl.Stages[i].StageKey == targetStageKey {
				nextStage = &tpl.Stages[i]
				break
			}
		}
	} else {
		for i := range tpl.Stages {
			if tpl.Stages[i].StageKey == run.CurrentStageKey && i+1 < len(tpl.Stages) {
				nextStage = &tpl.Stages[i+1]
				break
			}
		}
	}

	if nextStage == nil {
		run.Status = "COMPLETED"
		s.db.Save(run)
		_, _ = s.feishuSvc.SendGroupTextMessage(run.FeishuChatID, fmt.Sprintf("✅ 需求 %s「%s」已完成全部流水线阶段！", run.RunCode, run.Title))
		return map[string]any{"run": run, "completed": true}, nil
	}

	exec, err := s.startStage(run, nextStage)
	if err != nil {
		return nil, err
	}
	return map[string]any{"run": run, "execution": exec}, nil
}

func (s *OrchestratorService) RejectCurrentStage(runCode, comment string) (map[string]any, error) {
	run, err := s.GetByRunCode(runCode)
	if err != nil {
		return nil, err
	}
	tpl, err := s.projSvc.GetTemplate(run.TemplateID)
	if err != nil {
		return nil, err
	}
	now := time.Now()
	var latest model.StageExecution
	if s.db.Where("run_id = ? AND stage_key = ?", run.ID, run.CurrentStageKey).Order("id DESC").First(&latest).Error == nil {
		latest.Status = "REJECTED"
		latest.ReviewerComment = comment
		if latest.FinishedAt == nil {
			latest.FinishedAt = &now
		}
		s.db.Save(&latest)
	}

	var curStage *model.PipelineStage
	for i := range tpl.Stages {
		if tpl.Stages[i].StageKey == run.CurrentStageKey {
			curStage = &tpl.Stages[i]
			break
		}
	}
	targetStage := curStage
	if curStage != nil && strings.TrimSpace(curStage.RejectTargetStageKey) != "" {
		for i := range tpl.Stages {
			if tpl.Stages[i].StageKey == curStage.RejectTargetStageKey {
				targetStage = &tpl.Stages[i]
				break
			}
		}
	}
	if targetStage == nil {
		return nil, errors.New("找不到可驳回的目标阶段")
	}
	exec, err := s.startStage(run, targetStage)
	if err != nil {
		return nil, err
	}
	return map[string]any{"run": run, "execution": exec}, nil
}

func (s *OrchestratorService) RetryCurrentStage(runCode string) error {
	run, err := s.GetByRunCode(runCode)
	if err != nil {
		return err
	}
	tpl, err := s.projSvc.GetTemplate(run.TemplateID)
	if err != nil {
		return err
	}
	for i := range tpl.Stages {
		if tpl.Stages[i].StageKey == run.CurrentStageKey {
			_, err = s.startStage(run, &tpl.Stages[i])
			return err
		}
	}
	return errors.New("当前阶段不存在")
}

func (s *OrchestratorService) TerminateRun(runCode string) error {
	run, err := s.GetByRunCode(runCode)
	if err != nil {
		return err
	}
	run.Status = "TERMINATED"
	return s.db.Save(run).Error
}

func (s *OrchestratorService) PrepareWorktree(runCode string) (map[string]any, error) {
	run, err := s.GetByRunCode(runCode)
	if err != nil {
		return nil, err
	}
	proj, err := s.projSvc.GetProject(run.ProjectID)
	if err != nil {
		return nil, err
	}
	repos := proj.Repositories
	if len(repos) == 0 {
		repos = []model.ProjectRepository{{
			Name:         proj.Name,
			RepoRole:     "GENERAL",
			RepoPath:     proj.RepoPath,
			GitRemoteURL: proj.GitRemoteURL,
			BaseBranch:   nonEmpty(proj.BaseBranch, "main"),
			PrimaryRepo:  true,
		}}
	}
	wts := make([]map[string]any, 0, len(repos))
	primaryWT := ""
	for _, r := range repos {
		wtPath := filepath.Join(proj.WorktreeRoot, run.RunCode, r.Name)
		_ = s.gitSvc.EnsureWorktree(r.RepoPath, r.GitRemoteURL, r.BaseBranch, wtPath, run.GitBranch)
		if primaryWT == "" || r.PrimaryRepo {
			primaryWT = wtPath
		}
		wts = append(wts, map[string]any{
			"repoId":       r.ID,
			"repoName":     r.Name,
			"repoRole":     r.RepoRole,
			"repoPath":     r.RepoPath,
			"gitRemoteUrl": r.GitRemoteURL,
			"baseBranch":   nonEmpty(r.BaseBranch, "main"),
			"branch":       run.GitBranch,
			"worktreePath": wtPath,
			"primaryRepo":  r.PrimaryRepo,
		})
	}
	b, _ := json.Marshal(wts)
	run.WorktreePath = primaryWT
	run.WorktreesJSON = string(b)
	s.db.Save(run)
	return map[string]any{"worktreePath": primaryWT, "worktrees": wts}, nil
}

func (s *OrchestratorService) ReportStageResult(runCode, stageKey, summary string, artifacts []string, failed bool) (map[string]any, error) {
	run, err := s.GetByRunCode(runCode)
	if err != nil {
		return nil, err
	}
	if stageKey == "" {
		stageKey = run.CurrentStageKey
	}
	now := time.Now()
	var exec model.StageExecution
	if err := s.db.Where("run_id = ? AND stage_key = ?", run.ID, stageKey).Order("id DESC").First(&exec).Error; err != nil {
		return nil, errors.New("未找到进行中的阶段执行记录")
	}
	exec.Summary = summary
	if len(artifacts) > 0 {
		ab, _ := json.Marshal(artifacts)
		exec.ArtifactsJSON = string(ab)
	}
	exec.FinishedAt = &now
	if failed {
		exec.Status = "FAILED"
		s.db.Save(&exec)
		return map[string]any{"status": "FAILED", "execution": exec}, nil
	}

	exec.Status = "WAITING_APPROVAL"
	s.db.Save(&exec)
	run.Status = "WAITING_APPROVAL"
	s.db.Save(run)

	tpl, _ := s.projSvc.GetTemplate(run.TemplateID)
	stageName := stageKey
	if tpl != nil {
		for _, st := range tpl.Stages {
			if st.StageKey == stageKey {
				stageName = st.Name
				break
			}
		}
	}
	webURL := fmt.Sprintf("%s/projects/%d/runs/%s", s.cfg.Server.BaseURL, run.ProjectID, run.RunCode)
	card := BuildApprovalCard(run.RunCode, run.Title, stageName, summary, webURL)
	msgID, _ := s.feishuSvc.SendInteractiveCard(run.FeishuChatID, card)
	if msgID != "" {
		s.db.Model(&exec).Update("approval_card_msg_id", msgID)
	}
	return map[string]any{"status": "WAITING_APPROVAL", "execution": exec}, nil
}

func (s *OrchestratorService) LogStageProgress(runCode, stageKey, message string) error {
	run, err := s.GetByRunCode(runCode)
	if err != nil {
		return err
	}
	if stageKey == "" {
		stageKey = run.CurrentStageKey
	}
	var exec model.StageExecution
	if err := s.db.Where("run_id = ? AND stage_key = ?", run.ID, stageKey).Order("id DESC").First(&exec).Error; err != nil {
		return err
	}
	line := fmt.Sprintf("[%s] %s", time.Now().Format("15:04:05"), message)
	if exec.ProgressLog == "" {
		exec.ProgressLog = line
	} else {
		exec.ProgressLog += "\n" + line
	}
	return s.db.Save(&exec).Error
}

func (s *OrchestratorService) startStage(run *model.RequirementRun, stage *model.PipelineStage) (*model.StageExecution, error) {
	var prevCnt int64
	s.db.Model(&model.StageExecution{}).Where("run_id = ? AND stage_key = ?", run.ID, stage.StageKey).Count(&prevCnt)
	now := time.Now()
	exec := &model.StageExecution{
		RunID:     run.ID,
		StageKey:  stage.StageKey,
		AttemptNo: int(prevCnt) + 1,
		BotRoleID: stage.BotRoleID,
		Status:    "RUNNING",
		StartedAt: &now,
	}
	if err := s.db.Create(exec).Error; err != nil {
		return nil, err
	}
	run.CurrentStageKey = stage.StageKey
	run.Status = "RUNNING"
	s.db.Save(run)

	var bot model.BotRole
	if s.db.First(&bot, stage.BotRoleID).Error == nil {
		prompt := fmt.Sprintf("请执行需求 `%s`（%s）的阶段「%s」(`%s`)。\n请先调用 `get_requirement_context` 获取最新上下文，完成后务必调用 `report_stage_result` 上报结果。\n\n阶段说明：\n%s",
			run.RunCode, run.Title, stage.Name, stage.StageKey, stage.PromptTemplate)
		_ = s.ccSvc.DispatchPrompt(bot.RoleKey, run.FeishuChatID, prompt)
	}
	return exec, nil
}

// --- Owners & Context Helpers ---

func (s *OrchestratorService) UpdateRunOwner(runCode string, ownerID *uint64) (*model.RequirementRun, error) {
	run, err := s.GetByRunCode(runCode)
	if err != nil {
		return nil, err
	}
	run.OwnerUserID = ownerID
	if err := s.db.Save(run).Error; err != nil {
		return nil, err
	}
	return run, nil
}

func (s *OrchestratorService) UpdateStageOwners(runCode string, owners map[string]uint64) (*model.RequirementRun, error) {
	run, err := s.GetByRunCode(runCode)
	if err != nil {
		return nil, err
	}
	b, _ := json.Marshal(owners)
	run.StageOwnersJSON = string(b)
	if err := s.db.Save(run).Error; err != nil {
		return nil, err
	}
	return run, nil
}

func (s *OrchestratorService) BuildDetailPayload(run *model.RequirementRun) map[string]any {
	execs, _ := s.ListExecutions(run.ID)
	if execs == nil {
		execs = []model.StageExecution{}
	}
	artifactFiles := listArtifactFiles(run.ArtifactsDir)
	worktrees := parseMapSliceJSON(run.WorktreesJSON)
	if worktrees == nil {
		worktrees = []map[string]any{}
	}

	var deliveryResult any
	if strings.TrimSpace(run.DeliveryResultJSON) != "" {
		_ = json.Unmarshal([]byte(run.DeliveryResultJSON), &deliveryResult)
	}
	var memCandidates []map[string]any
	if strings.TrimSpace(run.MemoryCandidatesJSON) != "" {
		_ = json.Unmarshal([]byte(run.MemoryCandidatesJSON), &memCandidates)
	}
	if memCandidates == nil {
		memCandidates = []map[string]any{}
	}

	stageOwners := map[string]uint64{}
	if strings.TrimSpace(run.StageOwnersJSON) != "" {
		_ = json.Unmarshal([]byte(run.StageOwnersJSON), &stageOwners)
	}

	userMap := s.projSvc.loadUserBriefMap()
	var ownerSummary any
	if run.OwnerUserID != nil {
		ownerSummary = userMap[*run.OwnerUserID]
	}

	resolved := map[string]any{}
	if tpl, err := s.projSvc.GetTemplate(run.TemplateID); err == nil {
		var creatorUser model.SysUser
		var creatorUID uint64
		if s.db.Where("username = ?", run.CreatedBy).First(&creatorUser).Error == nil {
			creatorUID = creatorUser.ID
		}
		for _, st := range tpl.Stages {
			uid := stageOwners[st.StageKey]
			src := "RUN_OVERRIDE"
			if uid == 0 && st.OwnerUserID != nil && *st.OwnerUserID > 0 {
				uid = *st.OwnerUserID
				src = "TEMPLATE_DEFAULT"
			}
			if uid == 0 && creatorUID > 0 {
				uid = creatorUID
				src = "CREATOR_FALLBACK"
			}
			entry := map[string]any{
				"source":              src,
				"overrideUserId":      stageOwners[st.StageKey],
				"templateOwnerUserId": st.OwnerUserID,
			}
			if u, ok := userMap[uid]; ok {
				entry["userId"] = u["id"]
				entry["username"] = u["username"]
				entry["displayName"] = u["displayName"]
				entry["feishuBound"] = u["feishuBound"]
			}
			resolved[st.StageKey] = entry
		}
	}

	return map[string]any{
		"run":                 run,
		"executions":          execs,
		"artifactFiles":       artifactFiles,
		"owner":               ownerSummary,
		"stageOwners":         stageOwners,
		"resolvedStageOwners": resolved,
		"worktrees":           worktrees,
		"deliveryResult":      deliveryResult,
		"memoryCandidates":    memCandidates,
	}
}

// --- Memory Distillation ---

func (s *OrchestratorService) DistillMemories(runCode string) ([]map[string]any, error) {
	run, err := s.GetByRunCode(runCode)
	if err != nil {
		return nil, err
	}
	execs, _ := s.ListExecutions(run.ID)
	candidates := make([]map[string]any, 0)
	for _, ex := range execs {
		if strings.TrimSpace(ex.Summary) != "" {
			candidates = append(candidates, map[string]any{
				"id":       fmt.Sprintf("cand_%d", ex.ID),
				"category": "EXPERIENCE",
				"title":    fmt.Sprintf("[%s] %s 阶段经验总结", run.RunCode, ex.StageKey),
				"content":  ex.Summary,
				"origin":   ex.StageKey,
				"adopted":  false,
			})
		}
	}
	b, _ := json.Marshal(candidates)
	s.db.Model(run).Update("memory_candidates_json", string(b))
	return candidates, nil
}

func (s *OrchestratorService) AdoptMemory(runCode, candidateID, category, title, content, scope string) (map[string]any, error) {
	run, err := s.GetByRunCode(runCode)
	if err != nil {
		return nil, err
	}
	var candidates []map[string]any
	_ = json.Unmarshal([]byte(run.MemoryCandidatesJSON), &candidates)
	for _, c := range candidates {
		if fmt.Sprint(c["id"]) == candidateID {
			if title == "" {
				title = fmt.Sprint(c["title"])
			}
			if content == "" {
				content = fmt.Sprint(c["content"])
			}
			if category == "" {
				category = fmt.Sprint(c["category"])
			}
			c["adopted"] = true
		}
	}
	var savedID uint64
	if strings.EqualFold(scope, "GLOBAL") {
		gm, err := s.settingsSvc.CreateGlobalMemory(category, title, content, "DISTILL:"+run.RunCode, true)
		if err != nil {
			return nil, err
		}
		savedID = gm.ID
	} else {
		pm, err := s.projSvc.CreateProjectMemory(run.ProjectID, category, title, content, "DISTILL:"+run.RunCode, true)
		if err != nil {
			return nil, err
		}
		savedID = pm.ID
	}
	b, _ := json.Marshal(candidates)
	s.db.Model(run).Update("memory_candidates_json", string(b))
	return map[string]any{"adopted": true, "memoryId": savedID, "scope": nonEmpty(scope, "PROJECT")}, nil
}

// --- Group Messages ---

func (s *OrchestratorService) ListGroupMessages(runCode string) (map[string]any, error) {
	run, err := s.GetByRunCode(runCode)
	if err != nil {
		return nil, err
	}
	msgs := make([]model.RequirementGroupMessage, 0)
	s.db.Where("run_code = ? OR (feishu_chat_id <> '' AND feishu_chat_id = ?)", run.RunCode, run.FeishuChatID).
		Order("sent_at ASC, id ASC").Find(&msgs)
	hasGroup := strings.TrimSpace(run.FeishuChatID) != "" && !strings.HasPrefix(run.FeishuChatID, "sim_chat_")
	return map[string]any{
		"runCode":      run.RunCode,
		"feishuChatId": run.FeishuChatID,
		"hasGroup":     hasGroup,
		"syncedCount":  0,
		"messages":     msgs,
	}, nil
}

func (s *OrchestratorService) SendGroupMessageFromWeb(runCode, username, content string, mentionBotRoleID *uint64) (*model.RequirementGroupMessage, error) {
	run, err := s.GetByRunCode(runCode)
	if err != nil {
		return nil, err
	}
	var u model.SysUser
	displayName := username
	avatarURL := ""
	if s.db.Where("username = ?", username).First(&u).Error == nil {
		displayName = derefOr(u.DisplayName, username)
		avatarURL = derefOr(u.AvatarURL, "")
	}
	textToSend := content
	if mentionBotRoleID != nil && *mentionBotRoleID > 0 {
		var bot model.BotRole
		if s.db.First(&bot, *mentionBotRoleID).Error == nil {
			textToSend = fmt.Sprintf("@%s %s", bot.Name, content)
			_ = s.ccSvc.DispatchPrompt(bot.RoleKey, run.FeishuChatID, fmt.Sprintf("需求 %s（%s）群内消息：%s", run.RunCode, run.Title, content))
		}
	}
	msgID, _ := s.feishuSvc.SendGroupTextMessage(run.FeishuChatID, fmt.Sprintf("[%s] %s", displayName, textToSend))
	var fMsgID *string
	if msgID != "" {
		fMsgID = &msgID
	}
	rec := &model.RequirementGroupMessage{
		RunCode:         run.RunCode,
		FeishuChatID:    run.FeishuChatID,
		FeishuMessageID: fMsgID,
		MsgType:         "text",
		SenderType:      "user",
		SenderID:        username,
		SenderName:      displayName,
		SenderAvatar:    avatarURL,
		ContentText:     textToSend,
		SentAt:          time.Now(),
	}
	if err := s.db.Create(rec).Error; err != nil {
		return nil, err
	}
	return rec, nil
}

// --- FeishuEventHandler implementation ---

func (s *OrchestratorService) HandleFeishuGroupCommand(chatID, cmdText string) {
	var run model.RequirementRun
	if err := s.db.Where("feishu_chat_id = ?", chatID).Order("id DESC").First(&run).Error; err != nil {
		return
	}
	cmd := strings.ToLower(strings.Fields(cmdText)[0])
	switch cmd {
	case "/card", "/next":
		webURL := fmt.Sprintf("%s/projects/%d/runs/%s", s.cfg.Server.BaseURL, run.ProjectID, run.RunCode)
		card := BuildApprovalCard(run.RunCode, run.Title, nonEmpty(run.CurrentStageKey, run.Status), "根据您的指令重新推送当前阶段操作卡片。", webURL)
		_, _ = s.feishuSvc.SendInteractiveCard(chatID, card)
	case "/status":
		execs, _ := s.ListExecutions(run.ID)
		msg := fmt.Sprintf("📊 需求进度播报\n编号：%s\n标题：%s\n状态：%s\n当前阶段：%s\n累计执行次数：%d",
			run.RunCode, run.Title, run.Status, nonEmpty(run.CurrentStageKey, "-"), len(execs))
		_, _ = s.feishuSvc.SendGroupTextMessage(chatID, msg)
	}
}

func (s *OrchestratorService) HandleFeishuCardAction(action, runCode, targetStageKey, comment string) (string, error) {
	switch action {
	case "approve":
		_, err := s.ApproveAndJumpToStage(runCode, targetStageKey, comment)
		return "已确认通过，正在推进下一阶段", err
	case "reject":
		_, err := s.RejectCurrentStage(runCode, comment)
		return "已驳回并通知机器人修改", err
	case "start_first_stage":
		_, err := s.StartFirstStage(runCode)
		return "已正式启动第 1 阶段", err
	default:
		return "已收到指令", nil
	}
}

func (s *OrchestratorService) RecordIncomingFeishuMessage(chatID, msgID, msgType, senderID, senderType, rawContent string) {
	if chatID == "" {
		return
	}
	var run model.RequirementRun
	runCode := ""
	if s.db.Where("feishu_chat_id = ?", chatID).Order("id DESC").First(&run).Error == nil {
		runCode = run.RunCode
	}
	text := rawContent
	if msgType == "text" {
		var t struct {
			Text string `json:"text"`
		}
		if json.Unmarshal([]byte(rawContent), &t) == nil && t.Text != "" {
			text = t.Text
		}
	}
	var fmid *string
	if msgID != "" {
		fmid = &msgID
	}
	rec := &model.RequirementGroupMessage{
		RunCode:         runCode,
		FeishuChatID:    chatID,
		FeishuMessageID: fmid,
		MsgType:         nonEmpty(msgType, "text"),
		SenderType:      nonEmpty(senderType, "user"),
		SenderID:        senderID,
		SenderName:      nonEmpty(senderID, "飞书成员"),
		ContentText:     text,
		RawContent:      rawContent,
		SentAt:          time.Now(),
	}
	_ = s.db.Create(rec).Error
}

func (s *OrchestratorService) generateRunCode() string {
	loc, _ := time.LoadLocation("Asia/Shanghai")
	prefix := time.Now().In(loc).Format("20060102") + "-"
	var count int64
	s.db.Model(&model.RequirementRun{}).Where("run_code LIKE ?", prefix+"%").Count(&count)
	return fmt.Sprintf("%s%d", prefix, count+1)
}

func listArtifactFiles(dir string) []map[string]any {
	if strings.TrimSpace(dir) == "" {
		return []map[string]any{}
	}
	entries, err := os.ReadDir(dir)
	if err != nil {
		return []map[string]any{}
	}
	out := make([]map[string]any, 0, len(entries))
	for _, e := range entries {
		if e.IsDir() {
			continue
		}
		info, _ := e.Info()
		var sz int64
		if info != nil {
			sz = info.Size()
		}
		out = append(out, map[string]any{"name": e.Name(), "size": sz})
	}
	sort.Slice(out, func(i, j int) bool { return fmt.Sprint(out[i]["name"]) < fmt.Sprint(out[j]["name"]) })
	return out
}

func dedupeStrings(in []string) []string {
	seen := make(map[string]bool, len(in))
	out := make([]string, 0, len(in))
	for _, s := range in {
		t := strings.TrimSpace(s)
		if t != "" && !seen[t] {
			seen[t] = true
			out = append(out, t)
		}
	}
	return out
}
