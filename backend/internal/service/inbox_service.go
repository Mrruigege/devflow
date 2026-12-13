package service

import (
	"errors"
	"fmt"
	"strings"
	"sync"
	"time"

	"github.com/Mrruigege/devflow/backend/internal/model"
	"gorm.io/gorm"
)

type InboxService struct {
	db       *gorm.DB
	projSvc  *ProjectPipelineService
	lastSync sync.Map // userID -> time.Time
}

func NewInboxService(db *gorm.DB, projSvc *ProjectPipelineService) *InboxService {
	return &InboxService{db: db, projSvc: projSvc}
}

func (s *InboxService) EmitForUser(userID uint64, category, severity, title, body, refType, refCode string, projectID *uint64, linkURL, dedupeKey string, resurface bool) {
	if userID == 0 {
		return
	}
	if dedupeKey != "" {
		var existing model.InboxNotification
		if s.db.Where("user_id = ? AND dedupe_key = ?", userID, dedupeKey).First(&existing).Error == nil {
			if !resurface {
				return
			}
			existing.Category = category
			existing.Severity = severity
			existing.Title = truncateStr(title, 195)
			existing.Body = body
			existing.LinkURL = linkURL
			existing.Status = "UNREAD"
			existing.SnoozedUntil = nil
			existing.UpdatedAt = time.Now()
			s.db.Save(&existing)
			return
		}
	}
	n := &model.InboxNotification{
		UserID:    userID,
		Category:  category,
		Severity:  severity,
		Title:     truncateStr(title, 195),
		Body:      body,
		RefType:   refType,
		RefCode:   refCode,
		ProjectID: projectID,
		LinkURL:   linkURL,
		Status:    "UNREAD",
		DedupeKey: dedupeKey,
	}
	_ = s.db.Create(n).Error
}

func (s *InboxService) NotifyAdminsAndCreator(creatorUsername, category, severity, title, body, refType, refCode string, projectID *uint64, linkURL, dedupeKey string) {
	var users []model.SysUser
	s.db.Where("enabled = ?", true).Find(&users)
	for _, u := range users {
		if strings.EqualFold(u.Role, "ADMIN") || u.Username == creatorUsername {
			s.EmitForUser(u.ID, category, severity, title, body, refType, refCode, projectID, linkURL, dedupeKey, true)
		}
	}
}

