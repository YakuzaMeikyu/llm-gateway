import type { Overview, OverviewProvider, UsageCurrencyCost, UsageMetrics } from "../api";

const intFormatter = new Intl.NumberFormat("zh-CN");

function fmtInt(value: number): string {
  return intFormatter.format(value);
}

function currencySymbol(currency: string): string {
  if (currency === "USD") return "$";
  if (currency === "CNY") return "¥";
  if (currency === "EUR") return "€";
  return currency ? `${currency} ` : "";
}

function fmtMicros(micros: number, currency: string): string {
  const amount = micros / 1000000;
  const abs = Math.abs(amount);
  if (abs === 0) return `${currencySymbol(currency)}0.000000`;
  if (abs >= 1000) {
    return `${currencySymbol(currency)}${amount.toLocaleString("zh-CN", {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })}`;
  }
  if (abs >= 1) return `${currencySymbol(currency)}${amount.toFixed(4)}`;
  return `${currencySymbol(currency)}${amount.toFixed(6)}`;
}

function fmtCostList(items: UsageCurrencyCost[]): string {
  if (items.length === 0) return "—";
  return items.map((item) => fmtMicros(item.costMicros, item.currency)).join(" + ");
}

function pad2(value: number): string {
  return String(value).padStart(2, "0");
}

