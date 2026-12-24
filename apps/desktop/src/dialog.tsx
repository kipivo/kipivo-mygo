import { X } from "lucide-react";
import { useEffect, useRef, type ReactNode } from "react";

export function Dialog({
  title,
  closeLabel,
  children,
  close,
  wide = false,
  compact = false,
  locked = false,
}: {
  title: string;
  closeLabel: string;
  children: ReactNode;
  close: () => void;
  wide?: boolean;
  compact?: boolean;
  locked?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const node = ref.current!;
    node.showModal();
    return () => node.close();
  }, []);
  return (
    <dialog
      ref={ref}
      className={compact ? "compact" : wide ? "wide" : ""}
      aria-label={title}
      onCancel={(e) => {
        e.preventDefault();
        if (!locked) close();
      }}
      onClick={(e) => {
        if (locked || e.target !== ref.current) return;
        const r = e.currentTarget.getBoundingClientRect();
        if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom)
          close();
      }}
    >
      <div className="modal-head">
        <h2>{title}</h2>
        <button
          type="button"
          className="icon"
          aria-label={closeLabel}
          title={closeLabel}
          onClick={close}
          disabled={locked}
        >
          <X />
        </button>
      </div>
      {children}
    </dialog>
  );
}
