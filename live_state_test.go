package main

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
)

func newLiveStateTestRouter(t *testing.T) (*gin.Engine, *App) {
	t.Helper()
	withTempWorkDir(t)
	gin.SetMode(gin.TestMode)
	app := newTestApp()
	router := gin.New()
	registerLiveStateRoutes(router, app)
	registerMediaRoutes(router, app)
	return router, app
}

func TestLiveStateDefaultsToBgVideoEnabledAndNoTimer(t *testing.T) {
	router, _ := newLiveStateTestRouter(t)

	w := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodGet, "/api/live/state", nil)
	router.ServeHTTP(w, req)

	if w.Code != http.StatusOK {
		t.Fatalf("status = %d, want %d", w.Code, http.StatusOK)
	}
	var snap LiveStateSnapshot
	if err := json.Unmarshal(w.Body.Bytes(), &snap); err != nil {
		t.Fatalf("failed to decode response: %v", err)
	}
	if !snap.BgVideoEnabled {
		t.Errorf("BgVideoEnabled = false, want true by default")
	}
	if snap.Timer != nil {
		t.Errorf("Timer = %+v, want nil by default", snap.Timer)
	}
	if snap.ServerNowMs <= 0 {
		t.Errorf("ServerNowMs = %d, want positive timestamp", snap.ServerNowMs)
	}
}

func TestSetBgVideoRequiresAuthAndPersistsState(t *testing.T) {
	router, app := newLiveStateTestRouter(t)

	unauthW := httptest.NewRecorder()
	unauthReq := httptest.NewRequest(http.MethodPut, "/api/live/bg-video", strings.NewReader(`{"enabled":false}`))
	router.ServeHTTP(unauthW, unauthReq)
	if unauthW.Code != http.StatusUnauthorized {
		t.Fatalf("unauthenticated status = %d, want %d", unauthW.Code, http.StatusUnauthorized)
	}

	w := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodPut, "/api/live/bg-video", strings.NewReader(`{"enabled":false}`))
	req.Header.Set("Content-Type", "application/json")
	req.SetBasicAuth(app.Config.BasicAuthUser, app.Config.BasicAuthPass)
	router.ServeHTTP(w, req)

	if w.Code != http.StatusOK {
		t.Fatalf("status = %d, want %d, body = %s", w.Code, http.StatusOK, w.Body.String())
	}

	// Reading /api/live/state reflects the updated value
	getW := httptest.NewRecorder()
	router.ServeHTTP(getW, httptest.NewRequest(http.MethodGet, "/api/live/state", nil))
	var snap LiveStateSnapshot
	if err := json.Unmarshal(getW.Body.Bytes(), &snap); err != nil {
		t.Fatalf("failed to decode state: %v", err)
	}
	if snap.BgVideoEnabled {
		t.Errorf("BgVideoEnabled = true after setting false")
	}
}

func TestTimerLifecycleAndOtherCommandsDoNotOverwrite(t *testing.T) {
	router, app := newLiveStateTestRouter(t)

	// Start a 120s countdown
	w := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodPut, "/api/live/timer", strings.NewReader(`{"mode":"regressivo","durationSeconds":120}`))
	req.Header.Set("Content-Type", "application/json")
	req.SetBasicAuth(app.Config.BasicAuthUser, app.Config.BasicAuthPass)
	router.ServeHTTP(w, req)

	if w.Code != http.StatusOK {
		t.Fatalf("start timer status = %d, want %d, body = %s", w.Code, http.StatusOK, w.Body.String())
	}

	// Send an unrelated command on /api/content/set/command (e.g. videoPlay)
	cmdW := httptest.NewRecorder()
	cmdReq := httptest.NewRequest(http.MethodPost, "/api/content/set/command", strings.NewReader(`{"contentId":"videoPlay-123","type":"COMMAND","content":""}`))
	cmdReq.Header.Set("Content-Type", "application/json")
	cmdReq.SetBasicAuth(app.Config.BasicAuthUser, app.Config.BasicAuthPass)
	router.ServeHTTP(cmdW, cmdReq)
	if cmdW.Code != http.StatusCreated {
		t.Fatalf("command status = %d, want %d", cmdW.Code, http.StatusCreated)
	}

	// Timer must still be active in /api/live/state
	getW := httptest.NewRecorder()
	router.ServeHTTP(getW, httptest.NewRequest(http.MethodGet, "/api/live/state", nil))
	var snap LiveStateSnapshot
	if err := json.Unmarshal(getW.Body.Bytes(), &snap); err != nil {
		t.Fatalf("failed to decode state: %v", err)
	}
	if snap.Timer == nil || !snap.Timer.Active || snap.Timer.Mode != "regressivo" {
		t.Fatalf("Timer = %+v, want active regressivo timer", snap.Timer)
	}
	if snap.Timer.TargetEpochMs <= snap.ServerNowMs {
		t.Errorf("TargetEpochMs (%d) should be greater than ServerNowMs (%d)", snap.Timer.TargetEpochMs, snap.ServerNowMs)
	}

	// Clear timer
	delW := httptest.NewRecorder()
	delReq := httptest.NewRequest(http.MethodDelete, "/api/live/timer", nil)
	delReq.SetBasicAuth(app.Config.BasicAuthUser, app.Config.BasicAuthPass)
	router.ServeHTTP(delW, delReq)
	if delW.Code != http.StatusOK {
		t.Fatalf("clear timer status = %d, want %d", delW.Code, http.StatusOK)
	}

	var cleared LiveStateSnapshot
	if err := json.Unmarshal(delW.Body.Bytes(), &cleared); err != nil {
		t.Fatalf("failed to decode cleared state: %v", err)
	}
	if cleared.Timer != nil {
		t.Errorf("Timer = %+v, want nil after clear", cleared.Timer)
	}
}

