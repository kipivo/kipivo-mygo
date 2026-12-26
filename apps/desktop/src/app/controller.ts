import { useCallback, useLayoutEffect, useEffect, useRef, useState } from "react";
import { Desktop, type ProviderInput, type State, type UserSettings } from "../bindings.gen.js";
import type { Theme } from "../i18n/index.js";
import { preferred, savePreference } from "../i18n/index.js";
import { isAssistantId, type AssistantId } from "./assistant-presets.js";
import { useWorkspaceHotkeys } from "./hotkeys.js";
import { proposedTask, taskFromText, type TaskSeed } from "./task-draft.js";
import { useDesktopSession } from "./use-desktop-session.js";
import { usePreferences, type LocalePreference } from "./use-preferences.js";
import { useTurn } from "./use-turn.js";

export type Panel = "account" | "models" | "agent" | "appearance" | "data" | "access";
export type WorkMode = "ask" | "review" | "auto";
export type Overlay = "changes" | "tasks" | "notifications";
export function useWorkspace() {
  const [panel, setPanel] = useState<Panel>();
  const [overlay, setOverlay] = useState<Overlay>();
  const [taskDraft, setTaskDraft] = useState<TaskSeed>();
  const [showInspector, setShowInspector] = useState(() => preferred("inspector") !== "hidden");
  const [assistantId, setAssistantId] = useState<AssistantId>(() => {
    const saved = preferred("assistant");
    return isAssistantId(saved) ? saved : "project";
  });
  const [hostSettings, setHostSettings] = useState<UserSettings>();
  const { locale, localePref, theme, setLanguage, setAppearance, t } = usePreferences(hostSettings);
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
    request,
    account,
    cancelLogin,
  } = session;
  useEffect(() => {
    if (state?.settings) setHostSettings(state.settings);
  }, [state?.settings]);
  const { pending, stopping, submit, stop, suggestion, dismissSuggestion } = useTurn(
    session,
    locale,
  );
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
      setOverlay(undefined);
      setTaskDraft(undefined);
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
  const setWorkMode = (mode: WorkMode) => {
    if (!state) return Promise.resolve(false);
    const needsWrite = mode === "auto";
    if (state.allowWrite === needsWrite) {
      setPatch(mode === "review");
      return Promise.resolve(true);
    }
    return action(
      (s) =>
        Desktop.setAccess(s.revision, { locale, kind: "write", enabled: needsWrite, domain: "" }),
      () => setPatch(mode === "review"),
    );
  };
  function openDraft(seed: TaskSeed) {
    setTaskDraft(seed);
    setOverlay("tasks");
  }
  function parseTask(text: string) {
    return taskFromText(text, (value) => request(() => Desktop.parseTaskText(value), false));
  }
  async function send(value = draft, regularChat = false) {
    const text = value.trim();
    if (!state || session.locked() || !text) return;
    if (!state.project) {
      await choose();
      return;
    }
    if (!regularChat && state.account.status !== "offline") {
      const plan = await parseTask(text);
      if (plan === false) return;
      if (plan) {
        if (!state.profiles.length) openPanel("models");
        else {
          dismissSuggestion();
          openDraft(plan);
        }
        return;
      }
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
  const saveSettings = (next: UserSettings) =>
    action((s) => Desktop.saveSettings(s.revision, next));
  const syncSettings = () => action((s) => Desktop.syncSettings(s.revision));
  const resetSettings = () => action((s) => Desktop.resetSettings(s.revision, locale));
  const importSettings = (raw: string) => action((s) => Desktop.importSettings(s.revision, raw));
  const clearCompletedTasks = () => action((s) => Desktop.clearCompletedTasks(s.revision, locale));
  const webSearchCredential = () => request((s) => Desktop.webSearchCredential(s.revision), false);
  const saveWebSearchCredential = (key: string) =>
    request((s) => Desktop.saveWebSearchCredential(s.revision, key));
  const removeWebSearchCredential = () =>
    request(async (s) => {
      await Desktop.removeWebSearchCredential(s.revision);
      return true;
    });
  const selectAssistant = (next: AssistantId) => {
    setAssistantId(next);
    savePreference("assistant", next);
  };
  const toggleInspector = () => {
    setShowInspector((open) => {
      const next = !open;
      savePreference("inspector", next ? "shown" : "hidden");
      return next;
    });
  };
  const openAccountPortal = (tab = "profile") => {
    if (!state) return;
    void Desktop.openAccountPortal(state.revision, tab).catch(() => undefined);
  };
  const updateLanguage = (next: LocalePreference) => {
    setLanguage(next);
    if (state) void saveSettings({ ...state.settings, locale: next });
  };
  const updateAppearance = (next: Theme) => {
    setAppearance(next);
    if (state) void saveSettings({ ...state.settings, theme: next });
  };
  return {
    t,
    locale,
    localePref,
    theme,
    account,
    cancelLogin,
    shellEpoch,
    setLanguage: updateLanguage,
    setAppearance: updateAppearance,
    saveSettings,
    syncSettings,
    resetSettings,
    importSettings,
    clearCompletedTasks,
    webSearchCredential,
    saveWebSearchCredential,
    removeWebSearchCredential,
    assistantId,
    selectAssistant,
    showInspector,
    toggleInspector,
    overlay,
    taskDraft,
    parseTask,
    suggestion,
    dismissSuggestion,
    inspectSuggestion: () => {
      if (suggestion) openDraft(proposedTask(suggestion));
    },
    taskSaved: () => {
      if (taskDraft) {
        if (suggestion) dismissSuggestion();
        else setDraft("");
      }
      setTaskDraft(undefined);
    },
    sendNormally: () => {
      setOverlay(undefined);
      setTaskDraft(undefined);
      void send(draft, true);
    },
    openOverlay: (next: Overlay) => {
      setTaskDraft(undefined);
      setOverlay(next);
    },
    closeOverlay: () => {
      setOverlay(undefined);
      setTaskDraft(undefined);
    },
    openAccountPortal,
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
    setWorkMode,
    tools: (kind: string) => action((s) => Desktop.configureTools(s.revision, kind, locale)),
    external,
    compose,
    load,
    fail,
    failure: failure ? t.errors[failure] : undefined,
  };
}
export type Workspace = ReturnType<typeof useWorkspace> & { state: State };
