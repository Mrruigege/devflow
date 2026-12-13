package service

import (
	"encoding/json"
	"fmt"
	"math"
	"sort"
	"strings"
	"time"

	"github.com/Mrruigege/devflow/backend/internal/config"
	"github.com/Mrruigege/devflow/backend/internal/model"
	"gorm.io/gorm"
)

type AnalyticsService struct {
	db        *gorm.DB
	cfg       *config.Config
	projSvc   *ProjectPipelineService
	ccSvc     *CcConnectService
	feishuSvc *FeishuService
}

func NewAnalyticsService(db *gorm.DB, cfg *config.Config, projSvc *ProjectPipelineService, ccSvc *CcConnectService, feishuSvc *FeishuService) *AnalyticsService {
	return &AnalyticsService{db: db, cfg: cfg, projSvc: projSvc, ccSvc: ccSvc, feishuSvc: feishuSvc}
}

func (s *AnalyticsService) Overview(username string, isAdmin bool) map[string]any {
	projects, _ := s.projSvc.ListProjectsForUser(username, isAdmin)
	accessible := make([]model.DevProject, 0, len(projects))
	projIDs := map[uint64]string{}
	repoCount := 0
	for _, p := range projects {
		if p.Accessible {
			accessible = append(accessible, p)
			projIDs[p.ID] = p.Name
			if len(p.Repositories) == 0 {
				repoCount++
			} else {
				repoCount += len(p.Repositories)
			}
		}
	}

	var allRuns []model.RequirementRun
	s.db.Order("id DESC").Find(&allRuns)
	runs := make([]model.RequirementRun, 0, len(allRuns))
	for _, r := range allRuns {
		if isAdmin || projIDs[r.ProjectID] != "" {
			runs = append(runs, r)
		}
	}

	var templates []model.PipelineTemplate
	s.db.Preload("Stages").Find(&templates)
	stageMap := buildStageNameMap(templates)

	var running, waiting, pendingLaunch, completed int64
	pendingItems := make([]map[string]any, 0)
	stageCounts := map[string]int64{}
	recentRuns := make([]map[string]any, 0, 8)

	for idx, r := range runs {
		switch r.Status {
		case "RUNNING":
			running++
		case "WAITING_APPROVAL":
			waiting++
		case "PENDING_LAUNCH", "GROUP_READY":
			pendingLaunch++
		case "COMPLETED":
			completed++
		}
		sn := resolveStageDisplayName(&r, stageMap)
		stageCounts[sn]++

		row := map[string]any{
			"id":              r.ID,
			"projectId":       r.ProjectID,
			"projectName":     nonEmpty(projIDs[r.ProjectID], "研发项目"),
			"runCode":         r.RunCode,
			"title":           r.Title,
			"status":          r.Status,
			"currentStageKey": r.CurrentStageKey,
			"stageName":       sn,
		}
		if idx < 8 {
			recentRuns = append(recentRuns, row)
		}
		if (r.Status == "WAITING_APPROVAL" || r.Status == "PENDING_LAUNCH" || r.Status == "GROUP_READY") && len(pendingItems) < 8 {
			pendingItems = append(pendingItems, row)
		}
	}

	stageDist := make([]map[string]any, 0, len(stageCounts))
	for k, v := range stageCounts {
		stageDist = append(stageDist, map[string]any{"stageName": k, "count": v})
	}
	sort.Slice(stageDist, func(i, j int) bool {
		return stageDist[i]["count"].(int64) > stageDist[j]["count"].(int64)
	})

	var mcpCount, skillCount, pipeCount int64
	s.db.Model(&model.McpServer{}).Count(&mcpCount)
	s.db.Model(&model.SkillDefinition{}).Count(&skillCount)
	s.db.Model(&model.PipelineTemplate{}).Count(&pipeCount)

	return map[string]any{
		"metrics": map[string]any{
			"projectCount":        len(accessible),
			"repoCount":           repoCount,
			"totalRuns":           len(runs),
			"runningRuns":         running,
			"waitingApprovalRuns": waiting,
			"pendingLaunchRuns":   pendingLaunch,
			"completedRuns":       completed,
			"mcpCount":            mcpCount,
			"skillCount":          skillCount,
			"pipelineCount":       pipeCount,
		},
		"pendingItems":      pendingItems,
		"stageDistribution": stageDist,
		"recentRuns":        recentRuns,
	}
}

