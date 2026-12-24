import {
  CircleUserRound,
  Box,
  Check,
  CirclePlus,
  Globe2,
  Monitor,
  Moon,
  Plug,
  ShieldCheck,
  Sun,
  Trash2,
  Unplug,
} from "lucide-react";
import { useState, type FormEvent } from "react";
import { Account } from "./account.js";
import type { Profile, ProviderInput } from "./bindings.gen.js";
import type { Workspace } from "./controller.js";
import { Dialog } from "./dialog.js";

function ModelForm({ app, profile }: { app: Workspace; profile?: Profile }) {
  const { t, busy } = app;
  const [deleting, setDeleting] = useState(false);
  const [changedAddress, setChanged] = useState(false);
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const field = (name: string) => String(data.get(name) ?? "").trim();
    const params: ProviderInput = {
      type: "save",
      id: profile?.id,
      name: field("name") || field("model"),
      model: field("model"),
      baseUrl: field("baseUrl"),
      apiKey: field("apiKey"),
      contextWindow: Number(field("contextWindow")),
    };
    // Keys are write-only. Neither local storage nor component state retains one.
    (form.elements.namedItem("apiKey") as HTMLInputElement).value = "";
    void app.provider(params);
  }
  if (deleting && profile)
    return (
      <div className="stack">
        <h3>{t.removeModel}</h3>
        <p>{t.removeModelBody}</p>
        <div className="buttons">
          <button className="secondary" onClick={() => setDeleting(false)}>
            {t.cancel}
          </button>
          <button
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
    );
  return (
    <form className="stack" autoComplete="off" onSubmit={submit}>
      <div className="form-pair">
        <label>
          {t.profileName}
          <input
            name="name"
            defaultValue={profile?.name}
            maxLength={64}
            placeholder={t.profilePlaceholder}
          />
        </label>
        <label>
          {t.modelId}
          <input
            name="model"
            defaultValue={profile?.model}
            maxLength={188}
            required
            spellCheck={false}
            placeholder="model-id"
          />
        </label>
      </div>
      <label>
        {t.endpoint}
        <input
          name="baseUrl"
          defaultValue={profile?.baseUrl}
          type="url"
          spellCheck={false}
          required
          placeholder="https://api.openai.com/v1"
          maxLength={512}
          onChange={(e) =>
            setChanged(e.target.value.trim().replace(/\/+$/, "") !== profile?.baseUrl)
          }
        />
      </label>
      <div className="form-pair key-row">
        <label>
          {t.apiKey}
          <input
            name="apiKey"
            type="password"
            autoComplete="new-password"
            maxLength={4096}
            placeholder={profile?.hasKey && !changedAddress ? t.savedKey : t.apiKeyPlaceholder}
          />
        </label>
        <label>
          {t.context}
          <input
            name="contextWindow"
            type="number"
            min={8192}
            max={2000000}
            step="1"
            required
            defaultValue={profile?.contextWindow ?? 128000}
          />
        </label>
      </div>
      <p className="footnote">{t.keyHint}</p>
      <div className="buttons">
        {profile && (
          <button
            className="muted danger-text push"
            type="button"
            disabled={busy}
            onClick={() => setDeleting(true)}
          >
            <Trash2 />
            {t.removeModel}
          </button>
        )}
        <button className="primary" disabled={busy} type="submit">
          {t.save}
        </button>
      </div>
    </form>
  );
}

function Models({ app }: { app: Workspace }) {
  const { t, state, fail } = app;
  const [id, setId] = useState(state.profiles.find((p) => p.id === state.active.source)?.id ?? "");
  const profile = state.profiles.find((p) => p.id === id);
  return (
    <div className="stack">
      <p>{t.providerHint}</p>
      {state.profiles.length > 0 && (
        <div className="profile-list">
          <select
            aria-label={t.editModel}
            value={id}
            onChange={(e) => {
              setId(e.target.value);
              fail(undefined);
            }}
          >
            {state.profiles.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name} · {p.model}
              </option>
            ))}
            <option value="">{t.addModel}</option>
          </select>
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
      )}
      <ModelForm key={id} app={app} profile={profile} />
    </div>
  );
}

function Access({ app }: { app: Workspace }) {
  const { state: s, t, busy } = app;
  const [domain, setDomain] = useState("");
  const cli =
    s.active.source === "codex" ? t.codexAccess : s.active.source === "pi" ? t.piAccess : undefined;
  return (
    <div className="stack access">
      <div className="access-row">
        <ShieldCheck />
        <div>
          <strong>{t.allowWrites}</strong>
          <p>{cli ?? (s.allowWrite ? t.writeDetails : t.readDetails)}</p>
        </div>
        <button
          className="toggle"
          aria-label={t.allowWrites}
          role="switch"
          aria-checked={s.allowWrite}
          disabled={busy}
          onClick={() => void app.grant("write", !s.allowWrite)}
        >
          <span />
        </button>
      </div>
      {!cli && (
        <>
          <div className="access-row">
            <Globe2 />
            <div>
              <strong>{s.browserHost || t.browserOff}</strong>
              <p>{s.browserHost ? t.browserHintOn : t.browserHint}</p>
            </div>
            {s.browserHost && (
              <button
                className="secondary"
                disabled={busy}
                onClick={() => void app.grant("browser", false)}
              >
                {t.revoke}
              </button>
            )}
          </div>
          {!s.browserHost && (
            <form
              className="domain"
              onSubmit={(e) => {
                e.preventDefault();
                void app.grant("browser", true, domain);
              }}
            >
              <input
                aria-label={t.domain}
                autoCapitalize="off"
                spellCheck={false}
                placeholder="docs.example.com"
                value={domain}
                maxLength={253}
                required
                onChange={(e) => setDomain(e.target.value)}
              />
              <button type="submit" className="primary" disabled={busy || !domain.trim()}>
                {t.grant}
              </button>
            </form>
          )}
        </>
      )}
      <p className="footnote">{t.accessNote}</p>
    </div>
  );
}

