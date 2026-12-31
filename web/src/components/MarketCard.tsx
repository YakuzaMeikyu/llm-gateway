import type { ReactNode } from "react";
import { ArrowRight } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import type { MarketAccent } from "../market/categories";
import MarketIcon from "./MarketIcon";

interface Props {
  href: string;
  title: string;
  subtitle: string;
  description: string;
  icon: LucideIcon;
  accent: MarketAccent;
  badges?: ReactNode;
  tags?: string[];
  footerMeta?: ReactNode;
  onOpen: () => void;
}

export default function MarketCard({
  href,
  title,
  subtitle,
  description,
  icon,
  accent,
  badges,
  tags,
  footerMeta,
  onOpen,
}: Props) {
  return (
    <article className="market-card">
      <a
        className="market-card-link"
        href={href}
        aria-label={`查看 ${title} 详情`}
        onClick={(event) => {
          event.preventDefault();
          onOpen();
        }}
      />
      <div className="market-card-top">
        <MarketIcon icon={icon} accent={accent} />
        <div className="market-card-heading">
          <div className="market-card-title-row">
            <h3 className="market-card-title">{title}</h3>
            {badges}
          </div>
          <div className="market-card-sub mono">{subtitle}</div>
        </div>
      </div>
      <p className="market-card-desc">{description}</p>
      {tags && tags.length > 0 && (
        <div className="market-card-tags">
          {tags.map((tag) => (
            <span className="market-tag" key={tag}>{tag}</span>
          ))}
        </div>
      )}
      <div className="market-card-foot">
        <span className="market-card-meta">{footerMeta}</span>
        <span className="market-card-cta">
          查看详情
          <ArrowRight size={14} aria-hidden="true" />
        </span>
      </div>
    </article>
  );
}
