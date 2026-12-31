import { useCallback, useEffect, useState } from "react";
import { AlertTriangle, RefreshCw } from "lucide-react";
import { api, type McpCompareResult, type MemberView } from "../api";
import { compactUrl } from "../format";
import {
  compareAgentEntrySummary,
  compareAgentSourceLabel,
  compareHeadersSummary,
  compareReasonLabels,
  compareStatusBadge,
  compareStatusLabel,
} from "../mcp-compare";
import FormDialog from "./FormDialog";

interface Props {
  member: MemberView;
  toast: (msg: string, err?: boolean) => void;
  onClose: () => void;
  onPlatformDeleted: () => Promise<void> | void;
}

type ConfirmTarget =
  | { side: "platform"; serverName: string; platformId: number; label: string }
  | { side: "agent"; serverName: string; label: string };

export default function McpCompareDialog({ member, toast, onClose, onPlatformDeleted }: Props) {
  const [result, setResult] = useState<McpCompareResult | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<ConfirmTarget | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const next = await api.mcpCompare(member.id);
      setResult(next);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, [member.id]);

  useEffect(() => {
    void load();
  }, [load]);

  async function removePlatform(target: ConfirmTarget & { side: "platform" }) {
    setBusy("platform");
    try {
      await api.deleteMcpServer(target.platformId);
      setConfirm(null);
      toast(`已删除平台配置：${target.label}`);
      await onPlatformDeleted();
      await load();
    } catch (e) {
      toast((e as Error).message, true);
    } finally {
      setBusy(null);
    }
  }

  async function removeAgent(target: ConfirmTarget & { side: "agent" }) {
    setBusy("agent");
    try {
      const res = await api.deleteAgentMcp(member.id, target.serverName);
      setConfirm(null);
      toast(res.dsh_restarting
        ? `已删除 Agent 侧配置：${target.serverName}，DSH 重启中`
        : `已删除 Agent 侧配置：${target.serverName}`);
      await load();
    } catch (e) {
      toast((e as Error).message, true);
    } finally {
      setBusy(null);
    }
  }

  function platformConfirmPending(serverName: string): boolean {
    return confirm?.side === "platform" && confirm.serverName === serverName;
  }

  function agentConfirmPending(serverName: string): boolean {
    return confirm?.side === "agent" && confirm.serverName === serverName;
  }

  return (
    <FormDialog
      eyebrow="MCP · 配置比对"
      title={`平台与 Agent 配置比对 · ${member.user_unique_id}`}
      subtitle="对比平台生效配置与成员容器运行中的 DSH MCP 配置；可删除任意一侧内容。"
      busy={busy !== null}
      onClose={onClose}
    >
      <div className="mcp-compare">
        <div className="mcp-compare-toolbar">
          <div className="mcp-compare-counts">
            {result && (
              <>
                <span className="badge sent">一致 {result.summary.matched}</span>
                <span className="badge failed">冲突 {result.summary.conflict}</span>
                <span className="badge queued">仅平台 {result.summary.platform_only}</span>
                <span className="badge type">仅 Agent {result.summary.agent_only}</span>
                {result.summary.unknown > 0 && <span className="badge duplicate">无法比对 {result.summary.unknown}</span>}
              </>
            )}
          </div>
          <button className="btn sm" type="button" onClick={() => { void load(); }} disabled={loading}>
            <RefreshCw size={14} aria-hidden="true" />{loading ? "刷新中…" : "刷新"}
          </button>
        </div>

        {result && !result.agent.online && (
          <div className="mcp-compare-offline" role="status">
            <AlertTriangle size={14} aria-hidden="true" />
            <span>无法读取 Agent 侧配置：{result.agent.error ?? "Agent 容器不可达"}{result.agent.available ? "" : "（成员停用或容器尚未部署）"}</span>
          </div>
        )}
        {result && result.agent.online && result.agent.error && (
          <div className="mcp-compare-offline" role="status">
            <AlertTriangle size={14} aria-hidden="true" />
            <span>Agent 侧补丁解析存在问题：{result.agent.error}</span>
          </div>
        )}
        {error && <div className="form-error" role="alert">{error}</div>}
        {loading && !result && <div className="hint">加载比对结果…</div>}
        {result && result.items.length === 0 && (
          <div className="mcp-compare-empty-block">平台与 Agent 两侧当前都没有 MCP 配置。</div>
        )}

        {result?.items.map((item) => (
          <article className={`mcp-compare-row status-${item.status}`} key={item.server_name}>
            <div className="mcp-compare-row-head">
              <span className="mono mcp-server">{item.server_name}</span>
              <span className={`badge ${compareStatusBadge(item.status)}`}>{compareStatusLabel(item.status)}</span>
              {item.reasons.length > 0 && (
                <span className="mcp-compare-reasons">{compareReasonLabels(item.reasons).join(" · ")}</span>
              )}
            </div>
            <div className="mcp-compare-cols">
              <section className={`mcp-compare-side${item.platform ? "" : " empty"}`}>
                <div className="mcp-compare-side-title">平台配置</div>
                {item.platform ? (
                  <>
                    <div className="mcp-compare-line">
                      <span className="mcp-field-k">名称</span>
                      <span>{item.platform.name}</span>
                    </div>
                    <div className="mcp-compare-line">
                      <span className="mcp-field-k">URL</span>
                      <span className="mono mcp-compare-url">{compactUrl(item.platform.url)}</span>
                    </div>
                    <div className="mcp-compare-line">
                      <span className="mcp-field-k">Headers</span>
                      <span>{compareHeadersSummary(item.platform.header_names)}</span>
                    </div>
                    <div className="mcp-compare-actions">
                      {platformConfirmPending(item.server_name) ? (
                        <div className="mcp-compare-confirm">
                          <span>确认删除平台配置？</span>
                          <button
                            className="btn danger sm"
                            type="button"
                            onClick={() => { void removePlatform({ side: "platform", serverName: item.server_name, platformId: item.platform!.id, label: item.platform!.name }); }}
                            disabled={busy !== null}
                          >
                            {busy === "platform" ? "删除中…" : "确认删除"}
                          </button>
                          <button className="btn ghost sm" type="button" onClick={() => setConfirm(null)} disabled={busy !== null}>取消</button>
                        </div>
                      ) : (
                        <button
                          className="btn danger sm"
                          type="button"
                          onClick={() => setConfirm({ side: "platform", serverName: item.server_name, platformId: item.platform!.id, label: item.platform!.name })}
                          disabled={busy !== null || loading}
                        >
                          删除平台配置
                        </button>
                      )}
                    </div>
                  </>
                ) : (
                  <div className="mcp-compare-empty">无平台配置</div>
                )}
              </section>

              <section className={`mcp-compare-side${item.agent.length > 0 ? "" : " empty"}`}>
                <div className="mcp-compare-side-title">Agent 配置</div>
                {item.agent.length === 0 ? (
                  <div className="mcp-compare-empty">无 Agent 配置</div>
                ) : (
                  <>
                    {item.agent.map((entry) => (
                      <div className={`mcp-compare-entry${entry.enabled ? "" : " off"}`} key={`${entry.entry_id}:${entry.layer}`}>
                        <div className="mcp-compare-entry-head">
                          <span className={`badge ${entry.source === "platform" ? "unbound" : "type"}`}>{compareAgentSourceLabel(entry)}</span>
                          <span className="badge unbound">{entry.layer === "home" ? "home 补丁" : "profile 补丁"}</span>
                          <span className={`badge ${entry.enabled ? "sent" : "failed"}`}>{entry.enabled ? "已启用" : "已停用"}</span>
                        </div>
                        <div className="mcp-compare-line">
                          <span className="mcp-field-k">地址</span>
                          <span className="mono mcp-compare-url">
                            {entry.transport === "stdio"
                              ? compareAgentEntrySummary(entry)
                              : entry.url
                                ? compactUrl(entry.url)
                                : compareAgentEntrySummary(entry)}
                          </span>
                        </div>
                        <div className="mcp-compare-line">
                          <span className="mcp-field-k">Headers</span>
                          <span>{compareHeadersSummary(entry.header_names)}</span>
                        </div>
                        {entry.entry_id && <div className="mono mcp-compare-entry-id">{entry.entry_id}</div>}
                        {entry.source === "platform" && (
                          <div className="mcp-compare-entry-note">平台下发条目以 Hub 为准，请在平台侧删除或停用。</div>
                        )}
                      </div>
                    ))}
                    {item.agent.some((entry) => entry.source === "agent") && (
                      <div className="mcp-compare-actions">
                        {agentConfirmPending(item.server_name) ? (
                          <div className="mcp-compare-confirm">
                            <span>确认删除 Agent 侧自建条目「{item.server_name}」？</span>
                            <button
                              className="btn danger sm"
                              type="button"
                              onClick={() => { void removeAgent({ side: "agent", serverName: item.server_name, label: item.server_name }); }}
                              disabled={busy !== null}
                            >
                              {busy === "agent" ? "删除中…" : "确认删除"}
                            </button>
                            <button className="btn ghost sm" type="button" onClick={() => setConfirm(null)} disabled={busy !== null}>取消</button>
                          </div>
                        ) : (
                          <button
                            className="btn danger sm"
                            type="button"
                            onClick={() => setConfirm({ side: "agent", serverName: item.server_name, label: item.server_name })}
                            disabled={busy !== null || loading}
                          >
                            删除 Agent 侧
                          </button>
                        )}
                      </div>
                    )}
                  </>
                )}
              </section>
            </div>
          </article>
        ))}

        <div className="hint mcp-compare-foot">
          删除平台配置会保存并同步成员规格，由 watcher 重建容器；删除 Agent 配置会写回容器内 profile/home 补丁并重启 DSH。平台下发条目以 Hub 为准，容器重建时会按规格重新生成。
        </div>
      </div>
    </FormDialog>
  );
}
