import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

interface InfoTipProps {
  title: string;
  content: string;
}

interface TipPosition {
  left: number;
  top: number;
}

const VIEWPORT_MARGIN = 8;
const TRIGGER_GAP = 8;
const FALLBACK_WIDTH = 264;
const FALLBACK_HEIGHT = 92;

function computePosition(trigger: DOMRect, tip: DOMRect | null): TipPosition {
  const width = tip?.width ?? FALLBACK_WIDTH;
  const height = tip?.height ?? FALLBACK_HEIGHT;
  const centered = trigger.left + trigger.width / 2 - width / 2;
  const left = Math.max(VIEWPORT_MARGIN, Math.min(centered, window.innerWidth - width - VIEWPORT_MARGIN));
  const below = trigger.bottom + TRIGGER_GAP;
  const above = trigger.top - height - TRIGGER_GAP;
  const top = below + height <= window.innerHeight - VIEWPORT_MARGIN ? below : Math.max(VIEWPORT_MARGIN, above);
  return { left, top };
}

export default function InfoTip({ title, content }: InfoTipProps) {
  const [open, setOpen] = useState(false);
  const [position, setPosition] = useState<TipPosition>({ left: 0, top: 0 });
  const triggerRef = useRef<HTMLButtonElement>(null);
  const tipRef = useRef<HTMLDivElement>(null);
  const id = useId();

  useLayoutEffect(() => {
    if (!open) return;
    const trigger = triggerRef.current;
    if (!trigger) return;
    setPosition(computePosition(trigger.getBoundingClientRect(), tipRef.current?.getBoundingClientRect() ?? null));
  }, [open, content]);

  useEffect(() => {
    if (!open) return;
    function close() {
      setOpen(false);
    }
    function onPointerDown(event: PointerEvent) {
      if (triggerRef.current?.contains(event.target as Node)) return;
      close();
    }
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") close();
    }
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    window.addEventListener("scroll", close, true);
    window.addEventListener("resize", close);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("scroll", close, true);
      window.removeEventListener("resize", close);
    };
  }, [open]);

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        className="info-tip-trigger"
        aria-label={`查看「${title}」说明`}
        aria-describedby={open ? id : undefined}
        onMouseEnter={() => setOpen(true)}
        onMouseLeave={() => setOpen(false)}
        onFocus={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        onClick={(event) => {
          event.stopPropagation();
          setOpen(true);
        }}
      >
        <span aria-hidden="true">i</span>
      </button>
      {open &&
        createPortal(
          <div
            ref={tipRef}
            id={id}
            role="tooltip"
            className="info-tip-pop"
            style={{ left: position.left, top: position.top }}
          >
            <div className="info-tip-pop-title">{title}</div>
            <div className="info-tip-pop-body">{content}</div>
          </div>,
          document.body,
        )}
    </>
  );
}
