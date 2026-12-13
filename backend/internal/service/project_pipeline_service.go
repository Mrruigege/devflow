package service

import (
	"encoding/json"
	"errors"
	"fmt"
	"path/filepath"
	"sort"
	"strings"

	"github.com/Mrruigege/devflow/backend/internal/config"
	"github.com/Mrruigege/devflow/backend/internal/model"
	"gorm.io/gorm"
)

type ProjectPipelineService struct {
	db  *gorm.DB
	cfg *config.Config
}

func NewProjectPipelineService(db *gorm.DB, cfg *config.Config) *ProjectPipelineService {
	return &ProjectPipelineService{db: db, cfg: cfg}
}

type RepoInput struct {
	ID                *uint64 `json:"id"`
	Name              string  `json:"name"`
	RepoRole          string  `json:"repoRole"`
	RepoPath          string  `json:"repoPath"`
	GitRemoteURL      string  `json:"gitRemoteUrl"`
	BaseBranch        string  `json:"baseBranch"`
	GitMergeStrategy  string  `json:"gitMergeStrategy"`
	JenkinsJobName    string  `json:"jenkinsJobName"`
	JenkinsParamsJSON string  `json:"jenkinsParamsJson"`
	DeploySpec        string  `json:"deploySpec"`
	Description       string  `json:"description"`
	PrimaryRepo       bool    `json:"primaryRepo"`
}

type ProjectSaveInput struct {
	Code             string      `json:"code"`
	Name             string      `json:"name"`
	RepoPath         string      `json:"repoPath"`
	GitRemoteURL     string      `json:"gitRemoteUrl"`
	BaseBranch       string      `json:"baseBranch"`
	GitMergeStrategy string      `json:"gitMergeStrategy"`
	BranchPrefix     string      `json:"branchPrefix"`
	TagEnabled       bool        `json:"tagEnabled"`
	TagPattern       string      `json:"tagPattern"`
	TagStrategy      string      `json:"tagStrategy"`
	ProjectRules     string      `json:"projectRules"`
	OwnerUserIDs     []uint64    `json:"ownerUserIds"`
	Repositories     []RepoInput `json:"repositories"`
}

func (s *ProjectPipelineService) ListProjectsForUser(username string, isAdmin bool) ([]model.DevProject, error) {
	projects := make([]model.DevProject, 0)
	if err := s.db.Preload("Repositories", func(db *gorm.DB) *gorm.DB {
		return db.Order("is_primary DESC, sort_order ASC, id ASC")
	}).Order("id DESC").Find(&projects).Error; err != nil {
		return nil, err
	}

	var currentUser model.SysUser
	var currentUID uint64
	if username != "" && s.db.Where("username = ?", username).First(&currentUser).Error == nil {
		currentUID = currentUser.ID
	}

	userMap := s.loadUserBriefMap()

	var runs []model.RequirementRun
	s.db.Find(&runs)
	var templates []model.PipelineTemplate
	s.db.Preload("Stages").Find(&templates)
	stageNames := buildStageNameMap(templates)

	runsByProj := map[uint64][]model.RequirementRun{}
	for _, r := range runs {
		runsByProj[r.ProjectID] = append(runsByProj[r.ProjectID], r)
	}

	for i := range projects {
		p := &projects[i]
		if p.Repositories == nil {
			p.Repositories = []model.ProjectRepository{}
		}
		ownerIDs := parseUintSliceJSON(p.OwnerUserIDsJSON)
		p.OwnerUserIDs = ownerIDs
		owners := make([]map[string]any, 0, len(ownerIDs))
		accessible := isAdmin || len(ownerIDs) == 0
		for _, uid := range ownerIDs {
			if uid == currentUID && currentUID > 0 {
				accessible = true
			}
			if u, ok := userMap[uid]; ok {
				owners = append(owners, u)
			}
		}
		p.Owners = owners
		p.Accessible = accessible
		p.RunStats = buildProjectRunStats(runsByProj[p.ID], stageNames)
	}
	return projects, nil
}

func (s *ProjectPipelineService) ListAccessibleProjectIDs(username string, isAdmin bool) map[uint64]bool {
	projs, _ := s.ListProjectsForUser(username, isAdmin)
	out := make(map[uint64]bool, len(projs))
	for _, p := range projs {
		if p.Accessible {
			out[p.ID] = true
		}
	}
	return out
}

