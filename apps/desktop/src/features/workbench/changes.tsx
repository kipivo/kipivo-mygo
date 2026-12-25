import { Check, FileDiff, FilePenLine, RefreshCw, X } from "lucide-react";
import { useEffect, useState } from "react";
import type { Workspace } from "../../app/controller.js";
import {
  Desktop,
  type Comparison,
  type Exchange,
  type Changes,
  type PatchRequest,
} from "../../bindings.gen.js";
import { Dialog } from "../../components/dialog.js";
import { errorKey, type Labels } from "../../i18n/index.js";

function Compare({ value, t }: { value: Comparison; t: Labels }) {
  const [mode, set] = useState<"diff" | "before" | "after">("diff");
  return (
    <div className="compare">
      <div className="compare-head">
        <strong title={value.path}>{value.path}</strong>
        <div className="segmented">
          {(
            [
              ["diff", t.diffView],
              ["before", value.patch ? t.before : t.headRev],
              ["after", value.patch ? t.after : t.workRev],
            ] as const
          ).map(([key, label]) => (
            <button key={key} aria-pressed={mode === key} onClick={() => set(key)}>
              {label}
            </button>
          ))}
        </div>
      </div>
      <pre tabIndex={0} className="diff-content">
        {mode === "diff"
          ? value.diff
            ? value.diff.split("\n").map((line, i) => (
                <span
                  key={i}
                  className={
                    i < 2
                      ? "file-label"
                      : line.startsWith("+")
                        ? "added"
                        : line.startsWith("-")
                          ? "removed"
                          : line.startsWith("@@")
                            ? "region"
                            : ""
                  }
                >
                  {line}
                  {"\n"}
                </span>
              ))
            : t.noTextChange
          : value[mode]}
      </pre>
    </div>
  );
}

export function ProjectChanges({ app, close }: { app: Workspace; close: () => void }) {
  const { state, t } = app;
  const [list, update] = useState<Changes>();
  const [refresh, reload] = useState(0);
  const [selected, select] = useState("");
  const [file, show] = useState<Comparison>();
  const [error, fail] = useState("");
  const [problem, report] = useState("");
  useEffect(() => {
    let active = true;
    update(undefined);
    fail("");
    show(undefined);
    void Desktop.changes(state.revision).then(
      (result) => {
        if (!active) return;
        update(result);
        select((old) =>
          result.files.some((f) => f.path === old) ? old : (result.files[0]?.path ?? ""),
        );
      },
      (e) => {
        if (active) fail(t.errors[errorKey(e)]);
      },
    );
    return () => {
      active = false;
    };
  }, [state.revision, refresh, t]);
  useEffect(() => {
    let active = true;
    show(undefined);
    report("");
    if (list && selected)
      void Desktop.inspect(state.revision, selected).then(
        (v) => {
          if (active) show(v);
        },
        (e) => {
          if (active) report(t.errors[errorKey(e)]);
        },
      );
    return () => {
      active = false;
    };
  }, [state.revision, list, selected, t]);
  return (
    <Dialog title={t.changes} close={close} closeLabel={t.close} wide>
      <div className="work-bar">
        <span>{t.changedHelp}</span>
        <button
          className="secondary"
          disabled={!list && !error}
          onClick={() => reload((n) => n + 1)}
        >
          <RefreshCw className={!list && !error ? "spin" : undefined} />
          {t.refresh}
        </button>
      </div>
      {error ? (
        <div className="empty-work" role="alert">
          {error}
        </div>
      ) : !list ? (
        <div className="workspace-view" role="status" aria-busy="true" aria-label={t.working}>
          <div className="file-list">
            {[0, 1, 2, 3].map((i) => (
              <div key={i} className="skeleton-row">
                <span className="skeleton" style={{ width: 15, height: 15, flexShrink: 0 }} />
                <span
                  className="skeleton"
                  style={{ width: i % 2 === 0 ? "72%" : "56%", height: 13 }}
                />
              </div>
            ))}
          </div>
          <div className="compare skeleton-stack">
            <span className="skeleton" style={{ width: "42%", height: 15 }} />
            <span className="skeleton" style={{ width: "92%", height: 12 }} />
            <span className="skeleton" style={{ width: "84%", height: 12 }} />
            <span className="skeleton" style={{ width: "68%", height: 12 }} />
            <span className="skeleton" style={{ width: "78%", height: 12 }} />
          </div>
        </div>
      ) : !list.files.length ? (
        <div className="empty-work">{t.noChanges}</div>
      ) : (
        <div className="workspace-view">
          <div className="file-list">
            {list.files.map((f) => {
              const label =
                f.index === "?"
                  ? t.untracked
                  : [f.index !== " " && t.staged, f.work !== " " && t.unstaged]
                      .filter(Boolean)
                      .join(" · ");
              return (
                <button
                  key={f.path}
                  aria-pressed={selected === f.path}
                  title={f.path + " · " + label}
                  onClick={() => select(f.path)}
                >
                  <FileDiff />
                  <span>{f.path}</span>
                  <code aria-label={label}>{f.index + f.work}</code>
                </button>
              );
            })}
            {list.more && <p>{t.moreChanges}</p>}
          </div>
          {file ? (
            <Compare value={file} t={t} />
          ) : problem ? (
            <div className="empty-work" role="alert">
              {problem}
            </div>
          ) : (
            <div
              className="compare skeleton-stack"
              role="status"
              aria-busy="true"
              aria-label={t.working}
            >
              <span className="skeleton" style={{ width: "46%", height: 15 }} />
              <span className="skeleton" style={{ width: "90%", height: 12 }} />
              <span className="skeleton" style={{ width: "80%", height: 12 }} />
              <span className="skeleton" style={{ width: "66%", height: 12 }} />
            </div>
          )}
        </div>
      )}
    </Dialog>
  );
}

