package service

import (
	"errors"
	"strings"

	"github.com/Mrruigege/devflow/backend/internal/model"
	"gorm.io/gorm"
)

const (
	SettingJenkinsURL           = "jenkins_url"
	SettingJenkinsUsername      = "jenkins_username"
	SettingJenkinsDefaultCredID = "jenkins_default_credentials_id"
	SettingCcConnectLang        = "output_language"
)

type SettingsService struct {
	db *gorm.DB
}

func NewSettingsService(db *gorm.DB) *SettingsService {
	return &SettingsService{db: db}
}

func (s *SettingsService) ListSettings() ([]model.GlobalSetting, error) {
	list := make([]model.GlobalSetting, 0)
	err := s.db.Order("category ASC, setting_key ASC").Find(&list).Error
	return list, err
}

func (s *SettingsService) GetSettingsMap() (map[string]string, error) {
	list, err := s.ListSettings()
	if err != nil {
		return nil, err
	}
	values := make(map[string]string, len(list))
	for _, st := range list {
		values[st.SettingKey] = st.SettingValue
	}
	return values, nil
}

func (s *SettingsService) GetSettingValue(key, fallback string) string {
	var st model.GlobalSetting
	if err := s.db.Where("setting_key = ?", key).First(&st).Error; err != nil {
		// Fallback to legacy dot/underscore variant if stored under alternate naming
		alt := strings.ReplaceAll(key, "_", ".")
		if alt == key {
			alt = strings.ReplaceAll(key, ".", "_")
		}
		if err2 := s.db.Where("setting_key = ?", alt).First(&st).Error; err2 != nil {
			return fallback
		}
	}
	if strings.TrimSpace(st.SettingValue) == "" {
		return fallback
	}
	return strings.TrimSpace(st.SettingValue)
}

func (s *SettingsService) UpsertSetting(key, value, category, description, updatedBy string) (*model.GlobalSetting, error) {
	key = strings.TrimSpace(key)
	if key == "" {
		return nil, errors.New("settingKey 不能为空")
	}
	var st model.GlobalSetting
	err := s.db.Where("setting_key = ?", key).First(&st).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		st = model.GlobalSetting{
			SettingKey:   key,
			SettingValue: value,
			Category:     nonEmpty(category, "GENERAL"),
			Description:  description,
			UpdatedBy:    updatedBy,
		}
		if err := s.db.Create(&st).Error; err != nil {
			return nil, err
		}
		return &st, nil
	}
	if err != nil {
		return nil, err
	}
	st.SettingValue = value
	if category != "" {
		st.Category = category
	}
	if description != "" {
		st.Description = description
	}
	st.UpdatedBy = updatedBy
	if err := s.db.Save(&st).Error; err != nil {
		return nil, err
	}
	return &st, nil
}

func (s *SettingsService) BatchUpsert(items []map[string]string, updatedBy string) ([]model.GlobalSetting, error) {
	for _, item := range items {
		k := item["settingKey"]
		if k == "" {
			k = item["key"]
		}
		if k == "" {
			continue
		}
		if _, err := s.UpsertSetting(k, item["settingValue"], item["category"], item["description"], updatedBy); err != nil {
			return nil, err
		}
	}
	return s.ListSettings()
}

// --- Global Memories ---

func (s *SettingsService) ListGlobalMemories() ([]model.GlobalMemory, error) {
	list := make([]model.GlobalMemory, 0)
	err := s.db.Order("pinned DESC, updated_at DESC").Find(&list).Error
	return list, err
}

func (s *SettingsService) CreateGlobalMemory(category, title, content, source string, pinned bool) (*model.GlobalMemory, error) {
	if strings.TrimSpace(title) == "" || strings.TrimSpace(content) == "" {
		return nil, errors.New("标题与内容不能为空")
	}
	m := &model.GlobalMemory{
		Category: nonEmpty(strings.ToUpper(strings.TrimSpace(category)), "PITFALL"),
		Title:    strings.TrimSpace(title),
		Content:  strings.TrimSpace(content),
		Source:   nonEmpty(source, "HUMAN"),
		Pinned:   pinned,
	}
	if err := s.db.Create(m).Error; err != nil {
		return nil, err
	}
	return m, nil
}

func (s *SettingsService) UpdateGlobalMemory(id uint64, category, title, content *string, pinned *bool) (*model.GlobalMemory, error) {
	var m model.GlobalMemory
	if err := s.db.First(&m, id).Error; err != nil {
		return nil, errors.New("全局记忆不存在")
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

func (s *SettingsService) DeleteGlobalMemory(id uint64) error {
	return s.db.Delete(&model.GlobalMemory{}, id).Error
}