func (s *ProjectPipelineService) AssertProjectAccess(projectID uint64, username string, isAdmin bool) error {
	if isAdmin {
		return nil
	}
	allowed := s.ListAccessibleProjectIDs(username, false)
	if !allowed[projectID] {
		return errors.New("您不是该项目负责人，无权访问该项目")
	}
	return nil
}

func (s *ProjectPipelineService) GetProject(id uint64) (*model.DevProject, error) {
	var p model.DevProject
	if err := s.db.Preload("Repositories", func(db *gorm.DB) *gorm.DB {
		return db.Order("is_primary DESC, sort_order ASC, id ASC")
	}).First(&p, id).Error; err != nil {
		return nil, errors.New("项目不存在")
	}
	p.OwnerUserIDs = parseUintSliceJSON(p.OwnerUserIDsJSON)
	if p.Repositories == nil {
		p.Repositories = []model.ProjectRepository{}
	}
	userMap := s.loadUserBriefMap()
	owners := make([]map[string]any, 0, len(p.OwnerUserIDs))
	for _, uid := range p.OwnerUserIDs {
		if u, ok := userMap[uid]; ok {
			owners = append(owners, u)
		}
	}
	p.Owners = owners
	p.Accessible = true
	return &p, nil
}

func (s *ProjectPipelineService) SaveProject(id *uint64, in ProjectSaveInput) (*model.DevProject, error) {
	if strings.TrimSpace(in.Name) == "" {
		return nil, errors.New("项目名称不能为空")
	}
	var p model.DevProject
	if id != nil && *id > 0 {
		if err := s.db.First(&p, *id).Error; err != nil {
			return nil, errors.New("项目不存在")
		}
	} else {
		code := strings.TrimSpace(in.Code)
		if code == "" {
			code = generatePrefixedToken("proj-", 4)
		}
		p.Code = code
	}

	p.Name = strings.TrimSpace(in.Name)
	p.BaseBranch = nonEmpty(in.BaseBranch, "main")
	p.GitMergeStrategy = nonEmpty(in.GitMergeStrategy, "CREATE_MR")
	p.BranchPrefix = nonEmpty(in.BranchPrefix, "feat/")
	p.TagEnabled = in.TagEnabled
	p.TagPattern = nonEmpty(in.TagPattern, "v{yyyyMMdd}-{run_code}")
	p.TagStrategy = nonEmpty(in.TagStrategy, "MANUAL")
	p.ProjectRules = in.ProjectRules
	if in.GitRemoteURL != "" {
		p.GitRemoteURL = strings.TrimSpace(in.GitRemoteURL)
	}
	if strings.TrimSpace(in.RepoPath) != "" {
		p.RepoPath = strings.TrimSpace(in.RepoPath)
	} else if p.RepoPath == "" {
		p.RepoPath = filepath.Join(s.cfg.Workspace.BaseDir, "repos", p.Code)
	}
	if p.WorktreeRoot == "" {
		p.WorktreeRoot = filepath.Join(s.cfg.Workspace.BaseDir, "worktrees", p.Code)
	}
	if in.OwnerUserIDs != nil {
		b, _ := json.Marshal(in.OwnerUserIDs)
		p.OwnerUserIDsJSON = string(b)
	}

	err := s.db.Transaction(func(tx *gorm.DB) error {
		if p.ID == 0 {
			if err := tx.Create(&p).Error; err != nil {
				return err
			}
		} else {
			if err := tx.Save(&p).Error; err != nil {
				return err
			}
		}
		if len(in.Repositories) > 0 {
			// Sync repositories cleanly
			keepIDs := make([]uint64, 0, len(in.Repositories))
			for idx, r := range in.Repositories {
				repoPath := strings.TrimSpace(r.RepoPath)
				if repoPath == "" {
					repoPath = filepath.Join(s.cfg.Workspace.BaseDir, "repos", p.Code, nonEmpty(r.Name, fmt.Sprintf("repo-%d", idx+1)))
				}
				var entity model.ProjectRepository
				if r.ID != nil && *r.ID > 0 {
					if tx.Where("id = ? AND project_id = ?", *r.ID, p.ID).First(&entity).Error == nil {
						entity.Name = nonEmpty(r.Name, p.Name)
						entity.RepoRole = nonEmpty(r.RepoRole, "GENERAL")
						entity.RepoPath = repoPath
						entity.GitRemoteURL = strings.TrimSpace(r.GitRemoteURL)
						entity.BaseBranch = nonEmpty(r.BaseBranch, p.BaseBranch)
						entity.GitMergeStrategy = nonEmpty(r.GitMergeStrategy, p.GitMergeStrategy)
						entity.JenkinsJobName = strings.TrimSpace(r.JenkinsJobName)
						entity.JenkinsParamsJSON = r.JenkinsParamsJSON
						entity.DeploySpec = r.DeploySpec
						entity.Description = r.Description
						entity.PrimaryRepo = r.PrimaryRepo
						entity.SortOrder = idx
						if err := tx.Save(&entity).Error; err != nil {
							return err
						}
						keepIDs = append(keepIDs, entity.ID)
						continue
					}
				}
				entity = model.ProjectRepository{
					ProjectID:         p.ID,
					Name:              nonEmpty(r.Name, p.Name),
					RepoRole:          nonEmpty(r.RepoRole, "GENERAL"),
					RepoPath:          repoPath,
					GitRemoteURL:      strings.TrimSpace(r.GitRemoteURL),
					BaseBranch:        nonEmpty(r.BaseBranch, p.BaseBranch),
					GitMergeStrategy:  nonEmpty(r.GitMergeStrategy, p.GitMergeStrategy),
					JenkinsJobName:    strings.TrimSpace(r.JenkinsJobName),
					JenkinsParamsJSON: r.JenkinsParamsJSON,
					DeploySpec:        r.DeploySpec,
					Description:       r.Description,
					PrimaryRepo:       r.PrimaryRepo || idx == 0,
					SortOrder:         idx,
				}
				if err := tx.Create(&entity).Error; err != nil {
					return err
				}
				keepIDs = append(keepIDs, entity.ID)
			}
			if len(keepIDs) > 0 {
				tx.Where("project_id = ? AND id NOT IN ?", p.ID, keepIDs).Delete(&model.ProjectRepository{})
			}
		} else if id == nil {
			// New project with no explicit repositories array -> create default primary repo
			defRepo := &model.ProjectRepository{
				ProjectID:        p.ID,
				Name:             p.Name,
				RepoRole:         "GENERAL",
				RepoPath:         p.RepoPath,
				GitRemoteURL:     p.GitRemoteURL,
				BaseBranch:       p.BaseBranch,
				GitMergeStrategy: p.GitMergeStrategy,
				PrimaryRepo:      true,
				SortOrder:        0,
			}
			if err := tx.Create(defRepo).Error; err != nil {
				return err
			}
		}
		return nil
	})
	if err != nil {
		return nil, err
	}
	return s.GetProject(p.ID)
}

