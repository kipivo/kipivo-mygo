package window

import (
	"context"
	"io/fs"
	"os"

	"github.com/egoist/mygo"
)

// Stream is the streaming parameter of a bound method. MyGo's binder reads
// method signatures by reflection and accepts only its own concrete channel
// type, so this stays an alias rather than an interface: a different runtime
// replaces this line and the shell methods that carry it.
type Stream[T any] = mygo.Channel[T]

// New returns the MyGo runtime. devPort is the Vite port a development build
// may load; release builds ignore it.
func New(devPort string) App { return runtime{devPort: devPort} }

// CheckProductionBuild runs only in the short-lived packaging probe. MyGo
// also accepts an environment override, which must not mask a missing linker flag.
func CheckProductionBuild() bool {
	return os.Unsetenv("MYGO_ENV") == nil && !mygo.IsDev()
}

// Native returns the runtime's system dialogs. appTitle names the prompt the
// way the application is named.
func Native(appTitle string) Dialogs { return native{appTitle: appTitle} }

type runtime struct{ devPort string }

func (runtime) Name(name string)        { mygo.App.SetName(name) }
func (runtime) Version(version string)  { mygo.App.SetVersion(version) }
func (runtime) Bind(surface any)        { mygo.Bind(surface) }
func (runtime) Ready(fn func())         { mygo.App.WhenReady(fn) }
func (runtime) Quit()                   { mygo.App.Quit() }
func (runtime) Assets(site fs.FS) error { mygo.SetFrontend(site); return nil }

func (r runtime) Run() error {
	// Only a development binary compiled by scripts/dev.mjs may use Vite, and
	// the WebView never supplies the address.
	_ = os.Unsetenv("MYGO_DEV_URL")
	if mygo.IsDev() && r.devPort != "" {
		_ = os.Setenv("MYGO_DEV_URL", "http://127.0.0.1:"+r.devPort)
	}
	return mygo.App.Run()
}

func (runtime) Open(options Options) (Window, error) {
	return webview{w: mygo.NewWindow(windowOptions(options))}, nil
}

// windowOptions maps Kipivo's window to the runtime's. It stays separate from
// Open so tests can check the mapping without a display.
func windowOptions(o Options) mygo.WindowOptions {
	opts := mygo.WindowOptions{
		Title: o.Title, Width: o.Width, Height: o.Height,
		MinWidth: o.MinWidth, MinHeight: o.MinHeight, Hidden: o.Hidden,
		TitleBarHeight: o.TitleBarHeight, BackgroundColor: o.Background,
		Page: mygo.PageOptions{DevTools: mygo.DevToolsDisabled},
	}
	if o.DevTools {
		opts.Page.DevTools = mygo.DevToolsEnabled
	}
	if o.InsetTitleBar {
		opts.TitleBarStyle = mygo.TitleBarHiddenInset
		opts.TrafficLightPosition = &mygo.Point{X: o.InsetX, Y: o.InsetY}
	}
	return opts
}

type webview struct{ w *mygo.Window }

func (v webview) Load(path string) error { return v.w.Page().LoadURL(path) }
func (v webview) LoadDocument(html, base string) error {
	v.w.Page().LoadHTML(html, base)
	return nil
}

func (v webview) RefuseNavigation() {
	page := v.w.Page()
	page.OnWillNavigate(func(e *mygo.NavigateEvent) { e.PreventDefault() })
	page.SetWindowOpenHandler(func(mygo.WindowOpenRequest) *mygo.WindowOptions { return nil })
}

func (v webview) Evaluate(ctx context.Context, script string) (any, error) {
	return v.w.Page().EvalContext(ctx, script)
}

func (v webview) SetSize(width, height int) { v.w.SetSize(width, height) }

func (v webview) Focus() { v.w.Focus() }

func (v webview) CapturePage() ([]byte, error) { return v.w.CapturePage() }

type native struct{ appTitle string }

func (n native) Open(ctx context.Context, folder bool, title string) (string, error) {
	paths, err := mygo.Dialog.Open(mygo.OpenDialogOptions{
		Parent: mygo.CallerWindow(ctx), Directory: folder, Title: title,
	})
	if err != nil || len(paths) != 1 {
		return "", err
	}
	return paths[0], nil
}

func (n native) Ask(ctx context.Context, title, detail, accept, cancel string) (bool, error) {
	result, err := mygo.Dialog.Message(mygo.MessageOptions{
		Parent: mygo.CallerWindow(ctx), Type: mygo.MessageWarning,
		Title: n.appTitle, Message: title, Detail: detail,
		Buttons: []string{cancel, accept}, CancelButton: 0, DefaultButton: 0,
	})
	if err != nil || ctx.Err() != nil {
		return false, err
	}
	return result.Button == 1, nil
}

func (native) OpenExternal(url string) error { return mygo.Shell.OpenExternal(url) }
