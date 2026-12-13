package service

import (
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"time"

	"github.com/Mrruigege/devflow/backend/internal/model"
	"github.com/Mrruigege/devflow/backend/internal/pkg/crypto"
	"gorm.io/gorm"
)

type ParsedGitRemote struct {
	Provider  string
	ServerURL string
	Owner     string
	RepoName  string
	FullPath  string
}

type GitWorktreeService struct {
	db         *gorm.DB
	crypto     *crypto.Service
	jenkinsSvc *JenkinsService
	http       *http.Client
}

func NewGitWorktreeService(db *gorm.DB, cryptoSvc *crypto.Service, jenkinsSvc *JenkinsService) *GitWorktreeService {
	return &GitWorktreeService{
		db:         db,
		crypto:     cryptoSvc,
		jenkinsSvc: jenkinsSvc,
		http:       &http.Client{Timeout: 12 * time.Second},
	}
}

func ParseGitRemoteURL(raw string) *ParsedGitRemote {
	s := strings.TrimSpace(raw)
	if s == "" {
		return nil
	}
	s = strings.TrimSuffix(s, ".git")
	var host, path string
	scheme := "https"
	if strings.HasPrefix(s, "git@") && strings.Contains(s, ":") {
		idx := strings.Index(s, ":")
		host = s[4:idx]
		path = s[idx+1:]
	} else if strings.HasPrefix(s, "http://") || strings.HasPrefix(s, "https://") {
		u, err := url.Parse(s)
		if err != nil || u.Host == "" {
			return nil
		}
		scheme = u.Scheme
		host = u.Host
		path = strings.TrimPrefix(u.Path, "/")
	} else {
		return nil
	}
	parts := strings.Split(path, "/")
	if len(parts) < 2 {
		return nil
	}
	repoName := parts[len(parts)-1]
	owner := strings.Join(parts[:len(parts)-1], "/")
	lower := strings.ToLower(host)
	provider := "GITLAB"
	if strings.Contains(lower, "github") {
		provider = "GITHUB"
	} else if strings.Contains(lower, "gitee") {
		provider = "GITEE"
	}
	return &ParsedGitRemote{
		Provider:  provider,
		ServerURL: scheme + "://" + host,
		Owner:     owner,
		RepoName:  repoName,
		FullPath:  path,
	}
}

func (s *GitWorktreeService) EnsureWorktree(repoPath, remoteURL, baseBranch, worktreePath, branchName string) error {
	if baseBranch == "" {
		baseBranch = "main"
	}
	if _, err := os.Stat(filepath.Join(worktreePath, ".git")); err == nil {
		return nil
	}
	_ = os.MkdirAll(filepath.Dir(worktreePath), 0o755)
	if _, err := os.Stat(filepath.Join(repoPath, ".git")); err != nil {
		_ = os.MkdirAll(repoPath, 0o755)
		if remoteURL != "" {
			if out, cerr := exec.Command("git", "clone", remoteURL, repoPath).CombinedOutput(); cerr != nil {
				return fmt.Errorf("git clone 失败: %s", string(out))
			}
		} else {
			if out, ierr := exec.Command("git", "-C", repoPath, "init", "-b", baseBranch).CombinedOutput(); ierr != nil {
				return fmt.Errorf("git init 失败: %s", string(out))
			}
			_ = os.WriteFile(filepath.Join(repoPath, "README.md"), []byte("# DevFlow Repo\n"), 0o644)
			_ = exec.Command("git", "-C", repoPath, "add", ".").Run()
			_ = exec.Command("git", "-C", repoPath, "commit", "-m", "chore: init repository").Run()
		}
	}
	// Create worktree
	cmd := exec.Command("git", "-C", repoPath, "worktree", "add", "-b", branchName, worktreePath, baseBranch)
	if out, err := cmd.CombinedOutput(); err != nil {
		// Fallback if branch already exists
		cmd2 := exec.Command("git", "-C", repoPath, "worktree", "add", worktreePath, branchName)
		if out2, err2 := cmd2.CombinedOutput(); err2 != nil {
			return fmt.Errorf("创建 worktree 失败: %s / %s", string(out), string(out2))
		}
	}
	return nil
}

