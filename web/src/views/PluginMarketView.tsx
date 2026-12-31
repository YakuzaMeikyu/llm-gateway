import { useMemo, useState } from "react";
import {
  ArrowLeft,
  Check,
  Package,
  Search,
  ShieldCheck,
  User,
} from "lucide-react";
import MarketCard from "../components/MarketCard";
import MarketHero from "../components/MarketHero";
import MarketIcon from "../components/MarketIcon";
import MarkdownDoc from "../components/MarkdownDoc";
import { PLUGIN_CATEGORIES, MARKET_PLUGINS, findMarketPlugin } from "../market/plugins";

interface Props {
  detailKey: string | null;
  onOpenDetail: (key: string) => void;
  onCloseDetail: () => void;
}

export default function PluginMarketView({ detailKey, onOpenDetail, onCloseDetail }: Props) {
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState("全部");

  const filtered = useMemo(() => {
    const keyword = search.trim().toLowerCase();
    return MARKET_PLUGINS.filter((plugin) => {
      if (category !== "全部" && plugin.category !== category) return false;
      if (!keyword) return true;
      return `${plugin.title} ${plugin.packageName} ${plugin.description} ${plugin.author} ${plugin.category}`.toLowerCase().includes(keyword);
    });
  }, [search, category]);

  const detail = detailKey ? findMarketPlugin(detailKey) : undefined;

  if (detailKey) {
    if (!detail) {
      return (
        <div className="market-page fade-in">
          <div className="detail-nav">
            <button className="btn ghost sm" onClick={onCloseDetail}><ArrowLeft size={15} aria-hidden="true" />返回插件市场</button>
          </div>
          <div className="card">
            <div className="empty">
              <div className="glyph">◇</div>
              <div className="empty-title">未找到该插件</div>
              <div className="empty-sub">它可能已被移除，或链接已失效。</div>
              <button className="btn sm primary" onClick={onCloseDetail}>返回插件市场</button>
            </div>
          </div>
        </div>
      );
    }
    const plugin = detail;
    return (
      <div className="market-page fade-in">
        <div className="detail-nav">
          <button className="btn ghost sm" onClick={onCloseDetail}><ArrowLeft size={15} aria-hidden="true" />返回插件市场</button>
          <span className="hint">插件详情</span>
        </div>

        <section className="detail-hero">
          <MarketIcon icon={plugin.icon} accent={plugin.accent} size="lg" />
          <div className="detail-hero-main">
            <div className="detail-title-row">
              <h2>{plugin.title}</h2>
              <span className="badge sent">预装</span>
              <span className="badge unbound">{plugin.category}</span>
            </div>
            <div className="detail-sub">
              <span className="mono">{plugin.packageName}@{plugin.version}</span>
              <span className="detail-dot" />
              <span>{plugin.author}</span>
              <span className="detail-dot" />
              <span>{plugin.license}</span>
            </div>
            <p className="detail-desc">{plugin.description}</p>
            <div className="detail-meta">
              <span><Package size={14} aria-hidden="true" />随 Agent 镜像预装</span>
              <span><User size={14} aria-hidden="true" />{plugin.author}</span>
            </div>
          </div>
        </section>

        <div className="detail-layout">
          <div className="detail-main">
            <section className="card card-pad detail-doc">
              <div className="card-title">插件能力</div>
              <ul className="plugin-highlights">
                {plugin.highlights.map((item) => (
                  <li key={item}><Check size={15} aria-hidden="true" /><span>{item}</span></li>
                ))}
              </ul>
            </section>
            <section className="card card-pad detail-doc">
              <div className="card-title">插件说明</div>
              <MarkdownDoc content={plugin.content} />
            </section>
            <section className="card card-pad detail-doc">
              <div className="card-title">包信息</div>
              <div className="plugin-meta-grid">
                <span>包名</span><span className="mono">{plugin.packageName}</span>
                <span>版本</span><span className="mono">{plugin.version}</span>
                <span>作者</span><span>{plugin.author}</span>
                <span>许可</span><span>{plugin.license}</span>
              </div>
            </section>
          </div>

          <aside className="detail-side">
            <section className="card card-pad install-panel">
              <div className="install-head">
                <div>
                  <div className="card-title" style={{ marginBottom: 2 }}>安装状态</div>
                  <div className="install-sub">预装插件在所有成员 Agent 中默认启用</div>
                </div>
                <span className="badge sent">已启用</span>
              </div>
              <div className="install-preinstalled">
                <ShieldCheck size={20} aria-hidden="true" />
                <div>
                  <strong>随 Agent 镜像预装</strong>
                  <span>无需在市场中重复安装，随 Agent 镜像升级统一更新。</span>
                </div>
              </div>
              <div className="hint">预装插件由成员 Agent 镜像提供；如需调整版本，请通过镜像发布流程处理。</div>
            </section>
          </aside>
        </div>
      </div>
    );
  }

  return (
    <div className="market-page fade-in">
      <MarketHero
        eyebrow="MARKETPLACE · PLUGINS"
        title="插件市场"
        subtitle="查看随成员 Agent 镜像预装的插件与能力说明；预装插件在所有成员 Agent 中默认启用。"
        stats={[
          { value: MARKET_PLUGINS.length, label: "个插件" },
          { value: MARKET_PLUGINS.filter((plugin) => plugin.preinstalled).length, label: "个预装" },
        ]}
      />

      <div className="market-toolbar">
        <div className="market-search">
          <Search size={15} aria-hidden="true" />
          <input
            className="input"
            type="search"
            placeholder="搜索插件名称、包名或作者"
            aria-label="搜索插件"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
        </div>
        <div className="chips" role="group" aria-label="插件分类">
          {PLUGIN_CATEGORIES.map((item) => (
            <button
              type="button"
              key={item}
              className={`chip${category === item ? " active" : ""}`}
              onClick={() => setCategory(item)}
            >
              {item}
            </button>
          ))}
        </div>
        <span className="hint market-count">{`${filtered.length} / ${MARKET_PLUGINS.length}`}</span>
      </div>

      {filtered.length === 0 ? (
        <div className="card">
          <div className="empty">
            <div className="glyph">◇</div>
            <div className="empty-title">没有匹配的插件</div>
            <div className="empty-sub">试试更换关键词或分类。</div>
          </div>
        </div>
      ) : (
        <div className="market-cards">
          {filtered.map((plugin) => (
            <MarketCard
              key={plugin.key}
              href={`#/market/plugins/${encodeURIComponent(plugin.key)}`}
              title={plugin.title}
              subtitle={`${plugin.packageName} · v${plugin.version}`}
              description={plugin.description}
              icon={plugin.icon}
              accent={plugin.accent}
              badges={(
                <>
                  <span className="badge sent">预装</span>
                  <span className="badge unbound">{plugin.category}</span>
                </>
              )}
              tags={[plugin.author, plugin.license]}
              footerMeta="随镜像预装，默认启用"
              onOpen={() => onOpenDetail(plugin.key)}
            />
          ))}
        </div>
      )}
    </div>
  );
}
