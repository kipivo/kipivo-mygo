import { type AccountError, useTranslations } from "@kipivo/i18n/web";
import { Button, TextField } from "@kipivo/ui";
import { useState, type SubmitEvent } from "react";
import { api } from "./api.js";

interface DeleteAccountSectionProps {
  email: string;
  hasPassword: boolean;
  onDeleted: () => void;
}

export function DeleteAccountSection({ email, hasPassword, onDeleted }: DeleteAccountSectionProps) {
  const t = useTranslations("common");
  const [open, setOpen] = useState(false);
  const [confirmEmail, setConfirmEmail] = useState("");
  const [password, setPassword] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<AccountError | null>(null);

  async function handleDelete(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    if (confirmEmail.trim().toLowerCase() !== email.trim().toLowerCase()) {
      setError("confirmEmailMismatch");
      return;
    }
    if (hasPassword && !password) {
      setError("invalidPassword");
      return;
    }
    setPending(true);
    setError(null);
    try {
      await api.account.delete({
        confirmEmail: confirmEmail.trim(),
        ...(hasPassword ? { password } : {}),
      });
      onDeleted();
    } catch (caught: unknown) {
      const code =
        caught && typeof caught === "object" && "code" in caught
          ? String((caught as { code?: unknown }).code)
          : "";
      if (code === "INVALID_PASSWORD") setError("invalidPassword");
      else if (code === "BAD_REQUEST") setError("confirmEmailMismatch");
      else setError("accountDelete");
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="border-t border-line pt-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0 flex-1">
          <h3 className="text-sm font-semibold text-destructive">{t("account.deleteHeading")}</h3>
          <p className="mt-0.5 text-xs leading-relaxed text-secondary">
            {t("account.deleteWarning")}
          </p>
        </div>
        {!open && (
          <button
            type="button"
            onClick={() => {
              setOpen(true);
              setError(null);
            }}
            className="inline-flex h-8.5 shrink-0 cursor-pointer items-center justify-center rounded-xl border border-destructive/35 bg-canvas px-3 text-xs font-medium text-destructive transition-colors hover:bg-destructive/10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          >
            {t("account.deleteAction")}
          </button>
        )}
      </div>

      {open && (
        <form noValidate className="mt-4 grid gap-3" onSubmit={handleDelete}>
          <TextField
            name="confirmEmail"
            type="email"
            label={t("account.deleteConfirmEmail", { email })}
            value={confirmEmail}
            disabled={pending}
            autoComplete="off"
            onChange={(event) => {
              setConfirmEmail(event.target.value);
              setError(null);
            }}
          />
          {hasPassword && (
            <TextField
              name="deletePassword"
              type="password"
              label={t("account.deletePasswordLabel")}
              value={password}
              disabled={pending}
              autoComplete="current-password"
              onChange={(event) => {
                setPassword(event.target.value);
                setError(null);
              }}
            />
          )}
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {t(`error.${error}`)}
            </p>
          )}
          <div className="flex flex-wrap items-center justify-end gap-2">
            <button
              type="button"
              disabled={pending}
              onClick={() => {
                setOpen(false);
                setConfirmEmail("");
                setPassword("");
                setError(null);
              }}
              className="btn-ghost-sm h-9 px-3 text-xs"
            >
              {t("account.deleteCancel")}
            </button>
            <Button
              type="submit"
              disabled={pending}
              loading={pending}
              className="h-9 border-destructive bg-destructive px-4 text-sm text-white hover:bg-destructive/90"
            >
              {t("account.deleteConfirmButton")}
            </Button>
          </div>
        </form>
      )}
    </div>
  );
}