function Review({
  app,
  message,
  proposal,
  close,
}: {
  app: Workspace;
  message: number;
  proposal: number;
  close: () => void;
}) {
  const { state, t } = app;
  const [result, setResult] = useState<Comparison>();
  const [text, edit] = useState("");
  const [editing, toggle] = useState(false);
  const [failure, fail] = useState("");
  const [waiting, wait] = useState(false);
  const [submitted, preview] = useState({ text: "" });
  const req: PatchRequest = {
    message,
    proposal,
    text,
    stamp: result?.stamp ?? "",
    locale: app.locale,
    reject: false,
  };
  useEffect(() => {
    let active = true;
    wait(true);
    fail("");
    void Desktop.preview(state.revision, {
      message,
      proposal,
      text: submitted.text,
      stamp: "",
      locale: app.locale,
      reject: false,
    })
      .then(
        (v) => {
          if (active) {
            setResult(v);
            edit(v.patch);
            toggle(false);
          }
        },
        (e) => {
          if (active) fail(t.errors[errorKey(e)]);
        },
      )
      .finally(() => {
        if (active) wait(false);
      });
    return () => {
      active = false;
    };
  }, [message, proposal, state.revision, submitted, app.locale, t]);
  const decide = (reject: boolean) =>
    app.action(
      (s) => Desktop.decide(s.revision, { ...req, reject }),
      (s) => {
        if (s.messages[message]?.proposals?.[proposal]?.status !== "pending") close();
      },
    );
  const pending = waiting || app.busy;
  return (
    <Dialog title={t.reviewEdit} closeLabel={t.close} close={close} locked={pending} wide>
      <div className="review-wrap">
        {editing ? (
          <textarea
            spellCheck={false}
            className="edit-patch"
            aria-label={t.editPatch}
            value={text}
            onChange={(e) => edit(e.target.value)}
            maxLength={131072}
          />
        ) : result ? (
          <Compare value={result} t={t} />
        ) : (
          <div className="empty-work">{pending ? t.working : t.noPreview}</div>
        )}
        {(failure || app.failure) && (
          <p className="error" role="alert">
            {failure || app.failure}
          </p>
        )}
        <div className="buttons">
          <button
            className="muted danger-text push"
            disabled={pending}
            onClick={() => void decide(true)}
          >
            {t.reject}
          </button>
          {editing || failure ? (
            <button
              className="primary"
              disabled={pending || (!text.trim() && editing)}
              onClick={() => preview({ text })}
            >
              <RefreshCw />
              {t.previewEdit}
            </button>
          ) : (
            <>
              <button
                className="secondary"
                disabled={pending || !result}
                onClick={() => toggle(true)}
              >
                <FilePenLine />
                {t.editPatch}
              </button>
              <button
                className="primary"
                disabled={pending || !result || result.patch !== text}
                onClick={() => void decide(false)}
              >
                {t.applyEdit}
              </button>
            </>
          )}
        </div>
      </div>
    </Dialog>
  );
}

export function Proposals({ app, entry }: { app: Workspace; entry: Exchange }) {
  const { t } = app;
  const [review, open] = useState<number>();
  if (!entry.proposals?.length) return null;
  return (
    <>
      {entry.proposals.map((p, i) => {
        const pending = p.status === "pending";
        const Icon = pending ? FileDiff : p.status === "applied" ? Check : X;
        return (
          <button
            key={i}
            className="proposal"
            data-test="proposal"
            disabled={!pending || app.busy}
            onClick={() => {
              app.fail(undefined);
              open(i);
            }}
          >
            <Icon />
            <span>{p.path}</span>
            <b>{pending ? t.reviewEdit : p.status === "applied" ? t.applied : t.rejected}</b>
          </button>
        );
      })}
      {review !== undefined && (
        <Review
          app={app}
          message={app.state.messages.indexOf(entry)}
          proposal={review}
          close={() => {
            app.fail(undefined);
            open(undefined);
          }}
        />
      )}
    </>
  );
}