func (s *InboxService) SyncForUser(user *model.SysUser, isAdmin bool) {
	now := time.Now()
	// Always wake up expired snoozed items (single indexed UPDATE)
	s.db.Model(&model.InboxNotification{}).
		Where("user_id = ? AND status = ? AND snoozed_until <= ?", user.ID, "SNOOZED", now).
		Updates(map[string]any{"status": "UNREAD", "snoozed_until": nil, "updated_at": now})

	// Throttle heavy cross-table sync per user to avoid slowing down rapid tab switches
	if v, ok := s.lastSync.Load(user.ID); ok {
		if t, ok2 := v.(time.Time); ok2 && now.Sub(t) < 12*time.Second {
			return
		}
	}
	s.lastSync.Store(user.ID, now)

	// Load existing dedupe keys for this user in a single query (eliminates N+1 SELECTs)
	existingKeys := map[string]bool{}
	var keys []string
	s.db.Model(&model.InboxNotification{}).
		Where("user_id = ? AND dedupe_key <> ''", user.ID).
		Pluck("dedupe_key", &keys)
	for _, k := range keys {
		existingKeys[k] = true
	}

	projects, _ := s.projSvc.ListProjectsForUser(user.Username, isAdmin)
	projIDs := map[uint64]string{}
	for _, p := range projects {
		if p.Accessible {
			projIDs[p.ID] = p.Name
		}
	}

	var templates []model.PipelineTemplate
	s.db.Preload("Stages").Find(&templates)
	stageMap := buildStageNameMap(templates)

	var runs []model.RequirementRun
	s.db.Order("id DESC").Limit(60).Find(&runs)

	runIDs := make([]uint64, 0, len(runs))
	for _, r := range runs {
		runIDs = append(runIDs, r.ID)
	}
	latestExec := map[uint64]model.StageExecution{}
	if len(runIDs) > 0 {
		var execs []model.StageExecution
		s.db.Where("run_id IN ?", runIDs).Order("id ASC").Find(&execs)
		for _, ex := range execs {
			latestExec[ex.RunID] = ex
		}
	}

	toInsert := make([]model.InboxNotification, 0)
	queueEmit := func(category, severity, title, body, refType, refCode string, projectID *uint64, linkURL, dedupeKey string) {
		if dedupeKey != "" && existingKeys[dedupeKey] {
			return
		}
		if dedupeKey != "" {
			existingKeys[dedupeKey] = true
		}
		toInsert = append(toInsert, model.InboxNotification{
			UserID:    user.ID,
			Category:  category,
			Severity:  severity,
			Title:     truncateStr(title, 195),
			Body:      body,
			RefType:   refType,
			RefCode:   refCode,
			ProjectID: projectID,
			LinkURL:   linkURL,
			Status:    "UNREAD",
			DedupeKey: dedupeKey,
		})
	}

	for i := range runs {
		r := &runs[i]
		projName, ok := projIDs[r.ProjectID]
		if !isAdmin && !ok {
			continue
		}
		if projName == "" {
			projName = "研发项目"
		}
		link := fmt.Sprintf("/projects/%d/runs/%s", r.ProjectID, r.RunCode)
		stageName := resolveStageDisplayName(r, stageMap)
		pid := r.ProjectID

		if r.Status == "WAITING_APPROVAL" {
			key := fmt.Sprintf("req:%s:WAITING_APPROVAL:%s", r.RunCode, r.CurrentStageKey)
			queueEmit("APPROVAL", "WARNING",
				"待审批 · "+r.Title,
				fmt.Sprintf("[%s] 当前卡点「%s」已产出结果，等待您确认推进或打回。", projName, stageName),
				"REQUIREMENT", r.RunCode, &pid, link, key)
		} else if r.Status == "PENDING_LAUNCH" || r.Status == "GROUP_READY" {
			label := "待拉群建组"
			if r.Status == "GROUP_READY" {
				label = "已建群待启动首阶段"
			}
			key := fmt.Sprintf("req:%s:%s", r.RunCode, r.Status)
			queueEmit("APPROVAL", "INFO",
				label+" · "+r.Title,
				fmt.Sprintf("[%s] 需求 %s 处于「%s」，点击即可继续推进。", projName, r.RunCode, label),
				"REQUIREMENT", r.RunCode, &pid, link, key)
		} else if ex, has := latestExec[r.ID]; has && (strings.EqualFold(ex.Status, "FAILED") || strings.EqualFold(ex.Status, "REJECTED")) {
			isFail := strings.EqualFold(ex.Status, "FAILED")
			prefix := "阶段已驳回返工 · "
			sev := "WARNING"
			if isFail {
				prefix = "阶段执行失败 · "
				sev = "DANGER"
			}
			detail := nonEmpty(ex.ReviewerComment, nonEmpty(ex.Summary, "需要人工介入检查。"))
			key := fmt.Sprintf("req:%s:exec:%d:%s", r.RunCode, ex.ID, ex.Status)
			queueEmit("STAGE_FAILED", sev,
				prefix+r.Title,
				fmt.Sprintf("[%s] 阶段「%s」：%s", projName, stageName, truncateStr(detail, 160)),
				"REQUIREMENT", r.RunCode, &pid, link, key)
		}
	}
	if len(toInsert) > 0 {
		_ = s.db.Create(&toInsert).Error
	}
}