func (s *GitWorktreeService) PushBranch(worktreePath, remoteURL, branch, gitUser, token string) error {
	target := injectGitAuth(remoteURL, gitUser, token)
	out, err := exec.Command("git", "-C", worktreePath, "push", "-u", target, branch).CombinedOutput()
	if err != nil {
		return fmt.Errorf("git push 失败: %s", string(out))
	}
	return nil
}

func (s *GitWorktreeService) CreateAndPushTag(worktreePath, remoteURL, tagName, msg, gitUser, token string) error {
	_ = exec.Command("git", "-C", worktreePath, "tag", "-a", tagName, "-m", msg).Run()
	if remoteURL != "" {
		target := injectGitAuth(remoteURL, gitUser, token)
		out, err := exec.Command("git", "-C", worktreePath, "push", target, tagName).CombinedOutput()
		if err != nil {
			return fmt.Errorf("git push tag 失败: %s", string(out))
		}
	}
	return nil
}

func (s *GitWorktreeService) DeliverRun(run *model.RequirementRun, project *model.DevProject, operatorUsername string, gitAccountID *uint64, createPr, createTag bool, customTagName string) (map[string]any, error) {
	worktrees := parseMapSliceJSON(run.WorktreesJSON)
	if len(worktrees) == 0 && run.WorktreePath != "" {
		worktrees = []map[string]any{{
			"repoName":     project.Name,
			"repoRole":     "GENERAL",
			"gitRemoteUrl": project.GitRemoteURL,
			"baseBranch":   nonEmpty(project.BaseBranch, "main"),
			"branch":       run.GitBranch,
			"worktreePath": run.WorktreePath,
		}}
	}
	if len(worktrees) == 0 {
		return nil, errors.New("该需求尚未创建 Git Worktree，请先拉群或准备隔离工作区")
	}

	candidates := s.resolveCandidateAccounts(operatorUsername, run.CreatedBy, gitAccountID)
	tagName := ""
	if createTag {
		tagName = renderTagName(customTagName, project.TagPattern, run.RunCode, project.Code)
	}
	prBody := fmt.Sprintf("## 需求交付\n- 编号：`%s`\n- 标题：%s\n- 项目：%s\n", run.RunCode, run.Title, project.Name)

	results := make([]map[string]any, 0, len(worktrees))
	successCount := 0
	for _, wt := range worktrees {
		repoName := fmt.Sprint(wt["repoName"])
		remoteURL := strings.TrimSpace(fmt.Sprint(wt["gitRemoteUrl"]))
		if remoteURL == "<nil>" {
			remoteURL = ""
		}
		baseBranch := nonEmpty(fmt.Sprint(wt["baseBranch"]), nonEmpty(project.BaseBranch, "main"))
		branch := nonEmpty(fmt.Sprint(wt["branch"]), run.GitBranch)
		wtPath := strings.TrimSpace(fmt.Sprint(wt["worktreePath"]))

		item := map[string]any{
			"repoName":   repoName,
			"repoRole":   wt["repoRole"],
			"branch":     branch,
			"baseBranch": baseBranch,
			"remoteUrl":  remoteURL,
		}
		parsed := ParseGitRemoteURL(remoteURL)
		acc := matchGitAccount(candidates, parsed)
		var token, gitUser string
		if acc != nil {
			token, _ = s.crypto.Decrypt(acc.AccessTokenEnc)
			gitUser = derefOr(acc.GitUsername, "")
		}

		var stepErr error
		if remoteURL != "" {
			if err := s.PushBranch(wtPath, remoteURL, branch, gitUser, token); err != nil {
				stepErr = err
			} else {
				item["pushed"] = true
			}
		} else {
			item["pushed"] = false
		}
		if stepErr == nil && createPr && remoteURL != "" && parsed != nil {
			if token == "" {
				item["prError"] = "未找到匹配的个人 Git Token，请在个人中心绑定 " + parsed.Provider
			} else if prURL, err := s.createOrFindPR(parsed, token, branch, baseBranch, "["+run.RunCode+"] "+run.Title, prBody); err != nil {
				item["prError"] = err.Error()
			} else {
				item["prUrl"] = prURL
			}
		}
		if stepErr == nil && createTag && tagName != "" {
			if err := s.CreateAndPushTag(wtPath, remoteURL, tagName, "["+run.RunCode+"] "+run.Title, gitUser, token); err != nil {
				stepErr = err
			} else {
				item["tagName"] = tagName
			}
		}
		if stepErr != nil {
			item["status"] = "FAILED"
			item["error"] = stepErr.Error()
		} else {
			item["status"] = "SUCCESS"
			successCount++
		}
		results = append(results, item)
	}

	report := map[string]any{
		"deliveredAt":  time.Now().UTC().Format(time.RFC3339),
		"deliveredBy":  nonEmpty(operatorUsername, run.CreatedBy),
		"createPr":     createPr,
		"createTag":    createTag,
		"tagName":      tagName,
		"totalRepos":   len(results),
		"successRepos": successCount,
		"repositories": results,
	}
	if b, err := json.Marshal(report); err == nil {
		s.db.Model(run).Update("delivery_result_json", string(b))
	}
	return report, nil
}

