package service

import (
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"

	"github.com/Mrruigege/devflow/backend/internal/config"
	"github.com/Mrruigege/devflow/backend/internal/model"
	"gorm.io/gorm"
)

type JenkinsService struct {
	db          *gorm.DB
	cfg         *config.Config
	settingsSvc *SettingsService
	http        *http.Client
}

func NewJenkinsService(db *gorm.DB, cfg *config.Config, settingsSvc *SettingsService) *JenkinsService {
	return &JenkinsService{
		db:          db,
		cfg:         cfg,
		settingsSvc: settingsSvc,
		http:        &http.Client{Timeout: 15 * time.Second},
	}
}

type jenkinsCfg struct {
	URL           string
	Username      string
	APIToken      string
	DefaultCredID string
}

func (s *JenkinsService) resolveCfg() jenkinsCfg {
	u := s.settingsSvc.GetSettingValue(SettingJenkinsURL, s.cfg.Jenkins.URL)
	user := s.settingsSvc.GetSettingValue(SettingJenkinsUsername, s.cfg.Jenkins.Username)
	cred := s.settingsSvc.GetSettingValue(SettingJenkinsDefaultCredID, s.cfg.Jenkins.DefaultCredentialsID)
	return jenkinsCfg{
		URL:           strings.TrimRight(strings.TrimSpace(u), "/"),
		Username:      strings.TrimSpace(user),
		APIToken:      strings.TrimSpace(s.cfg.Jenkins.APIToken),
		DefaultCredID: strings.TrimSpace(cred),
	}
}

func (s *JenkinsService) doReq(jc jenkinsCfg, method, path, contentType, body string) (*http.Response, []byte, error) {
	if jc.URL == "" {
		return nil, nil, errors.New("未配置 Jenkins 服务地址")
	}
	req, err := http.NewRequest(method, jc.URL+path, strings.NewReader(body))
	if err != nil {
		return nil, nil, err
	}
	if jc.Username != "" && jc.APIToken != "" {
		basic := base64.StdEncoding.EncodeToString([]byte(jc.Username + ":" + jc.APIToken))
		req.Header.Set("Authorization", "Basic "+basic)
	}
	if contentType != "" {
		req.Header.Set("Content-Type", contentType)
	}
	// Fetch CSRF crumb for write operations
	if method == http.MethodPost || method == http.MethodPut {
		if f, v := s.fetchCrumb(jc); f != "" && v != "" {
			req.Header.Set(f, v)
		}
	}
	resp, err := s.http.Do(req)
	if err != nil {
		return nil, nil, err
	}
	defer resp.Body.Close()
	data, _ := io.ReadAll(resp.Body)
	return resp, data, nil
}

func (s *JenkinsService) fetchCrumb(jc jenkinsCfg) (string, string) {
	req, err := http.NewRequest(http.MethodGet, jc.URL+"/crumbIssuer/api/json", nil)
	if err != nil {
		return "", ""
	}
	if jc.Username != "" && jc.APIToken != "" {
		req.Header.Set("Authorization", "Basic "+base64.StdEncoding.EncodeToString([]byte(jc.Username+":"+jc.APIToken)))
	}
	resp, err := s.http.Do(req)
	if err != nil {
		return "", ""
	}
	defer resp.Body.Close()
	if resp.StatusCode != 200 {
		return "", ""
	}
	var out struct {
		Crumb             string `json:"crumb"`
		CrumbRequestField string `json:"crumbRequestField"`
	}
	if json.NewDecoder(resp.Body).Decode(&out) == nil {
		return out.CrumbRequestField, out.Crumb
	}
	return "", ""
}

func (s *JenkinsService) TestConnection() map[string]any {
	jc := s.resolveCfg()
	res := map[string]any{
		"url":            jc.URL,
		"username":       jc.Username,
		"authConfigured": jc.Username != "" && jc.APIToken != "",
	}
	if jc.URL == "" {
		res["ok"] = false
		res["error"] = "未配置 Jenkins 服务地址"
		return res
	}
	resp, data, err := s.doReq(jc, http.MethodGet, "/api/json?tree=mode,nodeDescription,numExecutors,jobs[name]", "", "")
	if err != nil {
		res["ok"] = false
		res["error"] = "连接 Jenkins 失败: " + err.Error()
		return res
	}
	if resp.StatusCode == 401 || resp.StatusCode == 403 {
		res["ok"] = false
		res["statusCode"] = resp.StatusCode
		res["error"] = fmt.Sprintf("Jenkins 认证失败（HTTP %d）", resp.StatusCode)
		return res
	}
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		res["ok"] = false
		res["statusCode"] = resp.StatusCode
		res["error"] = fmt.Sprintf("Jenkins 返回异常状态码 HTTP %d", resp.StatusCode)
		return res
	}
	var root struct {
		Mode         string `json:"mode"`
		NumExecutors int    `json:"numExecutors"`
		Jobs         []any  `json:"jobs"`
	}
	_ = json.Unmarshal(data, &root)
	res["ok"] = true
	res["statusCode"] = resp.StatusCode
	res["version"] = nonEmpty(resp.Header.Get("X-Jenkins"), "unknown")
	res["mode"] = root.Mode
	res["numExecutors"] = root.NumExecutors
	res["jobCount"] = len(root.Jobs)
	return res
}

