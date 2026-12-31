import type { ReactNode } from "react";

interface Stat {
  label: string;
  value: ReactNode;
}

interface Props {
  eyebrow: string;
  title: string;
  subtitle: string;
  badge?: string;
  stats?: Stat[];
  actions?: ReactNode;
}

export default function MarketHero({ eyebrow, title, subtitle, badge, stats, actions }: Props) {
  return (
    <section className="market-hero">
      <div className="market-hero-copy">
        <div className="hero-eyebrow">{eyebrow}</div>
        <div className="market-hero-title-row">
          <h2 className="market-hero-title">{title}</h2>
          {badge && <span className="market-hero-badge">{badge}</span>}
        </div>
        <p className="market-hero-sub">{subtitle}</p>
        {stats && stats.length > 0 && (
          <div className="market-hero-stats">
            {stats.map((stat) => (
              <span className="market-hero-stat" key={stat.label}>
                <strong>{stat.value}</strong>{stat.label}
              </span>
            ))}
          </div>
        )}
      </div>
      {actions && <div className="market-hero-actions">{actions}</div>}
    </section>
  );
}