func (s *AnalyticsService) RuntimeMonitor() map[string]any {
	var logs []model.McpToolCallLog
	s.db.Find(&logs)
	var mcpSuccess, totalLat int64
	for _, l := range logs {
		if l.Success {
			mcpSuccess++
		}
		totalLat += l.ElapsedMs
	}
	rate := 100.0
	avgLat := int64(0)
	if len(logs) > 0 {
		rate = math.Round(float64(mcpSuccess)*1000/float64(len(logs))) / 10
		avgLat = totalLat / int64(len(logs))
	}

	var bots []model.BotRole
	s.db.Order("id ASC").Find(&bots)
	var workerCount int
	var orch *model.BotRole
	for i := range bots {
		if strings.EqualFold(bots[i].BotType, "ORCHESTRATOR") {
			orch = &bots[i]
		} else {
			workerCount++
		}
	}
	orchInfo := map[string]any{
		"configured": orch != nil,
		"connected":  s.feishuSvc.IsWsConnected(),
	}
	if orch != nil {
		orchInfo["name"] = orch.Name
		orchInfo["roleKey"] = orch.RoleKey
	}

	var mcpCount, skillCount int64
	s.db.Model(&model.McpServer{}).Count(&mcpCount)
	s.db.Model(&model.SkillDefinition{}).Count(&skillCount)

	return map[string]any{
		"botCount":       len(bots),
		"workerBotCount": workerCount,
		"orchestrator":   orchInfo,
		"mcpCount":       mcpCount,
		"skillCount":     skillCount,
		"ccConnect":      s.ccSvc.FetchLiveStatus(),
		"mcpGateway": map[string]any{
			"totalCalls":   len(logs),
			"successRate":  rate,
			"avgLatencyMs": avgLat,
		},
		"platformMcp": map[string]any{
			"endpoint":    s.cfg.Server.BaseURL + "/mcp",
			"bearerToken": s.cfg.MCP.BearerToken,
			"tools": []string{
				"list_projects_and_pipelines",
				"create_requirement",
				"launch_requirement_group",
				"start_first_stage",
				"get_requirement_context",
				"log_stage_progress",
				"report_stage_result",
				"get_project_memory",
				"save_project_memory",
				"get_global_memory",
				"save_global_memory",
			},
		},
	}
}

