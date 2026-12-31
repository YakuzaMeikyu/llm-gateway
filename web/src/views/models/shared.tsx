import { useEffect, useRef, type ReactNode } from "react";
import {
  inputModalitiesLabel,
  modalityLabel,
  modelCapabilitySummary,
  scheduleSummary,
  utcOffsetLabel,
  weekdaysLabel,
  windowsLabel,
} from "./labels";

export {
  inputModalitiesLabel,
  modalityLabel,
  modelCapabilitySummary,
  scheduleSummary,
  utcOffsetLabel,
  weekdaysLabel,
  windowsLabel,
};

export function FlowAlert({ message }: { message: string | null }) {
  const alertRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (message) alertRef.current?.scrollIntoView({ block: "nearest" });
  }, [message]);
  if (!message) return null;
  return (
    <div ref={alertRef} className="flow-alert" role="alert">
      <span className="flow-alert-mark" aria-hidden="true">!</span>
      <span>{message}</span>
    </div>
  );
}

export interface ReviewItem {
  label: string;
  value: ReactNode;
  mono?: boolean;
  wide?: boolean;
}

export function ReviewGrid({ items }: { items: ReviewItem[] }) {
  return (
    <dl className="review-grid">
      {items.map((it) => (
        <div key={it.label} className={`review-item${it.wide ? " wide" : ""}`}>
          <dt>{it.label}</dt>
          <dd className={it.mono ? "mono" : undefined}>{it.value}</dd>
        </div>
      ))}
    </dl>
  );
}