func (s *ProjectPipelineService) UpdateProjectOwners(projectID uint64, ownerIDs []uint64) (*model.DevProject, error) {
	if ownerIDs == nil {
		ownerIDs = []uint64{}
	}
	b, _ := json.Marshal(ownerIDs)
	if err := s.db.Model(&model.DevProject{}).Where("id = ?", projectID).Update("owner_user_ids_json", string(b)).Error; err != nil {
		return nil, err
	}
	return s.GetProject(projectID)
}

func (s *ProjectPipelineService) DeleteProject(id uint64) error {
	return s.db.Transaction(func(tx *gorm.DB) error {
		var runIDs []uint64
		tx.Model(&model.RequirementRun{}).Where("project_id = ?", id).Pluck("id", &runIDs)
		if len(runIDs) > 0 {
			tx.Where("run_id IN ?", runIDs).Delete(&model.StageExecution{})
			tx.Where("project_id = ?", id).Delete(&model.RequirementRun{})
		}
		tx.Where("project_id = ?", id).Delete(&model.ProjectMemory{})
		tx.Where("project_id = ?", id).Delete(&model.ProjectRepository{})
		return tx.Delete(&model.DevProject{}, id).Error
	})
}

// --- Project Repositories ---

func (s *ProjectPipelineService) ListProjectRepos(projectID uint64) ([]model.ProjectRepository, error) {
	list := make([]model.ProjectRepository, 0)
	err := s.db.Where("project_id = ?", projectID).Order("is_primary DESC, sort_order ASC, id ASC").Find(&list).Error
	return list, err
}