func TestLiveStateStorePrunesExpiredTimer(t *testing.T) {
	store := NewLiveStateStore()
	start := time.Unix(1700000000, 0)
	store.StartCountdown(10, 0, "cronometro-1", start)

	mid := store.Snapshot(start.Add(5 * time.Second))
	if mid.Timer == nil || !mid.Timer.Active {
		t.Fatalf("expected active timer at +5s, got %+v", mid.Timer)
	}

	expired := store.Snapshot(start.Add(10 * time.Second))
	if expired.Timer != nil {
		t.Errorf("expected nil timer at +10s, got %+v", expired.Timer)
	}
}

func TestLegacyCommandChannelUpdatesLiveState(t *testing.T) {
	store := NewLiveStateStore()
	now := time.Unix(1700000000, 0)

	store.ApplyCommand("toggleVideo-1", "off", now)
	if snap := store.Snapshot(now); snap.BgVideoEnabled {
		t.Errorf("BgVideoEnabled = true after toggleVideo off")
	}

	store.ApplyCommand("cronometro-2", "regressivo 45", now)
	snap := store.Snapshot(now)
	if snap.Timer == nil || !snap.Timer.Active || snap.Timer.DurationSeconds != 45 {
		t.Fatalf("expected active 45s timer, got %+v", snap.Timer)
	}

	store.ApplyCommand("limparCronometro-3", "", now)
	if snap := store.Snapshot(now); snap.Timer != nil {
		t.Errorf("expected nil timer after limparCronometro, got %+v", snap.Timer)
	}

	store.ApplyCommand("audioPlay-4", "fundo.wav", now)
	snap = store.Snapshot(now)
	if snap.Audio == nil || snap.Audio.Name != "fundo.wav" || !snap.Audio.Playing || snap.Audio.Volume != 1.0 {
		t.Fatalf("expected active audio fundo.wav, got %+v", snap.Audio)
	}

	store.ApplyCommand("audioVolume-5", "0.4", now)
	store.ApplyCommand("audioLoop-6", "true", now)
	store.ApplyCommand("audioPause-7", "", now)
	snap = store.Snapshot(now)
	if snap.Audio == nil || snap.Audio.Playing || snap.Audio.Volume != 0.4 || !snap.Audio.Loop {
		t.Fatalf("expected paused looping audio at 0.4, got %+v", snap.Audio)
	}

	store.ApplyCommand("audioStop-8", "", now)
	if snap := store.Snapshot(now); snap.Audio != nil {
		t.Errorf("expected nil audio after audioStop, got %+v", snap.Audio)
	}
}

func TestLiveClientHeartbeatAndExpiration(t *testing.T) {
	store := NewLiveStateStore()
	now := time.Unix(1700000000, 0)

	snap := store.Snapshot(now)
	if snap.LiveConnected || snap.LiveCount != 0 || snap.LiveAudioCount != 0 {
		t.Fatalf("expected no live clients initially, got %+v", snap)
	}

	store.RecordLiveHeartbeat("tab-1", false, now)
	store.RecordLiveHeartbeat("tab-2", true, now)

	snap = store.Snapshot(now.Add(2 * time.Second))
	if !snap.LiveConnected || snap.LiveCount != 2 || snap.LiveAudioCount != 1 {
		t.Fatalf("expected 2 live clients (1 with audio), got %+v", snap)
	}

	// After TTL expires, both should be pruned
	snap = store.Snapshot(now.Add(5 * time.Second))
	if snap.LiveConnected || snap.LiveCount != 0 || snap.LiveAudioCount != 0 {
		t.Fatalf("expected expired live clients to be pruned, got %+v", snap)
	}
}

