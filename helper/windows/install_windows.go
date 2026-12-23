package main

import (
	"archive/zip"
	"bytes"
	"crypto/sha256"
	_ "embed"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"runtime"
	"strings"
	"syscall"
	"time"

	"golang.org/x/sys/windows"
	"golang.org/x/sys/windows/registry"
)

// The files that install a release when nothing is installed yet.
// package-helper.mjs generates this archive in the build directory.
//
//go:embed lib.zip
var payload []byte

const title = "Giraffe Studio"

var ptr = windows.StringToUTF16Ptr

func message(text string, style uint32) int32 {
	reply, _ := windows.MessageBox(0, ptr(text), ptr(title), style)
	return reply
}
func hidden(name string, args ...string) *exec.Cmd {
	cmd := exec.Command(name, args...)
	cmd.SysProcAttr = &syscall.SysProcAttr{HideWindow: true}
	return cmd
}
func unpack(archive []byte, dir string) error {
	zr, err := zip.NewReader(bytes.NewReader(archive), int64(len(archive)))
	if err != nil {
		return err
	}
	for _, item := range zr.File {
		name := filepath.FromSlash(strings.TrimSuffix(item.Name, "/"))
		if !filepath.IsLocal(name) {
			return fmt.Errorf("invalid archive path")
		}
		dest := filepath.Join(dir, name)
		if item.FileInfo().IsDir() {
			if err := os.MkdirAll(dest, 0700); err != nil {
				return err
			}
			continue
		}
		if err := os.MkdirAll(filepath.Dir(dest), 0700); err != nil {
			return err
		}
		in, err := item.Open()
		if err != nil {
			return err
		}
		out, err := os.Create(dest)
		if err != nil {
			in.Close()
			return err
		}
		_, err = io.Copy(out, in)
		in.Close()
		closeErr := out.Close()
		if err != nil {
			return err
		}
		if closeErr != nil {
			return closeErr
		}
	}
	return nil
}
func download(url, sum, dir string) error {
	client := &http.Client{Timeout: 10 * time.Minute}
	r, err := client.Get(url)
	if err != nil {
		return err
	}
	defer r.Body.Close()
	if r.StatusCode != 200 {
		return fmt.Errorf("다운로드 실패 (%d)", r.StatusCode)
	}
	b, err := io.ReadAll(io.LimitReader(r.Body, 150<<20))
	if err != nil {
		return err
	}
	if fmt.Sprintf("%x", sha256.Sum256(b)) != sum {
		return fmt.Errorf("다운로드한 도구의 체크섬이 다릅니다")
	}
	return unpack(b, dir)
}
func setRegistry(path, name, value string) error {
	key, _, err := registry.CreateKey(registry.CURRENT_USER, path, registry.SET_VALUE)
	if err != nil {
		return err
	}
	defer key.Close()
	return key.SetStringValue(name, value)
}

type release struct {
	ID   string `json:"id"`
	Node string `json:"node"`
}

// helper/installation.mjs owns this file and the folders it names.
func current(root string) (release, string, bool) {
	var r release
	data, err := os.ReadFile(filepath.Join(root, "current.json"))
	if err != nil || json.Unmarshal(data, &r) != nil || r.ID == "" {
		return r, "", false
	}
	return r, filepath.Join(root, "releases", r.ID), true
}

// Installs Node if it is missing and lets release.mjs do the rest.
func install(root string) error {
	lib := filepath.Join(root, "installer")
	if err := os.RemoveAll(lib); err != nil {
		return err
	}
	if err := unpack(payload, lib); err != nil {
		return err
	}
	var tools struct {
		Node struct {
			Version string
			Windows struct{ URL, SHA256 string }
		}
	}
	data, err := os.ReadFile(filepath.Join(lib, "helper", "tools.json"))
	if err != nil {
		return err
	}
	if err = json.Unmarshal(data, &tools); err != nil {
		return err
	}
	if _, _, ok := current(root); !ok {
		// The first launch shows what it is doing while it downloads Blender.
		kernel := windows.NewLazySystemDLL("kernel32.dll")
		kernel.NewProc("AllocConsole").Call()
		kernel.NewProc("SetConsoleOutputCP").Call(65001)
		defer kernel.NewProc("FreeConsole").Call()
	}
	// Without a console, e.g. while updating, the output goes nowhere.
	console, err := os.OpenFile("CONOUT$", os.O_WRONLY, 0)
	if err == nil {
		defer console.Close()
		fmt.Fprintln(console, "Giraffe Studio를 준비하고 있습니다. 끝나면 스튜디오가 저절로 열립니다.")
	}
	node := filepath.Join(root, "parts", "node-"+tools.Node.Version)
	if _, err := os.Stat(filepath.Join(node, "ready")); os.IsNotExist(err) {
		partial := node + ".partial"
		for _, dir := range []string{node, partial} {
			if err := os.RemoveAll(dir); err != nil {
				return err
			}
		}
		if err := download(tools.Node.Windows.URL, tools.Node.Windows.SHA256, partial); err != nil {
			return fmt.Errorf("실행 도구를 내려받지 못했습니다. 인터넷 연결을 확인하고 다시 여세요. (%v)", err)
		}
		// The archive holds one folder named after the version.
		inner, err := filepath.Glob(filepath.Join(partial, "node-*"))
		if err != nil || len(inner) != 1 {
			return fmt.Errorf("내려받은 실행 도구가 올바르지 않습니다. 다시 여세요.")
		}
		// Virus scanners hold on to files that were just written.
		for n := 0; ; n++ {
			if err = os.Rename(inner[0], node); err == nil {
				break
			}
			if n == 20 {
				return err
			}
			time.Sleep(500 * time.Millisecond)
		}
		os.RemoveAll(partial)
		if err = os.WriteFile(filepath.Join(node, "ready"), nil, 0600); err != nil {
			return err
		}
	}
	cmd := hidden(filepath.Join(node, "node.exe"), filepath.Join(lib, "helper", "release.mjs"), root)
	cmd.Dir = lib
	var errors bytes.Buffer
	cmd.Stderr = &errors
	if console != nil {
		cmd.Stdout = console
		cmd.Stderr = io.MultiWriter(&errors, console)
	}
	if err := cmd.Run(); err != nil {
		lines := strings.Split(strings.TrimSpace(errors.String()), "\n")
		return fmt.Errorf("%s", strings.TrimSpace(lines[len(lines)-1]))
	}
	return nil
}