func (s *AnalyticsService) DeliveryAnalytics(username string, isAdmin bool, projectID *uint64) (map[string]any, error) {
	projects, _ := s.projSvc.ListProjectsForUser(username, isAdmin)
	accessible := make([]model.DevProject, 0)
	projOptions := make([]map[string]any, 0)
	scoped := make([]model.DevProject, 0)
	scopedIDs := map[uint64]bool{}
	for _, p := range projects {
		if !p.Accessible {
			continue
		}
		accessible = append(accessible, p)
		projOptions = append(projOptions, map[string]any{"id": p.ID, "name": p.Name})
		if projectID == nil || *projectID == 0 || *projectID == p.ID {
			scoped = append(scoped, p)
			scopedIDs[p.ID] = true
		}
	}

	var allRuns []model.RequirementRun
	s.db.Order("id DESC").Find(&allRuns)
	runs := make([]model.RequirementRun, 0)
	runIDs := map[uint64]bool{}
	var completedRuns, terminatedRuns int64
	var durMinsSum float64
	var durSamples int
	for _, r := range allRuns {
		if !scopedIDs[r.ProjectID] {
			continue
		}
		runs = append(runs, r)
		runIDs[r.ID] = true
		if r.Status == "COMPLETED" {
			completedRuns++
			mins := math.Max(1, r.UpdatedAt.Sub(r.CreatedAt).Minutes())
			durMinsSum += mins
			durSamples++
		} else if r.Status == "TERMINATED" {
			terminatedRuns++
		}
	}

	var allExecs []model.StageExecution
	s.db.Find(&allExecs)
	execs := make([]model.StageExecution, 0)
	var reworkExecs int64
	reworkByRun := map[uint64]int64{}
	byStage := map[string][]model.StageExecution{}
	for _, ex := range allExecs {
		if !runIDs[ex.RunID] {
			continue
		}
		execs = append(execs, ex)
		byStage[ex.StageKey] = append(byStage[ex.StageKey], ex)
		if strings.EqualFold(ex.Status, "REJECTED") || ex.AttemptNo > 1 {
			reworkExecs++
			reworkByRun[ex.RunID]++
		}
	}

	var templates []model.PipelineTemplate
	s.db.Preload("Stages").Find(&templates)
	stageMap := buildStageNameMap(templates)

	stageStats := make([]map[string]any, 0, len(byStage))
	for sk, list := range byStage {
		var approved, rejected, rework int64
		var mSum float64
		var mCnt int
		for _, e := range list {
			if strings.EqualFold(e.Status, "APPROVED") {
				approved++
			}
			if strings.EqualFold(e.Status, "REJECTED") {
				rejected++
			}
			if strings.EqualFold(e.Status, "REJECTED") || e.AttemptNo > 1 {
				rework++
			}
			if e.StartedAt != nil && e.FinishedAt != nil {
				mSum += math.Max(1, e.FinishedAt.Sub(*e.StartedAt).Minutes())
				mCnt++
			}
		}
		avgM := 0.0
		if mCnt > 0 {
			avgM = math.Round((mSum/float64(mCnt))*10) / 10
		}
		rr := 0.0
		if len(list) > 0 {
			rr = math.Round(float64(rework)*1000/float64(len(list))) / 10
		}
		stageStats = append(stageStats, map[string]any{
			"stageKey":           sk,
			"stageName":          nonEmpty(stageMap[sk], sk),
			"totalCount":         len(list),
			"approvedCount":      approved,
			"rejectedCount":      rejected,
			"reworkCount":        rework,
			"reworkRate":         rr,
			"avgDurationMinutes": avgM,
		})
	}
	sort.Slice(stageStats, func(i, j int) bool {
		return stageStats[i]["reworkRate"].(float64) > stageStats[j]["reworkRate"].(float64)
	})

	projectStats := make([]map[string]any, 0, len(scoped))
	for _, p := range scoped {
		var pTotal, pDone, pActive, pRework int64
		for _, r := range runs {
			if r.ProjectID != p.ID {
				continue
			}
			pTotal++
			if r.Status == "COMPLETED" {
				pDone++
			} else if r.Status == "RUNNING" || r.Status == "WAITING_APPROVAL" {
				pActive++
			}
			pRework += reworkByRun[r.ID]
		}
		projectStats = append(projectStats, map[string]any{
			"projectId":     p.ID,
			"projectCode":   p.Code,
			"projectName":   p.Name,
			"totalRuns":     pTotal,
			"completedRuns": pDone,
			"activeRuns":    pActive,
			"reworkCount":   pRework,
		})
	}

	loc, _ := time.LoadLocation("Asia/Shanghai")
	today := time.Now().In(loc)
	dailyTrend := make([]map[string]any, 0, 14)
	var r14Created, r14Completed int64
	for i := 13; i >= 0; i-- {
		day := today.AddDate(0, 0, -i).Format("2006-01-02")
		var c, d int64
		for _, r := range runs {
			if r.CreatedAt.In(loc).Format("2006-01-02") == day {
				c++
			}
			if r.Status == "COMPLETED" && r.UpdatedAt.In(loc).Format("2006-01-02") == day {
				d++
			}
		}
		r14Created += c
		r14Completed += d
		dailyTrend = append(dailyTrend, map[string]any{
			"date":      day[5:],
			"created":   c,
			"completed": d,
		})
	}

	compRate := 0.0
	if len(runs) > 0 {
		compRate = math.Round(float64(completedRuns)*1000/float64(len(runs))) / 10
	}
	avgRunDur := 0.0
	if durSamples > 0 {
		avgRunDur = math.Round((durMinsSum/float64(durSamples))*10) / 10
	}
	reworkRate := 0.0
	if len(execs) > 0 {
		reworkRate = math.Round(float64(reworkExecs)*1000/float64(len(execs))) / 10
	}

	return map[string]any{
		"summary": map[string]any{
			"totalRuns":            len(runs),
			"completedRuns":        completedRuns,
			"terminatedRuns":       terminatedRuns,
			"completionRate":       compRate,
			"avgRunDurationMinutes": avgRunDur,
			"totalStageExecutions": len(execs),
			"reworkExecutions":     reworkExecs,
			"reworkRate":           reworkRate,
			"recent14Created":      r14Created,
			"recent14Completed":    r14Completed,
		},
		"stageStats":     stageStats,
		"projectStats":   projectStats,
		"projectOptions": projOptions,
		"dailyTrend":     dailyTrend,
	}, nil
}

