// Package audios handles validated upload, on-disk storage, listing,
// retrieval and deletion of controller audio files, stored flat under
// storage.BasePath()+"audios/".
package audios

import (
	"bytes"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"sort"
	"strings"

	"presenter/fsutil"
	"presenter/storage"
)

// MaxUploadSize is the largest accepted audio upload, in bytes (200MB).
const MaxUploadSize = 200 << 20

var (
	// ErrUnsupportedFormat is returned when the content's signature or extension
	// doesn't match any accepted audio format (MP3, WAV, OGG, FLAC, M4A, AAC, WebM).
	ErrUnsupportedFormat = errors.New("unsupported audio format")
	// ErrTooLarge is returned when the content exceeds MaxUploadSize.
	ErrTooLarge = errors.New("audio exceeds the maximum upload size")
	// ErrInvalidName is returned when name contains a path separator or "..".
	ErrInvalidName = errors.New("invalid audio name")
	// ErrNotFound is returned by ContentPath or Delete when the audio doesn't exist.
	ErrNotFound = errors.New("audio not found")
)

func audiosDir() string { return storage.BasePath() + "audios/" }

// validateName rejects names that could escape the audios directory.
func validateName(name string) error {
	if name == "" || strings.ContainsAny(name, `/\`) || strings.Contains(name, "..") {
		return ErrInvalidName
	}
	return nil
}

func validateUploadID(uploadID string) error {
	if uploadID == "" || len(uploadID) > 64 {
		return ErrInvalidName
	}
	for _, r := range uploadID {
		isAlphaNum := (r >= 'a' && r <= 'z') || (r >= 'A' && r <= 'Z') || (r >= '0' && r <= '9')
		if !isAlphaNum && r != '-' && r != '_' {
			return ErrInvalidName
		}
	}
	return nil
}

// sniffFormat inspects initial bytes and filename to verify if it is an accepted audio format.
func sniffFormat(data []byte, filename string) (string, error) {
	// MP3 with ID3v2 header
	if bytes.HasPrefix(data, []byte("ID3")) {
		return "mp3", nil
	}

	// MP3 raw MPEG frame sync (11 bits set) or ADTS AAC sync
	if len(data) >= 2 && data[0] == 0xFF && (data[1]&0xE0) == 0xE0 {
		ext := strings.ToLower(filepath.Ext(filename))
		if ext == ".aac" {
			return "aac", nil
		}
		return "mp3", nil
	}

	// WAV: RIFF....WAVE
	if len(data) >= 12 && bytes.Equal(data[0:4], []byte("RIFF")) && bytes.Equal(data[8:12], []byte("WAVE")) {
		return "wav", nil
	}

	// OGG / Opus / Vorbis: "OggS"
	if bytes.HasPrefix(data, []byte("OggS")) {
		return "ogg", nil
	}

	// FLAC: "fLaC"
	if bytes.HasPrefix(data, []byte("fLaC")) {
		return "flac", nil
	}

	// M4A / MP4 audio: "ftyp" box
	if len(data) >= 8 && bytes.Contains(data[:min(len(data), 64)], []byte("ftyp")) {
		return "m4a", nil
	}

	// WebM / Matroska audio: EBML header \x1A\x45\xDF\xA3
	if bytes.HasPrefix(data, []byte{0x1A, 0x45, 0xDF, 0xA3}) {
		return "webm", nil
	}

	// Fallback to extension check if data is non-empty
	if len(data) > 0 {
		ext := strings.ToLower(filepath.Ext(filename))
		switch ext {
		case ".mp3":
			return "mp3", nil
		case ".wav":
			return "wav", nil
		case ".ogg", ".oga", ".opus":
			return "ogg", nil
		case ".flac":
			return "flac", nil
		case ".m4a":
			return "m4a", nil
		case ".aac":
			return "aac", nil
		case ".webm":
			return "webm", nil
		}
	}

	return "", ErrUnsupportedFormat
}

// Save validates content (name, format, size) and writes it to disk under name.
func Save(name string, content io.Reader) (string, error) {
	if err := validateName(name); err != nil {
		return "", err
	}

	headerBuf := make([]byte, 512)
	n, err := io.ReadFull(content, headerBuf)
	if err != nil && err != io.EOF && err != io.ErrUnexpectedEOF {
		return "", fmt.Errorf("reading upload header: %w", err)
	}
	header := headerBuf[:n]
	if len(header) == 0 {
		return "", ErrUnsupportedFormat
	}

	if _, err := sniffFormat(header, name); err != nil {
		return "", err
	}

	if _, err := fsutil.CreateFolder(audiosDir()); err != nil {
		return "", fmt.Errorf("creating audios dir: %w", err)
	}

	destPath := audiosDir() + name
	tempPath := destPath + ".tmp"

	file, err := os.OpenFile(tempPath, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, 0644)
	if err != nil {
		return "", fmt.Errorf("creating audio file: %w", err)
	}

	defer func() {
		file.Close()
		_ = os.Remove(tempPath)
	}()

	if _, err := file.Write(header); err != nil {
		return "", fmt.Errorf("writing audio header: %w", err)
	}

	remainingLimit := int64(MaxUploadSize - len(header))
	limitedReader := io.LimitReader(content, remainingLimit+1)
	written, err := io.Copy(file, limitedReader)
	if err != nil {
		return "", fmt.Errorf("writing audio content: %w", err)
	}

	if int64(len(header))+written > MaxUploadSize {
		return "", ErrTooLarge
	}

	if err := file.Close(); err != nil {
		return "", fmt.Errorf("closing audio file: %w", err)
	}

	if err := os.Rename(tempPath, destPath); err != nil {
		return "", fmt.Errorf("finalizing audio file: %w", err)
	}

	return name, nil
}

// SaveChunk appends a chunk to a temporary file and finalizes it on the last chunk.
// It validates the audio format on chunk 0 and enforces MaxUploadSize across all chunks.
func SaveChunk(uploadID, name string, chunkIndex, totalChunks int, content io.Reader) (string, bool, error) {
	if err := validateUploadID(uploadID); err != nil {
		return "", false, err
	}
	if err := validateName(name); err != nil {
		return "", false, err
	}
	if totalChunks <= 0 || chunkIndex < 0 || chunkIndex >= totalChunks {
		return "", false, fmt.Errorf("invalid chunk index %d/%d", chunkIndex, totalChunks)
	}

	if _, err := fsutil.CreateFolder(audiosDir()); err != nil {
		return "", false, fmt.Errorf("creating audios dir: %w", err)
	}

	tempPath := fmt.Sprintf("%s%s.%s.chunk.tmp", audiosDir(), name, uploadID)
	destPath := audiosDir() + name

	var currentSize int64
	flags := os.O_CREATE | os.O_WRONLY
	if chunkIndex == 0 {
		flags |= os.O_TRUNC
	} else {
		info, err := os.Stat(tempPath)
		if err != nil {
			return "", false, fmt.Errorf("missing initial chunk: %w", err)
		}
		currentSize = info.Size()
		flags |= os.O_APPEND
	}

	if chunkIndex == 0 {
		headerBuf := make([]byte, 512)
		n, err := io.ReadFull(content, headerBuf)
		if err != nil && err != io.EOF && err != io.ErrUnexpectedEOF {
			return "", false, fmt.Errorf("reading chunk header: %w", err)
		}
		header := headerBuf[:n]
		if len(header) == 0 {
			return "", false, ErrUnsupportedFormat
		}
		if _, err := sniffFormat(header, name); err != nil {
			return "", false, err
		}

		file, err := os.OpenFile(tempPath, flags, 0644)
		if err != nil {
			return "", false, fmt.Errorf("creating chunk temp file: %w", err)
		}
		if _, err := file.Write(header); err != nil {
			file.Close()
			_ = os.Remove(tempPath)
			return "", false, fmt.Errorf("writing chunk header: %w", err)
		}

		remainingLimit := int64(MaxUploadSize - len(header))
		written, err := io.Copy(file, io.LimitReader(content, remainingLimit+1))
		closeErr := file.Close()
		if err != nil {
			_ = os.Remove(tempPath)
			return "", false, fmt.Errorf("writing chunk content: %w", err)
		}
		if closeErr != nil {
			_ = os.Remove(tempPath)
			return "", false, fmt.Errorf("closing chunk temp file: %w", closeErr)
		}
		if int64(len(header))+written > MaxUploadSize {
			_ = os.Remove(tempPath)
			return "", false, ErrTooLarge
		}
	} else {
		file, err := os.OpenFile(tempPath, flags, 0644)
		if err != nil {
			return "", false, fmt.Errorf("opening chunk temp file: %w", err)
		}
		remainingLimit := int64(MaxUploadSize) - currentSize
		if remainingLimit < 0 {
			file.Close()
			_ = os.Remove(tempPath)
			return "", false, ErrTooLarge
		}
		written, err := io.Copy(file, io.LimitReader(content, remainingLimit+1))
		closeErr := file.Close()
		if err != nil {
			_ = os.Remove(tempPath)
			return "", false, fmt.Errorf("appending chunk content: %w", err)
		}
		if closeErr != nil {
			_ = os.Remove(tempPath)
			return "", false, fmt.Errorf("closing chunk temp file: %w", closeErr)
		}
		if currentSize+written > MaxUploadSize {
			_ = os.Remove(tempPath)
			return "", false, ErrTooLarge
		}
	}

	if chunkIndex == totalChunks-1 {
		if err := os.Rename(tempPath, destPath); err != nil {
			_ = os.Remove(tempPath)
			return "", false, fmt.Errorf("finalizing chunked audio file: %w", err)
		}
		return name, true, nil
	}

	return name, false, nil
}

// List returns the names of saved audio files, sorted alphabetically (case-insensitive).
func List() ([]string, error) {
	entries, err := os.ReadDir(audiosDir())
	if err != nil {
		if os.IsNotExist(err) {
			return []string{}, nil
		}
		return nil, err
	}
	names := make([]string, 0, len(entries))
	for _, entry := range entries {
		if entry.IsDir() || strings.HasSuffix(entry.Name(), ".tmp") {
			continue
		}
		names = append(names, entry.Name())
	}
	sort.Slice(names, func(i, j int) bool {
		lowerI := strings.ToLower(names[i])
		lowerJ := strings.ToLower(names[j])
		if lowerI == lowerJ {
			return names[i] < names[j]
		}
		return lowerI < lowerJ
	})
	return names, nil
}

// ContentPath returns the on-disk path of the audio named name,
// or ErrNotFound if it doesn't exist.
func ContentPath(name string) (string, error) {
	if err := validateName(name); err != nil {
		return "", err
	}
	path := audiosDir() + name
	exists, err := fsutil.PathExists(path)
	if err != nil {
		return "", err
	}
	if !exists {
		return "", ErrNotFound
	}
	return path, nil
}

// Delete removes a saved audio file from disk.
func Delete(name string) error {
	if err := validateName(name); err != nil {
		return err
	}
	path := audiosDir() + name
	exists, err := fsutil.PathExists(path)
	if err != nil {
		return err
	}
	if !exists {
		return ErrNotFound
	}
	return os.Remove(path)
}
