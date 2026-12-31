import type { LucideIcon } from "lucide-react";
import type { MarketAccent } from "../market/categories";

interface Props {
  icon: LucideIcon;
  accent: MarketAccent;
  size?: "md" | "lg";
}

export default function MarketIcon({ icon: Icon, accent, size = "md" }: Props) {
  return (
    <span className={`market-icon market-icon-${size} accent-${accent}`} aria-hidden="true">
      <Icon size={size === "lg" ? 28 : 22} strokeWidth={1.8} />
    </span>
  );
}
