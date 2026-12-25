import { ArrowUpRight, CircleUserRound, LogOut, RefreshCw } from "lucide-react";
import type { Workspace } from "../../app/controller.js";

export function Account({ app }: { app: Workspace }) {
  const {
    t,
    state: { account: a },
    busy,
  } = app;
  const message = t.accountStatus[a.note as keyof typeof t.accountStatus];
  return (
    <section className="stack account-section">
      {a.code ? (
        <>
          <h3>{t.waitingLogin}</h3>
          <p>{t.deviceHint}</p>
          <div className="device-code">
            <strong data-test="user-code">{a.code}</strong>
            <p>
              {t.expires} · {new Date(a.expires).toLocaleTimeString(app.locale)}
            </p>
          </div>
          <div className="site-address">{a.origin}/device</div>
          <div className="buttons">
            <button
              className="secondary"
              data-test="cancel-login"
              onClick={() => void app.cancelLogin()}
            >
              {t.stopLogin}
            </button>
            <button className="primary" disabled={busy} onClick={() => void app.account("visit")}>
              {t.visitSite}
              <ArrowUpRight />
            </button>
          </div>
        </>
      ) : (
        <>
          <div className="account-card">
            <CircleUserRound />
            <div>
              <h3 data-test="viewer">
                {a.status === "signedIn"
                  ? a.name || t.signedIn
                  : a.status === "guest"
                    ? t.guest
                    : t.account}
              </h3>
              {a.email && <p>{a.email}</p>}
            </div>
            {!!a.origin && (
              <button
                className="icon"
                disabled={busy}
                aria-label={t.refresh}
                title={t.refresh}
                onClick={() => void app.account("refresh")}
              >
                <RefreshCw />
              </button>
            )}
          </div>
          <p>
            {!a.origin
              ? t.accountOff
              : a.status === "offline"
                ? t.offlineAccount
                : t.accountDetails}
          </p>
          {!!a.origin && (
            <>
              <div className="site-address">{a.origin}</div>
              {a.status === "signedIn" && <p className="footnote">{t.webSecurityHint}</p>}
              <div className="buttons">
                {a.status === "guest" ? (
                  <button
                    className="primary"
                    data-test="signin"
                    disabled={busy}
                    onClick={() => void app.account("begin")}
                  >
                    {t.signIn}
                    <ArrowUpRight />
                  </button>
                ) : (
                  <>
                    <button
                      className="secondary push"
                      disabled={busy}
                      onClick={() => app.openAccountPortal("security")}
                    >
                      {t.manageWebAccount}
                      <ArrowUpRight />
                    </button>
                    <button
                      className="secondary"
                      data-test="signout"
                      disabled={busy || (a.note === "storage" && a.status === "offline")}
                      onClick={() => void app.account("signout")}
                    >
                      <LogOut />
                      {t.signOut}
                    </button>
                  </>
                )}
              </div>
            </>
          )}
        </>
      )}
      {message && (
        <p role="status" className="warning">
          {message}
        </p>
      )}
    </section>
  );
}
