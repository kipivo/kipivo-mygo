import { Check, Copy, Download, RotateCcw, Trash2, Upload } from "lucide-react";
import { useEffect, useState } from "react";
import type { Workspace } from "../../app/controller.js";
import { Desktop, type DataSummary } from "../../bindings.gen.js";

function formatBytes(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function DataPrivacy({ app }: { app: Workspace }) {
  const { t, state, busy } = app;
  const [summary, setSummary] = useState<DataSummary>();
  const [copiedPath, setCopiedPath] = useState(false);
  const [copiedExport, setCopiedExport] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [importText, setImportText] = useState("");
  const [importDone, setImportDone] = useState(false);

  useEffect(() => {
    let active = true;
    void Desktop.dataSummary(state.revision).then(
      (next) => {
        if (active) setSummary(next);
      },
      () => undefined,
    );
    return () => {
      active = false;
    };
  }, [state.revision]);

  async function copyText(value: string, markCopied: (v: boolean) => void) {
    try {
      await navigator.clipboard.writeText(value);
      markCopied(true);
      setTimeout(() => markCopied(false), 1500);
    } catch {
      /* Clipboard may be unavailable in restricted contexts. */
    }
  }

  function downloadExport() {
    if (!summary?.settingsExport) return;
    const blob = new Blob([summary.settingsExport + "\n"], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "kipivo-mygo-preferences.json";
    link.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="stack">
      <div className="data-card">
        <div className="line">
          <strong>{t.profileFolder}</strong>
          {summary?.profileDir && (
            <button
              type="button"
              className="secondary"
              onClick={() => void copyText(summary.profileDir, setCopiedPath)}
            >
              {copiedPath ? <Check /> : <Copy />}
              {copiedPath ? t.copied : t.copy}
            </button>
          )}
        </div>
        <div className="site-address" aria-busy={!summary || undefined}>
          {summary ? (
            summary.profileDir || "—"
          ) : (
            <span className="skeleton" style={{ width: "68%", height: 14 }} />
          )}
        </div>
      </div>

      {summary ? (
        <div className="data-stats">
          <div>
            <span>{t.historyUsage}</span>
            <strong>
              {summary.historyEnabled ? formatBytes(summary.historyBytes) : t.disabled}
            </strong>
          </div>
          <div>
            <span>{t.tasksUsage}</span>
            <strong>
              {summary.tasksCompleted} / {summary.tasksTotal}
            </strong>
          </div>
          <div>
            <span>{t.modelsUsage}</span>
            <strong>{summary.providersCount}</strong>
          </div>
        </div>
      ) : (
        <div className="data-stats" role="status" aria-busy="true" aria-label={t.working}>
          {[0, 1, 2].map((index) => (
            <div key={index} className="skeleton-tile">
              <span className="skeleton" style={{ width: "55%", height: 11 }} />
              <span className="skeleton" style={{ width: "40%", height: 16 }} />
            </div>
          ))}
        </div>
      )}

      <div className="pref-divider" />

      <div className="stack">
        <strong>{t.exportSettings}</strong>
        <p className="footnote">{t.exportHint}</p>
        <div className="buttons">
          <button
            type="button"
            className="secondary"
            disabled={!summary?.settingsExport}
            onClick={() => void copyText(summary?.settingsExport ?? "", setCopiedExport)}
          >
            {copiedExport ? <Check /> : <Copy />}
            {copiedExport ? t.copied : t.copy}
          </button>
          <button
            type="button"
            className="secondary"
            disabled={!summary?.settingsExport}
            onClick={downloadExport}
          >
            <Download />
            {t.exportSettings}
          </button>
          <button
            type="button"
            className="secondary"
            disabled={busy}
            onClick={() => {
              setImportOpen(!importOpen);
              setImportDone(false);
            }}
          >
            <Upload />
            {t.importSettings}
          </button>
        </div>

        {importOpen && (
          <div className="stack">
            <textarea
              rows={4}
              value={importText}
              placeholder={t.importPlaceholder}
              spellCheck={false}
              onChange={(e) => {
                setImportText(e.target.value);
                setImportDone(false);
              }}
            />
            <div className="buttons">
              <button
                type="button"
                className="primary"
                disabled={busy || !importText.trim()}
                onClick={() => {
                  void app.importSettings(importText).then((ok) => {
                    if (ok) {
                      setImportDone(true);
                      setImportOpen(false);
                      setImportText("");
                    }
                  });
                }}
              >
                {t.importApply}
              </button>
            </div>
          </div>
        )}
        {importDone && (
          <p role="status" className="footnote">
            {t.importSuccess}
          </p>
        )}
      </div>

      <div className="pref-divider" />

      <div className="buttons data-actions">
        <button
          type="button"
          className="secondary"
          disabled={busy}
          onClick={() => void app.resetSettings()}
        >
          <RotateCcw />
          {t.resetSettings}
        </button>
        {state.history && state.account.status !== "offline" && (
          <button
            type="button"
            className="secondary danger-text"
            disabled={busy}
            onClick={() => void app.history(false)}
          >
            <Trash2 />
            {t.clearHistory}
          </button>
        )}
        {summary && summary.tasksCompleted > 0 && state.account.status !== "offline" && (
          <button
            type="button"
            className="secondary danger-text"
            disabled={busy}
            onClick={() => void app.clearCompletedTasks()}
          >
            <Trash2 />
            {t.clearCompletedTasks}
          </button>
        )}
      </div>

      <div className="about">
        <h3>
          Kipivo MyGo <span>0.2.0</span>
        </h3>
        <p>Pi Agent Core · Node.js 24 · ripgrep · kipivo-core</p>
        <p>
          {t.diff} · {state.diff ? t.enabled : t.disabled}
        </p>
      </div>
    </div>
  );
}
