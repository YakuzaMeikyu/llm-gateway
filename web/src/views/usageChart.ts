export const TIP_GAP = 14;
export const TIP_EDGE = 8;
export const BAR_STAGGER_MAX_MS = 200;
export const BAR_STAGGER_STEP_MS = 24;
export const BAR_MAX_WIDTH = 48;
export const BAR_WIDTH_RATIO = 0.62;

export function barDelayMs(index: number, count: number): number {
  if (count <= 1) return 0;
  const clamped = Math.max(0, Math.min(count - 1, index));
  const step = Math.min(BAR_STAGGER_STEP_MS, BAR_STAGGER_MAX_MS / (count - 1));
  return Math.round(clamped * step);
}

export function chartBarWidth(slot: number): number {
  return Math.max(2, Math.min(BAR_MAX_WIDTH, slot * BAR_WIDTH_RATIO));
}

export interface TipAnchor {
  x: number;
  y: number;
}

export interface TipSize {
  width: number;
  height: number;
}

export interface TipViewport {
  width: number;
  height: number;
}

export function computeTipTransform(anchor: TipAnchor, size: TipSize, viewport: TipViewport): string {
  let left = anchor.x + TIP_GAP;
  if (left + size.width > viewport.width - TIP_EDGE) left = anchor.x - TIP_GAP - size.width;
  let top = anchor.y + TIP_GAP;
  if (top + size.height > viewport.height - TIP_EDGE) top = anchor.y - TIP_GAP - size.height;
  return `translate3d(${Math.round(Math.max(TIP_EDGE, left))}px, ${Math.round(Math.max(TIP_EDGE, top))}px, 0)`;
}
