import { useEffect, useId, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";

export interface FlowStep {
  label: string;
  hint?: string;
}

interface Props {
  eyebrow: string;
  title: string;
  subtitle?: string;
  steps: FlowStep[];
  step: number;
  maxStep: number;
  onStepClick: (index: number) => void;
  onClose: () => void;
  onBack: () => void;
  onNext: () => void;
  nextLabel: string;
  nextBusyLabel?: string;
  busy: boolean;
  size?: "md" | "lg";
  children: ReactNode;
}

const FOCUSABLE =
  'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])';

export default function FlowModal({
  eyebrow,
  title,
  subtitle,
  steps,
  step,
  maxStep,
  onStepClick,
  onClose,
  onBack,
  onNext,
  nextLabel,
  nextBusyLabel,
  busy,
  size = "md",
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
      '.flow-body input:not([type="radio"]):not([type="checkbox"]):not([disabled]), .flow-body select:not([disabled]), .flow-body textarea:not([disabled])',
    );
    el?.focus({ preventScroll: true });
  }, [step]);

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
        <div
          ref={dialogRef}
          className={`flow-modal${size === "lg" ? " lg" : ""}`}
          role="dialog"
          aria-modal="true"
          aria-labelledby={titleId}
        >
          <form
            className="flow-form"
            noValidate
            onSubmit={(e) => {
              e.preventDefault();
              if (!busy) onNext();
            }}
          >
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
            <ol className="flow-steps">
              {steps.map((s, i) => {
                const state = i === step ? "current" : i <= maxStep ? "done" : "todo";
                return (
                  <li key={s.label} className={`flow-step-item ${state}`}>
                    <button
                      type="button"
                      className="flow-step-btn"
                      onClick={() => {
                        if (i <= maxStep && i !== step && !busy) onStepClick(i);
                      }}
                      disabled={i > maxStep || busy}
                      aria-current={i === step ? "step" : undefined}
                    >
                      <span className="flow-step-no" aria-hidden="true">{state === "done" ? "✓" : i + 1}</span>
                      <span className="flow-step-text">
                        <span className="flow-step-label">{s.label}</span>
                        {s.hint && <span className="flow-step-hint">{s.hint}</span>}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ol>
            <div className="flow-body">{children}</div>
            <footer className="flow-foot">
              <span className="flow-progress">
                步骤 <strong>{step + 1}</strong> / {steps.length}
              </span>
              <div className="flow-actions">
                <button type="button" className="btn ghost" onClick={onClose} disabled={busy}>
                  取消
                </button>
                {step > 0 && (
                  <button type="button" className="btn" onClick={onBack} disabled={busy}>
                    上一步
                  </button>
                )}
                <button type="submit" className="btn primary" disabled={busy}>
                  {busy ? (nextBusyLabel ?? "保存中…") : nextLabel}
                </button>
              </div>
            </footer>
          </form>
        </div>
      </div>
    </>,
    document.body,
  );
}