// FetchScmAndCIStatus returns live GitHub/Gitee/GitLab PR status & Jenkins build status for a RequirementRun.
func (s *GitWorktreeService) FetchScmAndCIStatus(run *model.RequirementRun, project *model.DevProject, operatorUsername string) map[string]any {
	repos := project.Repositories
	if len(repos) == 0 {
		repos = []model.ProjectRepository{{
			Name:         project.Name,
			RepoRole:     "GENERAL",
			GitRemoteURL: project.GitRemoteURL,
			BaseBranch:   nonEmpty(project.BaseBranch, "main"),
		}}
	}
	worktrees := parseMapSliceJSON(run.WorktreesJSON)
	candidates := s.resolveCandidateAccounts(operatorUsername, run.CreatedBy, nil)

	cards := make([]map[string]any, 0, len(repos))
	for _, repo := range repos {
		branch := run.GitBranch
		for _, wt := range worktrees {
			if fmt.Sprint(wt["repoName"]) == repo.Name && fmt.Sprint(wt["branch"]) != "" && fmt.Sprint(wt["branch"]) != "<nil>" {
				branch = fmt.Sprint(wt["branch"])
				break
			}
		}
		baseBranch := nonEmpty(repo.BaseBranch, "main")
		remoteURL := strings.TrimSpace(repo.GitRemoteURL)
		parsed := ParseGitRemoteURL(remoteURL)

		card := map[string]any{
			"repoId":         repo.ID,
			"repoName":       repo.Name,
			"repoRole":       repo.RepoRole,
			"remoteUrl":      remoteURL,
			"branch":         branch,
			"baseBranch":     baseBranch,
			"jenkinsJobName": repo.JenkinsJobName,
		}
		if parsed != nil {
			card["provider"] = parsed.Provider
			acc := matchGitAccount(candidates, parsed)
			var token string
			if acc != nil {
				token, _ = s.crypto.Decrypt(acc.AccessTokenEnc)
			}
			if branch != "" {
				pr, err := s.fetchLivePR(parsed, token, branch, run.RunCode)
				if err != nil {
					card["prError"] = err.Error()
				} else if pr != nil {
					card["pr"] = pr
				} else if token == "" {
					card["prHint"] = "暂未发现关联 PR（私有仓库请在个人中心绑定 " + parsed.Provider + " Token）"
				} else {
					card["prHint"] = "分支 " + branch + " 尚未创建 PR / MR"
				}
			} else {
				card["prHint"] = "拉群并生成分支后将自动检测关联 PR"
			}
		} else if remoteURL == "" {
			card["prHint"] = "未配置 Git 远程仓库地址"
		}

		if strings.TrimSpace(repo.JenkinsJobName) != "" {
			info, err := s.jenkinsSvc.GetJobInfo(repo.JenkinsJobName)
			if err != nil {
				card["ci"] = map[string]any{"jobName": repo.JenkinsJobName, "error": err.Error()}
			} else {
				ci := map[string]any{
					"jobName": repo.JenkinsJobName,
					"jobUrl":  info["url"],
					"inQueue": info["inQueue"],
				}
				if lb, ok := info["lastBuild"].(map[string]any); ok && lb["number"] != nil {
					ci["buildNumber"] = lb["number"]
					ci["building"] = lb["building"]
					if b, _ := lb["building"].(bool); b {
						ci["result"] = "BUILDING"
					} else {
						ci["result"] = lb["result"]
					}
					ci["buildUrl"] = lb["url"]
					ci["durationMs"] = lb["duration"]
					ci["timestamp"] = lb["timestamp"]
				} else {
					ci["result"] = "NEVER_BUILT"
				}
				card["ci"] = ci
			}
		}
		cards = append(cards, card)
	}
	return map[string]any{
		"runCode":      run.RunCode,
		"checkedAt":    time.Now().UTC().Format(time.RFC3339),
		"repositories": cards,
	}
}

