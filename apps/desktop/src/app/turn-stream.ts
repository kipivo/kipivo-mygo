import type { Event, Exchange, TurnEvent } from "../bindings.gen.js";

type Handlers = {
  requestStop: (runId: string) => Promise<boolean>;
  onUpdate: (event: Event) => void;
  onStopping: (stopping: boolean) => void;
  onError: (error: unknown) => void;
};

// One instance per submission. A stop can precede the first channel message,
// and its reply can arrive after another submission has already started.
export function createTurnStream(handlers: Handlers) {
  let id: string | undefined;
  let stopping = false;
  let closed = false;

  async function sendStop(runId: string) {
    try {
      if (await handlers.requestStop(runId)) return;
    } catch (error) {
      if (!closed) handlers.onError(error);
    }
    if (closed) return;
    stopping = false;
    handlers.onStopping(false);
  }

  return {
    receive({ runId, ...event }: TurnEvent) {
      if (closed || !runId) return;
      if (event.type === "started") {
        if (id) return;
        id = runId;
        if (stopping) void sendStop(id);
      } else if (runId === id) {
        handlers.onUpdate(event);
      }
    },
    stop() {
      if (closed || stopping) return;
      stopping = true;
      handlers.onStopping(true);
      if (id) return sendStop(id);
    },
    close() {
      closed = true;
    },
  };
}

export type Pending = Exchange & { compacting?: boolean };

export function updatePending(previous: Pending, event: Event): Pending {
  switch (event.type) {
    case "delta":
      return { ...previous, answer: previous.answer + (event.text ?? ""), compacting: false };
    case "replace":
      return { ...previous, answer: event.text ?? "" };
    case "working":
    case "compacting":
      return { ...previous, compacting: event.type === "compacting" };
    case "change":
      return { ...previous, steps: [...previous.steps, event] };
    case "step": {
      const steps = previous.steps.slice();
      const position = steps.findIndex((v) => v.sequence === event.sequence);
      if (position < 0) steps.push(event);
      else steps[position] = event;
      return { ...previous, steps };
    }
    default:
      return previous;
  }
}
