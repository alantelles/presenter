package main

import (
	"net/http"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/gin-gonic/gin"
)

// TimerState holds the active countdown configuration for the live panel.
type TimerState struct {
	Active          bool   `json:"active"`
	Mode            string `json:"mode,omitempty"`
	TargetEpochMs   int64  `json:"targetEpochMs,omitempty"`
	DurationSeconds int64  `json:"durationSeconds,omitempty"`
	ContentID       string `json:"contentId,omitempty"`
}

// AudioState holds the active audio track state for the live panel.
type AudioState struct {
	Name      string  `json:"name"`
	Playing   bool    `json:"playing"`
	Volume    float64 `json:"volume"`
	Loop      bool    `json:"loop"`
	ContentID string  `json:"contentId,omitempty"`
}

const liveClientTTL = 4 * time.Second

type liveClient struct {
	lastSeen time.Time
	muted    bool
}

// LiveStateSnapshot is the JSON payload returned by GET /api/live/state and
// state mutation endpoints.
type LiveStateSnapshot struct {
	BgVideoEnabled bool        `json:"bgVideoEnabled"`
	BgVideoName    string      `json:"bgVideoName,omitempty"`
	BgVideoOpacity float64     `json:"bgVideoOpacity"`
	Timer          *TimerState `json:"timer,omitempty"`
	Audio          *AudioState `json:"audio,omitempty"`
	LiveConnected  bool        `json:"liveConnected"`
	LiveCount      int         `json:"liveCount"`
	LiveAudioCount int         `json:"liveAudioCount"`
	ServerNowMs    int64       `json:"serverNowMs"`
}

// LiveStateStore stores shared live-panel state (background video visibility,
// custom background video name, opacity, countdown timer, active audio playback,
// and active /live client heartbeats) independently from the transient command channel.
type LiveStateStore struct {
	mu             sync.RWMutex
	bgVideoEnabled bool
	bgVideoName    string
	bgVideoOpacity float64
	timer          *TimerState
	audio          *AudioState
	liveClients    map[string]liveClient
}

// NewLiveStateStore initializes LiveStateStore with background video enabled.
func NewLiveStateStore() *LiveStateStore {
	return &LiveStateStore{
		bgVideoEnabled: true,
		bgVideoOpacity: 0.9,
		liveClients:    make(map[string]liveClient),
	}
}

func (s *LiveStateStore) pruneExpiredLocked(now time.Time) {
	if s.timer == nil || !s.timer.Active {
		return
	}
	if s.timer.Mode == "regressivo" && now.UnixMilli() >= s.timer.TargetEpochMs {
		s.timer = nil
	}
}

func (s *LiveStateStore) pruneLiveClientsLocked(now time.Time) {
	cutoff := now.Add(-liveClientTTL)
	for id, client := range s.liveClients {
		if client.lastSeen.Before(cutoff) {
			delete(s.liveClients, id)
		}
	}
}

