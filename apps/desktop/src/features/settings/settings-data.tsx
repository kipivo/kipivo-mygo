import { Check, Copy, Download, RotateCcw, Trash2, Upload } from "lucide-react";
import { useEffect, useState } from "react";
import type { Workspace } from "../../app/controller.js";
import { Desktop, type DataSummary } from "../../bindings.gen.js";
import { SettingsGroup, SettingsRow } from "./settings-group.js";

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
    <div className="settings-sections">
      <SettingsGroup title={t.storageSummary}>
        <SettingsRow
          label={t.profileFolder}
          description={
            summary ? (
              <span className="mono-value">{summary.profileDir || "—"}</span>
            ) : (
              <span className="skeleton" style={{ width: 180, height: 12 }} />
            )
          }
        >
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
        </SettingsRow>

        <SettingsRow label={t.historyUsage}>
          {summary ? (
            <span className="row-value tabular">
              {summary.historyEnabled ? formatBytes(summary.historyBytes) : t.disabled}
            </span>
          ) : (
            <span className="skeleton" style={{ width: 56, height: 13 }} />
          )}
        </SettingsRow>

        <SettingsRow label={t.tasksUsage}>
          {summary ? (
            <span className="row-value tabular">
              {summary.tasksCompleted} / {summary.tasksTotal}
            </span>
          ) : (
            <span className="skeleton" style={{ width: 44, height: 13 }} />
          )}
        </SettingsRow>

        <SettingsRow label={t.modelsUsage}>
          {summary ? (
            <span className="row-value tabular">{summary.providersCount}</span>
          ) : (
            <span className="skeleton" style={{ width: 28, height: 13 }} />
          )}
        </SettingsRow>
      </SettingsGroup>

      <SettingsGroup title={t.sectionBackup}>
        <SettingsRow label={t.exportSettings} description={t.exportHint}>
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
        </SettingsRow>

        {importOpen && (
          <div className="settings-block">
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
          <div className="settings-block">
            <p role="status" className="footnote">
              {t.importSuccess}
            </p>
          </div>
        )}
      </SettingsGroup>

      <SettingsGroup title={t.sectionSystem}>
        <SettingsRow label={t.resetCleanup}>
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
        </SettingsRow>

        <SettingsRow
          label="Kipivo MyGo 0.2.0"
          description="Pi Agent Core · Node.js 24 · ripgrep · kipivo-core"
        >
          <span className="row-value">
            {t.diff} · {state.diff ? t.enabled : t.disabled}
          </span>
        </SettingsRow>
      </SettingsGroup>
    </div>
  );
}
