import {
  CalendarClock,
  CircleCheck,
  CirclePause,
  Plus,
  RefreshCw,
  RotateCw,
  Square,
  Trash2,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import type { Workspace } from "../../app/controller.js";
import { Desktop, type TaskList, type TaskRequest } from "../../bindings.gen.js";
import { Dialog } from "../../components/dialog.js";
import { errorKey } from "../../i18n/index.js";
import { Answer } from "./transcript.js";

const active = (status: string) =>
  ["queued", "running", "canceling", "interrupting"].includes(status);
export function Tasks({ app, close }: { app: Workspace; close: () => void }) {
  const { state: s, t, locale } = app;
  const [view, setView] = useState<TaskList>();
  const [create, showForm] = useState(false);
  const [date, setDate] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, fail] = useState("");
  const [busy, setBusy] = useState(false);
  const sequence = useRef(0);
  const lock = useRef(false);
  const selection = view?.items.find((item) => item.id === view.selected);
  const label = (state: string) => t.taskState[state as keyof typeof t.taskState] ?? t.failed;
  const time = (v: number) =>
    new Date(v).toLocaleString(locale, { dateStyle: "medium", timeStyle: "short" });
  const request = useCallback(
    async (action: string, id = "", data?: Partial<TaskRequest>) => {
      if (lock.current) return;
      const serial = ++sequence.current;
      const mutation = action !== "list";
      if (mutation) {
        lock.current = true;
        setBusy(true);
      }
      try {
        const next = await Desktop.tasks(s.revision, {
          action,
          id,
          title: "",
          goal: "",
          provider: "",
          start: 0,
          locale,
          ...data,
        });
        if (sequence.current !== serial) return;
        setView(next);
        fail("");
        if (mutation || id) {
          showForm(false);
          setConfirm("");
          setDate("");
        }
      } catch (e) {
        if (sequence.current === serial) fail(t.errors[errorKey(e)]);
      } finally {
        if (mutation) {
          setBusy(false);
          lock.current = false;
        }
      }
    },
    [s.revision, locale, t],
  );
  useEffect(() => {
    void request("list");
    return () => {
      sequence.current++;
    };
  }, [request]);
  const watch =
    !create &&
    !confirm &&
    !!view?.items.some((item) => active(item.status)) &&
    (!view.paused || view.items.some((item) => active(item.status) && item.status !== "queued"));
  useEffect(() => {
    if (!watch) return;
    const handle = setInterval(() => void request("list", view?.selected), 1300);
    return () => clearInterval(handle);
  }, [request, watch, view?.selected]);
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    const field = (key: string) => String(data.get(key) ?? "").trim();
    const start = date ? new Date(date).getTime() : 0;
    if (date && (!Number.isFinite(start) || start <= Date.now())) {
      fail(t.taskSetTime);
      return;
    }
    void request("create", "", {
      title: field("title"),
      provider: field("provider"),
      goal: field("goal"),
      start,
    });
  }
  const canCreate = !!s.project && !!s.profiles.length;
  return (
    <Dialog wide title={t.activity} locked={busy} closeLabel={t.close} close={close}>
      <div className="work-bar">
        <span className="task-service">
          {view?.paused ? <CirclePause /> : <CircleCheck />}
          {view?.paused ? t.taskPaused : view?.running ? t.taskRunning : t.taskIdle}
        </span>
        <div className="space" />
        {!create && (
          <>
            <button
              className="icon"
              disabled={busy || (!view && !error)}
              aria-label={t.refresh}
              title={t.refresh}
              onClick={() => void request("list")}
            >
              <RefreshCw className={!view && !error ? "spin" : undefined} />
            </button>
            <button
              className="secondary"
              disabled={busy || !view}
              onClick={() => (view?.paused ? void request("start") : setConfirm("pause"))}
            >
              {view?.paused ? t.taskStart : t.taskStop}
            </button>
            <button
              className="primary"
              data-test="new-task"
              disabled={busy || !canCreate || !view || view.paused}
              onClick={() => {
                sequence.current++;
                setConfirm("");
                showForm(true);
                fail("");
              }}
            >
              <Plus />
              {t.newTask}
            </button>
          </>
        )}
      </div>
      {confirm && (
        <div className="work-bar task-question">
          <span>{confirm === "pause" ? t.taskStopConfirm : t.taskDeleteConfirm}</span>
          <div className="space" />
          <button className="secondary" disabled={busy} onClick={() => setConfirm("")}>
            {t.cancel}
          </button>
          <button
            className="danger"
            data-test="confirm-task"
            disabled={busy}
            onClick={() => void request(confirm, confirm === "delete" ? selection?.id : "")}
          >
            {confirm === "pause" ? t.taskStop : t.taskRemove}
          </button>
        </div>
      )}
      {error && (
        <div className="error task-error" role="alert">
          {error}
        </div>
      )}
      {create ? (
        <div className="modal-body task-form">
          <form className="stack" onSubmit={submit}>
            <h3>
              {t.newTask} · {s.project}
            </h3>
            <p>{t.taskDetails}</p>
            <label>
              {t.taskName}
              <input name="title" autoFocus required maxLength={100} />
            </label>
            <label>
              {t.taskGoal}
              <textarea name="goal" rows={5} maxLength={16000} required />
            </label>
            <div className="form-pair">
              <label>
                {t.model}
                <select
                  name="provider"
                  defaultValue={
                    s.profiles.find((p) => p.id === s.active.source)?.id ?? s.profiles[0]?.id
                  }
                >
                  {s.profiles.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} · {p.model}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                {t.taskWhen}
                <input
                  name="date"
                  type="datetime-local"
                  value={date}
                  onChange={(e) => setDate(e.target.value)}
                />
              </label>
            </div>
            <p className="footnote">{t.taskStartNote}</p>
            <div className="buttons">
              <button
                type="button"
                className="secondary"
                disabled={busy}
                onClick={() => {
                  showForm(false);
                  setDate("");
                  fail("");
                }}
              >
                {t.cancel}
              </button>
              <button className="primary" type="submit" disabled={busy} data-test="run-task">
                {date ? t.taskLater : t.taskRun}
              </button>
            </div>
          </form>
        </div>
      ) : !view ? (
        <div
          className="workspace-view task-view"
          role="status"
          aria-busy="true"
          aria-label={t.working}
        >
          <div className="file-list">
            {[0, 1, 2].map((i) => (
              <div key={i} className="skeleton-stack" style={{ padding: "8px 10px", gap: 6 }}>
                <span
                  className="skeleton"
                  style={{ width: i % 2 === 0 ? "70%" : "58%", height: 13 }}
                />
                <span className="skeleton" style={{ width: "46%", height: 11 }} />
              </div>
            ))}
          </div>
          <div className="compare skeleton-stack">
            <span className="skeleton" style={{ width: "38%", height: 16 }} />
            <span className="skeleton" style={{ width: "62%", height: 12 }} />
            <span className="skeleton" style={{ width: "88%", height: 12 }} />
            <span className="skeleton" style={{ width: "74%", height: 12 }} />
          </div>
        </div>
      ) : !view.items.length ? (
        <div className="empty-work">
          <div className="task-empty">
            <CalendarClock />
            <h3>{t.taskEmpty}</h3>
            <p>{canCreate ? t.taskDetails : t.taskSetup}</p>
          </div>
        </div>
      ) : (
        <div className="workspace-view task-view">
          <div className="file-list">
            {view.items.map((item) => (
              <button
                data-test="task-item"
                title={item.title}
                key={item.id}
                disabled={busy}
                aria-pressed={item.id === selection?.id}
                onClick={() => void request("list", item.id)}
              >
                <span>{item.title}</span>
                <small data-state={item.status}>
                  {label(item.status)} · {time(item.start || item.created)}
                </small>
              </button>
            ))}
          </div>
          {!selection ? (
            <div className="empty-work">{t.taskPick}</div>
          ) : (
            <div className="compare">
              <div className="modal-body stack task-detail" key={selection.id}>
                <h3>{selection.title}</h3>
                <p>
                  {selection.project} · {selection.model} ·{" "}
                  <strong data-test="task-status" data-state={selection.status}>
                    {label(selection.status)}
                  </strong>
                </p>
                {selection.start > 0 && (
                  <p>
                    {t.taskDue} · {time(selection.start)}
                  </p>
                )}
                <h4>{t.taskGoal}</h4>
                <div className="plain">{view.goal}</div>
                {selection.error && (
                  <div className="error">{t.errors[errorKey(selection.error)]}</div>
                )}
                {view.answer && (
                  <>
                    <h4>{t.taskResult}</h4>
                    <Answer text={view.answer} t={t} />
                  </>
                )}
              </div>
              <div className="work-bar">
                {active(selection.status) ? (
                  <button
                    className="secondary"
                    disabled={
                      busy ||
                      selection.status === "canceling" ||
                      selection.status === "interrupting"
                    }
                    onClick={() => void request("cancel", selection.id)}
                  >
                    <Square />
                    {t.taskCancel}
                  </button>
                ) : (
                  <>
                    <button
                      className="secondary"
                      data-test="delete-task"
                      disabled={busy}
                      onClick={() => setConfirm("delete")}
                    >
                      <Trash2 />
                      {t.taskRemove}
                    </button>
                    <button
                      className="secondary"
                      disabled={busy || view.paused}
                      onClick={() => void request("retry", selection.id)}
                    >
                      <RotateCw />
                      {t.taskAgain}
                    </button>
                  </>
                )}
              </div>
            </div>
          )}
        </div>
      )}
    </Dialog>
  );
}
