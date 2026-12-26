package main

import (
	"debug/elf"
	"os"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
	"testing"
)

// The same check runs against the Linux CI build and the relocated release.
// Inspect version requirements, not arbitrary GLIBC strings in bundled data.
func TestTerminalLinuxABI(t *testing.T) {
	if runtime.GOOS != "linux" {
		t.Skip("Linux ELF packages only")
	}
	exe := os.Getenv("KIPIVO_TEST_CLI")
	if exe == "" {
		t.Skip("set KIPIVO_TEST_CLI to the packaged CLI")
	}
	for _, name := range []string{"kipivo", "Helpers/kipivo-agent", "Helpers/kipivo-core", "Helpers/rg"} {
		t.Run(name, func(t *testing.T) {
			bin, err := elf.Open(filepath.Join(filepath.Dir(exe), name))
			if err != nil {
				t.Fatal(err)
			}
			defer bin.Close()
			if bin.SectionByType(elf.SHT_DYNAMIC) == nil {
				return // Statically linked.
			}
			deps, err := bin.DynamicVersionNeeds()
			if err != nil {
				t.Fatal(err)
			}
			for _, lib := range deps {
				for _, v := range lib.Needs {
					if strings.HasPrefix(v.Dep, "GLIBC_") && !supportsGLIBC(v.Dep) {
						t.Errorf("%s requires %s from %s, exceeding the glibc 2.34 baseline", name, v.Dep, lib.Name)
					}
				}
			}
		})
	}
}

// Fail closed for non-numeric ABI tags such as GLIBC_ABI_DT_RELR.
func supportsGLIBC(tag string) bool {
	v, ok := strings.CutPrefix(tag, "GLIBC_")
	parts := strings.Split(v, ".")
	if !ok || len(parts) < 2 || len(parts) > 3 {
		return false
	}
	var version [3]uint64
	for i, part := range parts {
		n, err := strconv.ParseUint(part, 10, 32)
		if err != nil {
			return false
		}
		version[i] = n
	}
	return version[0] == 2 && (version[1] < 34 || version[1] == 34 && version[2] == 0)
}

func TestGLIBCBaseline(t *testing.T) {
	for tag, allowed := range map[string]bool{
		"GLIBC_2.2.5": true, "GLIBC_2.9": true, "GLIBC_2.34": true, "GLIBC_2.34.0": true,
		"GLIBC_2.34.1": false, "GLIBC_2.35": false, "GLIBC_2.100": false, "GLIBC_3.0": false,
		"GLIBC_PRIVATE": false, "GLIBC_ABI_DT_RELR": false, "GLIBC_2.x": false,
	} {
		if supportsGLIBC(tag) != allowed {
			t.Errorf("unexpected compatibility for %s", tag)
		}
	}
}
