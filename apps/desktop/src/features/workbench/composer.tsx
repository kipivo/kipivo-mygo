import { useHotkey } from "@tanstack/react-hotkeys";
import {
  ArrowRight,
  ArrowUp,
  BookOpen,
  Box,
  Check,
  ChevronDown,
  CodeXml,
  FileDiff,
  FolderOpen,
  Globe2,
  ListTree,
  LockKeyhole,
  Plug,
  Plus,
  ShieldCheck,
  Square,
  SquarePen,
} from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { Workspace } from "../../app/controller.js";

function ModelPicker({ app }: { app: Workspace }) {
  const { state: s, t, busy } = app;
  const [show, setShow] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!show) return;
    function away(e: PointerEvent) {
      if (!root.current?.contains(e.target as Node)) setShow(false);
    }
    document.addEventListener("pointerdown", away);
    return () => {
      document.removeEventListener("pointerdown", away);
    };
  }, [show]);
  useHotkey(
    "Escape",
    () => {
      setShow(false);
      toggle.current?.focus();
    },
    { enabled: show, conflictBehavior: "allow", preventDefault: true, stopPropagation: true },
  );
  const options = s.profiles.map((p) => ({ id: p.id, label: p.name, detail: p.model }));
  if (s.codex) options.push({ id: "codex", label: "Codex CLI", detail: s.codex });
  if (s.pi) options.push({ id: "pi", label: "Pi CLI", detail: s.pi });
  if (s.external) options.push({ id: "acp", label: s.external, detail: "ACP" });
  return (
    <div
      className="picker"
      ref={root}
      onBlur={(e) => {
        if (e.relatedTarget && !e.currentTarget.contains(e.relatedTarget as Node)) setShow(false);
      }}
    >
      <button
        type="button"
        className="control model"
        title={t.chooseModel}
        aria-label={t.chooseModel}
        aria-expanded={show}
        disabled={busy}
        ref={toggle}
        data-test="model"
        onClick={() => (options.length ? setShow(!show) : app.openPanel("models"))}
      >
        {app.isExternal ? <Plug /> : <Box />}
        <span>{app.modelAvailable ? s.active.label : t.addModel}</span>
        <ChevronDown size={13} />
      </button>
      {show && (
        <div className="menu" role="group" aria-label={t.chooseModel}>
          <div className="menu-scroll">
            {options.map((item) => (
              <button
                type="button"
                key={item.id}
                onClick={() => {
                  setShow(false);
                  void app.chat("model", 0, item.id);
                }}
              >
                {item.id === "acp" ? <Plug /> : <Box />}
                <span>
                  <strong>{item.label}</strong>
                  <small>{item.detail}</small>
                </span>
                {s.active.source === item.id && <Check />}
              </button>
            ))}
          </div>
          {s.messages.length > 0 && <p>{t.modelSwitch}</p>}
          <button
            type="button"
            onClick={() => {
              setShow(false);
              app.openPanel("models");
            }}
          >
            <Plus />
            {t.manage}
          </button>
        </div>
      )}
    </div>
  );
}

function Permissions({ app }: { app: Workspace }) {
  const { state: s, t } = app;
  if (app.isExternal)
    return (
      <button
        type="button"
        className="control clip"
        disabled={app.busy}
        onClick={() => app.openPanel("agent")}
      >
        <ShieldCheck />
        {t.externalGrant}
      </button>
    );
  const blocked = app.busy || !app.modelAvailable || !s.project;
  const title = blocked ? t.protected : t.rights;
  return (
    <button
      type="button"
      className={s.allowWrite || s.browserHost ? "control access-on" : "control"}
      data-test="permissions"
      disabled={blocked}
      title={title}
      aria-label={t.rights}
      onClick={() => app.openPanel("access")}
    >
      {s.allowWrite ? <SquarePen /> : <LockKeyhole />}
      {s.allowWrite ? t.write : t.only}
      {s.browserHost && <Globe2 aria-label={s.browserHost} />}
      <ChevronDown size={13} />
    </button>
  );
}