func (s *ProjectPipelineService) AddProjectRepo(projectID uint64, in RepoInput) (*model.ProjectRepository, error) {
	p, err := s.GetProject(projectID)
	if err != nil {
		return nil, err
	}
	name := nonEmpty(in.Name, "repo")
	repoPath := strings.TrimSpace(in.RepoPath)
	if repoPath == "" {
		repoPath = filepath.Join(s.cfg.Workspace.BaseDir, "repos", p.Code, name)
	}
	r := &model.ProjectRepository{
		ProjectID:         projectID,
		Name:              name,
		RepoRole:          nonEmpty(in.RepoRole, "GENERAL"),
		RepoPath:          repoPath,
		GitRemoteURL:      strings.TrimSpace(in.GitRemoteURL),
		BaseBranch:        nonEmpty(in.BaseBranch, p.BaseBranch),
		GitMergeStrategy:  nonEmpty(in.GitMergeStrategy, p.GitMergeStrategy),
		JenkinsJobName:    strings.TrimSpace(in.JenkinsJobName),
		JenkinsParamsJSON: in.JenkinsParamsJSON,
		DeploySpec:        in.DeploySpec,
		Description:       in.Description,
		PrimaryRepo:       in.PrimaryRepo,
	}
	if err := s.db.Create(r).Error; err != nil {
		return nil, err
	}
	return r, nil
}

func (s *ProjectPipelineService) UpdateProjectRepo(projectID, repoID uint64, in RepoInput) (*model.ProjectRepository, error) {
	var r model.ProjectRepository
	if err := s.db.Where("id = ? AND project_id = ?", repoID, projectID).First(&r).Error; err != nil {
		return nil, errors.New("仓库不存在")
	}
	if strings.TrimSpace(in.Name) != "" {
		r.Name = strings.TrimSpace(in.Name)
	}
	if strings.TrimSpace(in.RepoRole) != "" {
		r.RepoRole = strings.TrimSpace(in.RepoRole)
	}
	if strings.TrimSpace(in.RepoPath) != "" {
		r.RepoPath = strings.TrimSpace(in.RepoPath)
	}
	r.GitRemoteURL = strings.TrimSpace(in.GitRemoteURL)
	if strings.TrimSpace(in.BaseBranch) != "" {
		r.BaseBranch = strings.TrimSpace(in.BaseBranch)
	}
	if strings.TrimSpace(in.GitMergeStrategy) != "" {
		r.GitMergeStrategy = strings.TrimSpace(in.GitMergeStrategy)
	}
	r.JenkinsJobName = strings.TrimSpace(in.JenkinsJobName)
	r.JenkinsParamsJSON = in.JenkinsParamsJSON
	r.DeploySpec = in.DeploySpec
	r.Description = in.Description
	r.PrimaryRepo = in.PrimaryRepo
	if err := s.db.Save(&r).Error; err != nil {
		return nil, err
	}
	return &r, nil
}

func (s *ProjectPipelineService) DeleteProjectRepo(projectID, repoID uint64) error {
	return s.db.Where("id = ? AND project_id = ?", repoID, projectID).Delete(&model.ProjectRepository{}).Error
}

// --- Project Memories ---

func (s *ProjectPipelineService) ListProjectMemories(projectID uint64) ([]model.ProjectMemory, error) {
	list := make([]model.ProjectMemory, 0)
	err := s.db.Where("project_id = ?", projectID).Order("pinned DESC, updated_at DESC").Find(&list).Error
	return list, err
}

func (s *ProjectPipelineService) CreateProjectMemory(projectID uint64, category, title, content, source string, pinned bool) (*model.ProjectMemory, error) {
	if strings.TrimSpace(title) == "" || strings.TrimSpace(content) == "" {
		return nil, errors.New("标题与内容不能为空")
	}
	m := &model.ProjectMemory{
		ProjectID: projectID,
		Category:  nonEmpty(strings.ToUpper(strings.TrimSpace(category)), "CONVENTION"),
		Title:     strings.TrimSpace(title),
		Content:   strings.TrimSpace(content),
		Source:    nonEmpty(source, "HUMAN"),
		Pinned:    pinned,
	}
	if err := s.db.Create(m).Error; err != nil {
		return nil, err
	}
	return m, nil
}

