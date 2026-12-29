package audios

import (
	"bytes"
	"errors"
	"os"
	"path/filepath"
	"testing"

	"presenter/storage"
)

func withTempBasePath(t *testing.T) string {
	t.Helper()
	dir := t.TempDir()
	prev := storage.BasePath()
	storage.SetBasePath(dir + string(filepath.Separator))
	t.Cleanup(func() {
		storage.SetBasePath(prev)
	})
	return dir
}

func TestSaveListContentPathAndDelete(t *testing.T) {
	withTempBasePath(t)

	mp3Header := []byte("ID3\x03\x00\x00\x00\x00\x00\x00dummy-mp3-data")
	wavHeader := append([]byte("RIFF\x24\x00\x00\x00WAVEfmt "), make([]byte, 16)...)

	if _, err := Save("zeta.mp3", bytes.NewReader(mp3Header)); err != nil {
		t.Fatalf("Save mp3 failed: %v", err)
	}
	if _, err := Save("Alfa.wav", bytes.NewReader(wavHeader)); err != nil {
		t.Fatalf("Save wav failed: %v", err)
	}

	names, err := List()
	if err != nil {
		t.Fatalf("List failed: %v", err)
	}
	if len(names) != 2 || names[0] != "Alfa.wav" || names[1] != "zeta.mp3" {
		t.Fatalf("List = %v, want [Alfa.wav zeta.mp3]", names)
	}

	path, err := ContentPath("zeta.mp3")
	if err != nil {
		t.Fatalf("ContentPath failed: %v", err)
	}
	if _, err := os.Stat(path); err != nil {
		t.Fatalf("Stat(%q) failed: %v", path, err)
	}

	if err := Delete("zeta.mp3"); err != nil {
		t.Fatalf("Delete failed: %v", err)
	}
	if _, err := ContentPath("zeta.mp3"); !errors.Is(err, ErrNotFound) {
		t.Fatalf("ContentPath after Delete = %v, want ErrNotFound", err)
	}
}

func TestSaveRejectsInvalidNamesAndUnsupportedFormat(t *testing.T) {
	withTempBasePath(t)

	if _, err := Save("../evil.mp3", bytes.NewReader([]byte("ID3data"))); !errors.Is(err, ErrInvalidName) {
		t.Fatalf("Save traversal = %v, want ErrInvalidName", err)
	}
	if _, err := Save("notes.txt", bytes.NewReader([]byte("plain text"))); !errors.Is(err, ErrUnsupportedFormat) {
		t.Fatalf("Save txt = %v, want ErrUnsupportedFormat", err)
	}
	if _, err := Save("empty.mp3", bytes.NewReader(nil)); !errors.Is(err, ErrUnsupportedFormat) {
		t.Fatalf("Save empty = %v, want ErrUnsupportedFormat", err)
	}
}

func TestSaveChunkAssemblesFile(t *testing.T) {
	withTempBasePath(t)

	part1 := []byte("ID3\x03\x00\x00\x00\x00\x00\x00first-half-")
	part2 := []byte("second-half-data")

	name, done, err := SaveChunk("up-123", "hino.mp3", 0, 2, bytes.NewReader(part1))
	if err != nil || done || name != "hino.mp3" {
		t.Fatalf("SaveChunk 0 = (%q, %v, %v), want (hino.mp3, false, nil)", name, done, err)
	}

	name, done, err = SaveChunk("up-123", "hino.mp3", 1, 2, bytes.NewReader(part2))
	if err != nil || !done || name != "hino.mp3" {
		t.Fatalf("SaveChunk 1 = (%q, %v, %v), want (hino.mp3, true, nil)", name, done, err)
	}

	path, err := ContentPath("hino.mp3")
	if err != nil {
		t.Fatalf("ContentPath failed: %v", err)
	}
	got, err := os.ReadFile(path)
	if err != nil {
		t.Fatalf("ReadFile failed: %v", err)
	}
	want := append(part1, part2...)
	if !bytes.Equal(got, want) {
		t.Fatalf("assembled bytes = %q, want %q", got, want)
	}
}

func TestSaveWavLowerAndUpperCaseExtensions(t *testing.T) {
	withTempBasePath(t)

	wavData := append([]byte("RIFF\x24\x00\x00\x00WAVEfmt "), make([]byte, 32)...)

	for _, name := range []string{"teste.wav", "TESTE.WAV", "sem-header.WAV"} {
		payload := wavData
		if name == "sem-header.WAV" {
			payload = []byte("non-standard-wav-payload")
		}
		saved, err := Save(name, bytes.NewReader(payload))
		if err != nil {
			t.Fatalf("Save(%q) failed: %v", name, err)
		}
		if saved != name {
			t.Fatalf("Save(%q) = %q, want %q", name, saved, name)
		}
	}

	// Also verify chunked upload accepts .WAV
	if _, done, err := SaveChunk("up-wav", "grande.WAV", 0, 1, bytes.NewReader(wavData)); err != nil || !done {
		t.Fatalf("SaveChunk(.WAV) = (done=%v, err=%v), want (true, nil)", done, err)
	}
}
