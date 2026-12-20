package main

import (
	"bytes"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/gin-gonic/gin"
)

func newAudioTestRouter(t *testing.T) (*gin.Engine, *App) {
	t.Helper()
	withTempWorkDir(t)
	gin.SetMode(gin.TestMode)
	app := newTestApp()
	router := gin.New()
	registerAudioRoutes(router, app)
	return router, app
}

func mp3UploadBody(t *testing.T, filename string) (*bytes.Buffer, string) {
	t.Helper()
	mp3Data := []byte("ID3\x03\x00\x00\x00\x00\x00\x00dummy-mp3-content")
	body := &bytes.Buffer{}
	writer := multipart.NewWriter(body)
	part, err := writer.CreateFormFile("files", filename)
	if err != nil {
		t.Fatalf("creating form file: %v", err)
	}
	if _, err := part.Write(mp3Data); err != nil {
		t.Fatalf("writing form file: %v", err)
	}
	if err := writer.Close(); err != nil {
		t.Fatalf("closing multipart writer: %v", err)
	}
	return body, writer.FormDataContentType()
}

func TestUploadAudioRequiresAuth(t *testing.T) {
	router, _ := newAudioTestRouter(t)
	body, contentType := mp3UploadBody(t, "fundo.mp3")

	w := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodPost, "/api/audios", body)
	req.Header.Set("Content-Type", contentType)
	router.ServeHTTP(w, req)

	if w.Code != http.StatusUnauthorized {
		t.Fatalf("status = %d, want %d", w.Code, http.StatusUnauthorized)
	}
}

func TestUploadAudioThenListFetchAndDelete(t *testing.T) {
	router, app := newAudioTestRouter(t)
	body, contentType := mp3UploadBody(t, "oracao.mp3")

	w := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodPost, "/api/audios", body)
	req.Header.Set("Content-Type", contentType)
	req.SetBasicAuth(app.Config.BasicAuthUser, app.Config.BasicAuthPass)
	router.ServeHTTP(w, req)

	if w.Code != http.StatusOK {
		t.Fatalf("upload status = %d, want %d, body = %s", w.Code, http.StatusOK, w.Body.String())
	}

	// List audios
	w = httptest.NewRecorder()
	req = httptest.NewRequest(http.MethodGet, "/api/audios", nil)
	router.ServeHTTP(w, req)
	if w.Code != http.StatusOK {
		t.Fatalf("list status = %d, want %d", w.Code, http.StatusOK)
	}
	if !bytes.Contains(w.Body.Bytes(), []byte("oracao.mp3")) {
		t.Errorf("list body %q does not contain %q", w.Body.String(), "oracao.mp3")
	}

	// Fetch audio content
	w = httptest.NewRecorder()
	req = httptest.NewRequest(http.MethodGet, "/api/audios/content?name=oracao.mp3", nil)
	router.ServeHTTP(w, req)
	if w.Code != http.StatusOK {
		t.Fatalf("content status = %d, want %d", w.Code, http.StatusOK)
	}

	// Delete audio
	w = httptest.NewRecorder()
	req = httptest.NewRequest(http.MethodDelete, "/api/audios/oracao.mp3", nil)
	req.SetBasicAuth(app.Config.BasicAuthUser, app.Config.BasicAuthPass)
	router.ServeHTTP(w, req)
	if w.Code != http.StatusOK {
		t.Fatalf("delete status = %d, want %d", w.Code, http.StatusOK)
	}

	// Confirm 404 after deletion
	w = httptest.NewRecorder()
	req = httptest.NewRequest(http.MethodGet, "/api/audios/content?name=oracao.mp3", nil)
	router.ServeHTTP(w, req)
	if w.Code != http.StatusNotFound {
		t.Fatalf("status after deletion = %d, want %d", w.Code, http.StatusNotFound)
	}
}

func TestUploadAudioRejectsUnsupportedFormat(t *testing.T) {
	router, app := newAudioTestRouter(t)

	body := &bytes.Buffer{}
	writer := multipart.NewWriter(body)
	part, err := writer.CreateFormFile("files", "arquivo.txt")
	if err != nil {
		t.Fatalf("creating form file: %v", err)
	}
	part.Write([]byte("just plain text"))
	writer.Close()

	w := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodPost, "/api/audios", body)
	req.Header.Set("Content-Type", writer.FormDataContentType())
	req.SetBasicAuth(app.Config.BasicAuthUser, app.Config.BasicAuthPass)
	router.ServeHTTP(w, req)

	if w.Code != http.StatusBadRequest {
		t.Fatalf("status = %d, want %d, body = %s", w.Code, http.StatusBadRequest, w.Body.String())
	}
}

func TestGetAudioContentNotFound(t *testing.T) {
	router, _ := newAudioTestRouter(t)

	w := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodGet, "/api/audios/content?name=nao-existe.mp3", nil)
	router.ServeHTTP(w, req)

	if w.Code != http.StatusNotFound {
		t.Fatalf("status = %d, want %d", w.Code, http.StatusNotFound)
	}
}

func TestUploadAudioChunkThenFetch(t *testing.T) {
	router, app := newAudioTestRouter(t)

	sendChunk := func(idx, total int, payload []byte) {
		t.Helper()
		body := &bytes.Buffer{}
		writer := multipart.NewWriter(body)
		_ = writer.WriteField("uploadId", "test-chunk-1")
		_ = writer.WriteField("fileName", "louvor.mp3")
		_ = writer.WriteField("chunkIndex", string(rune('0'+idx)))
		_ = writer.WriteField("totalChunks", string(rune('0'+total)))
		part, err := writer.CreateFormFile("chunk", "blob")
		if err != nil {
			t.Fatalf("creating chunk form file: %v", err)
		}
		_, _ = part.Write(payload)
		writer.Close()

		w := httptest.NewRecorder()
		req := httptest.NewRequest(http.MethodPost, "/api/audios/chunk", body)
		req.Header.Set("Content-Type", writer.FormDataContentType())
		req.SetBasicAuth(app.Config.BasicAuthUser, app.Config.BasicAuthPass)
		router.ServeHTTP(w, req)
		if w.Code != http.StatusOK {
			t.Fatalf("chunk %d status = %d, want %d, body = %s", idx, w.Code, http.StatusOK, w.Body.String())
		}
	}

	sendChunk(0, 2, []byte("ID3\x03\x00\x00\x00chunk0-"))
	sendChunk(1, 2, []byte("chunk1"))

	w := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodGet, "/api/audios/content?name=louvor.mp3", nil)
	router.ServeHTTP(w, req)
	if w.Code != http.StatusOK {
		t.Fatalf("content status = %d, want %d", w.Code, http.StatusOK)
	}
	if w.Body.String() != "ID3\x03\x00\x00\x00chunk0-chunk1" {
		t.Fatalf("content = %q, want assembled audio", w.Body.String())
	}
}
