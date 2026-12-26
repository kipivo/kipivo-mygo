import { Channel } from "mygo-runtime";
import { useLayoutEffect, useRef, useState } from "react";
import { Desktop, type TaskDraft, type TurnEvent } from "../bindings.gen.js";
import { errorKey, type Locale } from "../i18n/index.js";
import { createTurnStream, updatePending, type Pending } from "./turn-stream.js";
import type { DesktopSession } from "./use-desktop-session.js";

export function useTurn({ state, action, fail }: DesktopSession, locale: Locale) {
  const [pending, setPending] = useState<Pending>();
  const [stopping, setStopping] = useState(false);
  const [suggestion, setSuggestion] = useState<TaskDraft>();
  const activeTurn = useRef<ReturnType<typeof createTurnStream>>(undefined);
  useLayoutEffect(() => {
    setPending(undefined);
    setStopping(false);
    setSuggestion(undefined);
    return () => {
      activeTurn.current?.close();
      activeTurn.current = undefined;
    };
  }, [state?.account.epoch, state?.active.id]);
  async function submit(text: string, patch: boolean) {
    let proposal: TaskDraft | undefined;
    setSuggestion(undefined);
    const initial: Pending = { question: text, answer: "", steps: [], error: "" };
    setPending(initial);
    const stream = createTurnStream({
      requestStop: Desktop.stop,
      onUpdate: (update) => {
        if (update.type === "task-draft") proposal = update.draft;
        else setPending((before) => (before ? updatePending(before, update) : undefined));
      },
      onStopping: setStopping,
      onError: (error) => fail(errorKey(error)),
    });
    activeTurn.current = stream;
    const ok = await action(async (s) => {
      try {
        const channel = new Channel<TurnEvent>(stream.receive);
        const result = await Desktop.turn(s.revision, text, locale, patch, channel);
        if (result.messages.at(-1)?.error) proposal = undefined;
        return result;
      } finally {
        stream.close();
      }
    });
    if (activeTurn.current !== stream) return;
    activeTurn.current = undefined;
    if (ok) setSuggestion(proposal);
    setPending(undefined);
    setStopping(false);
    return ok;
  }
  return {
    pending,
    stopping,
    submit,
    suggestion,
    dismissSuggestion: () => setSuggestion(undefined),
    stop: () => activeTurn.current?.stop(),
  };
}
