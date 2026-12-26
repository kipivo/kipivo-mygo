import { useState, useRef, useEffect, useCallback } from "react";
import { Desktop, type State } from "../bindings.gen.js";
import { errorKey, type Locale } from "../i18n/index.js";
import { hasOpenDialog } from "./hotkeys.js";

// One gate for mutations, polling and revision recovery. Cancellation must
// reach the native login flow even when its current poll holds the gate.
export function useDesktopSession(locale: Locale, panel: boolean) {
  const [state, setState] = useState<State>();
  const [shellEpoch, resetShells] = useState(0);
  const [failure, fail] = useState<ReturnType<typeof errorKey>>();
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const reopen = useCallback(async () => {
    setState(await Desktop.open());
    resetShells((epoch) => epoch + 1);
  }, []);
  const load = useCallback(async () => {
    if (lock.current) return;
    lock.current = true;
    fail(undefined);
    try {
      await reopen();
    } catch (e) {
      fail(errorKey(e));
    } finally {
      lock.current = false;
    }
  }, [reopen]);
  useEffect(() => {
    void load();
  }, [load]);
  const action = useCallback(
    async (
      operation: (s: State) => Promise<State>,
      change?: (s: State) => void,
      onFailure?: (key: ReturnType<typeof errorKey>) => void,
    ) => {
      if (!state || lock.current) return false;
      fail(undefined);
      lock.current = true;
      setBusy(true);
      try {
        const result = await operation(state);
        setState(result);
        change?.(result);
        return true;
      } catch (e) {
        const key = errorKey(e);
        if (key === "PROJECT_UNAVAILABLE" || key === "SESSION_CHANGED") {
          try {
            await reopen();
          } catch {
            setState(undefined);
          }
        }
        fail(key);
        onFailure?.(key);
        return false;
      } finally {
        lock.current = false;
        setBusy(false);
      }
    },
    [state, reopen],
  );
  const request = useCallback(
    async <T>(operation: (s: State) => Promise<T>, showBusy = true): Promise<T | false> => {
      if (!state || lock.current) return false;
      fail(undefined);
      lock.current = true;
      if (showBusy) setBusy(true);
      try {
        return await operation(state);
      } catch (e) {
        const key = errorKey(e);
        if (key === "PROJECT_UNAVAILABLE" || key === "SESSION_CHANGED") {
          try {
            await reopen();
          } catch {
            setState(undefined);
          }
        }
        fail(key);
        return false;
      } finally {
        lock.current = false;
        if (showBusy) setBusy(false);
      }
    },
    [state, reopen],
  );
  const account = useCallback(
    (kind: string) => action((s) => Desktop.account(s.revision, kind, locale)),
    [action, locale],
  );
  async function cancelLogin() {
    if (!state?.account.code) return;
    try {
      await Desktop.cancelLogin(state.account.code);
    } catch (e) {
      fail(errorKey(e));
      return;
    }
    await account("cancel");
  }
  useEffect(() => {
    if (!state?.account.code || busy) return;
    const timer = setTimeout(
      () => void account("poll"),
      Math.max(50, state.account.next - Date.now() + 25),
    );
    return () => clearTimeout(timer);
  }, [state?.account.code, state?.account.next, busy, account]);
  const lastCheck = useRef(Date.now());
  useEffect(() => {
    if (!state?.account.origin || state.account.code || panel || busy) return;
    const refresh = () => {
      if (Date.now() - lastCheck.current < 30000 || hasOpenDialog()) return;
      lastCheck.current = Date.now();
      void account("refresh");
    };
    window.addEventListener("focus", refresh);
    return () => window.removeEventListener("focus", refresh);
  }, [state, busy, account, panel]);

  return {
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
    locked: () => lock.current,
  };
}

export type DesktopSession = ReturnType<typeof useDesktopSession>;