func (s *JenkinsService) ListJobs() ([]map[string]any, error) {
	jc := s.resolveCfg()
	resp, data, err := s.doReq(jc, http.MethodGet, "/api/json?tree=jobs[name,url,color,_class,lastBuild[number,result,timestamp,building]]", "", "")
	if err != nil {
		return nil, err
	}
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return nil, fmt.Errorf("获取 Jenkins Job 列表失败 (HTTP %d)", resp.StatusCode)
	}
	var root struct {
		Jobs []map[string]any `json:"jobs"`
	}
	if err := json.Unmarshal(data, &root); err != nil {
		return nil, err
	}
	out := make([]map[string]any, 0, len(root.Jobs))
	for _, j := range root.Jobs {
		item := map[string]any{
			"name":     j["name"],
			"url":      j["url"],
			"color":    j["color"],
			"jobClass": j["_class"],
		}
		if lb, ok := j["lastBuild"].(map[string]any); ok && lb["number"] != nil {
			item["lastBuildNumber"] = lb["number"]
			if b, _ := lb["building"].(bool); b {
				item["lastBuildResult"] = "BUILDING"
			} else {
				item["lastBuildResult"] = lb["result"]
			}
		}
		out = append(out, item)
	}
	return out, nil
}

func (s *JenkinsService) GetJobInfo(jobName string) (map[string]any, error) {
	jc := s.resolveCfg()
	path := "/job/" + url.PathEscape(strings.TrimSpace(jobName)) +
		"/api/json?tree=name,url,description,buildable,color,inQueue,_class,lastBuild[number,result,building,timestamp,duration,url],property[parameterDefinitions[name,type,description,defaultParameterValue[value]]]"
	resp, data, err := s.doReq(jc, http.MethodGet, path, "", "")
	if err != nil {
		return nil, err
	}
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return nil, fmt.Errorf("获取 Jenkins Job 信息失败 (HTTP %d)", resp.StatusCode)
	}
	var root map[string]any
	if err := json.Unmarshal(data, &root); err != nil {
		return nil, err
	}
	return root, nil
}

func (s *JenkinsService) CreatePipelineJob(jobName, description, gitURL, branch, jenkinsfilePath, credentialsID, inlineScript string, repoID *uint64) (map[string]any, error) {
	jc := s.resolveCfg()
	if strings.TrimSpace(jobName) == "" {
		return nil, errors.New("jobName 不能为空")
	}
	if strings.TrimSpace(credentialsID) == "" {
		credentialsID = jc.DefaultCredID
	}
	if strings.TrimSpace(branch) == "" {
		branch = "main"
	}
	if strings.TrimSpace(jenkinsfilePath) == "" {
		jenkinsfilePath = "Jenkinsfile"
	}
	var xmlConfig string
	if strings.TrimSpace(inlineScript) != "" {
		xmlConfig = fmt.Sprintf(`<?xml version='1.1' encoding='UTF-8'?>
<flow-definition plugin="workflow-job">
  <description>%s</description>
  <definition class="org.jenkinsci.plugins.workflow.cps.CpsFlowDefinition" plugin="workflow-cps">
    <script>%s</script>
    <sandbox>true</sandbox>
  </definition>
</flow-definition>`, xmlEscape(description), xmlEscape(inlineScript))
	} else {
		xmlConfig = fmt.Sprintf(`<?xml version='1.1' encoding='UTF-8'?>
<flow-definition plugin="workflow-job">
  <description>%s</description>
  <definition class="org.jenkinsci.plugins.workflow.cps.CpsScmFlowDefinition" plugin="workflow-cps">
    <scm class="hudson.plugins.git.GitSCM" plugin="git">
      <userRemoteConfigs>
        <hudson.plugins.git.UserRemoteConfig>
          <url>%s</url>
          <credentialsId>%s</credentialsId>
        </hudson.plugins.git.UserRemoteConfig>
      </userRemoteConfigs>
      <branches>
        <hudson.plugins.git.BranchSpec><name>*/%s</name></hudson.plugins.git.BranchSpec>
      </branches>
    </scm>
    <scriptPath>%s</scriptPath>
    <lightweight>true</lightweight>
  </definition>
</flow-definition>`, xmlEscape(description), xmlEscape(gitURL), xmlEscape(credentialsID), xmlEscape(branch), xmlEscape(jenkinsfilePath))
	}

	path := "/createItem?name=" + url.QueryEscape(strings.TrimSpace(jobName))
	resp, data, err := s.doReq(jc, http.MethodPost, path, "application/xml; charset=utf-8", xmlConfig)
	if err != nil {
		return nil, err
	}
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return nil, fmt.Errorf("创建 Jenkins Pipeline Job 失败 (HTTP %d): %s", resp.StatusCode, string(data))
	}
	if repoID != nil && *repoID > 0 {
		_, _ = s.BindRepoJob(*repoID, jobName, "", "")
	}
	return map[string]any{
		"jobName": jobName,
		"url":     jc.URL + "/job/" + url.PathEscape(strings.TrimSpace(jobName)) + "/",
		"created": true,
	}, nil
}

