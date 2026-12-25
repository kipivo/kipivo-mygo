import type { ReactNode } from "react";

export function SettingsGroup({
  title,
  action,
  children,
}: {
  title?: ReactNode;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="settings-group">
      {(title || action) && (
        <div className="settings-group-head">
          {title && <h3>{title}</h3>}
          {action}
        </div>
      )}
      <div className="settings-card">{children}</div>
    </section>
  );
}

export function SettingsRow({
  label,
  htmlFor,
  description,
  children,
  className,
}: {
  label: ReactNode;
  htmlFor?: string;
  description?: ReactNode;
  children?: ReactNode;
  className?: string;
}) {
  return (
    <div className={className ? `settings-row ${className}` : "settings-row"}>
      <div className="settings-row-meta">
        {htmlFor ? (
          <label htmlFor={htmlFor} className="settings-row-label">
            {label}
          </label>
        ) : (
          <strong>{label}</strong>
        )}
        {description && <p>{description}</p>}
      </div>
      {children !== undefined && <div className="settings-row-control">{children}</div>}
    </div>
  );
}