func (s *GitWorktreeService) fetchLivePR(remote *ParsedGitRemote, token, branch, runCode string) (map[string]any, error) {
	switch remote.Provider {
	case "GITHUB":
		apiBase := "https://api.github.com"
		if !strings.EqualFold(remote.ServerURL, "https://github.com") {
			apiBase = remote.ServerURL + "/api/v3"
		}
		listURL := apiBase + "/repos/" + remote.FullPath + "/pulls?state=all&per_page=10&head=" + url.QueryEscape(remote.Owner+":"+branch)
		req, _ := http.NewRequest(http.MethodGet, listURL, nil)
		req.Header.Set("Accept", "application/vnd.github+json")
		if token != "" {
			req.Header.Set("Authorization", "Bearer "+token)
		}
		resp, err := s.http.Do(req)
		if err != nil {
			return nil, err
		}
		defer resp.Body.Close()
		if (resp.StatusCode == 401 || resp.StatusCode == 403 || resp.StatusCode == 404) && token == "" {
			return nil, errors.New("访问 GitHub 需要绑定个人访问令牌（PAT）")
		}
		if resp.StatusCode < 200 || resp.StatusCode >= 300 {
			return nil, nil
		}
		var arr []map[string]any
		if json.NewDecoder(resp.Body).Decode(&arr) != nil || len(arr) == 0 {
			return nil, nil
		}
		hit := arr[0]
		num := int(toFloat(hit["number"]))
		if num > 0 {
			dReq, _ := http.NewRequest(http.MethodGet, fmt.Sprintf("%s/repos/%s/pulls/%d", apiBase, remote.FullPath, num), nil)
			dReq.Header.Set("Accept", "application/vnd.github+json")
			if token != "" {
				dReq.Header.Set("Authorization", "Bearer "+token)
			}
			if dResp, derr := s.http.Do(dReq); derr == nil {
				defer dResp.Body.Close()
				if dResp.StatusCode >= 200 && dResp.StatusCode < 300 {
					var detail map[string]any
					if json.NewDecoder(dResp.Body).Decode(&detail) == nil {
						hit = detail
					}
				}
			}
		}
		merged, _ := hit["merged"].(bool)
		state := "OPEN"
		if merged || hit["merged_at"] != nil {
			state = "MERGED"
		} else if !strings.EqualFold(fmt.Sprint(hit["state"]), "open") {
			state = "CLOSED"
		}
		hasConflicts := strings.EqualFold(fmt.Sprint(hit["mergeable_state"]), "dirty")
		if m, ok := hit["mergeable"].(bool); ok && !m {
			hasConflicts = true
		}
		return map[string]any{
			"number":       num,
			"title":        hit["title"],
			"url":          hit["html_url"],
			"state":        state,
			"draft":        hit["draft"],
			"hasConflicts": hasConflicts,
			"additions":    int(toFloat(hit["additions"])),
			"deletions":    int(toFloat(hit["deletions"])),
			"changedFiles": int(toFloat(hit["changed_files"])),
			"headBranch":   branch,
			"updatedAt":    hit["updated_at"],
		}, nil

	case "GITEE":
		listURL := remote.ServerURL + "/api/v5/repos/" + remote.FullPath + "/pulls?state=all&per_page=10&head=" + url.QueryEscape(branch)
		if token != "" {
			listURL += "&access_token=" + url.QueryEscape(token)
		}
		resp, err := s.http.Get(listURL)
		if err != nil {
			return nil, err
		}
		defer resp.Body.Close()
		if resp.StatusCode < 200 || resp.StatusCode >= 300 {
			return nil, nil
		}
		var arr []map[string]any
		if json.NewDecoder(resp.Body).Decode(&arr) != nil || len(arr) == 0 {
			return nil, nil
		}
		hit := arr[0]
		st := strings.ToUpper(fmt.Sprint(hit["state"]))
		if st != "MERGED" && st != "OPEN" {
			st = "CLOSED"
		}
		return map[string]any{
			"number":     int(toFloat(hit["number"])),
			"title":      hit["title"],
			"url":        hit["html_url"],
			"state":      st,
			"headBranch": branch,
			"updatedAt":  hit["updated_at"],
		}, nil

	default:
		if token == "" {
			return nil, nil
		}
		listURL := remote.ServerURL + "/api/v4/projects/" + url.QueryEscape(remote.FullPath) + "/merge_requests?state=all&source_branch=" + url.QueryEscape(branch)
		req, _ := http.NewRequest(http.MethodGet, listURL, nil)
		req.Header.Set("PRIVATE-TOKEN", token)
		resp, err := s.http.Do(req)
		if err != nil {
			return nil, err
		}
		defer resp.Body.Close()
		var arr []map[string]any
		if json.NewDecoder(resp.Body).Decode(&arr) != nil || len(arr) == 0 {
			return nil, nil
		}
		hit := arr[0]
		st := "CLOSED"
		switch strings.ToLower(fmt.Sprint(hit["state"])) {
		case "merged":
			st = "MERGED"
		case "opened":
			st = "OPEN"
		}
		return map[string]any{
			"number":       int(toFloat(hit["iid"])),
			"title":        hit["title"],
			"url":          hit["web_url"],
			"state":        st,
			"hasConflicts": hit["has_conflicts"],
			"headBranch":   branch,
			"updatedAt":    hit["updated_at"],
		}, nil
	}
}

