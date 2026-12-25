import {
  Ban,
  Check,
  ChevronRight,
  CircleAlert,
  Copy,
  FilePenLine,
  FileText,
  FolderOpen,
  Globe2,
  LoaderCircle,
  Pencil,
  RefreshCw,
  Search,
  Wrench,
} from "lucide-react";
import { memo, useEffect, useLayoutEffect, useRef, useState } from "react";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
import type { Workspace } from "../../app/controller.js";
import type { Event, Exchange } from "../../bindings.gen.js";
import type { Labels } from "../../i18n/index.js";
import mark from "../../kipivo.svg";
import { Proposals } from "./changes.js";

function CopyText({ value, t }: { value: string; t: Labels }) {
  const [outcome, setOutcome] = useState<"copy" | "copied" | "copyError">("copy");
  useEffect(() => {
    if (outcome === "copy") return;
    const timer = setTimeout(() => setOutcome("copy"), 1500);
    return () => clearTimeout(timer);
  }, [outcome]);
  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setOutcome("copied");
    } catch {
      const el = document.createElement("textarea");
      el.style.cssText = "position:fixed;left:-100vw";
      document.body.append(el);
      el.value = value;
      el.select();
      try {
        setOutcome(document.execCommand("copy") ? "copied" : "copyError");
      } catch {
        setOutcome("copyError");
      }
      el.remove();
    }
  }
  const Icon = outcome === "copy" ? Copy : outcome === "copied" ? Check : CircleAlert;
  return (
    <button
      className="icon small"
      aria-label={t[outcome]}
      title={t[outcome]}
      onClick={() => void copy()}
    >
      <Icon />
    </button>
  );
}

export const Answer = memo(function Answer({ text, t }: { text: string; t: Labels }) {
  if (text.length > 100000) return <div className="plain">{text}</div>;
  return (
    <div className="markdown">
      <Markdown
        skipHtml
        remarkPlugins={[remarkGfm]}
        components={{
          a: ({ children }) => <span>{children}</span>,
          img: ({ alt }) => <span>{alt}</span>,
          input: ({ checked }) => <input readOnly disabled checked={!!checked} type="checkbox" />,
          pre: ({ children }) => (
            <div className="code">
              <pre>{children}</pre>
            </div>
          ),
          code: ({ children, className }) =>
            typeof children === "string" && children.includes("\n") ? (
              <>
                <span className="code-head">
                  <span>{className?.replace("language-", "")}</span>
                  <CopyText t={t} value={children} />
                </span>
                <code>{children}</code>
              </>
            ) : (
              <code>{children}</code>
            ),
          table: ({ children }) => (
            <div className="table">
              <table>{children}</table>
            </div>
          ),
        }}
      >
        {text}
      </Markdown>
    </div>
  );
});

function label(t: Labels, step: Event) {
  switch (step.kind) {
    case "list":
      return [FolderOpen, t.list] as const;
    case "search":
      return [Search, t.search] as const;
    case "read":
      return [FileText, t.read] as const;
    case "edit":
      return [FilePenLine, t.edit] as const;
    case "browser":
      return [Globe2, t.browser] as const;
    default:
      return [Wrench, t.tool] as const;
  }
}
function Change({ event }: { event: Event }) {
  return (
    <div className="change">
      <FilePenLine />
      <code>{event.text}</code>
      {event.counted && (
        <span>
          <b>+{event.added ?? 0}</b> <i>−{event.removed ?? 0}</i>
        </span>
      )}
    </div>
  );
}

