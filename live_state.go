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

// LiveStateSnapshot is the JSON payload returned by GET /api/live/state and
// state mutation endpoints.
type LiveStateSnapshot struct {
	BgVideoEnabled bool        `json:"bgVideoEnabled"`
	Timer          *TimerState `json:"timer,omitempty"`
	ServerNowMs    int64       `json:"serverNowMs"`
}

// LiveStateStore stores shared live-panel state (background video visibility
// and countdown timer) independently from the transient command channel.
type LiveStateStore struct {
	mu             sync.RWMutex
	bgVideoEnabled bool
	timer          *TimerState
}

// NewLiveStateStore initializes LiveStateStore with background video enabled.
func NewLiveStateStore() *LiveStateStore {
	return &LiveStateStore{
		bgVideoEnabled: true,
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

// Snapshot returns a copy of the current live state, clearing any expired timer.
func (s *LiveStateStore) Snapshot(now time.Time) LiveStateSnapshot {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.pruneExpiredLocked(now)

	var timerCopy *TimerState
	if s.timer != nil {
		copyVal := *s.timer
		timerCopy = &copyVal
	}
	return LiveStateSnapshot{
		BgVideoEnabled: s.bgVideoEnabled,
		Timer:          timerCopy,
		ServerNowMs:    now.UnixMilli(),
	}
}

// SetBgVideo updates whether the decorative background video is enabled.
func (s *LiveStateStore) SetBgVideo(enabled bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.bgVideoEnabled = enabled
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
	}
}

type bgVideoRequest struct {
	Enabled bool `json:"enabled"`
}

type timerRequest struct {
	Mode            string `json:"mode"`
	DurationSeconds int64  `json:"durationSeconds"`
	TargetEpochMs   int64  `json:"targetEpochMs"`
}

func (a *App) getLiveState(c *gin.Context) {
	c.JSON(http.StatusOK, a.LiveState.Snapshot(time.Now()))
}

func (a *App) setBgVideoState(c *gin.Context) {
	var req bgVideoRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}
	a.LiveState.SetBgVideo(req.Enabled)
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