func TestGetLiveStateRecordsLiveHeartbeatQuery(t *testing.T) {
	router, _ := newLiveStateTestRouter(t)

	// Controller polling without client=live should NOT count as connected live tab
	w := httptest.NewRecorder()
	router.ServeHTTP(w, httptest.NewRequest(http.MethodGet, "/api/live/state", nil))
	var snap LiveStateSnapshot
	if err := json.Unmarshal(w.Body.Bytes(), &snap); err != nil {
		t.Fatalf("decode failed: %v", err)
	}
	if snap.LiveConnected || snap.LiveCount != 0 {
		t.Fatalf("expected LiveConnected=false without client=live, got %+v", snap)
	}

	// Live tab polling with client=live&id=abc&muted=false
	w = httptest.NewRecorder()
	router.ServeHTTP(w, httptest.NewRequest(http.MethodGet, "/api/live/state?client=live&id=abc&muted=false", nil))
	if err := json.Unmarshal(w.Body.Bytes(), &snap); err != nil {
		t.Fatalf("decode failed: %v", err)
	}
	if !snap.LiveConnected || snap.LiveCount != 1 || snap.LiveAudioCount != 1 {
		t.Fatalf("expected 1 live client with audio, got %+v", snap)
	}
}

func TestSetBgVideoNameAndReset(t *testing.T) {
	router, app := newLiveStateTestRouter(t)

	// Set custom background video while enabling bg layer
	w := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodPut, "/api/live/bg-video", strings.NewReader(`{"enabled":true,"name":"ceu.mp4"}`))
	req.Header.Set("Content-Type", "application/json")
	req.SetBasicAuth(app.Config.BasicAuthUser, app.Config.BasicAuthPass)
	router.ServeHTTP(w, req)
	if w.Code != http.StatusOK {
		t.Fatalf("set bg video name status = %d, want %d, body = %s", w.Code, http.StatusOK, w.Body.String())
	}

	var snap LiveStateSnapshot
	if err := json.Unmarshal(w.Body.Bytes(), &snap); err != nil {
		t.Fatalf("decode failed: %v", err)
	}
	if !snap.BgVideoEnabled || snap.BgVideoName != "ceu.mp4" {
		t.Fatalf("expected enabled bg video ceu.mp4, got %+v", snap)
	}

	// Toggling enabled=false without name must preserve bgVideoName
	w = httptest.NewRecorder()
	req = httptest.NewRequest(http.MethodPut, "/api/live/bg-video", strings.NewReader(`{"enabled":false}`))
	req.Header.Set("Content-Type", "application/json")
	req.SetBasicAuth(app.Config.BasicAuthUser, app.Config.BasicAuthPass)
	router.ServeHTTP(w, req)
	if err := json.Unmarshal(w.Body.Bytes(), &snap); err != nil {
		t.Fatalf("decode failed: %v", err)
	}
	if snap.BgVideoEnabled || snap.BgVideoName != "ceu.mp4" {
		t.Fatalf("expected disabled bg video preserving ceu.mp4, got %+v", snap)
	}

	// Setting name="" restores default background without forcing enabled=true
	w = httptest.NewRecorder()
	req = httptest.NewRequest(http.MethodPut, "/api/live/bg-video", strings.NewReader(`{"name":""}`))
	req.Header.Set("Content-Type", "application/json")
	req.SetBasicAuth(app.Config.BasicAuthUser, app.Config.BasicAuthPass)
	router.ServeHTTP(w, req)
	var restored LiveStateSnapshot
	if err := json.Unmarshal(w.Body.Bytes(), &restored); err != nil {
		t.Fatalf("decode failed: %v", err)
	}
	if restored.BgVideoEnabled || restored.BgVideoName != "" {
		t.Fatalf("expected default bg video restored while keeping enabled=false, got %+v", restored)
	}

	// Setting opacity clamps to [0, 1] and preserves other fields
	w = httptest.NewRecorder()
	req = httptest.NewRequest(http.MethodPut, "/api/live/bg-video", strings.NewReader(`{"opacity":0.35}`))
	req.Header.Set("Content-Type", "application/json")
	req.SetBasicAuth(app.Config.BasicAuthUser, app.Config.BasicAuthPass)
	router.ServeHTTP(w, req)
	var withOpacity LiveStateSnapshot
	if err := json.Unmarshal(w.Body.Bytes(), &withOpacity); err != nil {
		t.Fatalf("decode failed: %v", err)
	}
	if withOpacity.BgVideoOpacity != 0.35 || withOpacity.BgVideoEnabled {
		t.Fatalf("expected opacity=0.35 and enabled=false preserved, got %+v", withOpacity)
	}
}