function Activity({
  steps,
  t,
  live,
  defaultOpen,
}: {
  steps: Event[];
  t: Labels;
  live: boolean;
  defaultOpen: boolean;
}) {
  const calls = steps.filter((e) => e.type === "step");
  const current = calls.at(-1);
  const changes = steps.filter((e) => e.type === "change");
  return (
    <div className="activity">
      {current && (
        <details open={defaultOpen || undefined}>
          <summary>
            <ChevronRight />
            {live && current.status === "running" ? label(t, current)[1] : t.tools}
            <span>{calls.length}</span>
            {calls.some((v) => v.status === "failed") && <CircleAlert className="warning" />}
          </summary>
          {calls.map((step) => {
            const [Icon, name] = label(t, step);
            const [Status, title] =
              step.status === "failed"
                ? [CircleAlert, t.failed]
                : step.status === "succeeded"
                  ? [Check, t.succeeded]
                  : live
                    ? [LoaderCircle, t.running]
                    : [Ban, t.interrupted];
            return (
              <div className="step" key={step.sequence}>
                <Icon />
                {name}
                <span className={step.status} title={title} aria-label={title}>
                  <Status />
                </span>
              </div>
            );
          })}
        </details>
      )}
      {changes.map((event, i) => (
        <Change event={event} key={i} />
      ))}
    </div>
  );
}

function Pair({ entry, app, live = false }: { entry: Exchange; app: Workspace; live?: boolean }) {
  const { t, state: s } = app;
  const denied = entry.error === "STOPPED";
  return (
    <article className="pair">
      <div className="question">
        <div className="user-actions">
          <CopyText value={entry.question} t={t} />
          <button
            className="icon small"
            title={t.reuse}
            aria-label={t.reuse}
            disabled={app.busy}
            onClick={() => app.compose(entry.question)}
          >
            <Pencil />
          </button>
        </div>
        <div className="bubble">{entry.question}</div>
      </div>
      <div className="answer">
        <div className="byline">
          <img src={mark} alt="" />
          <strong>{s.active.source === "acp" ? s.active.label : "Kipivo"}</strong>
          {s.active.source !== "acp" && <span>{s.active.label}</span>}
          {live && <LoaderCircle className="spin" />}
        </div>
        <Activity steps={entry.steps} t={t} live={live} defaultOpen={s.settings.expandTools} />
        {!entry.answer && live && (
          <p className="working" role="status">
            {app.pending?.compacting ? t.compacting : t.working}
          </p>
        )}
        {entry.answer &&
          (live ? (
            <div className="plain streaming">{entry.answer}</div>
          ) : (
            <Answer text={entry.answer} t={t} />
          ))}
        {!live && <Proposals app={app} entry={entry} />}
        {entry.error && (
          <div className={denied ? "stopped" : "error"} role="status">
            {denied ? <Ban /> : <CircleAlert />}
            {t.errors[entry.error as keyof typeof t.errors] ?? t.errors.UNKNOWN}
          </div>
        )}
        {!live && (
          <div className="answer-actions">
            {entry.answer && <CopyText value={entry.answer} t={t} />}
            {app.canSend && (
              <button
                className="icon small"
                title={t.retry}
                aria-label={t.retry}
                disabled={app.busy}
                onClick={() => void app.send(entry.question)}
              >
                <RefreshCw />
              </button>
            )}
          </div>
        )}
      </div>
    </article>
  );
}
export function Transcript({ app }: { app: Workspace }) {
  const list = useRef<HTMLDivElement>(null);
  const follow = useRef(true);
  const { state: s, pending } = app;
  useLayoutEffect(() => {
    follow.current = true;
  }, [s.active.id, s.messages.length, !!pending]);
  useLayoutEffect(() => {
    const node = list.current;
    if (follow.current && node) node.scrollTop = node.scrollHeight;
  }, [pending, s]);
  return (
    <div
      ref={list}
      className="messages"
      onScroll={(e) => {
        const n = e.currentTarget;
        follow.current = n.scrollHeight - n.scrollTop - n.clientHeight < 96;
      }}
    >
      <div className="column">
        {s.messages.map((entry, i) => (
          <Pair app={app} entry={entry} key={s.active.id + "." + i} />
        ))}
        {pending && <Pair app={app} entry={pending} live />}
      </div>
    </div>
  );
}
