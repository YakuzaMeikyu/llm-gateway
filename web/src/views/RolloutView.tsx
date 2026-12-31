import { useCallback, useEffect, useRef, useState } from "react";
import { Pencil, RefreshCw, RotateCcw, Rocket } from "lucide-react";
import { api, type AgentRollout, type AgentRolloutResult, type AgentRolloutVersion, type AgentStatusView, type VersionInfoRelease } from "../api";
import ConfirmDialog from "../components/ConfirmDialog";
import RolloutFlow from "./rollout/RolloutFlow";
import {
  candidateMemberIds,
  draftFromRollout,
  promotePayload,
  rollbackPayload,
  rolloutActionLabel,
  rolloutVersionTime,
  targetImageFor,
} from "./rollout";

type RolloutAction = "rollback" | "promote";

const ROLLOUT_BUCKET_FORMULA = "sha256(AGENT_IMAGE:u<id>) % 100 < 权重时使用候选镜像；保存后仅重建镜像发生变化的成员容器。";

export default function RolloutView({ toast }: { toast: (msg: string, err?: boolean) => void }) {
  const [items, setItems] = useState<AgentStatusView[]>([]);
  const [savedRollout, setSavedRollout] = useState<AgentRollout | null>(null);
  const [versions, setVersions] = useState<AgentRolloutVersion[]>([]);
  const [releases, setReleases] = useState<VersionInfoRelease[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [confirmAction, setConfirmAction] = useState<RolloutAction | null>(null);
  const [editing, setEditing] = useState(false);
  const requestRef = useRef(0);

  const load = useCallback(async () => {
    const seq = ++requestRef.current;
    setLoading(true);
    setLoadError(null);
    try {
      const [res, versionInfo] = await Promise.all([
        api.agentStatuses(),
        api.versionInfo().catch(() => null),
      ]);
      if (requestRef.current !== seq) return;
      setItems(res.items);
      setSavedRollout(res.rollout);
      setVersions(res.versions);
      setReleases(versionInfo?.releases ?? []);
    } catch (e) {
      if (requestRef.current !== seq) return;
      const message = e instanceof Error ? e.message : String(e);
      setLoadError(message);
      toast(`读取镜像发布配置失败：${message}`, true);
    } finally {
      if (requestRef.current === seq) setLoading(false);
    }
  }, [toast]);

  useEffect(() => {
    void load();
    return () => {
      requestRef.current += 1;
    };
  }, [load]);

  function applyResult(res: AgentRolloutResult): void {
    setItems(res.items);
    setSavedRollout(res.rollout);
    setVersions(res.versions);
  }

  const savedDraft = savedRollout ? draftFromRollout(savedRollout) : null;
  const previewCandidateIds = savedDraft ? candidateMemberIds(savedDraft, items) : [];
  const previewNames = previewCandidateIds
    .map((id) => items.find((item) => item.member_id === id)?.real_name ?? `#${id}`);
  const latestVersion = versions.length > 0 ? versions[versions.length - 1] : null;
  const newestFirst = [...versions].reverse();
  const hasSavedCandidate = Boolean(savedRollout?.candidate_image);
  const hasSavedWeight = (savedRollout?.candidate_weight ?? 0) > 0;
  const canEdit = !loading && !saving && loadError === null && savedRollout !== null;
  const canRollback = !loading && !saving && loadError === null && Boolean(savedRollout && (hasSavedCandidate || hasSavedWeight));
  const canPromote = !loading && !saving && loadError === null && hasSavedCandidate;

  async function runAction(action: RolloutAction): Promise<void> {
    if (saving || !savedRollout) return;
    setSaving(true);
    try {
      const payload = action === "rollback" ? rollbackPayload() : promotePayload(savedRollout.candidate_image);
      const res = await api.updateAgentRollout(payload);
      applyResult(res);
      const suffix = res.updated_specs.length > 0 ? `，已更新 ${res.updated_specs.length} 个成员规格` : "";
      toast(action === "rollback" ? `已回滚灰度${suffix}` : `已将候选镜像发布为稳定镜像${suffix}`);
    } catch (e) {
      toast(`${action === "rollback" ? "回滚灰度" : "全量发布"}失败：${e instanceof Error ? e.message : String(e)}`, true);
    } finally {
      setSaving(false);
      setConfirmAction(null);
    }
  }

  const confirmMessage = confirmAction === "rollback"
    ? `将清空候选镜像并把灰度权重降为 0%，所有成员回到稳定镜像 ${savedRollout?.stable_image ?? ""}。规格发生变化的成员容器会重建，微信登录态与 Agent 会话保留。`
    : `将候选镜像 ${savedRollout?.candidate_image ?? ""} 设为稳定镜像，并清空候选镜像与灰度权重。所有成员将使用该镜像，规格发生变化的容器会重建。`;

  return (
    <div className="rollout-page">
      <section className="card card-pad rollout-summary">
        <div className="row rollout-summary-head">
          <div>
            <div className="card-title" style={{ marginBottom: 4 }}>发布概览</div>
            <p className="hint" style={{ margin: 0 }}>
              灰度按成员稳定分桶：{ROLLOUT_BUCKET_FORMULA}
            </p>
          </div>
          {loading && <span className="hint">加载中…</span>}
        </div>
        <div className="rollout-metrics">
          <div className="rollout-metric rollout-metric-stable">
            <span className="rollout-metric-label">STABLE · 稳定镜像</span>
            <code className="rollout-image">{savedRollout?.stable_image || "—"}</code>
            <span className="hint">未命中灰度分桶的成员使用</span>
          </div>
          <div className="rollout-metric rollout-metric-candidate">
            <span className="rollout-metric-label">CANDIDATE · 候选镜像</span>
            <code className="rollout-image">{savedRollout?.candidate_image || "未设置"}</code>
            <span className="hint">{hasSavedCandidate ? `已保存灰度权重 ${savedRollout?.candidate_weight ?? 0}%` : "暂无进行中的灰度"}</span>
          </div>
          <div className="rollout-metric rollout-metric-weight">
            <span className="rollout-metric-label">ROLLOUT · 灰度权重</span>
            <div className="rollout-metric-value">{savedRollout?.candidate_weight ?? 0}%</div>
            <div className="rollout-weight-track" aria-hidden="true">
              <i style={{ width: `${savedRollout?.candidate_weight ?? 0}%` }} />
            </div>
            <span className="hint">预计 {previewCandidateIds.length} / {items.length} 名成员使用候选镜像</span>
          </div>
          <div className="rollout-metric rollout-metric-version">
            <span className="rollout-metric-label">VERSIONS · 版本</span>
            <div className="rollout-metric-value">{versions.length}</div>
            <span className="hint">{latestVersion ? `当前 v${latestVersion.id} · ${latestVersion.sha.slice(0, 7)}` : "保存后生成首个版本"}</span>
          </div>
        </div>
      </section>

      <div className="rollout-columns">
        <section className="card card-pad rollout-config-card">
          <div className="row rollout-config-head">
            <div>
              <div className="card-title" style={{ marginBottom: 4 }}>当前发布配置</div>
              <p className="hint" style={{ margin: 0 }}>点击「编辑发布配置」打开分步浮窗，可下拉复用已通过的发布镜像并实时预览灰度命中成员。</p>
            </div>
            <button className="btn primary" type="button" onClick={() => setEditing(true)} disabled={!canEdit}>
              <Pencil size={14} aria-hidden="true" />编辑发布配置
            </button>
          </div>
          {loadError && (
            <p className="hint rollout-error">
              读取镜像发布配置失败：{loadError}
              <button className="btn sm ghost" type="button" onClick={() => void load()}>重试</button>
            </p>
          )}
          <div className="rollout-config-view">
            <div className="version-readonly-block">
              <div><span className="version-readonly-k">稳定镜像</span><code>{savedRollout?.stable_image || "—"}</code></div>
              <div><span className="version-readonly-k">候选镜像</span><code>{savedRollout?.candidate_image || "未设置"}</code></div>
              <div>
                <span className="version-readonly-k">灰度权重</span>
                <code>{hasSavedCandidate ? `${savedRollout?.candidate_weight ?? 0}%` : "—"}</code>
              </div>
            </div>
          </div>
          <div className={`rollout-weight-panel${hasSavedCandidate ? "" : " disabled"}`}>
            <div className="rollout-weight-head">
              <div>
                <span className="rollout-weight-label">灰度命中预览（自动计算）</span>
                <p className="hint" style={{ margin: "2px 0 0" }}>
                  权重 100% 表示全部成员使用候选镜像；分桶结果在成员增减时保持稳定。
                </p>
              </div>
              <span className="badge type">{previewCandidateIds.length} / {items.length} 命中候选</span>
            </div>
            <div className="rollout-weight-track rollout-weight-track-lg" aria-hidden="true">
              <i style={{ width: `${hasSavedCandidate ? savedRollout?.candidate_weight ?? 0 : 0}%` }} />
            </div>
            <div className="rollout-weight-presets">
              <span className="hint rollout-weight-preview">
                {!hasSavedCandidate
                  ? "当前没有候选镜像，所有成员使用稳定镜像"
                  : previewNames.length > 0
                    ? `命中候选：${previewNames.join("、")}`
                    : "当前权重下没有成员命中候选镜像"}
              </span>
            </div>
          </div>

          <div className="rollout-members-head">
            <div>
              <div className="rollout-section-title">成员预览</div>
              <p className="hint" style={{ margin: 0 }}>
                分桶 = sha256(AGENT_IMAGE:u&lt;id&gt;) 前 4 字节取模 100；分桶值小于灰度权重的成员使用候选镜像。
              </p>
            </div>
            <span className="badge type">{previewCandidateIds.length} / {items.length} 命中候选</span>
          </div>
          {items.length === 0 ? (
            <div className="hint">{loading ? "加载成员…" : "暂无成员，请先在通讯录创建成员"}</div>
          ) : (
            <div className="rollout-members">
              {items.map((item) => {
                const selected = hasSavedCandidate && previewCandidateIds.includes(item.member_id);
                const savedCanary = Boolean(
                  savedRollout?.candidate_image
                  && savedRollout.candidate_weight > 0
                  && item.rollout_bucket < savedRollout.candidate_weight,
                );
                const target = savedDraft ? targetImageFor(savedDraft, item.rollout_bucket) : "";
                const changed = target !== "" && target !== item.image;
                return (
                  <div className={`rollout-member${changed ? " changed" : ""}${selected ? " candidate" : ""}`} key={item.member_id}>
                    <div className="rollout-member-main">
                      <div className="rollout-member-name">{item.real_name} <span className="muted">#{item.member_id}</span></div>
                      <div className="hint">{item.user_unique_id} · {item.agent_id}</div>
                      <div className="rollout-member-badges">
                        <span className={`badge ${item.enabled ? "sent" : "unbound"}`}>{item.enabled ? "已启用" : "已停用"}</span>
                        <span className={`badge ${item.spec_exists ? "type" : "unbound"}`}>{item.spec_exists ? "规格已生成" : "未生成规格"}</span>
                        <span className={`badge rollout-bucket${selected ? " candidate" : ""}`}>分桶 {item.rollout_bucket}</span>
                        {selected && <span className="badge queued">候选</span>}
                        {savedCanary && <span className="badge sent">当前灰度</span>}
                        {changed && <span className="badge queued">规格待同步</span>}
                      </div>
                    </div>
                    <div className="rollout-member-images">
                      <div className="rollout-image-line">
                        <span className="rollout-image-label">当前镜像</span>
                        <code>{item.image}</code>
                      </div>
                      <div className="rollout-image-line">
                        <span className="rollout-image-label">生效镜像</span>
                        <code>{target || "—"}</code>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          <div className="row rollout-actions">
            <button className="btn" type="button" onClick={() => void load()} disabled={loading || saving}>
              <RefreshCw size={14} aria-hidden="true" />刷新
            </button>
            <button className="btn danger" type="button" onClick={() => setConfirmAction("rollback")} disabled={!canRollback}>
              <RotateCcw size={14} aria-hidden="true" />回滚灰度
            </button>
            <button className="btn accent" type="button" onClick={() => setConfirmAction("promote")} disabled={!canPromote}>
              <Rocket size={14} aria-hidden="true" />全量发布候选镜像
            </button>
          </div>
        </section>

        <section className="card card-pad rollout-versions-card">
          <div className="rollout-versions-head">
            <div className="rollout-versions-title">
              <div className="card-title" style={{ marginBottom: 0 }}>版本树</div>
              <span className="rollout-version-count">共 {versions.length} 个版本</span>
            </div>
            <p className="hint" style={{ margin: "4px 0 0" }}>
              每次保存、灰度、回滚或全量发布生成一个版本；版本号递增，短 SHA 与父子关系类似 git 提交。
            </p>
          </div>
          {newestFirst.length === 0 ? (
            <div className="rollout-version-empty">暂无版本记录</div>
          ) : (
            <ol className="rollout-version-tree">
              {newestFirst.map((version, index) => {
                const isCurrent = version.id === latestVersion?.id;
                return (
                  <li className={`rollout-version-row${isCurrent ? " current" : ""}`} key={version.id}>
                    <div className="rollout-version-rail">
                      <span className={`rollout-version-node rollout-node-${version.action}`} />
                      {index < newestFirst.length - 1 && <span className="rollout-version-line" />}
                    </div>
                    <div className="rollout-version-card">
                      <div className="rollout-version-top">
                        <span className="rollout-version-sha">{version.sha.slice(0, 7)}</span>
                        <span className="rollout-version-id">v{version.id}</span>
                        <span className={`badge rollout-action-badge rollout-action-${version.action}`}>{rolloutActionLabel(version.action)}</span>
                        {isCurrent && <span className="badge sent">当前</span>}
                      </div>
                      <div className="rollout-version-message">{version.message}</div>
                      <div className="rollout-version-images">
                        <div className="rollout-version-image-line">
                          <span className="rollout-tag rollout-tag-stable">stable</span>
                          <code>{version.stable_image}</code>
                        </div>
                        {version.candidate_image ? (
                          <div className="rollout-version-image-line">
                            <span className="rollout-tag rollout-tag-candidate">candidate · {version.candidate_weight}%</span>
                            <code title={version.candidate_image}>{version.candidate_image}</code>
                          </div>
                        ) : (
                          <span className="hint">无候选镜像</span>
                        )}
                      </div>
                      <div className="rollout-version-meta">
                        <time className="rollout-version-time">{rolloutVersionTime(version.created_at)}</time>
                        {version.parent_id !== null && <span>父版本 v{version.parent_id}</span>}
                        <span>提交 {version.sha.slice(0, 7)}</span>
                      </div>
                    </div>
                  </li>
                );
              })}
            </ol>
          )}
        </section>
      </div>

      {editing && savedRollout && (
        <RolloutFlow
          savedRollout={savedRollout}
          items={items}
          releases={releases}
          toast={toast}
          onSaved={applyResult}
          onClose={() => setEditing(false)}
        />
      )}

      {confirmAction && (
        <ConfirmDialog
          title={confirmAction === "rollback" ? "回滚灰度发布" : "全量发布候选镜像"}
          message={confirmMessage}
          confirmLabel={confirmAction === "rollback" ? "确认回滚" : "确认全量发布"}
          onConfirm={() => runAction(confirmAction)}
          onCancel={() => setConfirmAction(null)}
        />
      )}
    </div>
  );
}