func (s *GitWorktreeService) createOrFindPR(remote *ParsedGitRemote, token, head, base, title, body string) (string, error) {
	switch remote.Provider {
	case "GITHUB":
		apiBase := "https://api.github.com"
		if !strings.EqualFold(remote.ServerURL, "https://github.com") {
			apiBase = remote.ServerURL + "/api/v3"
		}
		payload, _ := json.Marshal(map[string]string{"title": title, "head": head, "base": base, "body": body})
		req, _ := http.NewRequest(http.MethodPost, apiBase+"/repos/"+remote.FullPath+"/pulls", strings.NewReader(string(payload)))
		req.Header.Set("Authorization", "Bearer "+token)
		req.Header.Set("Accept", "application/vnd.github+json")
		req.Header.Set("Content-Type", "application/json")
		resp, err := s.http.Do(req)
		if err != nil {
			return "", err
		}
		defer resp.Body.Close()
		raw, _ := io.ReadAll(resp.Body)
		if resp.StatusCode >= 200 && resp.StatusCode < 300 {
			var m map[string]any
			_ = json.Unmarshal(raw, &m)
			return fmt.Sprint(m["html_url"]), nil
		}
		if pr, _ := s.fetchLivePR(remote, token, head, ""); pr != nil {
			return fmt.Sprint(pr["url"]), nil
		}
		return "", fmt.Errorf("GitHub 创建 PR 失败 (HTTP %d)", resp.StatusCode)
	case "GITEE":
		payload, _ := json.Marshal(map[string]string{"access_token": token, "title": title, "head": head, "base": base, "body": body})
		resp, err := s.http.Post(remote.ServerURL+"/api/v5/repos/"+remote.FullPath+"/pulls", "application/json", strings.NewReader(string(payload)))
		if err != nil {
			return "", err
		}
		defer resp.Body.Close()
		raw, _ := io.ReadAll(resp.Body)
		if resp.StatusCode >= 200 && resp.StatusCode < 300 {
			var m map[string]any
			_ = json.Unmarshal(raw, &m)
			return fmt.Sprint(m["html_url"]), nil
		}
		if pr, _ := s.fetchLivePR(remote, token, head, ""); pr != nil {
			return fmt.Sprint(pr["url"]), nil
		}
		return "", fmt.Errorf("Gitee 创建 PR 失败 (HTTP %d)", resp.StatusCode)
	default:
		payload, _ := json.Marshal(map[string]string{"source_branch": head, "target_branch": base, "title": title, "description": body})
		req, _ := http.NewRequest(http.MethodPost, remote.ServerURL+"/api/v4/projects/"+url.QueryEscape(remote.FullPath)+"/merge_requests", strings.NewReader(string(payload)))
		req.Header.Set("PRIVATE-TOKEN", token)
		req.Header.Set("Content-Type", "application/json")
		resp, err := s.http.Do(req)
		if err != nil {
			return "", err
		}
		defer resp.Body.Close()
		raw, _ := io.ReadAll(resp.Body)
		if resp.StatusCode >= 200 && resp.StatusCode < 300 {
			var m map[string]any
			_ = json.Unmarshal(raw, &m)
			return fmt.Sprint(m["web_url"]), nil
		}
		return "", fmt.Errorf("GitLab 创建 MR 失败 (HTTP %d)", resp.StatusCode)
	}
}