func (s *JenkinsService) TriggerBuild(jobName string, params map[string]string) (map[string]any, error) {
	jc := s.resolveCfg()
	encName := url.PathEscape(strings.TrimSpace(jobName))
	var path string
	var body string
	contentType := ""
	if len(params) > 0 {
		path = "/job/" + encName + "/buildWithParameters"
		form := url.Values{}
		for k, v := range params {
			form.Set(k, v)
		}
		body = form.Encode()
		contentType = "application/x-www-form-urlencoded"
	} else {
		path = "/job/" + encName + "/build"
	}
	resp, data, err := s.doReq(jc, http.MethodPost, path, contentType, body)
	if err != nil {
		return nil, err
	}
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return nil, fmt.Errorf("触发 Jenkins 构建失败 (HTTP %d): %s", resp.StatusCode, string(data))
	}
	return map[string]any{
		"jobName":   jobName,
		"triggered": true,
		"queueUrl":  resp.Header.Get("Location"),
		"jobUrl":    jc.URL + "/job/" + encName + "/",
	}, nil
}

func (s *JenkinsService) GetBuildLog(jobName string, buildNumber *int, tailLines int) (map[string]any, error) {
	jc := s.resolveCfg()
	if tailLines <= 0 {
		tailLines = 150
	}
	encName := url.PathEscape(strings.TrimSpace(jobName))
	numStr := "lastBuild"
	if buildNumber != nil && *buildNumber > 0 {
		numStr = strconv.Itoa(*buildNumber)
	}
	infoResp, infoData, err := s.doReq(jc, http.MethodGet, "/job/"+encName+"/"+numStr+"/api/json?tree=number,result,building,duration,timestamp,url", "", "")
	if err != nil {
		return nil, err
	}
	if infoResp.StatusCode < 200 || infoResp.StatusCode >= 300 {
		return nil, fmt.Errorf("获取构建信息失败 (HTTP %d)", infoResp.StatusCode)
	}
	var info map[string]any
	_ = json.Unmarshal(infoData, &info)

	_, logData, _ := s.doReq(jc, http.MethodGet, "/job/"+encName+"/"+numStr+"/consoleText", "", "")
	lines := strings.Split(string(logData), "\n")
	if len(lines) > tailLines {
		lines = lines[len(lines)-tailLines:]
	}
	return map[string]any{
		"jobName":        jobName,
		"buildNumber":    info["number"],
		"result":         info["result"],
		"building":       info["building"],
		"duration":       info["duration"],
		"url":            info["url"],
		"consoleLogTail": strings.Join(lines, "\n"),
	}, nil
}

func (s *JenkinsService) BindRepoJob(repoID uint64, jobName, paramsJSON, deploySpec string) (*model.ProjectRepository, error) {
	var repo model.ProjectRepository
	if err := s.db.First(&repo, repoID).Error; err != nil {
		return nil, errors.New("仓库不存在")
	}
	repo.JenkinsJobName = strings.TrimSpace(jobName)
	if paramsJSON != "" {
		repo.JenkinsParamsJSON = paramsJSON
	}
	if deploySpec != "" {
		repo.DeploySpec = deploySpec
	}
	if err := s.db.Save(&repo).Error; err != nil {
		return nil, err
	}
	return &repo, nil
}

func xmlEscape(s string) string {
	r := strings.NewReplacer("&", "&amp;", "<", "&lt;", ">", "&gt;", "\"", "&quot;", "'", "&apos;")
	return r.Replace(s)
}
