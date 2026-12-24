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
	// Act like xterm. A headless client must answer terminal probes before
	// PowerShell will accept a command. Do not assume a particular prompt.
	queries := []struct {
		request, reply string
		seen           int
	}{
		{"\x1b[6n", "\x1b[1;1R", 0},
		{"\x1b[c", "\x1b[?1;2c", 0},
		{"\x1b[0c", "\x1b[?1;2c", 0},
	}
	sent := false
	for {
		reply, err := s.poll(ctx)
		if err != nil || reply.Ended {
			t.Fatalf("PowerShell failed (input sent %t, %d bytes, ended %t): %v, first control bytes %q", sent, output.Len(), reply.Ended, err, output.Bytes()[:min(32, output.Len())])
		}
		data, err := base64.StdEncoding.DecodeString(reply.Data)
		if err != nil {
			t.Fatal(err)
		}
		output.Write(data)
		for i := range queries {
			q := &queries[i]
			for count := bytes.Count(output.Bytes(), []byte(q.request)); q.seen < count; q.seen++ {
				if err := s.write(q.reply); err != nil {
					t.Fatal(err)
				}
			}
		}
		if !sent && (bytes.Contains(output.Bytes(), []byte(">")) || len(data) == 0) {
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
