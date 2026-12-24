import { useCallback, useLayoutEffect, useEffect, useRef, useState } from "react";
import { Desktop, type ProviderInput, type State } from "./bindings.gen.js";
import { useWorkspaceHotkeys } from "./hotkeys.js";
import { useDesktopSession } from "./use-desktop-session.js";
import { usePreferences } from "./use-preferences.js";
import { useTurn } from "./use-turn.js";

export type Panel = "account" | "models" | "agent" | "appearance" | "access";
export function useWorkspace() {
  const { locale, theme, setLanguage, setAppearance, t } = usePreferences();
  const [panel, setPanel] = useState<Panel>();
  const session = useDesktopSession(locale, !!panel);
  const {
    state,
    shellEpoch,
    resetShells,
    fail,
    failure,
    busy,
    load,
    action,
    account,
    cancelLogin,
  } = session;
  const { pending, stopping, submit, stop } = useTurn(session, locale);
  const [patch, setPatch] = useState(false);
  useEffect(() => setPatch(false), [state?.active.id, state?.allowWrite]);
  const [draft, setDraft] = useState("");
  const input = useRef<HTMLTextAreaElement>(null);
  const [showSide, setSide] = useState(true);
  const [query, setQuery] = useState("");
  const search = useRef<HTMLInputElement>(null);
  const searchOnExpand = useRef(false);
  useLayoutEffect(() => {
    if (showSide && searchOnExpand.current) {
      searchOnExpand.current = false;
      search.current?.focus();
    }
  }, [showSide]);
  const focus = useCallback(() => setTimeout(() => input.current?.focus(), 0), []);
  const modelAvailable =
    !!state &&
    (state.active.source === "acp"
      ? !!state.external
      : state.active.source === "codex"
        ? !!state.codex
        : state.active.source === "pi"
          ? !!state.pi
          : state.profiles.some((p) => p.id === state.active.source));
  const isExternal = state?.active.source === "acp";
  const canSend = !!state?.project && modelAvailable;
  const owner = useRef<number>(undefined);
  useLayoutEffect(() => {
    if (!state) return;
    if (owner.current !== undefined && owner.current !== state.account.epoch) {
      setDraft("");
      setQuery("");
      setPatch(false);
      resetShells((epoch) => epoch + 1);
      setPanel((current) => (current === "account" ? current : undefined));
    }
    owner.current = state.account.epoch;
  }, [state]);
  function openPanel(which?: Panel) {
    fail(undefined);
    setPanel(which);
  }
  const choose = () =>
    action(
      (s) => Desktop.chooseProject(s.revision, locale),
      (next) => {
        if (next.active.id !== state?.active.id) {
          if (state?.project) setDraft("");
          setQuery("");
        }
        focus();
      },
    );
  const chat = (kind: string, id = 0, source = "") =>
    action(
      (s) => Desktop.changeChat(s.revision, { action: kind, id, source }),
      (next) => {
        if (kind !== "model" && next.active.id !== state?.active.id) setDraft("");
        setQuery("");
        focus();
      },
    );
  const provider = (p: ProviderInput) =>
    action(
      (s) => Desktop.configure(s.revision, p),
      () => {
        setPanel(undefined);
        focus();
      },
    );
  const external = (remove: boolean) =>
    action((s) => Desktop.configureACP(s.revision, locale, remove));
  const grant = (kind: string, enabled: boolean, domain = "") =>
    action((s) => Desktop.setAccess(s.revision, { locale, kind, enabled, domain }));
  async function send(value = draft) {
    const text = value.trim();
    if (!state || session.locked() || !text) return;
    if (!state.project) {
      await choose();
      return;
    }
    if (!modelAvailable) {
      openPanel("models");
      return;
    }
    setDraft("");
    const ok = await submit(text, patch);
    if (ok === undefined) return;
    if (ok) setPatch(false);
    else setDraft(text);
    focus();
  }
  const compose = (text: string) => {
    setDraft(text);
    focus();
  };
  useWorkspaceHotkeys({
    stop,
    search() {
      if (search.current) search.current.focus();
      else {
        searchOnExpand.current = true;
        setSide(true);
      }
    },
    newChat: () => chat("new"),
    choose,
    settings: () => openPanel("models"),
  });
  return {
    t,
    locale,
    theme,
    account,
    cancelLogin,
    shellEpoch,
    setLanguage,
    setAppearance,
    state,
    busy,
    draft,
    patch,
    setPatch,
    setDraft,
    pending,
    stopping,
    input,
    showSide,
    setSide,
    query,
    setQuery,
    search,
    panel,
    openPanel,
    modelAvailable,
    isExternal,
    canSend,
    send,
    stop,
    chat,
    choose,
    action,
    history: (enabled: boolean) => action((s) => Desktop.saveHistory(s.revision, enabled, locale)),
    reopen: (id: string) =>
      action(
        (s) => Desktop.reopenProject(s.revision, id, locale),
        (next) => {
          if (next.active.id !== state?.active.id) {
            setDraft("");
            setQuery("");
            focus();
          }
        },
      ),
    provider,
    grant,
    tools: (kind: string) => action((s) => Desktop.configureTools(s.revision, kind, locale)),
    external,
    compose,
    load,
    fail,
    failure: failure ? t.errors[failure] : undefined,
  };
}
export type Workspace = ReturnType<typeof useWorkspace> & { state: State };
