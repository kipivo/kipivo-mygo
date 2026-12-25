package host

import (
	"encoding/json"
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"syscall"
)

const exeSuffix = ""
const sandboxAvailable = true

func openPrivate(path string) (*os.File, error) {
	return os.OpenFile(path, os.O_RDONLY|syscall.O_NOFOLLOW|syscall.O_NONBLOCK, 0)
}
func singleLink(_ *os.File, i os.FileInfo) bool   { return i.Sys().(*syscall.Stat_t).Nlink == 1 }
func unlinkedFile(_ *os.File, i os.FileInfo) bool { return i.Sys().(*syscall.Stat_t).Nlink == 0 }
func privateFile(f *os.File, i os.FileInfo) bool {
	return i.Mode().Perm()&0077 == 0 && singleLink(f, i) && i.Sys().(*syscall.Stat_t).Uid == uint32(os.Geteuid())
}
func openProjectFile(root *os.Root, name string) (*os.File, error) {
	return root.OpenFile(name, os.O_RDONLY|syscall.O_NOFOLLOW|syscall.O_NONBLOCK, 0)
}
func groupProcess(cmd *exec.Cmd) { cmd.SysProcAttr = &syscall.SysProcAttr{Setpgid: true} }
func killGroup(p *os.Process) error {
	err := syscall.Kill(-p.Pid, syscall.SIGKILL)
	if err == syscall.ESRCH {
		return os.ErrProcessDone
	}
	return err
}
func detach(cmd *exec.Cmd)         { cmd.SysProcAttr = &syscall.SysProcAttr{Setsid: true} }
func hostBinary(dir string) string { return filepath.Join(dir, "Contents", "MacOS", "Kipivo MyGo") }
func serviceEnv(root string) []string {
	return []string{"HOME=" + root, "PATH=/usr/bin:/bin", "CFFIXED_USER_HOME=" + root}
}
func ensureProfile(path string) error {
	if !filepath.IsAbs(path) {
		return errConfig
	}
	for _, dir := range []string{filepath.Dir(path), path} {
		if err := ensureSubdir(dir); err != nil {
			return err
		}
	}
	return nil
}

func ensureSubdir(dir string) error {
	if !filepath.IsAbs(dir) {
		return errConfig
	}
	if err := os.Mkdir(dir, 0700); err != nil && !errors.Is(err, os.ErrExist) {
		return errConfig
	}
	info, err := os.Lstat(dir)
	if err != nil || !info.IsDir() || info.Mode().Perm()&0077 != 0 || info.Sys().(*syscall.Stat_t).Uid != uint32(os.Geteuid()) {
		return errConfig
	}
	return nil
}

func executable(path string) bool {
	if !filepath.IsAbs(path) {
		return false
	}
	info, err := os.Lstat(path)
	return err == nil && info.Mode().IsRegular() && info.Mode().Perm()&0111 != 0
}

func fileLock(path string, wait bool) (func(), error) {
	f, err := os.OpenFile(path, os.O_CREATE|os.O_RDWR|syscall.O_NOFOLLOW, 0600)
	if err != nil {
		return nil, errStore
	}
	flags := syscall.LOCK_EX
	if !wait {
		flags |= syscall.LOCK_NB
	}
	if err = syscall.Flock(int(f.Fd()), flags); err != nil {
		f.Close()
		return nil, errBusy
	}
	return func() { _ = f.Close() }, nil
}

func (i identity) key() string {
	if i.info == nil {
		return ""
	}
	st := i.info.Sys().(*syscall.Stat_t)
	b, _ := json.Marshal([]any{i.path, st.Dev, st.Ino, st.Birthtimespec})
	return fingerprint(b)
}

func serviceTarget(app string) string { return hostBinary(filepath.Dir(app)) }
