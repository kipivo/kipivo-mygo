import { Channel } from "mygo-runtime";
import { useLayoutEffect, useRef, useState } from "react";
import { Desktop, type TurnEvent } from "../bindings.gen.js";
import { errorKey, type Locale } from "../i18n/index.js";
import { createTurnStream, updatePending, type Pending } from "./turn-stream.js";
import type { DesktopSession } from "./use-desktop-session.js";

export function useTurn({ state, action, fail }: DesktopSession, locale: Locale) {
  const [pending, setPending] = useState<Pending>();
  const [stopping, setStopping] = useState(false);
  const activeTurn = useRef<ReturnType<typeof createTurnStream>>(undefined);
  useLayoutEffect(() => {
    setPending(undefined);
    setStopping(false);
    return () => {
      activeTurn.current?.close();
      activeTurn.current = undefined;
    };
  }, [state?.account.epoch, state?.active.id]);
  async function submit(text: string, patch: boolean) {
    const initial: Pending = { question: text, answer: "", steps: [], error: "" };
    setPending(initial);
    const stream = createTurnStream({
      requestStop: Desktop.stop,
      onUpdate: (update) =>
        setPending((before) => (before ? updatePending(before, update) : undefined)),
      onStopping: setStopping,
      onError: (error) => fail(errorKey(error)),
    });
    activeTurn.current = stream;
    const ok = await action(async (s) => {
      try {
        const channel = new Channel<TurnEvent>(stream.receive);
        return await Desktop.turn(s.revision, text, locale, patch, channel);
      } finally {
        stream.close();
      }
    });
    if (activeTurn.current !== stream) return;
    activeTurn.current = undefined;
    setPending(undefined);
    setStopping(false);
    return ok;
  }
  return { pending, stopping, submit, stop: () => activeTurn.current?.stop() };
}