// RecordLiveHeartbeat records a heartbeat from an active /live tab.
func (s *LiveStateStore) RecordLiveHeartbeat(id string, muted bool, now time.Time) {
	if id == "" {
		return
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.liveClients == nil {
		s.liveClients = make(map[string]liveClient)
	}
	s.liveClients[id] = liveClient{
		lastSeen: now,
		muted:    muted,
	}
}

// Snapshot returns a copy of the current live state, clearing any expired timer
// or stale /live client heartbeats.
func (s *LiveStateStore) Snapshot(now time.Time) LiveStateSnapshot {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.pruneExpiredLocked(now)
	s.pruneLiveClientsLocked(now)

	liveCount := len(s.liveClients)
	liveAudioCount := 0
	for _, client := range s.liveClients {
		if !client.muted {
			liveAudioCount++
		}
	}

	var timerCopy *TimerState
	if s.timer != nil {
		copyVal := *s.timer
		timerCopy = &copyVal
	}
	var audioCopy *AudioState
	if s.audio != nil {
		copyVal := *s.audio
		audioCopy = &copyVal
	}
	return LiveStateSnapshot{
		BgVideoEnabled: s.bgVideoEnabled,
		BgVideoName:    s.bgVideoName,
		BgVideoOpacity: s.bgVideoOpacity,
		Timer:          timerCopy,
		Audio:          audioCopy,
		LiveConnected:  liveCount > 0,
		LiveCount:      liveCount,
		LiveAudioCount: liveAudioCount,
		ServerNowMs:    now.UnixMilli(),
	}
}

// SetBgVideo updates whether the decorative background video is enabled.
func (s *LiveStateStore) SetBgVideo(enabled bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.bgVideoEnabled = enabled
}

// SetBgVideoName sets a custom uploaded video to run muted in loop as the
// background layer (#bgvideo). An empty string restores the default video.
func (s *LiveStateStore) SetBgVideoName(name string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.bgVideoName = strings.TrimSpace(name)
}

// SetBgVideoOpacity updates the background video opacity clamped to [0, 1].
func (s *LiveStateStore) SetBgVideoOpacity(opacity float64) {
	if opacity < 0 {
		opacity = 0
	} else if opacity > 1 {
		opacity = 1
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	s.bgVideoOpacity = opacity
}

// StartCountdown sets an active countdown timer. If durationSeconds is positive,
// TargetEpochMs is anchored to now + durationSeconds; otherwise targetEpochMs
// is used directly. Non-positive remaining times clear the timer.
func (s *LiveStateStore) StartCountdown(durationSeconds, targetEpochMs int64, contentID string, now time.Time) {
	s.mu.Lock()
	defer s.mu.Unlock()

	nowMs := now.UnixMilli()
	if durationSeconds > 0 {
		targetEpochMs = nowMs + durationSeconds*1000
	} else if targetEpochMs > nowMs {
		durationSeconds = (targetEpochMs - nowMs + 999) / 1000
	} else {
		s.timer = nil
		return
	}

	s.timer = &TimerState{
		Active:          true,
		Mode:            "regressivo",
		TargetEpochMs:   targetEpochMs,
		DurationSeconds: durationSeconds,
		ContentID:       contentID,
	}
}

// ClearTimer disables any active countdown timer.
func (s *LiveStateStore) ClearTimer() {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.timer = nil
}

// ApplyCommand mirrors legacy command-channel payloads into LiveStateStore so
// callers using /api/content/set/command stay consistent.
func (s *LiveStateStore) ApplyCommand(contentID, content string, now time.Time) {
	target := strings.SplitN(contentID, "-", 2)[0]
	switch target {
	case "toggleVideo":
		s.SetBgVideo(strings.TrimSpace(content) != "off")
	case "cronometro":
		fields := strings.Fields(content)
		if len(fields) >= 2 && fields[0] == "regressivo" {
			if seconds, err := strconv.ParseInt(fields[1], 10, 64); err == nil {
				s.StartCountdown(seconds, 0, contentID, now)
			}
		}
	case "limparCronometro":
		s.ClearTimer()
	case "audioPlay":
		s.mu.Lock()
		name := strings.TrimSpace(content)
		if name != "" {
			vol := 1.0
			loop := false
			if s.audio != nil {
				vol = s.audio.Volume
				loop = s.audio.Loop
			}
			s.audio = &AudioState{
				Name:      name,
				Playing:   true,
				Volume:    vol,
				Loop:      loop,
				ContentID: contentID,
			}
		} else if s.audio != nil {
			s.audio.Playing = true
			s.audio.ContentID = contentID
		}
		s.mu.Unlock()
	case "audioPause", "audioRestart":
		s.mu.Lock()
		if s.audio != nil {
			s.audio.Playing = false
			s.audio.ContentID = contentID
		}
		s.mu.Unlock()
	case "audioStop":
		s.mu.Lock()
		s.audio = nil
		s.mu.Unlock()
	case "audioVolume":
		if vol, err := strconv.ParseFloat(strings.TrimSpace(content), 64); err == nil {
			if vol < 0 {
				vol = 0
			} else if vol > 1 {
				vol = 1
			}
			s.mu.Lock()
			if s.audio != nil {
				s.audio.Volume = vol
			}
			s.mu.Unlock()
		}
	case "audioLoop":
		val := strings.ToLower(strings.TrimSpace(content))
		loop := val == "true" || val == "on" || val == "1"
		s.mu.Lock()
		if s.audio != nil {
			s.audio.Loop = loop
		}
		s.mu.Unlock()
	}
}

type bgVideoRequest struct {
	Enabled *bool    `json:"enabled,omitempty"`
	Name    *string  `json:"name,omitempty"`
	Opacity *float64 `json:"opacity,omitempty"`
}

type timerRequest struct {
	Mode            string `json:"mode"`
	DurationSeconds int64  `json:"durationSeconds"`
	TargetEpochMs   int64  `json:"targetEpochMs"`
}

func (a *App) getLiveState(c *gin.Context) {
	now := time.Now()
	if c.Query("client") == "live" {
		id := strings.TrimSpace(c.Query("id"))
		if id == "" {
			id = c.ClientIP()
		}
		muted := c.Query("muted") == "true" || c.Query("muted") == "1"
		a.LiveState.RecordLiveHeartbeat(id, muted, now)
	}
	c.JSON(http.StatusOK, a.LiveState.Snapshot(now))
}

func (a *App) setBgVideoState(c *gin.Context) {
	var req bgVideoRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}
	if req.Enabled != nil {
		a.LiveState.SetBgVideo(*req.Enabled)
	}
	if req.Name != nil {
		a.LiveState.SetBgVideoName(*req.Name)
	}
	if req.Opacity != nil {
		a.LiveState.SetBgVideoOpacity(*req.Opacity)
	}
	c.JSON(http.StatusOK, a.LiveState.Snapshot(time.Now()))
}

func (a *App) setTimerState(c *gin.Context) {
	var req timerRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}
	if req.Mode != "" && req.Mode != "regressivo" {
		c.JSON(http.StatusBadRequest, gin.H{"error": "unsupported timer mode"})
		return
	}
	now := time.Now()
	a.LiveState.StartCountdown(req.DurationSeconds, req.TargetEpochMs, "timer-"+strconv.FormatInt(now.UnixMilli(), 10), now)
	c.JSON(http.StatusOK, a.LiveState.Snapshot(now))
}

func (a *App) clearTimerState(c *gin.Context) {
	a.LiveState.ClearTimer()
	c.JSON(http.StatusOK, a.LiveState.Snapshot(time.Now()))
}
