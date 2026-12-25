import { CirclePlus, Loader2, Lock, Star, Trash2 } from "lucide-react";
import { useId, useRef, useState, type FormEvent } from "react";
import type { Workspace } from "../../app/controller.js";
import { Desktop, type Profile, type ProviderInput } from "../../bindings.gen.js";
import { errorKey } from "../../i18n/index.js";
import { InfoTip, SettingsGroup, SettingsRow } from "./settings-group.js";

const CONTEXT_PRESETS = [
  { label: "32K", value: 32768 },
  { label: "128K", value: 128000 },
  { label: "200K", value: 200000 },
  { label: "1M", value: 1000000 },
] as const;

function formatCompactTokens(tokens: number) {
  if (tokens >= 1000000) return `${(tokens / 1000000).toFixed(tokens % 1000000 === 0 ? 0 : 1)}M`;
  return `${Math.round(tokens / 1000)}K`;
}

function protocolTag(api?: string) {
  if (api === "anthropic-messages") return "Anthropic";
  if (api === "google-generative-ai") return "Gemini";
  if (api === "openai-responses") return "Responses";
  return "OpenAI";
}

function ModelForm({ app, profile }: { app: Workspace; profile?: Profile }) {
  const { t, busy, state } = app;
  const idPrefix = useId();
  const formRef = useRef<HTMLFormElement>(null);
  const [deleting, setDeleting] = useState(false);
  const [changedAddress, setChanged] = useState(false);
  const [selectedApi, setSelectedApi] = useState(profile?.api ?? "openai-completions");
  const initialCtx = profile?.contextWindow ?? 128000;
  const [contextWindow, setContextWindow] = useState(initialCtx);
  const [customCtx, setCustomCtx] = useState(
    !CONTEXT_PRESETS.some((item) => item.value === initialCtx),
  );
  const [probing, setProbing] = useState(false);
  const [probeLatency, setProbeLatency] = useState<number>();
  const [probeError, setProbeError] = useState<string>();

  const endpointPlaceholder =
    selectedApi === "anthropic-messages"
      ? "https://api.anthropic.com"
      : selectedApi === "google-generative-ai"
        ? "https://generativelanguage.googleapis.com/v1beta"
        : "https://api.openai.com/v1";

  function collect(form: HTMLFormElement, type: "save" | "test"): ProviderInput {
    const data = new FormData(form);
    const field = (name: string) => String(data.get(name) ?? "").trim();
    return {
      type,
      id: profile?.id,
      name: field("name") || field("model"),
      model: field("model"),
      baseUrl: field("baseUrl"),
      apiKey: field("apiKey"),
      contextWindow: Number(field("contextWindow")) || contextWindow,
      api: field("api") || "openai-completions",
      reasoningEffort: field("reasoningEffort") || "off",
    };
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const params = collect(form, "save");
    // Keys are write-only. Neither local storage nor component state retains one.
    (form.elements.namedItem("apiKey") as HTMLInputElement).value = "";
    setProbeLatency(undefined);
    setProbeError(undefined);
    void app.provider(params);
  }

  async function testConnection() {
    const form = formRef.current;
    if (!form || !form.reportValidity() || probing || busy) return;
    setProbing(true);
    setProbeLatency(undefined);
    setProbeError(undefined);
    app.fail(undefined);
    try {
      const result = await Desktop.testProvider(state.revision, collect(form, "test"));
      setProbeLatency(result.latencyMs);
    } catch (caught) {
      setProbeError(t.errors[errorKey(caught)]);
    } finally {
      setProbing(false);
    }
  }

  if (deleting && profile) {
    return (
      <SettingsGroup title={t.removeModel}>
        <div className="settings-block">
          <p>{t.removeModelBody}</p>
          <div className="buttons">
            <button type="button" className="secondary" onClick={() => setDeleting(false)}>
              {t.cancel}
            </button>
            <button
              type="button"
              className="danger"
              disabled={busy}
              onClick={() =>
                void app.provider({
                  id: profile.id,
                  model: "",
                  name: "",
                  baseUrl: "",
                  contextWindow: 0,
                  type: "remove",
                  apiKey: "",
                })
              }
            >
              {t.removeModel}
            </button>
          </div>
        </div>
      </SettingsGroup>
    );
  }

  return (
    <form ref={formRef} autoComplete="off" onSubmit={submit}>
      <SettingsGroup title={profile ? t.editModel : t.addModel}>
        <SettingsRow label={t.profileName} htmlFor={`${idPrefix}-name`}>
          <input
            id={`${idPrefix}-name`}
            name="name"
            defaultValue={profile?.name}
            maxLength={64}
            placeholder={t.profilePlaceholder}
          />
        </SettingsRow>

        <SettingsRow label={t.modelId} htmlFor={`${idPrefix}-model`}>
          <input
            id={`${idPrefix}-model`}
            name="model"
            defaultValue={profile?.model}
            maxLength={188}
            required
            spellCheck={false}
            placeholder="model-id"
          />
        </SettingsRow>

        <SettingsRow label={t.endpoint} htmlFor={`${idPrefix}-url`}>
          <input
            id={`${idPrefix}-url`}
            name="baseUrl"
            defaultValue={profile?.baseUrl}
            type="url"
            spellCheck={false}
            required
            placeholder={endpointPlaceholder}
            maxLength={512}
            onChange={(e) => {
              setChanged(e.target.value.trim().replace(/\/+$/, "") !== profile?.baseUrl);
              setProbeLatency(undefined);
              setProbeError(undefined);
            }}
          />
        </SettingsRow>

        <SettingsRow label={t.apiProtocol} htmlFor={`${idPrefix}-api`}>
          <select
            id={`${idPrefix}-api`}
            name="api"
            value={selectedApi}
            onChange={(event) => {
              setSelectedApi(event.target.value);
              setProbeLatency(undefined);
              setProbeError(undefined);
            }}
          >
            <option value="openai-completions">{t.apiCompletions}</option>
            <option value="openai-responses">{t.apiResponses}</option>
            <option value="anthropic-messages">{t.apiAnthropic}</option>
            <option value="google-generative-ai">{t.apiGemini}</option>
          </select>
        </SettingsRow>

        <SettingsRow label={t.reasoningEffort} htmlFor={`${idPrefix}-effort`}>
          <select
            id={`${idPrefix}-effort`}
            name="reasoningEffort"
            defaultValue={profile?.reasoningEffort ?? "off"}
          >
            <option value="off">{t.reasoningOff}</option>
            <option value="low">{t.reasoningLow}</option>
            <option value="medium">{t.reasoningMedium}</option>
            <option value="high">{t.reasoningHigh}</option>
          </select>
        </SettingsRow>

        <SettingsRow
          label={
            <span className="group-title-with-tip">
              <span>{t.apiKey}</span>
              <span className="cap-pill">
                <Lock />
                {t.localKeyBadge}
              </span>
              <InfoTip text={t.keyHint} />
            </span>
          }
          htmlFor={`${idPrefix}-key`}
        >
          <input
            id={`${idPrefix}-key`}
            name="apiKey"
            type="password"
            autoComplete="new-password"
            maxLength={4096}
            placeholder={profile?.hasKey && !changedAddress ? t.savedKey : t.apiKeyPlaceholder}
          />
        </SettingsRow>

        <SettingsRow label={t.context}>
          <div className="context-presets">
            {CONTEXT_PRESETS.map((preset) => (
              <button
                key={preset.value}
                type="button"
                aria-pressed={!customCtx && contextWindow === preset.value}
                onClick={() => {
                  setCustomCtx(false);
                  setContextWindow(preset.value);
                }}
              >
                {preset.label}
              </button>
            ))}
            <button type="button" aria-pressed={customCtx} onClick={() => setCustomCtx(true)}>
              {t.customContext}
            </button>
          </div>
          {customCtx ? (
            <input
              id={`${idPrefix}-ctx`}
              aria-label={t.context}
              name="contextWindow"
              type="number"
              min={8192}
              max={2000000}
              step="1"
              required
              value={contextWindow}
              onChange={(e) => setContextWindow(Number(e.target.value) || 8192)}
              className="context-custom-input"
            />
          ) : (
            <input type="hidden" name="contextWindow" value={contextWindow} />
          )}
        </SettingsRow>

        <div className="settings-block">
          {probeLatency !== undefined && (
            <p role="status" className="footnote">
              {t.connectionOk} · {probeLatency} ms
            </p>
          )}
          {probeError && (
            <div className="error" role="alert">
              {probeError}
            </div>
          )}
          <div className="buttons">
            {profile && (
              <button
                className="muted danger-text push"
                type="button"
                disabled={busy || probing}
                onClick={() => setDeleting(true)}
              >
                <Trash2 />
                {t.removeModel}
              </button>
            )}
            <button
              className="secondary"
              type="button"
              disabled={busy || probing}
              aria-busy={probing || undefined}
              onClick={() => void testConnection()}
            >
              {probing && <Loader2 className="spin" />}
              {probing ? t.testingConnection : t.testConnection}
            </button>
            <button className="primary" disabled={busy || probing} type="submit">
              {t.save}
            </button>
          </div>
        </div>
      </SettingsGroup>
    </form>
  );
}

