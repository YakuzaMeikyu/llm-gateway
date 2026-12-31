import { useEffect, useId, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";

interface Props {
  eyebrow?: string;
  title: string;
  subtitle?: string;
  busy?: boolean;
  onClose: () => void;
  children: ReactNode;
}

const FOCUSABLE =
  'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])';

export default function FormDialog({
  eyebrow = "FORM",
  title,
  subtitle,
  busy = false,
  onClose,
  children,
}: Props) {
  const titleId = useId();
  const dialogRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (!busy) {
          e.preventDefault();
          onClose();
        }
        return;
      }
      if (e.key !== "Tab" || !dialogRef.current) return;
      const list = Array.from(dialogRef.current.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
        (el) => el.offsetParent !== null,
      );
      if (list.length === 0) return;
      const first = list[0];
      const last = list[list.length - 1];
      const active = document.activeElement as HTMLElement | null;
      if (!dialogRef.current.contains(active)) {
        e.preventDefault();
        first.focus();
      } else if (e.shiftKey && active === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && active === last) {
        e.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [busy, onClose]);

  useEffect(() => {
    const el = dialogRef.current?.querySelector<HTMLElement>(
      '.flow-body input:not([type="file"]):not([type="checkbox"]):not([type="radio"]):not([disabled]), .flow-body select:not([disabled]), .flow-body textarea:not([disabled])',
    );
    el?.focus({ preventScroll: true });
  }, []);

  return createPortal(
    <>
      <div
        className="overlay show flow-overlay"
        onClick={() => {
          if (!busy) onClose();
        }}
      />
      <div
        className="modal-wrap flow-wrap"
        onClick={(e) => {
          if (e.target === e.currentTarget && !busy) onClose();
        }}
      >
        <div ref={dialogRef} className="flow-modal lg" role="dialog" aria-modal="true" aria-labelledby={titleId}>
          <header className="flow-head">
            <div className="flow-head-main">
              <div className="flow-eyebrow">{eyebrow}</div>
              <h2 className="flow-title" id={titleId}>{title}</h2>
              {subtitle && <div className="flow-sub">{subtitle}</div>}
            </div>
            <button type="button" className="flow-close" aria-label="关闭" onClick={onClose} disabled={busy}>
              ×
            </button>
          </header>
          <div className="flow-body">{children}</div>
        </div>
      </div>
    </>,
    document.body,
  );
}
