import { useCallback, useEffect, useState } from "react";
import { api, type ModelConfigView, type ProviderView, type TargetView } from "../api";
import { inputModalitiesLabel, modelCapabilitySummary, scheduleSummary } from "./models/shared";
import ProviderFlow from "./models/ProviderFlow";
import TargetFlow from "./models/TargetFlow";

interface Props {
  toast: (msg: string, err?: boolean) => void;
}

type ProviderForm = { mode: "create" } | { mode: "edit"; id: number };
type TargetForm = { mode: "create" } | { mode: "edit"; target: TargetView };

interface ConfirmState {
  kind: "provider" | "target";
  id: number;
  title: string;
  message: string;
}

const PROVIDER_GRID = "1.1fr 1.4fr 1.75fr 0.7fr 0.55fr 1.4fr";

export default function ModelsView({ toast }: Props) {
  const [providers, setProviders] = useState<ProviderView[]>([]);
  const [targets, setTargets] = useState<TargetView[]>([]);
  const [modelConfig, setModelConfig] = useState<ModelConfigView | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [providerForm, setProviderForm] = useState<ProviderForm | null>(null);
  const [targetForm, setTargetForm] = useState<TargetForm | null>(null);
  const [confirm, setConfirm] = useState<ConfirmState | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [p, t, c] = await Promise.all([api.providers(), api.targets(), api.modelConfig()]);
      setProviders(p.items);
      setTargets(t.items);
      setModelConfig(c.model);
    } catch (e) {
      toast((e as Error).message, true);
    } finally {
      setLoading(false);
    }
  }, [toast]);

  useEffect(() => {
    void load();
  }, [load]);

  async function run<T>(key: string, action: () => Promise<T>, okMsg?: string, failPrefix?: string): Promise<T | null> {
    setBusy(key);
    try {
      const result = await action();
      if (okMsg) toast(okMsg);
      await load();
      return result;
    } catch (e) {
      const msg = (e as Error).message;
      toast(failPrefix ? `${failPrefix}：${msg}` : msg, true);
      return null;
    } finally {
      setBusy(null);
    }
  }

  const isBusy = busy !== null;
  const modelName = modelConfig?.name ?? "AGI";
  const editingProvider = providerForm?.mode === "edit" ? (providers.find((p) => p.id === providerForm.id) ?? null) : null;
  const editingTarget =
    targetForm?.mode === "edit" ? (targets.find((t) => t.id === targetForm.target.id) ?? null) : null;
  const enabledTargets = targets.filter((t) => t.enabled);
  const totalWeight = enabledTargets.reduce((sum, t) => sum + t.weight, 0);
  const peakTargetCount = targets.filter((t) => t.peakSchedule != null).length;
  const flowSteps = [
    { label: "配置 Provider 与模型能力", done: providers.some((p) => p.models.length > 0) },
    { label: "添加 Target（Provider + 模型 + effort）", done: targets.length > 0 },
    {
      label: "调整权重灰度",
      done: enabledTargets.length >= 2 && new Set(enabledTargets.map((t) => t.weight)).size > 1,
    },
  ];
  const doneSteps = flowSteps.filter((s) => s.done).length;

  useEffect(() => {
    if (!confirm) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !isBusy) setConfirm(null);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [confirm, isBusy]);

  function targetProviderName(t: TargetView): string {
    const p = providers.find((x) => x.id === t.providerId);
    return p ? p.displayName || p.name : t.providerName;
  }

  function openProviderCreate() {
    setProviderForm({ mode: "create" });
  }

  function openProviderEdit(p: ProviderView) {
    setProviderForm({ mode: "edit", id: p.id });
  }

  async function handleProviderSaved(message: string) {
    setProviderForm(null);
    toast(message);
    await load();
  }

  async function toggleProvider(p: ProviderView) {
    await run(
      `provider-toggle-${p.id}`,
      () => api.updateProvider(p.id, { enabled: !p.enabled }),
      `已${p.enabled ? "停用" : "启用"} Provider ${p.name}`,
    );
  }

  function askDeleteProvider(p: ProviderView) {
    setConfirm({
      kind: "provider",
      id: p.id,
      title: "删除 Provider",
      message: `确定删除 Provider「${p.displayName || p.name}」吗？被 Target 引用时无法删除。`,
    });
  }

  function askDeleteTarget(t: TargetView) {
    setConfirm({
      kind: "target",
      id: t.id,
      title: "删除 Target",
      message: `确定删除 Target「${t.upstreamModel}」（${targetProviderName(t)} · effort ${t.effort}）吗？删除后不再参与权重分流。`,
    });
  }

  async function confirmDelete() {
    if (!confirm) return;
    const c = confirm;
    setConfirm(null);
    if (c.kind === "provider") {
      const r = await run("delete-provider", () => api.deleteProvider(c.id), "Provider 已删除", "删除失败");
      if (r && providerForm?.mode === "edit" && providerForm.id === c.id) setProviderForm(null);
      return;
    }
    const r = await run("delete-target", () => api.deleteTarget(c.id), "Target 已删除", "删除失败");
    if (r && targetForm?.mode === "edit" && targetForm.target.id === c.id) setTargetForm(null);
  }

  function openTargetCreate() {
    setTargetForm({ mode: "create" });
  }

  function openTargetEdit(t: TargetView) {
    setTargetForm({ mode: "edit", target: t });
  }

  async function handleTargetSaved(message: string) {
    setTargetForm(null);
    toast(message);
    await load();
  }

  async function toggleTarget(t: TargetView) {
    await run(
      `target-toggle-${t.id}`,
      () => api.updateTarget(t.id, { enabled: !t.enabled }),
      `已${t.enabled ? "停用" : "启用"} Target ${t.upstreamModel}`,
    );
  }

  return (
    <div className="fade-in models-page">
      <section className="gateway-hero">
        <div className="hero-top">
          <div className="hero-copy">
            <div className="hero-eyebrow">MODEL GATEWAY</div>
            <h1 className="hero-title">固定模型 {modelName} 与权重路由</h1>
            <p className="hero-sub">Agent 只认固定模型名 {modelName}；流量按 Target 权重分流，并支持低峰/高峰分时计费。</p>
          </div>
          <div className="hero-side">
            <div className="hero-default">
              <div className="hero-default-k">固定模型</div>
              <div className="hero-default-row">
                <span className="hero-default-v mono">{modelName}</span>
                <span className="badge sent">固定</span>
              </div>
            </div>
            <button
              className="btn sm hero-refresh"
              onClick={() => { void load(); }}
              disabled={loading || isBusy}
            >
              {loading ? "加载中…" : "刷新"}
            </button>
          </div>
        </div>

        <div className="gateway-flow">
          <div className="hero-flow-head">
            <span className="flow-kicker">配置流程</span>
            <span className="flow-count">已完成 {doneSteps} / {flowSteps.length}{doneSteps === flowSteps.length ? " · 配置已就绪" : ""}</span>
          </div>
          <ol className="hero-flow-list">
            {flowSteps.map((step, i) => (
              <li key={step.label} className={`hero-flow-step${step.done ? " done" : ""}`}>
                <span className="hero-flow-no" aria-hidden="true">{step.done ? "✓" : i + 1}</span>
                <span className="hero-flow-text">{step.label}</span>
                {i < flowSteps.length - 1 && <span className="hero-flow-line" aria-hidden="true" />}
              </li>
            ))}
          </ol>
        </div>
      </section>

      <div className="panel-head">
        <div className="panel-heading">
          <span className="panel-index">01</span>
          <div>
            <h2 className="panel-title">固定模型 <span className="panel-count">{modelName}</span></h2>
          </div>
        </div>
      </div>

      <section className="card detail-card">
        <div className="detail-head">
          <div className="detail-head-main">
            <div className="detail-eyebrow">MODEL · 固定模型与生效能力（只读）</div>
            <div className="detail-title-row">
              <span className="detail-alias mono">{modelName}</span>
              <span className="badge sent">固定</span>
              <span className="badge type">只读</span>
            </div>
            {modelConfig ? (
              <div className="detail-desc">
                当前生效能力：{modelCapabilitySummary(modelConfig)} Tokens
              </div>
            ) : (
              <div className="detail-desc">{loading ? "正在加载生效能力…" : "生效能力尚未加载，可刷新重试。"}</div>
            )}
            <div className="detail-note">
              生效能力由启用的 Target（且 Provider 启用）的模型推导：输入模态取共同支持项，上下文与最大输出取最小值；无可用 Target 时用默认值。
            </div>
          </div>
        </div>

        {modelConfig && (
          <>
            <div className="detail-divider" />
            <div className="target-metrics" style={{ gridTemplateColumns: "repeat(3, minmax(0, 1fr))" }}>
              <div className="metric-cell">
                <span className="metric-k">输入模态 input</span>
                <span className="metric-v" style={{ fontSize: 15 }}>{inputModalitiesLabel(modelConfig.input)}</span>
              </div>
              <div className="metric-cell">
                <span className="metric-k">上下文窗口 contextWindow</span>
                <span className="metric-v">{modelConfig.contextWindow}</span>
              </div>
              <div className="metric-cell">
                <span className="metric-k">最大输出 Tokens maxTokens</span>
                <span className="metric-v">{modelConfig.maxTokens}</span>
              </div>
            </div>
          </>
        )}
      </section>

      <div className="panel-head">
        <div className="panel-heading">
          <span className="panel-index">02</span>
          <div>
            <h2 className="panel-title">Provider <span className="panel-count">{providers.length} 个</span></h2>
            <div className="panel-sub">上游模型服务商；API Key 加密保存，不回显。</div>
          </div>
        </div>
        <button className="btn primary" onClick={openProviderCreate} disabled={isBusy || loading}>
          + 新建 Provider
        </button>
      </div>

      <div className="table-card">
        <div className="table-head" style={{ gridTemplateColumns: PROVIDER_GRID }}>
          <span>Provider</span>
          <span>Base URL</span>
          <span>模型能力</span>
          <span>API Key</span>
          <span>状态</span>
          <span>操作</span>
        </div>
        <div className="rows">
          {providers.length === 0 && (
            <div className="empty">
              <div className="empty-mark" aria-hidden="true">◇</div>
              <div className="empty-title">{loading ? "正在加载 Provider…" : "还没有 Provider"}</div>
              {!loading && <div className="empty-sub">新建 Provider 并配置模型能力后，即可添加 Target。</div>}
              {!loading && (
                <button className="btn primary" onClick={openProviderCreate} disabled={isBusy}>
                  + 新建第一个 Provider
                </button>
              )}
            </div>
          )}
          {providers.map((p) => (
            <div className="table-row" key={p.id} style={{ gridTemplateColumns: PROVIDER_GRID }}>
              <span className="cell-main">
                <span className="provider-name">{p.displayName || p.name}</span>
                {p.displayName && <span className="mono hint">{p.name}</span>}
              </span>
              <span className="mono cell-url" title={p.baseUrl}>{p.baseUrl}</span>
              <span className="cell-main">
                {p.models.length === 0 && <span className="badge queued">未配置模型能力</span>}
                {p.models.map((model) => (
                  <span className="provider-model-line" key={model.name}>
                    <span className="mono provider-model-name">{model.name}</span>
                    <span className="hint">{modelCapabilitySummary(model)}</span>
                  </span>
                ))}
              </span>
              <span>
                <span className={`badge ${p.hasApiKey ? "sent" : "queued"}`}>{p.hasApiKey ? "已配置" : "未配置"}</span>
              </span>
              <span>
                <span className={`badge ${p.enabled ? "sent" : "unbound"}`}>{p.enabled ? "启用" : "停用"}</span>
              </span>
              <span className="cell-actions">
                <button className="btn ghost sm" onClick={() => openProviderEdit(p)} disabled={isBusy}>编辑</button>
                <button className="btn ghost sm" onClick={() => { void toggleProvider(p); }} disabled={isBusy}>
                  {p.enabled ? "停用" : "启用"}
                </button>
                <button className="btn danger sm" onClick={() => askDeleteProvider(p)} disabled={isBusy}>删除</button>
              </span>
            </div>
          ))}
        </div>
      </div>

      <div className="panel-head">
        <div className="panel-heading">
          <span className="panel-index">03</span>
          <div>
            <h2 className="panel-title">Target 权重路由 <span className="panel-count">{targets.length} 个</span></h2>
            <div className="panel-sub">按 Provider + 模型 + effort 的权重分流；由命中的 Target 注入对应 effort，并支持低峰/高峰分时计费。</div>
          </div>
        </div>
        <button
          className="btn primary"
          onClick={openTargetCreate}
          disabled={isBusy || loading || providers.length === 0}
        >
          + 添加 Target
        </button>
      </div>

      <section className="card detail-card">
        <div className="targets-head">
          <div>
            <div className="mini-title">权重池与流量分配</div>
            <div className="targets-summary">
              共 {targets.length} 个 · 启用权重合计 <strong>{totalWeight}</strong>
              {peakTargetCount > 0 ? ` · 分时计费 ${peakTargetCount} 个` : ""}
            </div>
          </div>
        </div>

        {providers.length === 0 && (
          <div className="hint target-warn">请先在上方新建 Provider。</div>
        )}

        {targets.length > 0 && (
          <div className="weight-board">
            <div className="weight-board-head">
              <span className="weight-board-title">流量分配</span>
              {totalWeight > 0 && (
                <span className="hint">按启用权重合计 {totalWeight} 归一化</span>
              )}
            </div>
            {totalWeight > 0 ? (
              <>
                <div
                  className="weight-bar"
                  role="img"
                  aria-label={`Target 权重占比：${enabledTargets.map((t) => `${targetProviderName(t)} ${t.upstreamModel} effort ${t.effort} ${Math.round((t.weight / totalWeight) * 100)}%`).join("，")}`}
                >
                  {enabledTargets.map((t, i) => (
                    <span
                      key={t.id}
                      className={`weight-seg seg-${i % 4}`}
                      style={{ flexGrow: t.weight, flexBasis: 0 }}
                      title={`${targetProviderName(t)} · ${t.upstreamModel} · effort ${t.effort} · 权重 ${t.weight}`}
                    />
                  ))}
                </div>
                <div className="weight-legend">
                  {enabledTargets.map((t, i) => (
                    <span key={t.id} className="weight-legend-item">
                      <i className={`swatch seg-${i % 4}`} />
                      <span>{targetProviderName(t)}</span>
                      <span className="mono weight-legend-model">{t.upstreamModel}</span>
                      <span className="hint">effort {t.effort}</span>
                      <strong>{Math.round((t.weight / totalWeight) * 100)}%</strong>
                      <span className="hint">权重 {t.weight}</span>
                    </span>
                  ))}
                </div>
              </>
            ) : (
              <div className="weight-empty">
                {enabledTargets.length > 0
                  ? "启用权重合计为 0，暂不分流。"
                  : "暂无启用的 Target，暂不分流。"}
              </div>
            )}
          </div>
        )}

        {targets.length === 0 && (
          <div className="empty target-empty">
            <div className="empty-mark" aria-hidden="true">◇</div>
            <div className="empty-title">还没有 Target</div>
            <div className="empty-sub">
              {providers.length === 0
                ? "先创建 Provider 并配置模型能力。"
                : "添加 Target，配置 Provider、模型、effort 与权重。"}
            </div>
            {providers.length > 0 && (
              <button className="btn primary sm" onClick={openTargetCreate} disabled={isBusy}>
                + 添加 Target
              </button>
            )}
          </div>
        )}

        <div className="targets">
          {targets.map((t, index) => {
            const provider = providers.find((p) => p.id === t.providerId);
            const friendly = provider ? provider.displayName || provider.name : t.providerName;
            const share = t.enabled && totalWeight > 0 ? Math.round((t.weight / totalWeight) * 100) : 0;
            const hasPeak = t.peakSchedule != null;
            const peakScheduleTitle = t.peakSchedule ? `高峰时段规则：${scheduleSummary(t.peakSchedule)}` : undefined;
            const priceCells = [
              {
                key: "input",
                baseLabel: "输入价格",
                lowLabel: "低峰输入价格",
                base: t.inputPricePerM ?? null,
                peak: t.peakInputPricePerM ?? null,
              },
              {
                key: "output",
                baseLabel: "输出价格",
                lowLabel: "低峰输出价格",
                base: t.outputPricePerM ?? null,
                peak: t.peakOutputPricePerM ?? null,
              },
              {
                key: "cacheCreation",
                baseLabel: "缓存创建价格",
                lowLabel: "低峰缓存创建价格",
                base: t.cacheCreationPricePerM ?? null,
                peak: t.peakCacheCreationPricePerM ?? null,
              },
              {
                key: "cacheRead",
                baseLabel: "缓存读取价格",
                lowLabel: "低峰缓存读取价格",
                base: t.cacheReadPricePerM ?? null,
                peak: t.peakCacheReadPricePerM ?? null,
              },
            ];
            return (
              <article key={t.id} className={`target-card${t.enabled ? "" : " off"}`}>
                <div className="target-card-head">
                  <div className="target-card-title">
                    <span className="target-card-index mono" aria-hidden="true">{String(index + 1).padStart(2, "0")}</span>
                    <div className="target-card-main">
                      <div className="target-card-name-row">
                        <span className="target-card-name">{friendly}</span>
                        {provider && provider.displayName && <span className="hint mono">{provider.name}</span>}
                        <span className="badge type mono">{t.upstreamModel}</span>
                        <span className="badge queued mono">effort {t.effort}</span>
                        {hasPeak && (
                          <span className="badge peak" title={peakScheduleTitle}>分时计费</span>
                        )}
                        <span className={`badge ${t.enabled ? "sent" : "unbound"}`}>{t.enabled ? "启用" : "停用"}</span>
                        {provider && !provider.enabled && <span className="badge queued">Provider 已停用</span>}
                        {provider && !provider.hasApiKey && <span className="badge queued">Provider 未配置 Key</span>}
                      </div>
                    </div>
                  </div>
                  <div className="target-card-actions">
                    <button className="btn ghost sm" onClick={() => openTargetEdit(t)} disabled={isBusy}>编辑</button>
                    <button className="btn ghost sm" onClick={() => { void toggleTarget(t); }} disabled={isBusy}>
                      {busy === `target-toggle-${t.id}` ? "处理中…" : t.enabled ? "停用" : "启用"}
                    </button>
                    <button className="btn ghost sm" onClick={() => askDeleteTarget(t)} disabled={isBusy}>删除</button>
                  </div>
                </div>
                <div className="target-metrics">
                  <div className="metric-cell">
                    <span className="metric-k">权重</span>
                    <span className="metric-v">{t.weight}</span>
                    <span className="metric-sub">
                      {t.enabled
                        ? totalWeight > 0
                          ? `占启用权重 ${share}%`
                          : "启用权重合计为 0"
                        : "不参与分流"}
                    </span>
                  </div>
                  {priceCells.map((cell) => (
                    <div className="metric-cell" key={cell.key}>
                      <span className="metric-k">{hasPeak ? cell.lowLabel : cell.baseLabel}</span>
                      <span className="metric-v">{cell.base === null ? "—" : cell.base}</span>
                      <span className="metric-sub">
                        {hasPeak
                          ? cell.peak === null
                            ? "高峰沿用低峰 / 百万 token"
                            : `高峰 ${cell.peak} / 百万 token`
                          : "/ 百万 token"}
                      </span>
                    </div>
                  ))}
                  <div className="metric-cell">
                    <span className="metric-k">币种</span>
                    <span className="metric-v">{t.currency || "—"}</span>
                  </div>
                  <div className="metric-cell">
                    <span className="metric-k">价格版本</span>
                    <span className="metric-v mono">{t.priceVersion || "—"}</span>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      </section>

      {providerForm && (providerForm.mode === "create" || editingProvider) && (
        <ProviderFlow
          key={providerForm.mode === "create" ? "provider-create" : `provider-edit-${providerForm.id}`}
          mode={providerForm.mode}
          provider={editingProvider}
          toast={toast}
          onSaved={handleProviderSaved}
          onClose={() => setProviderForm(null)}
        />
      )}

      {targetForm && (targetForm.mode === "create" || editingTarget) && (
        <TargetFlow
          key={targetForm.mode === "create" ? "target-create" : `target-edit-${targetForm.target.id}`}
          mode={targetForm.mode}
          modelName={modelName}
          target={targetForm.mode === "edit" ? editingTarget : null}
          targets={targets}
          providers={providers}
          toast={toast}
          onSaved={handleTargetSaved}
          onClose={() => setTargetForm(null)}
        />
      )}

      {confirm && (
        <>
          <div className="overlay show" onClick={() => { if (!isBusy) setConfirm(null); }} />
          <div className="modal-wrap">
            <div className="card modal" role="dialog" aria-modal="true" aria-labelledby="confirm-dialog-title">
              <div className="modal-eyebrow">CONFIRM · 请确认</div>
              <div className="modal-title" id="confirm-dialog-title">{confirm.title}</div>
              <div className="modal-body">{confirm.message}</div>
              <div className="modal-actions">
                <button className="btn ghost" onClick={() => setConfirm(null)} disabled={isBusy}>取消</button>
                <button className="btn danger solid" onClick={() => { void confirmDelete(); }} disabled={isBusy}>
                  {isBusy ? "处理中…" : "确认删除"}
                </button>
              </div>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