func (s *AnalyticsService) AIAnalytics(username string, isAdmin bool, days int, projectID *uint64) map[string]any {
	if days <= 0 {
		days = 14
	}
	if days > 90 {
		days = 90
	}
	cutoff := time.Now().AddDate(0, 0, -days)
	loc, _ := time.LoadLocation("Asia/Shanghai")

	projects, _ := s.projSvc.ListProjectsForUser(username, isAdmin)
	scopedIDs := map[uint64]bool{}
	for _, p := range projects {
		if p.Accessible && (projectID == nil || *projectID == 0 || *projectID == p.ID) {
			scopedIDs[p.ID] = true
		}
	}

	var bots []model.BotRole
	s.db.Order("id ASC").Find(&bots)
	botMap := map[uint64]model.BotRole{}
	for _, b := range bots {
		botMap[b.ID] = b
	}

	type botAcc struct {
		botRoleID    uint64
		botName      string
		roleKey      string
		agentType    string
		agentModel   string
		totalRuns    int64
		failedRuns   int64
		inputTokens  int64
		outputTokens int64
		costUSD      float64
		durMs        int64
		durSamples   int64
		toolCalls    int64
	}
	botAccs := map[uint64]*botAcc{}
	getBotAcc := func(id uint64) *botAcc {
		if a, ok := botAccs[id]; ok {
			return a
		}
		b := botMap[id]
		name := b.Name
		if name == "" {
			name = fmt.Sprintf("Bot #%d", id)
		}
		a := &botAcc{
			botRoleID:  id,
			botName:    name,
			roleKey:    b.RoleKey,
			agentType:  nonEmpty(b.AgentType, "claudecode"),
			agentModel: b.AgentModel,
		}
		botAccs[id] = a
		return a
	}

	type dayAcc struct {
		runs       int64
		failedRuns int64
		tokens     int64
		costUSD    float64
	}
	dayOrder := make([]string, 0, days)
	dayMap := map[string]*dayAcc{}
	today := time.Now().In(loc)
	for i := days - 1; i >= 0; i-- {
		k := today.AddDate(0, 0, -i).Format("2006-01-02")
		dayOrder = append(dayOrder, k)
		dayMap[k] = &dayAcc{}
	}
	addDay := func(t time.Time, fail bool, tokens int64, cost float64) {
		if d, ok := dayMap[t.In(loc).Format("2006-01-02")]; ok {
			d.runs++
			if fail {
				d.failedRuns++
			}
			d.tokens += tokens
			d.costUSD += cost
		}
	}

	var totalRuns, failedRuns, totalIn, totalOut, totalDurMs, durSamples, totalTools int64
	var totalCost float64
	sources := map[string]int64{"PIPELINE": 0, "CHAT": 0, "AUTOPILOT": 0, "MCP_TOOL": 0}
	errCats := map[string]int64{}
	recentErrors := make([]map[string]any, 0)

	// 1. Pipeline Stage Executions
	var runs []model.RequirementRun
	s.db.Find(&runs)
	runMap := map[uint64]model.RequirementRun{}
	for _, r := range runs {
		if scopedIDs[r.ProjectID] {
			runMap[r.ID] = r
		}
	}
	var execs []model.StageExecution
	s.db.Find(&execs)
	for _, ex := range execs {
		r, ok := runMap[ex.RunID]
		if !ok || ex.CreatedAt.Before(cutoff) {
			continue
		}
		fail := strings.EqualFold(ex.Status, "FAILED") || strings.EqualFold(ex.Status, "REJECTED")
		var dur int64
		if ex.StartedAt != nil && ex.FinishedAt != nil {
			dur = maxInt64(0, ex.FinishedAt.Sub(*ex.StartedAt).Milliseconds())
		}
		tools := countJSONArr(ex.ToolEventsJSON)
		totalRuns++
		sources["PIPELINE"]++
		if fail {
			failedRuns++
		}
		totalIn += ex.InputTokens
		totalOut += ex.OutputTokens
		totalCost += ex.CostUSD
		totalTools += tools
		if dur > 0 {
			totalDurMs += dur
			durSamples++
		}
		if ex.BotRoleID > 0 {
			a := getBotAcc(ex.BotRoleID)
			a.totalRuns++
			if fail {
				a.failedRuns++
			}
			a.inputTokens += ex.InputTokens
			a.outputTokens += ex.OutputTokens
			a.costUSD += ex.CostUSD
			a.toolCalls += tools
			if dur > 0 {
				a.durMs += dur
				a.durSamples++
			}
		}
		addDay(ex.CreatedAt, fail, ex.InputTokens+ex.OutputTokens, ex.CostUSD)
		if fail {
			cat := nonEmpty(ex.ErrorCategory, "流水线阶段异常")
			if strings.EqualFold(ex.Status, "REJECTED") && ex.ErrorCategory == "" {
				cat = "人工驳回返工"
			}
			errCats[cat]++
			recentErrors = append(recentErrors, map[string]any{
				"occurredAt": ex.CreatedAt.UTC().Format(time.RFC3339),
				"source":     "PIPELINE",
				"category":   cat,
				"actor":      getBotAcc(ex.BotRoleID).botName,
				"target":     r.RunCode + " · " + ex.StageKey,
				"message":    truncateStr(nonEmpty(ex.ReviewerComment, ex.Summary), 220),
				"linkUrl":    fmt.Sprintf("/projects/%d/runs/%s", r.ProjectID, r.RunCode),
			})
		}
	}

	// 2. Web AI Chat
	if projectID == nil || *projectID == 0 {
		var sessions []model.BotChatSession
		s.db.Find(&sessions)
		sessMap := map[uint64]model.BotChatSession{}
		for _, ss := range sessions {
			sessMap[ss.ID] = ss
		}
		var msgs []model.BotChatMessage
		s.db.Where("role = ? AND created_at >= ?", "ASSISTANT", cutoff).Find(&msgs)
		for _, m := range msgs {
			ss := sessMap[m.SessionID]
			fail := strings.EqualFold(m.Status, "ERROR")
			tools := countJSONArr(m.ToolEventsJSON)
			totalRuns++
			sources["CHAT"]++
			if fail {
				failedRuns++
			}
			totalIn += m.InputTokens
			totalOut += m.OutputTokens
			totalCost += m.CostUSD
			totalTools += tools
			if m.ElapsedMs > 0 {
				totalDurMs += m.ElapsedMs
				durSamples++
			}
			if ss.BotRoleID > 0 {
				a := getBotAcc(ss.BotRoleID)
				a.totalRuns++
				if fail {
					a.failedRuns++
				}
				a.inputTokens += m.InputTokens
				a.outputTokens += m.OutputTokens
				a.costUSD += m.CostUSD
				a.toolCalls += tools
				if m.ElapsedMs > 0 {
					a.durMs += m.ElapsedMs
					a.durSamples++
				}
			}
			addDay(m.CreatedAt, fail, m.InputTokens+m.OutputTokens, m.CostUSD)
			if fail {
				cat := classifyErr(m.ErrorMessage, "对话调用异常")
				errCats[cat]++
				recentErrors = append(recentErrors, map[string]any{
					"occurredAt": m.CreatedAt.UTC().Format(time.RFC3339),
					"source":     "CHAT",
					"category":   cat,
					"actor":      nonEmpty(botMap[ss.BotRoleID].Name, "Bot"),
					"target":     nonEmpty(ss.Title, "AI 对话"),
					"message":    truncateStr(m.ErrorMessage, 220),
					"linkUrl":    "/chat",
				})
			}
		}
	}

	// 3. Autopilot Runs
	var jobs []model.AutopilotJob
	s.db.Find(&jobs)
	jobMap := map[uint64]model.AutopilotJob{}
	for _, j := range jobs {
		if projectID == nil || *projectID == 0 || (j.ProjectID != nil && *j.ProjectID == *projectID) {
			jobMap[j.ID] = j
		}
	}
	var apRuns []model.AutopilotRun
	s.db.Where("created_at >= ?", cutoff).Find(&apRuns)
	for _, ar := range apRuns {
		job, ok := jobMap[ar.JobID]
		if !ok {
			continue
		}
		fail := strings.EqualFold(ar.Status, "FAILED")
		tools := countJSONArr(ar.ToolEventsJSON)
		totalRuns++
		sources["AUTOPILOT"]++
		if fail {
			failedRuns++
		}
		totalIn += ar.InputTokens
		totalOut += ar.OutputTokens
		totalCost += ar.CostUSD
		totalTools += tools
		if ar.DurationMs > 0 {
			totalDurMs += ar.DurationMs
			durSamples++
		}
		if job.BotRoleID > 0 {
			a := getBotAcc(job.BotRoleID)
			a.totalRuns++
			if fail {
				a.failedRuns++
			}
			a.inputTokens += ar.InputTokens
			a.outputTokens += ar.OutputTokens
			a.costUSD += ar.CostUSD
			a.toolCalls += tools
			if ar.DurationMs > 0 {
				a.durMs += ar.DurationMs
				a.durSamples++
			}
		}
		addDay(ar.CreatedAt, fail, ar.InputTokens+ar.OutputTokens, ar.CostUSD)
		if fail {
			cat := classifyErr(ar.ErrorMessage, "自动化任务失败")
			errCats[cat]++
			recentErrors = append(recentErrors, map[string]any{
				"occurredAt": ar.CreatedAt.UTC().Format(time.RFC3339),
				"source":     "AUTOPILOT",
				"category":   cat,
				"actor":      nonEmpty(botMap[job.BotRoleID].Name, "Bot"),
				"target":     job.Name,
				"message":    truncateStr(ar.ErrorMessage, 220),
				"linkUrl":    "/autopilots",
			})
		}
	}

	// 4. MCP Tool Calls
	if projectID == nil || *projectID == 0 {
		var mcpLogs []model.McpToolCallLog
		s.db.Where("created_at >= ?", cutoff).Find(&mcpLogs)
		for _, ml := range mcpLogs {
			sources["MCP_TOOL"]++
			totalTools++
			if !ml.Success {
				errCats["MCP 工具调用失败"]++
				recentErrors = append(recentErrors, map[string]any{
					"occurredAt": ml.CreatedAt.UTC().Format(time.RFC3339),
					"source":     "MCP_TOOL",
					"category":   "MCP 工具调用失败",
					"actor":      ml.McpServerCode,
					"target":     ml.ToolName,
					"message":    truncateStr(ml.ErrorMessage, 220),
					"linkUrl":    fmt.Sprintf("/mcps/%d", ml.McpServerID),
				})
			}
		}
	}

	successRate := 100.0
	if totalRuns > 0 {
		successRate = math.Round(float64(totalRuns-failedRuns)*1000/float64(totalRuns)) / 10
	}
	avgLat := int64(0)
	if durSamples > 0 {
		avgLat = totalDurMs / durSamples
	}

	leaderboard := make([]map[string]any, 0, len(botAccs))
	for _, a := range botAccs {
		sr := 100.0
		if a.totalRuns > 0 {
			sr = math.Round(float64(a.totalRuns-a.failedRuns)*1000/float64(a.totalRuns)) / 10
		}
		ad := int64(0)
		if a.durSamples > 0 {
			ad = a.durMs / a.durSamples
		}
		leaderboard = append(leaderboard, map[string]any{
			"botRoleId":     a.botRoleID,
			"botName":       a.botName,
			"roleKey":       a.roleKey,
			"agentType":     a.agentType,
			"agentModel":    a.agentModel,
			"totalRuns":     a.totalRuns,
			"failedRuns":    a.failedRuns,
			"successRate":   sr,
			"inputTokens":   a.inputTokens,
			"outputTokens":  a.outputTokens,
			"totalTokens":   a.inputTokens + a.outputTokens,
			"costUsd":       math.Round(a.costUSD*10000) / 10000,
			"avgDurationMs": ad,
			"toolCalls":     a.toolCalls,
		})
	}
	sort.Slice(leaderboard, func(i, j int) bool {
		return leaderboard[i]["totalRuns"].(int64) > leaderboard[j]["totalRuns"].(int64)
	})

	trend := make([]map[string]any, 0, len(dayOrder))
	for _, k := range dayOrder {
		d := dayMap[k]
		trend = append(trend, map[string]any{
			"date":       k[5:],
			"runs":       d.runs,
			"failedRuns": d.failedRuns,
			"tokens":     d.tokens,
			"costUsd":    math.Round(d.costUSD*10000) / 10000,
		})
	}

	errCatList := make([]map[string]any, 0, len(errCats))
	for k, v := range errCats {
		errCatList = append(errCatList, map[string]any{"category": k, "count": v})
	}
	sort.Slice(errCatList, func(i, j int) bool {
		return errCatList[i]["count"].(int64) > errCatList[j]["count"].(int64)
	})

	sort.Slice(recentErrors, func(i, j int) bool {
		return fmt.Sprint(recentErrors[i]["occurredAt"]) > fmt.Sprint(recentErrors[j]["occurredAt"])
	})
	if len(recentErrors) > 25 {
		recentErrors = recentErrors[:25]
	}

	return map[string]any{
		"summary": map[string]any{
			"days":              days,
			"totalRuns":         totalRuns,
			"failedRuns":        failedRuns,
			"successRate":       successRate,
			"totalInputTokens":  totalIn,
			"totalOutputTokens": totalOut,
			"totalTokens":       totalIn + totalOut,
			"estimatedCostUsd":  math.Round(totalCost*10000) / 10000,
			"avgLatencyMs":      avgLat,
			"totalToolCalls":    totalTools,
		},
		"sourceBreakdown": sources,
		"botLeaderboard":  leaderboard,
		"dailyTrend":      trend,
		"errorCategories": errCatList,
		"recentErrors":    recentErrors,
	}
}

func countJSONArr(raw string) int64 {
	if strings.TrimSpace(raw) == "" {
		return 0
	}
	var arr []any
	if json.Unmarshal([]byte(raw), &arr) == nil {
		return int64(len(arr))
	}
	return 0
}

func classifyErr(msg, fallback string) string {
	l := strings.ToLower(msg)
	if strings.Contains(l, "timeout") || strings.Contains(l, "超时") {
		return "执行超时"
	}
	if strings.Contains(l, "401") || strings.Contains(l, "403") || strings.Contains(l, "token") || strings.Contains(l, "auth") {
		return "鉴权或权限失败"
	}
	if strings.Contains(l, "429") || strings.Contains(l, "rate") || strings.Contains(l, "quota") {
		return "模型限流或配额不足"
	}
	return fallback
}

func maxInt64(a, b int64) int64 {
	if a > b {
		return a
	}
	return b
}