function fmtShortDateTime(ms: number): string {
  const d = new Date(ms);
  return `${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

function Card({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="card card-pad hover">
      <div className="card-title">{title}</div>
      {children}
    </div>
  );
}

function Stat({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="metric-cell">
      <div className="metric-k">{label}</div>
      <div className="metric-v">{value}</div>
    </div>
  );
}

function UsageGrid({ usage, cumulative = false }: { usage: UsageMetrics; cumulative?: boolean }) {
  return (
    <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(120px, 1fr))", gap: "10px 16px" }}>
      <Stat label={cumulative ? "累计请求" : "请求"} value={fmtInt(usage.requests)} />
      <Stat label={cumulative ? "累计 Token" : "Token"} value={fmtInt(usage.totalTokens)} />
      <Stat label={cumulative ? "累计成本" : "成本"} value={fmtCostList(usage.costByCurrency)} />
      <Stat label="最近调用" value={usage.lastTs === null ? "—" : fmtShortDateTime(usage.lastTs)} />
    </div>
  );
}

function ProviderCard({ provider, onOpenModels }: { provider: OverviewProvider; onOpenModels: () => void }) {
  const usage = provider.usage;
  return (
    <div className="card card-pad hover" style={{ cursor: "pointer" }} onClick={onOpenModels}>
      <div className="row" style={{ justifyContent: "space-between", alignItems: "flex-start", gap: 12 }}>
        <div style={{ minWidth: 0 }}>
          <div style={{ fontWeight: 650 }}>{provider.displayName || provider.name}</div>
          <div className="hint mono">{provider.name}</div>
        </div>
        <span className={provider.enabled ? "badge sent" : "badge unbound"}>{provider.enabled ? "启用" : "停用"}</span>
      </div>
      <div className="row wrap hint" style={{ gap: "4px 12px", marginTop: 8 }}>
        <span>模型 {provider.models} 个</span>
        <span>权重 Target {provider.targets} 个</span>
      </div>
      <div className="hr" />
      <UsageGrid usage={usage} />
      <div className="row wrap hint" style={{ gap: "4px 12px", marginTop: 10 }}>
        <span>成功 {usage.ok} · 错误 {usage.error} · 取消 {usage.cancelled}</span>
        <span>已计价 {usage.pricedRequests} 次 · 未计价 {usage.unpricedRequests} 次</span>
      </div>
    </div>
  );
}

export default function OverviewView({
  overview,
  onOpenContacts,
  onOpenModels,
}: {
  overview: Overview | null;
  onOpenContacts: () => void;
  onOpenModels: () => void;
}) {
  if (!overview) return <div className="empty">加载中…</div>;
  const { members, agents, llm } = overview;
  const totals = llm.usage;
  const unattributed = llm.unattributed;
  const unattributedParts = [
    `${fmtInt(unattributed.requests)} 次请求`,
    `${fmtInt(unattributed.totalTokens)} Token`,
    ...(unattributed.costByCurrency.length > 0 ? [`成本 ${fmtCostList(unattributed.costByCurrency)}`] : []),
  ];
  return (
    <div className="fade-in">
      <div className="grid cols-4">
        <Card title="成员"><div className="metric">{members.enabled}<small>/ {members.total}</small></div></Card>
        <Card title="Agent 容器"><div className="metric">{agents.online}<small>/ {agents.total}</small></div></Card>
        <Card title="模型 Provider"><div className="metric">{llm.providers.length}<small>个</small></div></Card>
        <Card title="权重 Target"><div className="metric">{llm.targets}<small>个</small></div></Card>
      </div>

      <div className="section-title">Agent 容器 <span className="hint">已启用成员的在线状态</span></div>
      <div className="grid cols-2">
        <div className="card card-pad hover" style={{ cursor: "pointer" }} onClick={onOpenContacts}>
          <div className="card-title">容器状态</div>
          <div className="row wrap" style={{ gap: 8 }}>
            <span className="badge sent">在线 {agents.online}</span>
            <span className="badge failed">离线 {agents.offline}</span>
            {agents.total === 0 && <span className="hint">尚未启用任何成员</span>}
          </div>
        </div>
        <div className="card card-pad hover" style={{ cursor: "pointer" }} onClick={onOpenContacts}>
          <div className="card-title">成员</div>
          <div className="row wrap" style={{ gap: 8 }}>
            <span className="badge sent">启用 {members.enabled}</span>
            <span className="badge unbound">停用 {Math.max(0, members.total - members.enabled)}</span>
          </div>
        </div>
      </div>

      <div className="section-title">模型 Provider <span className="hint">累计用量与各 Provider 统计，点击卡片进入模型网关</span></div>
      <div className="card card-pad hover" style={{ cursor: "pointer" }} onClick={onOpenModels}>
        <div className="row" style={{ justifyContent: "space-between", alignItems: "flex-start", gap: 12 }}>
          <div>
            <div style={{ fontWeight: 650 }}>累计用量</div>
            <div className="hint">全部历史调用，含未路由与历史 Provider</div>
          </div>
          <span className="badge type">全部时间</span>
        </div>
        <div className="hr" />
        <UsageGrid usage={totals} cumulative />
        <div className="row wrap hint" style={{ gap: "4px 12px", marginTop: 10 }}>
          <span>成功 {totals.ok} · 错误 {totals.error} · 取消 {totals.cancelled}</span>
          <span>已计价 {totals.pricedRequests} 次 · 未计价 {totals.unpricedRequests} 次</span>
          {totals.unpricedRequests > 0 && <span>未计价请求不计入成本</span>}
          {totals.requests === 0 && <span>暂无调用记录</span>}
        </div>
        {unattributed.requests > 0 && (
          <div className="hint" style={{ marginTop: 8 }}>
            未归属到当前 Provider：{unattributedParts.join(" · ")}（未路由或历史 Provider 名，已计入累计用量）
          </div>
        )}
      </div>
      {llm.providers.length === 0 ? (
        <div className="card card-pad hover" style={{ marginTop: 16, cursor: "pointer" }} onClick={onOpenModels}>
          <div className="empty">
            <div className="empty-mark">P</div>
            <div className="empty-title">尚未配置 Provider</div>
            <div className="empty-sub">在模型网关中添加 Provider 与权重 Target 后，这里会按 Provider 展示请求、Token、成本与最近调用。</div>
          </div>
        </div>
      ) : (
        <div className="grid cols-3" style={{ marginTop: 16 }}>
          {llm.providers.map((provider) => (
            <ProviderCard key={provider.id} provider={provider} onOpenModels={onOpenModels} />
          ))}
        </div>
      )}
    </div>
  );
}
