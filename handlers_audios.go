package main

import (
	"errors"
	"net/http"
	"presenter/audios"
	"strconv"

	"github.com/gin-gonic/gin"
)

// uploadAudio saves one or more uploaded audio files (multipart field "files"),
// validating each one's format and size via the audios package.
func uploadAudio(c *gin.Context) {
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, audios.MaxUploadSize+(4<<20)) // +4MB framing overhead
	form, err := c.MultipartForm()
	if err != nil {
		var maxBytesErr *http.MaxBytesError
		if errors.As(err, &maxBytesErr) {
			c.JSON(http.StatusRequestEntityTooLarge, gin.H{"error": err.Error()})
			return
		}
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}
	files := form.File["files"]
	if len(files) == 0 {
		c.JSON(http.StatusBadRequest, gin.H{"error": "no files provided"})
		return
	}
	saved := make([]string, 0, len(files))
	for _, fileHeader := range files {
		file, err := fileHeader.Open()
		if err != nil {
			c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
			return
		}
		savedName, err := audios.Save(fileHeader.Filename, file)
		file.Close()
		if err != nil {
			status := http.StatusBadRequest
			if errors.Is(err, audios.ErrTooLarge) {
				status = http.StatusRequestEntityTooLarge
			}
			c.JSON(status, gin.H{"error": err.Error()})
			return
		}
		saved = append(saved, savedName)
	}
	c.JSON(http.StatusOK, gin.H{"message": "OK", "names": saved})
}

// uploadAudioChunk receives a single chunk of a larger audio file so uploads
// succeed even behind reverse proxies with small body-size limits.
func uploadAudioChunk(c *gin.Context) {
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 4<<20) // 4MB max per chunk request

	uploadID := c.PostForm("uploadId")
	fileName := c.PostForm("fileName")
	chunkIndex, errIdx := strconv.Atoi(c.PostForm("chunkIndex"))
	totalChunks, errTotal := strconv.Atoi(c.PostForm("totalChunks"))
	if uploadID == "" || fileName == "" || errIdx != nil || errTotal != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "invalid chunk metadata"})
		return
	}

	fileHeader, err := c.FormFile("chunk")
	if err != nil {
		var maxBytesErr *http.MaxBytesError
		if errors.As(err, &maxBytesErr) {
			c.JSON(http.StatusRequestEntityTooLarge, gin.H{"error": err.Error()})
			return
		}
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}

	file, err := fileHeader.Open()
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}
	defer file.Close()

	savedName, completed, err := audios.SaveChunk(uploadID, fileName, chunkIndex, totalChunks, file)
	if err != nil {
		status := http.StatusBadRequest
		if errors.Is(err, audios.ErrTooLarge) {
			status = http.StatusRequestEntityTooLarge
		}
		c.JSON(status, gin.H{"error": err.Error()})
		return
	}

	c.JSON(http.StatusOK, gin.H{
		"message":   "OK",
		"name":      savedName,
		"completed": completed,
	})
}

// listAudios returns every uploaded audio's file name.
func listAudios(c *gin.Context) {
	names, err := audios.List()
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
		return
	}
	c.JSON(http.StatusOK, gin.H{"audios": names})
}

// getAudioContent serves the audio file for ?name=.
func getAudioContent(c *gin.Context) {
	path, err := audios.ContentPath(c.Query("name"))
	if err != nil {
		status := http.StatusBadRequest
		if errors.Is(err, audios.ErrNotFound) {
			status = http.StatusNotFound
		}
		c.JSON(status, gin.H{"error": err.Error()})
		return
	}
	c.File(path)
}

// deleteAudio deletes an audio file by name.
func deleteAudio(c *gin.Context) {
	name := c.Param("name")
	if name == "" {
		name = c.Query("name")
	}
	err := audios.Delete(name)
	if err != nil {
		status := http.StatusBadRequest
		if errors.Is(err, audios.ErrNotFound) {
			status = http.StatusNotFound
		}
		c.JSON(status, gin.H{"error": err.Error()})
		return
	}
	c.JSON(http.StatusOK, gin.H{"message": "OK"})
}