function Agent({ app }: { app: Workspace }) {
  const { state: s, t, busy } = app;
  return (
    <section className="stack">
      <div className="tool-title">
        <h3>{t.installedCLI}</h3>
        <button
          className="secondary"
          data-test="discover"
          disabled={busy}
          onClick={() => void app.tools("discover")}
        >
          {t.discover}
        </button>
      </div>
      <p>{t.cliDetails}</p>
      {(["codex", "pi"] as const).map((key) => (
        <div key={key} className="tool-line" data-test={key + "-tool"}>
          <div>
            <b>{key === "codex" ? "Codex CLI" : "Pi CLI"}</b>
            <small>{s[key] || t.cliMissing}</small>
          </div>
          {s[key] && (
            <button
              type="button"
              className="icon"
              aria-label={t.removeAgent}
              title={t.removeAgent}
              disabled={busy}
              onClick={() => void app.tools("remove-" + key)}
            >
              <Unplug />
            </button>
          )}
          <button
            className="secondary"
            type="button"
            disabled={busy}
            onClick={() => void app.tools(key)}
          >
            {s[key] ? t.replaceAgent : t.chooseAgent}
          </button>
          {s[key] && (
            <button
              className="primary"
              disabled={busy}
              onClick={() => {
                void app.chat("model", 0, key).then((ok) => {
                  if (ok) app.openPanel();
                });
              }}
            >
              {s.active.source === key ? t.active : t.useCLI}
            </button>
          )}
        </div>
      ))}
      <h3 className="tool-heading">{t.external} · ACP</h3>
      <p>{t.externalDetails}</p>
      <div className="connection">
        <Plug />
        <strong>{s.external || t.noAgent}</strong>
        {s.external && (
          <button
            className="icon"
            disabled={busy}
            aria-label={t.removeAgent}
            title={t.removeAgent}
            onClick={() => void app.external(true)}
          >
            <Unplug />
          </button>
        )}
        <button className="secondary" disabled={busy} onClick={() => void app.external(false)}>
          {s.external ? t.replaceAgent : t.chooseAgent}
        </button>
      </div>
      <p>{t.externalWarning}</p>
      <p className="footnote">{t.externalSession}</p>
      {s.external && (
        <div className="buttons">
          <button
            className="primary"
            disabled={busy}
            onClick={() => {
              if (app.isExternal) {
                app.openPanel();
                return;
              }
              void app.chat("model", 0, "acp").then((ok) => {
                if (ok) app.openPanel();
              });
            }}
          >
            <Check />
            {app.isExternal ? t.active : t.save}
          </button>
        </div>
      )}
    </section>
  );
}

function Appearance({ app }: { app: Workspace }) {
  const { t, state } = app;
  return (
    <div className="stack">
      <div className="line">
        <strong>{t.language}</strong>
        <select
          aria-label={t.language}
          value={app.locale}
          onChange={(e) => app.setLanguage(e.target.value === "zh-CN" ? "zh-CN" : "en")}
        >
          <option value="zh-CN">简体中文</option>
          <option value="en">English</option>
        </select>
      </div>
      <div className="line">
        <strong>{t.theme}</strong>
        <div className="segmented">
          {(
            [
              ["system", Monitor],
              ["light", Sun],
              ["dark", Moon],
            ] as const
          ).map(([key, Icon]) => (
            <button
              key={key}
              aria-pressed={app.theme === key}
              onClick={() => app.setAppearance(key)}
            >
              <Icon />
              {t[key]}
            </button>
          ))}
        </div>
      </div>
      <div className="about">
        <h3>
          Kipivo MyGo <span>0.2.0</span>
        </h3>
        <p>Pi Agent Core · Node.js 24 · ripgrep · agent-browser</p>
        <p>
          {t.diff} · {state.diff ? t.enabled : t.disabled}
        </p>
      </div>
    </div>
  );
}

export function Settings({ app }: { app: Workspace }) {
  const { panel, busy, t, openPanel, failure } = app;
  if (!panel) return null;
  const isAccess = panel === "access";
  const login = !!app.state.account.code;
  return (
    <Dialog
      title={isAccess ? t.rights : t.settings}
      closeLabel={t.close}
      close={() => (login ? void app.cancelLogin() : openPanel())}
      compact={isAccess}
      locked={busy && !login}
    >
      {!isAccess && (
        <div className="tabs">
          {(
            [
              ["models", t.models, Box],
              ["agent", t.localTools, Plug],
              ["appearance", t.appearance, Monitor],
              ["account", t.account, CircleUserRound],
            ] as const
          ).map(([key, label, Icon]) => (
            <button
              key={key}
              aria-pressed={panel === key}
              disabled={busy || login}
              onClick={() => openPanel(key)}
            >
              <Icon />
              {label}
            </button>
          ))}
        </div>
      )}
      <div className="modal-body">
        {panel === "models" ? (
          <Models app={app} />
        ) : panel === "agent" ? (
          <Agent app={app} />
        ) : panel === "appearance" ? (
          <Appearance app={app} />
        ) : panel === "account" ? (
          <Account app={app} />
        ) : (
          <Access app={app} />
        )}
        {failure && (
          <div className="error" role="alert">
            {failure}
          </div>
        )}
      </div>
    </Dialog>
  );
}
