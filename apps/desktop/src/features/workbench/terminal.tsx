import { useAppHotkeys, useFormatForDisplay, useHotkey } from "@tanstack/react-hotkeys";
import type { Terminal } from "@xterm/xterm";
import { Maximize2, Minimize2, Minus, Plus, RotateCw, SquareTerminal, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { useWorkspace } from "../../app/controller.js";
import { hasOpenDialog } from "../../app/hotkeys.js";
import { Desktop, type TerminalRequest, type TerminalReply } from "../../bindings.gen.js";
import { errorKey } from "../../i18n/index.js";
import "../../styles/terminal.css";

function shell(action: string, id: string, extra: Partial<TerminalRequest> = {}) {
  return Desktop.terminal({
    action,
    id,
    data: "",
    revision: 0,
    locale: "",
    cols: 80,
    rows: 24,
    ...extra,
  });
}
function release(id: string) {
  void shell("close", id).catch(() => undefined);
}

function Screen({
  id,
  visible,
  fontSize,
  ended,
}: {
  id: string;
  visible: boolean;
  fontSize: number;
  ended: () => void;
}) {
  const element = useRef<HTMLDivElement>(null);
  const current = useRef<Terminal>(null);
  const fitAddon = useRef<{ fit(): void } | null>(null);
  const initialFont = useRef(fontSize);
  const onEnded = useRef(ended);
  onEnded.current = ended;
  useEffect(() => {
    const container = element.current!;
    let active = true;
    let observer: ResizeObserver | undefined;
    let input = Promise.resolve();
    const finish = () => {
      if (active) {
        active = false;
        observer?.disconnect();
        if (current.current) current.current.options.disableStdin = true;
        onEnded.current();
      }
    };
    async function mount() {
      const [{ Terminal }, { FitAddon }] = await Promise.all([
        import("@xterm/xterm"),
        import("@xterm/addon-fit"),
        import("@xterm/xterm/css/xterm.css"),
      ]);
      if (!active) return;
      const term = new Terminal({
        fontFamily: "Menlo, monospace",
        fontSize: initialFont.current,
        scrollback: 4000,
        allowTransparency: false,
        cursorBlink: true,
        lineHeight: 1.15,
        theme: {
          background: "#1c1d1c",
          foreground: "#edece9",
          cursor: "#f18e5d",
          selectionBackground: "#535c60",
        },
      });
      current.current = term;
      const fit = new FitAddon();
      fitAddon.current = fit;
      term.loadAddon(fit);
      term.open(container);
      term.attachCustomKeyEventHandler((e) => !(e.code === "Backquote" && e.ctrlKey));
      term.onData((data) => {
        input = input
          .then(async () => {
            // Keep input in order and split large pastes on code point boundaries.
            let offset = 0;
            while (active && offset < data.length) {
              let end = Math.min(offset + 16000, data.length);
              const last = data[end - 1];
              if (end < data.length && last && /[\uD800-\uDBFF]/.test(last)) end--;
              await shell("write", id, { data: data.slice(offset, end) });
              offset = end;
            }
          })
          .catch(finish);
      });
      term.onResize(({ rows, cols }) => {
        if (active) void shell("resize", id, { rows, cols }).catch(finish);
      });
      observer = new ResizeObserver(() => {
        if (active && container.offsetWidth) fit.fit();
      });
      observer.observe(container);
      if (container.offsetWidth) {
        fit.fit();
        term.focus();
      }
      while (active) {
        const data = await shell("read", id);
        if (!active) break;
        if (data.ended) {
          finish();
          break;
        }
        if (data.data)
          await new Promise<void>((resolve) =>
            term.write(
              Uint8Array.from(atob(data.data), (c) => c.charCodeAt(0)),
              resolve,
            ),
          );
      }
    }
    void mount().catch(finish);
    return () => {
      active = false;
      observer?.disconnect();
      current.current?.dispose();
      current.current = null;
      fitAddon.current = null;
    };
  }, [id]);
  useEffect(() => {
    if (!current.current) return;
    current.current.options.fontSize = fontSize;
    if (element.current?.offsetWidth) fitAddon.current?.fit();
  }, [fontSize]);
  useEffect(() => {
    if (visible) current.current?.focus();
  }, [visible]);
  return <div className="terminal-screen" hidden={!visible} ref={element} />;
}

export function useShells(app: ReturnType<typeof useWorkspace>) {
  const [tabs, update] = useState<TerminalReply[]>([]);
  const [active, select] = useState("");
  const [visible, show] = useState(false);
  const [full, maximize] = useState(false);
  const [opening, busy] = useState(false);
  const lock = useRef(false);
  const list = useRef(tabs);
  list.current = tabs;
  const epoch = useRef(0);
  const { t, state, locale, fail } = app;
  useEffect(() => {
    const generation = ++epoch.current;
    update([]);
    select("");
    show(false);
    maximize(false);
    return () => {
      if (epoch.current === generation) {
        epoch.current++;
        list.current.forEach((tab) => release(tab.id));
      }
    };
  }, [app.shellEpoch]);
  async function add(replace?: string) {
    if (lock.current || !state || app.busy || (!replace && tabs.length >= 4)) return;
    lock.current = true;
    busy(true);
    fail(undefined);
    const generation = epoch.current;
    try {
      const tab = await shell("open", "", { revision: state.revision, locale });
      if (generation !== epoch.current) {
        release(tab.id);
        return;
      }
      update((before) => [...before.filter((b) => b.id !== replace), tab]);
      select(tab.id);
      show(true);
    } catch (err) {
      if (generation === epoch.current) fail(errorKey(err));
    } finally {
      busy(false);
      lock.current = false;
    }
  }
  function remove(id: string) {
    release(id);
    const next = tabs.filter((tab) => tab.id !== id);
    update(next);
    if (id === active) select(next.at(-1)?.id ?? "");
    if (!next.length) {
      show(false);
      maximize(false);
    }
  }
  function toggle() {
    if (!tabs.length) void add();
    else {
      show(!visible);
      if (visible) app.input.current?.focus();
    }
  }
  const hotkeys = useAppHotkeys();
  const formatForDisplay = useFormatForDisplay();
  useHotkey(hotkeys["terminal.toggle"], () => toggle(), {
    enabled: () => !hasOpenDialog(),
  });
  const current = tabs.find((tab) => tab.id === active);
  const toggleLabel = hotkeys["terminal.toggle"].hotkey
    ? formatForDisplay(hotkeys["terminal.toggle"].hotkey)
    : "⌃ `";
  const button = (
    <button
      className="icon"
      aria-label={t.terminal}
      title={t.terminal + "  " + toggleLabel}
      data-test="terminal"
      aria-pressed={visible}
      disabled={opening || (!tabs.length && app.busy)}
      onClick={toggle}
    >
      <SquareTerminal />
    </button>
  );
  const size = full ? t.restoreTerminal : t.maximizeTerminal;
  const dock = !!tabs.length && (
    <section
      hidden={!visible}
      className={"terminal-dock" + (full ? " full" : "")}
      aria-label={t.terminal}
    >
      <div className="term-head">
        <div className="term-tabs">
          {tabs.map((tab, i) => (
            <div key={tab.id} data-active={active === tab.id} className="term-tab">
              <button
                aria-pressed={active === tab.id}
                onClick={() => select(tab.id)}
                title={tab.title}
              >
                <span>
                  {i + 1} · {tab.title}
                </span>
              </button>
              <button
                className="icon small"
                title={t.closeTerminal}
                aria-label={t.closeTerminal}
                onClick={() => remove(tab.id)}
              >
                <X />
              </button>
            </div>
          ))}
        </div>
        <button
          className="icon small"
          data-test="new-terminal"
          aria-label={t.newTerminal}
          title={t.newTerminal}
          disabled={opening || app.busy || tabs.length >= 4}
          onClick={() => void add()}
        >
          <Plus />
        </button>
        <div className="space" />
        <button
          className="icon small"
          data-test="maximize-terminal"
          aria-label={size}
          title={size}
          onClick={() => maximize(!full)}
        >
          {full ? <Minimize2 /> : <Maximize2 />}
        </button>
        <button
          className="icon small"
          aria-label={t.hideTerminal}
          title={t.hideTerminal}
          onClick={toggle}
        >
          <Minus />
        </button>
      </div>
      {tabs.map((tab) => (
        <Screen
          id={tab.id}
          key={tab.id}
          visible={visible && tab.id === active}
          fontSize={state?.settings.terminalFontSize ?? 12}
          ended={() => {
            release(tab.id);
            update((before) => before.map((b) => (b.id === tab.id ? { ...b, ended: true } : b)));
          }}
        />
      ))}
      {current?.ended && (
        <div className="term-status">
          <span>{t.shellExited}</span>
          <button disabled={opening || app.busy} onClick={() => void add(current.id)}>
            <RotateCw />
            {t.restartTerminal}
          </button>
        </div>
      )}
    </section>
  );
  return { button, dock };
}
