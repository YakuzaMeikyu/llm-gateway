import { useEffect, useRef, useState, type TransitionEvent } from "react";
import { ROLL_DURATION_MS, rollingSteps, rollingTokens } from "../rolling-number";

type Props = {
  value: number | null;
  format: (value: number) => string;
  durationMs?: number;
};

let reducedMotionQuery: MediaQueryList | null = null;

function prefersReducedMotion(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return false;
  if (reducedMotionQuery === null) reducedMotionQuery = window.matchMedia("(prefers-reduced-motion: reduce)");
  return reducedMotionQuery.matches;
}

const REEL_TEXT = Array.from({ length: 60 }, (_, index) => String(index % 10)).join("\n");

function RollingDigit({ digit, durationMs }: { digit: number; durationMs: number }) {
  const [offset, setOffset] = useState(0);
  const [snap, setSnap] = useState(false);
  const target = useRef(0);
  const snapFrame = useRef(0);

  useEffect(() => {
    const previous = target.current;
    target.current = digit;
    if (previous === digit) return;
    setSnap(false);
    setOffset((value) => value + rollingSteps(previous, digit));
  }, [digit]);

  useEffect(() => () => cancelAnimationFrame(snapFrame.current), []);

  function settle(event: TransitionEvent<HTMLSpanElement>) {
    if (event.propertyName !== "transform" || offset < 10) return;
    setSnap(true);
    setOffset(offset % 10);
    cancelAnimationFrame(snapFrame.current);
    snapFrame.current = requestAnimationFrame(() => {
      snapFrame.current = requestAnimationFrame(() => setSnap(false));
    });
  }

  return (
    <span className="rolling-digit">
      <span
        className="rolling-digit-reel"
        style={{
          transform: `translateY(-${offset}lh)`,
          transition: snap ? "none" : `transform ${durationMs}ms cubic-bezier(0.25, 0.46, 0.45, 0.94)`,
        }}
        onTransitionEnd={settle}
      >
        {REEL_TEXT}
      </span>
    </span>
  );
}

export default function RollingNumber({ value, format, durationMs = ROLL_DURATION_MS }: Props) {
  if (value === null) return <span className="rolling-number">—</span>;
  const text = format(value);
  if (prefersReducedMotion() || durationMs <= 0) {
    return <span className="rolling-number">{text}</span>;
  }
  return (
    <span className="rolling-number">
      <span className="rolling-number-strut" aria-hidden="true">{"\u200B"}</span>
      {rollingTokens(text).map((token) =>
        token.kind === "digit" ? (
          <RollingDigit key={token.key} digit={token.digit} durationMs={durationMs} />
        ) : (
          <span key={token.key} className="rolling-symbol">{token.text}</span>
        ),
      )}
      <span className="rolling-number-accessible">{text}</span>
    </span>
  );
}