func (s *GitWorktreeService) resolveCandidateAccounts(operatorUsername, creatorUsername string, explicitID *uint64) []model.UserGitAccount {
	if explicitID != nil && *explicitID > 0 {
		var a model.UserGitAccount
		if s.db.First(&a, *explicitID).Error == nil {
			return []model.UserGitAccount{a}
		}
	}
	var out []model.UserGitAccount
	seen := map[uint64]bool{}
	for _, uname := range []string{operatorUsername, creatorUsername} {
		if uname == "" {
			continue
		}
		var u model.SysUser
		if s.db.Where("username = ?", uname).First(&u).Error == nil && !seen[u.ID] {
			seen[u.ID] = true
			var accs []model.UserGitAccount
			s.db.Where("user_id = ?", u.ID).Order("is_default DESC, id DESC").Find(&accs)
			out = append(out, accs...)
		}
	}
	return out
}

func matchGitAccount(accounts []model.UserGitAccount, remote *ParsedGitRemote) *model.UserGitAccount {
	if remote == nil {
		return nil
	}
	for i := range accounts {
		if strings.EqualFold(accounts[i].Provider, remote.Provider) {
			return &accounts[i]
		}
	}
	return nil
}

func injectGitAuth(remoteURL, user, token string) string {
	if token == "" || (!strings.HasPrefix(remoteURL, "http://") && !strings.HasPrefix(remoteURL, "https://")) {
		return remoteURL
	}
	u, err := url.Parse(remoteURL)
	if err != nil {
		return remoteURL
	}
	if user == "" {
		user = "oauth2"
	}
	u.User = url.UserPassword(user, token)
	return u.String()
}

func renderTagName(custom, pattern, runCode, projCode string) string {
	if strings.TrimSpace(custom) != "" {
		return strings.TrimSpace(custom)
	}
	tpl := nonEmpty(pattern, "v{yyyyMMdd}-{run_code}")
	loc, _ := time.LoadLocation("Asia/Shanghai")
	today := time.Now().In(loc).Format("20060102")
	r := strings.NewReplacer(
		"{yyyyMMdd}", today,
		"{run_code}", strings.ToLower(runCode),
		"{project_code}", strings.ToLower(projCode),
	)
	return r.Replace(tpl)
}

func parseMapSliceJSON(raw string) []map[string]any {
	if strings.TrimSpace(raw) == "" {
		return nil
	}
	var out []map[string]any
	if json.Unmarshal([]byte(raw), &out) != nil {
		return nil
	}
	return out
}

func toFloat(v any) float64 {
	switch n := v.(type) {
	case float64:
		return n
	case int:
		return float64(n)
	case int64:
		return float64(n)
	default:
		return 0
	}
}