export function Ideas({ app }: { app: Workspace }) {
  const { t, state: s, modelAvailable, busy } = app;
  if (!s.project || !modelAvailable) {
    return (
      <div className="setup-steps">
        <button
          type="button"
          className="setup-step"
          data-done={!!s.project || undefined}
          disabled={busy}
          onClick={() => void app.choose()}
        >
          {s.project ? <Check /> : <FolderOpen />}
          <span>{s.project || t.openProject}</span>
        </button>
        <span className="setup-arrow" aria-hidden="true">
          <ArrowRight />
        </span>
        <button
          type="button"
          className="setup-step"
          data-done={modelAvailable || undefined}
          disabled={busy}
          onClick={() => app.openPanel("models")}
        >
          {modelAvailable ? <Check /> : <Box />}
          <span>{modelAvailable ? s.active.label : t.connect}</span>
        </button>
      </div>
    );
  }
  return (
    <div className="ideas">
      {(
        [
          [BookOpen, t.explain, t.explainText],
          [CodeXml, t.explore, t.exploreText],
          [ListTree, t.plan, t.planText],
        ] as const
      ).map(([Icon, label, text]) => (
        <button key={label} type="button" disabled={busy} onClick={() => app.compose(text)}>
          <Icon />
          {label}
        </button>
      ))}
    </div>
  );
}

export function Composer({ app, empty }: { app: Workspace; empty: boolean }) {
  const { input, draft, canSend, modelAvailable, t, busy, pending, stopping, state: s } = app;
  useLayoutEffect(() => {
    const el = input.current;
    if (el) {
      el.style.height = "auto";
      el.style.height = el.scrollHeight + "px";
    }
  }, [draft, input, empty]);
  const over = Array.from(draft).length > (app.patch ? 15700 : 16000);
  const modEnter = s.settings.sendKey === "modEnter";
  const help =
    !s.project && !modelAvailable
      ? t.start
      : !s.project
        ? t.chooseFirst
        : !modelAvailable
          ? s.active.label
            ? t.unavailable
            : t.modelFirst
          : modEnter
            ? t.readyModEnter
            : t.ready;
  function submit() {
    if (!draft.trim() || busy || over) return;
    void app.send();
  }
  const statusNotice = over ? t.limit : pending && stopping ? t.stopping : "";

  return (
    <div className="compose-area column">
      {app.patch && <div className="patch-status">{t.requestingEdit}</div>}
      <form
        className="composer"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <textarea
          data-test="prompt"
          value={draft}
          ref={input}
          aria-label={t.hint}
          rows={2}
          maxLength={32000}
          placeholder={empty ? t.hint : t.followup}
          spellCheck={false}
          onChange={(e) => app.setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing || e.keyCode === 229) return;
            if (modEnter) {
              if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
                e.preventDefault();
                submit();
              }
            } else if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              submit();
            }
          }}
        />
        <div className="compose-tools">
          <ModelPicker app={app} />
          <Permissions app={app} />
          {canSend && !app.isExternal && !s.allowWrite && (
            <button
              type="button"
              className="icon patch-request"
              data-test="request-patch"
              aria-pressed={app.patch}
              disabled={busy}
              onClick={() => app.setPatch(!app.patch)}
              title={t.requestEdit}
              aria-label={t.requestEdit}
            >
              <FileDiff />
            </button>
          )}
          {!s.project && (
            <button
              type="button"
              className="control select-folder"
              disabled={busy}
              onClick={() => void app.choose()}
            >
              <FolderOpen />
              {t.openProject}
            </button>
          )}
          <span className="space" />
          {canSend && !pending && (
            <kbd className="send-kbd" aria-hidden="true">
              {modEnter ? "⌘↵" : "↵"}
            </kbd>
          )}
          {pending ? (
            <button
              type="button"
              className="send stop"
              aria-label={t.stop}
              title={stopping ? t.stopping : t.stop}
              disabled={stopping}
              data-test="stop"
              onClick={() => void app.stop()}
            >
              <Square size={13} fill="currentColor" />
            </button>
          ) : (
            <button
              className="send"
              type="submit"
              data-test="send"
              title={canSend ? `${t.send} (${modEnter ? "⌘↵" : "↵"})` : help}
              aria-label={t.send}
              disabled={busy || !draft.trim() || over}
            >
              <ArrowUp size={19} />
            </button>
          )}
        </div>
      </form>
      {empty && <Ideas app={app} />}
      {statusNotice ? (
        <div className={over ? "hint warning" : "hint"}>{statusNotice}</div>
      ) : (
        !empty && <div className="compose-spacer" />
      )}
    </div>
  );
}
