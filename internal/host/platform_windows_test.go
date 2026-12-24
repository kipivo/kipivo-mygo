package host

import (
	"bytes"
	"context"
	"encoding/base64"
	"errors"
	"os"
	"path/filepath"
	"testing"
	"time"
)

func TestWindowsProfile(t *testing.T) {
	profile := filepath.Join(t.TempDir(), ".kipivo-mygo", "desktop")
	if err := ensureProfile(profile); err != nil {
		t.Fatal(err)
	}
	name := filepath.Join(profile, "test.json")
	if err := atomicFile(name, []byte("hello")); err != nil {
		t.Fatal(err)
	}
	if data, err := loadPrivate(name, 10); err != nil || string(data) != "hello" {
		t.Fatalf("private read: %v", err)
	}
	if err := os.Link(name, name+".alias"); err != nil {
		t.Fatal(err)
	}
	if _, err := loadPrivate(name, 10); err == nil {
		t.Fatal("accepted a hard link")
	}
	path := filepath.Join(profile, "test.lock")
	release, err := fileLock(path, false)
	if err != nil {
		t.Fatal(err)
	}
	defer release()
	if _, err := fileLock(path, false); !errors.Is(err, errBusy) {
		t.Fatalf("lock conflict: %v", err)
	}
	if sandboxAvailable {
		t.Fatal("must not offer unsandboxed ACP commands")
	}
}

func TestWindowsTerminal(t *testing.T) {
	spec := shellSpec{dir: t.TempDir(), program: defaultShell(), size: TerminalRequest{Cols: 100, Rows: 30}.size()}
	s, err := spec.launch()
	if err != nil {
		t.Fatal(err)
	}
	defer s.close()
	if err := s.resize(TerminalRequest{Cols: 84, Rows: 26}.size()); err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithTimeout(t.Context(), 20*time.Second)
	defer cancel()
	var output bytes.Buffer
	sent := false
	for {
		reply, err := s.poll(ctx)
		if err != nil || reply.Ended {
			t.Fatalf("no response from PowerShell: %v", err)
		}
		data, err := base64.StdEncoding.DecodeString(reply.Data)
		if err != nil {
			t.Fatal(err)
		}
		output.Write(data)
		if !sent && bytes.Contains(output.Bytes(), []byte("PS ")) {
			if err := s.write("Write-Output ('kipivo-' + 'terminal')\r"); err != nil {
				t.Fatal(err)
			}
			sent = true
		}
		if bytes.Contains(output.Bytes(), []byte("kipivo-terminal")) {
			return
		}
	}
}