func (s *ProjectPipelineService) UpdateProjectMemory(projectID, memoryID uint64, category, title, content *string, pinned *bool) (*model.ProjectMemory, error) {
	var m model.ProjectMemory
	if err := s.db.Where("id = ? AND project_id = ?", memoryID, projectID).First(&m).Error; err != nil {
		return nil, errors.New("项目记忆不存在")
	}
	if category != nil && strings.TrimSpace(*category) != "" {
		m.Category = strings.ToUpper(strings.TrimSpace(*category))
	}
	if title != nil && strings.TrimSpace(*title) != "" {
		m.Title = strings.TrimSpace(*title)
	}
	if content != nil && strings.TrimSpace(*content) != "" {
		m.Content = strings.TrimSpace(*content)
	}
	if pinned != nil {
		m.Pinned = *pinned
	}
	if err := s.db.Save(&m).Error; err != nil {
		return nil, err
	}
	return &m, nil
}

func (s *ProjectPipelineService) DeleteProjectMemory(projectID, memoryID uint64) error {
	return s.db.Where("id = ? AND project_id = ?", memoryID, projectID).Delete(&model.ProjectMemory{}).Error
}

// --- Pipeline Templates ---

type StageInput struct {
	StageOrder           int     `json:"stageOrder"`
	StageKey             string  `json:"stageKey"`
	Name                 string  `json:"name"`
	BotRoleID            uint64  `json:"botRoleId"`
	OwnerUserID          *uint64 `json:"ownerUserId"`
	PromptTemplate       string  `json:"promptTemplate"`
	RequireApproval      bool    `json:"requireApproval"`
	RejectTargetStageKey string  `json:"rejectTargetStageKey"`
	TimeoutMinutes       int     `json:"timeoutMinutes"`
}

type PipelineSaveInput struct {
	Code            string       `json:"code"`
	Name            string       `json:"name"`
	Description     string       `json:"description"`
	DefaultTemplate bool         `json:"defaultTemplate"`
	Stages          []StageInput `json:"stages"`
}

func (s *ProjectPipelineService) ListTemplates() ([]model.PipelineTemplate, error) {
	list := make([]model.PipelineTemplate, 0)
	err := s.db.Preload("Stages", func(db *gorm.DB) *gorm.DB {
		return db.Order("stage_order ASC, id ASC")
	}).Order("id ASC").Find(&list).Error
	for i := range list {
		if list[i].Stages == nil {
			list[i].Stages = []model.PipelineStage{}
		}
	}
	return list, err
}

func (s *ProjectPipelineService) GetTemplate(id uint64) (*model.PipelineTemplate, error) {
	var t model.PipelineTemplate
	if err := s.db.Preload("Stages", func(db *gorm.DB) *gorm.DB {
		return db.Order("stage_order ASC, id ASC")
	}).First(&t, id).Error; err != nil {
		return nil, errors.New("流程模板不存在")
	}
	if t.Stages == nil {
		t.Stages = []model.PipelineStage{}
	}
	return &t, nil
}