export function Models({ app }: { app: Workspace }) {
  const { t, state, busy, fail } = app;
  const [id, setId] = useState(state.profiles.find((p) => p.id === state.active.source)?.id ?? "");
  const profile = state.profiles.find((p) => p.id === id);

  function toggleDefault(targetId: string) {
    const nextDefault = state.settings.defaultSource === targetId ? "" : targetId;
    void app.saveSettings({ ...state.settings, defaultSource: nextDefault });
  }

  return (
    <div className="settings-sections">
      {state.profiles.length > 0 && (
        <SettingsGroup
          title={t.savedModels}
          action={
            <div className="profile-list">
              <button
                className="secondary"
                type="button"
                disabled={!id}
                onClick={() => {
                  setId("");
                  fail(undefined);
                }}
              >
                <CirclePlus />
                {t.addModel}
              </button>
            </div>
          }
        >
          {state.profiles.map((p) => {
            const isSelected = p.id === id;
            const isActive = state.active.source === p.id;
            const isDefault = state.settings.defaultSource === p.id;
            return (
              <div
                key={p.id}
                className="settings-row model-card-row"
                data-selected={isSelected || undefined}
              >
                <button
                  type="button"
                  className="model-select-btn"
                  onClick={() => {
                    setId(p.id);
                    fail(undefined);
                  }}
                >
                  <span className="model-row-title">
                    <strong>{p.name}</strong>
                    <span className="cap-pill">{protocolTag(p.api)}</span>
                    <span className="cap-pill tabular">{formatCompactTokens(p.contextWindow)}</span>
                    {isActive && <span className="cap-pill active-pill">{t.active}</span>}
                  </span>
                  <small className="mono-value">{p.model}</small>
                </button>
                <div className="settings-row-control">
                  <button
                    type="button"
                    className="icon star-btn"
                    aria-label={t.setDefault}
                    title={isDefault ? t.defaultBadge : t.setDefault}
                    aria-pressed={isDefault}
                    disabled={busy}
                    onClick={() => toggleDefault(p.id)}
                  >
                    <Star />
                  </button>
                </div>
              </div>
            );
          })}
        </SettingsGroup>
      )}
      <ModelForm key={id} app={app} profile={profile} />
    </div>
  );
}