func (s *InboxService) ListInbox(username string, isAdmin bool, tab, category string) (map[string]any, error) {
	var user model.SysUser
	if err := s.db.Where("username = ?", username).First(&user).Error; err != nil {
		return nil, errors.New("用户不存在")
	}
	s.SyncForUser(&user, isAdmin)

	var all []model.InboxNotification
	s.db.Where("user_id = ?", user.ID).Order("updated_at DESC, id DESC").Find(&all)

	var unread, active, snoozed, archived int64
	normTab := strings.ToLower(strings.TrimSpace(tab))
	normCat := strings.ToUpper(strings.TrimSpace(category))
	filtered := make([]model.InboxNotification, 0)

	for _, n := range all {
		switch n.Status {
		case "UNREAD":
			unread++
			active++
		case "READ":
			active++
		case "SNOOZED":
			snoozed++
		case "ARCHIVED":
			archived++
		}
		matchTab := false
		switch normTab {
		case "unread":
			matchTab = n.Status == "UNREAD"
		case "snoozed":
			matchTab = n.Status == "SNOOZED"
		case "archived":
			matchTab = n.Status == "ARCHIVED"
		default:
			matchTab = n.Status == "UNREAD" || n.Status == "READ"
		}
		if !matchTab {
			continue
		}
		if normCat != "" && normCat != "ALL" && !strings.EqualFold(n.Category, normCat) {
			continue
		}
		filtered = append(filtered, n)
	}

	return map[string]any{
		"unreadCount":   unread,
		"activeCount":   active,
		"snoozedCount":  snoozed,
		"archivedCount": archived,
		"items":         filtered,
	}, nil
}

func (s *InboxService) GetUnreadCount(username string, isAdmin bool) (int64, error) {
	var user model.SysUser
	if err := s.db.Where("username = ?", username).First(&user).Error; err != nil {
		return 0, errors.New("用户不存在")
	}
	s.SyncForUser(&user, isAdmin)
	var cnt int64
	s.db.Model(&model.InboxNotification{}).Where("user_id = ? AND status = ?", user.ID, "UNREAD").Count(&cnt)
	return cnt, nil
}

func (s *InboxService) UpdateStatus(username string, id uint64, targetStatus string, snoozeMinutes int) (*model.InboxNotification, error) {
	var user model.SysUser
	if err := s.db.Where("username = ?", username).First(&user).Error; err != nil {
		return nil, errors.New("用户不存在")
	}
	var n model.InboxNotification
	if err := s.db.Where("id = ? AND user_id = ?", id, user.ID).First(&n).Error; err != nil {
		return nil, errors.New("通知不存在或无权操作")
	}
	n.Status = targetStatus
	if targetStatus == "SNOOZED" {
		if snoozeMinutes <= 0 {
			snoozeMinutes = 60
		}
		t := time.Now().Add(time.Duration(snoozeMinutes) * time.Minute)
		n.SnoozedUntil = &t
	} else {
		n.SnoozedUntil = nil
	}
	n.UpdatedAt = time.Now()
	if err := s.db.Save(&n).Error; err != nil {
		return nil, err
	}
	return &n, nil
}

func (s *InboxService) MarkAllRead(username string) error {
	var user model.SysUser
	if err := s.db.Where("username = ?", username).First(&user).Error; err != nil {
		return errors.New("用户不存在")
	}
	return s.db.Model(&model.InboxNotification{}).
		Where("user_id = ? AND status = ?", user.ID, "UNREAD").
		Updates(map[string]any{"status": "READ", "updated_at": time.Now()}).Error
}

func (s *InboxService) Delete(username string, id uint64) error {
	var user model.SysUser
	if err := s.db.Where("username = ?", username).First(&user).Error; err != nil {
		return errors.New("用户不存在")
	}
	return s.db.Where("id = ? AND user_id = ?", id, user.ID).Delete(&model.InboxNotification{}).Error
}

func truncateStr(s string, maxRunes int) string {
	r := []rune(s)
	if len(r) <= maxRunes {
		return s
	}
	return string(r[:maxRunes-1]) + "…"
}