func (s *ProjectPipelineService) SaveTemplate(id *uint64, in PipelineSaveInput) (*model.PipelineTemplate, error) {
	if strings.TrimSpace(in.Name) == "" {
		return nil, errors.New("模板名称不能为空")
	}
	var t model.PipelineTemplate
	if id != nil && *id > 0 {
		if err := s.db.First(&t, *id).Error; err != nil {
			return nil, errors.New("流程模板不存在")
		}
	} else {
		code := strings.TrimSpace(in.Code)
		if code == "" {
			code = generatePrefixedToken("pipe-", 4)
		}
		t.Code = code
	}
	t.Name = strings.TrimSpace(in.Name)
	t.Description = strings.TrimSpace(in.Description)
	t.DefaultTemplate = in.DefaultTemplate

	err := s.db.Transaction(func(tx *gorm.DB) error {
		if t.DefaultTemplate {
			tx.Model(&model.PipelineTemplate{}).Where("1 = 1").Update("is_default", false)
		}
		if t.ID == 0 {
			if err := tx.Create(&t).Error; err != nil {
				return err
			}
		} else {
			if err := tx.Save(&t).Error; err != nil {
				return err
			}
		}
		// Replace stages atomically (zero duplicate unique key conflicts!)
		if err := tx.Where("template_id = ?", t.ID).Delete(&model.PipelineStage{}).Error; err != nil {
			return err
		}
		for idx, st := range in.Stages {
			order := st.StageOrder
			if order <= 0 {
				order = idx + 1
			}
			timeout := st.TimeoutMinutes
			if timeout <= 0 {
				timeout = 60
			}
			stage := &model.PipelineStage{
				TemplateID:           t.ID,
				StageOrder:           order,
				StageKey:             nonEmpty(strings.TrimSpace(st.StageKey), fmt.Sprintf("stage_%d", order)),
				Name:                 nonEmpty(strings.TrimSpace(st.Name), st.StageKey),
				BotRoleID:            st.BotRoleID,
				OwnerUserID:          st.OwnerUserID,
				PromptTemplate:       st.PromptTemplate,
				RequireApproval:      st.RequireApproval,
				RejectTargetStageKey: strings.TrimSpace(st.RejectTargetStageKey),
				TimeoutMinutes:       timeout,
			}
			if err := tx.Create(stage).Error; err != nil {
				return err
			}
		}
		return nil
	})
	if err != nil {
		return nil, err
	}
	return s.GetTemplate(t.ID)
}

func (s *ProjectPipelineService) DeleteTemplate(id uint64) error {
	var cnt int64
	s.db.Model(&model.RequirementRun{}).Where("template_id = ?", id).Count(&cnt)
	if cnt > 0 {
		return errors.New("该模板已有历史需求引用，无法直接删除")
	}
	return s.db.Transaction(func(tx *gorm.DB) error {
		tx.Where("template_id = ?", id).Delete(&model.PipelineStage{})
		return tx.Delete(&model.PipelineTemplate{}, id).Error
	})
}

// --- Helpers ---

func (s *ProjectPipelineService) loadUserBriefMap() map[uint64]map[string]any {
	var users []model.SysUser
	s.db.Find(&users)
	out := make(map[uint64]map[string]any, len(users))
	for i := range users {
		u := &users[i]
		out[u.ID] = map[string]any{
			"id":          u.ID,
			"username":    u.Username,
			"displayName": derefOr(u.DisplayName, u.Username),
			"avatarUrl":   derefOr(u.AvatarURL, ""),
			"feishuBound": u.FeishuOpenID != nil && *u.FeishuOpenID != "",
		}
	}
	return out
}

func parseUintSliceJSON(raw string) []uint64 {
	if strings.TrimSpace(raw) == "" {
		return []uint64{}
	}
	var ids []uint64
	if err := json.Unmarshal([]byte(raw), &ids); err != nil {
		return []uint64{}
	}
	return ids
}

func buildProjectRunStats(runs []model.RequirementRun, stageNames map[string]string) map[string]any {
	var total, active, waiting, completed int
	stageCounts := map[string]int{}
	for _, r := range runs {
		total++
		switch r.Status {
		case "COMPLETED":
			completed++
		case "WAITING_APPROVAL":
			waiting++
			active++
		case "RUNNING", "PENDING_LAUNCH", "GROUP_READY":
			active++
		}
		if r.Status != "COMPLETED" && r.Status != "TERMINATED" {
			label := resolveStageDisplayName(&r, stageNames)
			stageCounts[label]++
		}
	}
	stages := make([]map[string]any, 0, len(stageCounts))
	for k, v := range stageCounts {
		stages = append(stages, map[string]any{"stageName": k, "count": v})
	}
	sort.Slice(stages, func(i, j int) bool {
		return stages[i]["count"].(int) > stages[j]["count"].(int)
	})
	return map[string]any{
		"totalRuns":        total,
		"activeRuns":       active,
		"waitingApproval":  waiting,
		"completedRuns":    completed,
		"stageBreakdown":   stages,
	}
}
