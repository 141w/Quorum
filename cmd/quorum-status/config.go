package main

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strconv"
	"strings"
)

const (
	defaultHubHome    = ".agent-hub"
	defaultHubHost    = "127.0.0.1"
	defaultHubPort    = 7676
	defaultDoneWindow = 600
)

// Config 是 quorum-status 的全部运行参数。
// 上游 hub 的解析规则与 shell/src/main/hub-client.ts:385-424 逐条对齐：
// AGENT_HUB_URL/TOKEN 显式覆盖优先，否则读 <AGENT_HUB_HOME>/hub.json。
type Config struct {
	HubHome     string
	HubURL      string // 显式覆盖；空 = 读 hub.json
	HubToken    string // 显式覆盖；空 = 读 hub.json 的 agents[human].token
	Port        int    // 0 = 自探测
	DoneWindowS int
	HubConfig   string // <home>/hub.json 绝对路径
}

type hubFile struct {
	Host   string         `json:"host"`
	Port   int            `json:"port"`
	Agents []hubFileAgent `json:"agents"`
}

type hubFileAgent struct {
	ID    string `json:"id"`
	Token string `json:"token"`
}

func envOr(key, fallback string) string {
	if v := strings.TrimSpace(os.Getenv(key)); v != "" {
		return v
	}
	return fallback
}

func envInt(key string, fallback int) int {
	if v := strings.TrimSpace(os.Getenv(key)); v != "" {
		if n, err := strconv.Atoi(v); err == nil && n > 0 {
			return n
		}
	}
	return fallback
}

func loadConfig() (Config, error) {
	hubHome := envOr("AGENT_HUB_HOME", "")
	if hubHome == "" {
		home, err := os.UserHomeDir()
		if err != nil || home == "" {
			return Config{}, fmt.Errorf("无法解析用户主目录（HOME 未设置或为空），请显式设置 AGENT_HUB_HOME: %v", err)
		}
		hubHome = filepath.Join(home, defaultHubHome)
	}
	return Config{
		HubHome:     hubHome,
		HubURL:      strings.TrimRight(os.Getenv("AGENT_HUB_URL"), "/"),
		HubToken:    strings.TrimSpace(os.Getenv("AGENT_HUB_TOKEN")),
		Port:        envInt("QUORUM_STATUS_PORT", 0),
		DoneWindowS: envInt("QUORUM_STATUS_DONE_WINDOW_S", defaultDoneWindow),
		HubConfig:   filepath.Join(hubHome, "hub.json"),
	}, nil
}

// resolveHub 返回上游 baseURL、token 与 hub.json 的 mtime（毫秒，热更新用）。
// hub.json 不存在时返回 -1，与「文件存在但 mtime 为 epoch 0」区分开，
// 确保 watchConfig 在配置文件首次创建时一定触发重连。
func (c *Config) resolveHub() (baseURL, token string, mtimeMs int64, err error) {
	mtimeMs = -1
	if c.HubURL != "" {
		baseURL = c.HubURL
	} else {
		baseURL = "http://" + defaultHubHost + ":" + strconv.Itoa(defaultHubPort)
	}
	if st, statErr := os.Stat(c.HubConfig); statErr == nil {
		mtimeMs = st.ModTime().UnixMilli()
	} else if !os.IsNotExist(statErr) {
		return "", "", 0, statErr
	}
	tokenOverride := c.HubToken != ""
	// URL 与 token 是独立覆盖项：只设 token 时仍需读 hub.json 取得 host/port，
	// 否则会把 bearer token 发给默认本地端口上的无关进程。
	if c.HubURL == "" || !tokenOverride {
		raw, readErr := os.ReadFile(c.HubConfig)
		if readErr != nil {
			if !os.IsNotExist(readErr) {
				return "", "", 0, readErr
			}
			// hub 尚未初始化：无 token，上游调用会 401，由重连循环兜底
		} else {
			var hf hubFile
			if err := json.Unmarshal(raw, &hf); err != nil {
				return "", "", 0, err
			}
			if c.HubURL == "" {
				host := strings.TrimSpace(hf.Host)
				if host == "" {
					host = defaultHubHost
				}
				port := hf.Port
				if port == 0 {
					port = defaultHubPort
				}
				baseURL = "http://" + host + ":" + strconv.Itoa(port)
			}
			if !tokenOverride {
				for _, a := range hf.Agents {
					if a.ID == "human" && strings.TrimSpace(a.Token) != "" {
						token = strings.TrimSpace(a.Token)
						break
					}
				}
			}
		}
	}
	if tokenOverride {
		token = c.HubToken
	}
	return baseURL, token, mtimeMs, nil
}