// Windows passes the clicked link after --url. Only these exact links change what
// the launcher does: "start" for a paired studio tab, and "pair" with the code of
// a tab that wants the key. Anything else opens the studio.
var pairLink = regexp.MustCompile(`^giraffe-studio://pair/([0-9a-f]{64})/?$`)

func fromLink(args []string) (tab bool, code string) {
	if len(args) != 2 || args[0] != "--url" {
		return false, ""
	}
	if match := pairLink.FindStringSubmatch(args[1]); match != nil {
		return true, match[1]
	}
	return strings.TrimSuffix(args[1], "/") == "giraffe-studio://start", ""
}

func launch() error {
	if len(os.Args) > 1 && os.Args[1] == "--worker" {
		return worker(os.Args[2:])
	}
	if len(os.Args) > 1 && os.Args[1] == "--prepare" {
		return prepareSandbox()
	}
	// A studio tab only needs the helper running; it finds it by itself.
	tab, code := fromLink(os.Args[1:])
	background := tab || (len(os.Args) > 1 && os.Args[1] == "--login")
	root := filepath.Join(os.Getenv("LOCALAPPDATA"), "Living Like A Giraffe")
	if err := os.MkdirAll(root, 0700); err != nil {
		return err
	}
	runtime.LockOSThread()
	defer runtime.UnlockOSThread()
	lock, err := windows.CreateMutex(nil, false, ptr(`Local\LivingLikeAGiraffeSetup`))
	if err != nil && err != windows.ERROR_ALREADY_EXISTS {
		return err
	}
	defer windows.CloseHandle(lock)
	wait, err := windows.WaitForSingleObject(lock, 20*60*1000)
	if err != nil || (wait != windows.WAIT_OBJECT_0 && wait != windows.WAIT_ABANDONED) {
		return fmt.Errorf("다른 설치가 진행 중입니다")
	}
	defer windows.ReleaseMutex(lock)
	// Opening the app by hand also repairs or updates it. A link or the login
	// only starts it, and without a connection the installed release still does.
	_, _, ok := current(root)
	var failed error
	if !background || !ok {
		if failed = install(root); failed != nil && !ok {
			return failed
		}
	}
	now, dir, ok := current(root)
	if !ok {
		return fmt.Errorf("도우미를 설치하지 못했습니다. 다시 열어 주세요.")
	}
	installed := filepath.Join(root, title+".exe")
	const scheme = `Software\Classes\giraffe-studio`
	if err = setRegistry(scheme, "", "URL:Giraffe Studio"); err != nil {
		return err
	}
	if err = setRegistry(scheme, "URL Protocol", ""); err != nil {
		return err
	}
	if err = setRegistry(scheme+`\shell\open\command`, "", windows.ComposeCommandLine([]string{installed, "--url"})+` "%1"`); err != nil {
		return err
	}
	start := func() ([]byte, error) {
		cmd := hidden(now.Node, "helper/launch.mjs", root, code)
		cmd.Dir = dir
		return cmd.Output()
	}
	link, err := start()
	if err != nil && background {
		// A release that no longer starts is replaced by the one being served.
		if failed = install(root); failed == nil {
			now, dir, _ = current(root)
			link, err = start()
		}
	}
	if err != nil && failed != nil {
		return failed
	}
	if err != nil {
		return fmt.Errorf("도우미가 응답하지 않습니다. 컴퓨터를 다시 시작한 뒤 열어 주세요.")
	}
	// Starting with Windows is set up once. Turning it off in Task Manager or
	// having declined before stays respected.
	const loginKey = `Software\Microsoft\Windows\CurrentVersion\Run`
	choice := filepath.Join(root, "login-choice")
	chosen, err := os.ReadFile(choice)
	if os.IsNotExist(err) || string(chosen) == "on" {
		if err = setRegistry(loginKey, title, windows.ComposeCommandLine([]string{installed, "--login"})); err != nil {
			return err
		}
		if err = os.WriteFile(choice, []byte("on"), 0600); err != nil {
			return err
		}
	}
	if background {
		return nil
	}
	return windows.ShellExecute(0, ptr("open"), ptr(string(link)), nil, nil, 1)
}
func main() {
	if err := launch(); err != nil {
		if len(os.Args) > 1 && (os.Args[1] == "--worker" || os.Args[1] == "--prepare") {
			fmt.Fprintln(os.Stderr, "Error:", err)
		} else {
			message(err.Error(), 16)
		}
		os.Exit(1)
	}
}
