import { useCallback, useEffect, useState } from "react";
import { ArrowLeftRight, Copy, Plug, Plus, Upload } from "lucide-react";
import { api, type ContextMcpMemberStat, type McpCompareResult, type McpServerView, type MemberView } from "../api";
import { compactUrl, copyText } from "../format";
import { formatCount, formatDateTime, matchMemberMcpStats, memberMcpTotals, topTools } from "../context-stats";
import ConfirmDialog from "./ConfirmDialog";
import FormDialog from "./FormDialog";
import McpCompareDialog from "./McpCompareDialog";
import McpServerForm, { type McpFormInitial, type McpFormSubmit } from "./McpServerForm";

interface Props {
  member: MemberView;
  toast: (msg: string, err?: boolean) => void;
  mcpStats?: ContextMcpMemberStat[];
}

type FormState = { mode: "create" } | { mode: "edit"; row: McpServerView };

const EMPTY_INITIAL: McpFormInitial = { name: "", serverName: "", url: "", headersText: "", enabled: true };

export default function McpConfigPanel({ member, toast, mcpStats }: Props) {
  const [items, setItems] = useState<McpServerView[]>([]);
  const [localStats, setLocalStats] = useState<ContextMcpMemberStat[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [probe, setProbe] = useState<{ id: number; ok: boolean; text: string } | null>(null);
  const [form, setForm] = useState<FormState | null>(null);
  const [confirm, setConfirm] = useState<McpServerView | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  const [importText, setImportText] = useState("");
  const [importing, setImporting] = useState(false);
  const [importError, setImportError] = useState<string | null>(null);
  const [compareOpen, setCompareOpen] = useState(false);
  const [compareSummary, setCompareSummary] = useState<McpCompareResult["summary"] | null>(null);

  const refreshCompareSummary = useCallback(async () => {
    try {
      const r = await api.mcpCompare(member.id);
      setCompareSummary(r.summary);
    } catch {
      setCompareSummary(null);
    }
  }, [member.id]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const r = await api.mcpServers(member.id);
      setItems(
        r.items
          .filter((s) => s.scope === "member" && s.member_id === member.id)
          .sort((a, b) => a.name.localeCompare(b.name, "zh-Hans-CN")),
      );
    } catch (e) {
      toast((e as Error).message, true);
    } finally {
      setLoading(false);
    }
    void refreshCompareSummary();
  }, [member.id, refreshCompareSummary, toast]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (mcpStats !== undefined) return;
    let alive = true;
    api
      .contextStats()
      .then((res) => { if (alive) setLocalStats(res.mcp); })
      .catch(() => { if (alive) setLocalStats([]); });
    return () => { alive = false; };
  }, [mcpStats]);

  async function toggle(row: McpServerView) {
    setBusy(`toggle-${row.id}`);
    try {
      await api.updateMcpServer(row.id, { enabled: !row.enabled });
      toast(!row.enabled ? `已启用 MCP：${row.name}` : `已停用 MCP：${row.name}`);
      await load();
    } catch (e) {
      toast((e as Error).message, true);
    } finally {
      setBusy(null);
    }
  }

  async function probeRow(row: McpServerView) {
    setBusy(`probe-${row.id}`);
    setProbe(null);
    try {
      const r = await api.probeMcpServer(row.id);
      const toolNames = r.tools.map((t) => t.name);
      const text = r.ok
        ? `连接成功：发现 ${r.tools.length} 个工具${toolNames.length ? `（${toolNames.slice(0, 8).join("、")}${toolNames.length > 8 ? " …" : ""}）` : ""}`
        : `连接失败：${r.error ?? "未知错误"}`;
      setProbe({ id: row.id, ok: r.ok, text });
      toast(r.ok ? `${row.name}：发现 ${r.tools.length} 个工具` : `${row.name}：${r.error ?? "连接失败"}`, !r.ok);
    } catch (e) {
      const msg = (e as Error).message;
      setProbe({ id: row.id, ok: false, text: `连接失败：${msg}` });
      toast(msg, true);
    } finally {
      setBusy(null);
    }
  }

  async function copyUrl(row: McpServerView) {
    const ok = await copyText(row.url);
    toast(ok ? `已复制 ${row.name} 的完整 URL` : "复制失败，请进入编辑页手动复制", !ok);
  }

  function openCreate() {
    setForm({ mode: "create" });
    setImportOpen(false);
    setProbe(null);
  }

  function openImport() {
    setImportOpen(true);
    setForm(null);
    setImportError(null);
    setProbe(null);
  }

  function openCompare() {
    setCompareOpen(true);
    setForm(null);
    setImportOpen(false);
    setProbe(null);
  }

  function openEdit(row: McpServerView) {
    setForm({ mode: "edit", row });
    setImportOpen(false);
    setProbe(null);
  }

  function initialOf(target: FormState): McpFormInitial {
    if (target.mode === "create") return EMPTY_INITIAL;
    return { name: target.row.name, serverName: target.row.server_name, url: target.row.url, headersText: "", enabled: target.row.enabled };
  }

  function headersHintOf(target: FormState): string {
    if (target.mode === "create") return "留空表示无 Headers；值不回显。";
    return "留空保持现有 Headers；填写后整体替换。测试连接仅使用上方填写的内容。";
  }

  async function submitForm(v: McpFormSubmit) {
    if (!form) return;
    const patch = {
      url: v.url,
      enabled: v.enabled,
      ...(v.serverName ? { serverName: v.serverName } : {}),
      ...(v.headers ? { headers: v.headers } : {}),
    };
    if (form.mode === "edit") {
      await api.updateMcpServer(form.row.id, patch);
      toast(`已更新 MCP：${v.name}`);
    } else {
      const existing = items.find((s) => s.name === v.name);
      if (existing) {
        await api.updateMcpServer(existing.id, patch);
        toast(`已更新 MCP：${v.name}`);
      } else {
        await api.createMcpServer({ scope: "member", memberId: member.id, name: v.name, ...patch });
        toast(`已新增 MCP：${v.name}`);
      }
    }
    setForm(null);
    await load();
  }

  async function remove() {
    if (!confirm) return;
    try {
      await api.deleteMcpServer(confirm.id);
      toast(`已删除 MCP：${confirm.name}`);
      setConfirm(null);
      await load();
    } catch (e) {
      toast((e as Error).message, true);
    }
  }

  async function runImport() {
    setImportError(null);
    const raw = importText.trim();
    if (!raw) { setImportError("请粘贴简道云复制的 Token / JSON，或 MCP URL"); return; }
    setImporting(true);
    try {
      const r = await api.importMcp({ input: raw, scope: "member", memberId: member.id });
      toast(`已导入 ${r.servers.length} 个 MCP 服务到 ${member.user_unique_id}`);
      setImportText("");
      setImportOpen(false);
      await load();
    } catch (e) {
      setImportError((e as Error).message);
    } finally {
      setImporting(false);
    }
  }

  const stats = mcpStats ?? localStats ?? [];
  const totals = memberMcpTotals(stats, member.id);
  const compareConflicts = compareSummary ? compareSummary.conflict + compareSummary.agent_only : 0;

  return (
    <div className="cfg-section mcp-panel">
      <div className="mcp-panel-head">
        <div>
          <div className="mcp-panel-title">个人 MCP</div>
          <div className="hint">仅对所选成员生效；列表中的 URL 以短形式展示，Headers 值不回显。</div>
        </div>
        <div className="row wrap">
          <button className="btn sm" onClick={openCompare}>
            <ArrowLeftRight size={14} aria-hidden="true" />配置比对
            {compareConflicts > 0 && (
              <span className="badge failed">
                {compareSummary && compareSummary.conflict > 0 ? `冲突 ${compareSummary.conflict}` : `未纳管 ${compareConflicts}`}
              </span>
            )}
          </button>
          <button className="btn sm" onClick={openImport}>
            <Upload size={14} aria-hidden="true" />导入 Token / JSON
          </button>
          <button className="btn sm primary" onClick={openCreate}>
            <Plus size={14} aria-hidden="true" />手动新增
          </button>
        </div>
      </div>

      <div className="mcp-summary">
        <span className="mcp-summary-count"><strong>{items.length}</strong> 项配置</span>
        <span className="mcp-summary-dot" />
        <span className="mcp-summary-count"><strong>{items.filter((item) => item.enabled).length}</strong> 项已启用</span>
        <span className="mcp-summary-dot" />
        <span className="mcp-summary-count">累计调用 <strong>{formatCount(totals.calls)}</strong> 次 · {formatCount(totals.distinct_tools)} 个工具</span>
        <span className="mcp-summary-note">配置变更由 Hub 重写成员规格，并在同步后重建该成员的 Agent 容器。</span>
      </div>

      {form?.mode === "create" && (
        <McpServerForm
          key="create"
          heading="手动新增 MCP"
          initial={initialOf(form)}
          submitLabel="添加"
          nameHint="成员内唯一；同名时更新已有配置"
          headersHint={headersHintOf(form)}
          onSubmit={submitForm}
          onCancel={() => { setForm(null); setProbe(null); }}
        />
      )}

      {importOpen && (
        <FormDialog
          eyebrow="MCP · Token 导入"
          title="一键导入简道云 Token"
          busy={importing}
          onClose={() => { setImportOpen(false); setImportText(""); setImportError(null); }}
        >
        <div className="cfg-form">
          <div className="hint">
            直接粘贴简道云「Token 配置」复制的内容即可：支持 mcpServers JSON、MCP URL 或单独 Token；也支持其他 MCP 的 mcpServers JSON。写入当前成员的个人配置，同名项会被更新，未填写的 enabled 沿用原值或默认启用。
          </div>
          <textarea
            className="textarea"
            aria-label="MCP 导入 Token 或 JSON"
            autoFocus
            placeholder={'粘贴简道云 Token 配置：\n{ "mcpServers": { "简道云": { "url": "https://mcp.jiandaoyun.com/mcp/…" } } }\n\n也可只粘贴 MCP URL 或 Token 本身'}
            value={importText}
            onChange={(e) => setImportText(e.target.value)}
            spellCheck={false}
          />
          {importError && <div className="form-error" role="alert">{importError}</div>}
          <div className="row wrap">
            <button className="btn primary sm" onClick={() => { void runImport(); }} disabled={importing}>
              {importing ? "导入中…" : "导入"}
            </button>
            <button className="btn ghost sm" onClick={() => { setImportOpen(false); setImportText(""); setImportError(null); }} disabled={importing}>取消</button>
          </div>
        </div>
        </FormDialog>
      )}

      {items.length === 0 && !loading && (
        <div className="card mcp-empty">
          <div className="empty">
            <span className="empty-mark"><Plug size={20} aria-hidden="true" /></span>
            <div className="empty-title">还没有个人 MCP</div>
            <div className="empty-sub">粘贴简道云 Token 即可一键导入，也可以手动填写 MCP 地址与请求头。每个成员的 MCP 独立保存。</div>
            <div className="row wrap" style={{ justifyContent: "center" }}>
              <button className="btn sm primary" onClick={openImport}>导入 Token / JSON</button>
              <button className="btn sm" onClick={openCreate}>手动新增</button>
            </div>
          </div>
        </div>
      )}

      {loading && items.length === 0 && (
        <div className="card"><div className="empty"><div className="glyph">◇</div>加载 MCP 配置…</div></div>
      )}

      <div className="cfg-list mcp-list">
        {items.map((row) => {
          const usage = matchMemberMcpStats(stats, member.id, { name: row.name, server_name: row.server_name });
          const topUsageTools = usage ? topTools(usage.tools, 3) : [];
          if (form?.mode === "edit" && form.row.id === row.id) {
            return (
              <McpServerForm
                key={`edit-${row.id}`}
                heading={`编辑 MCP：${row.name}`}
                initial={initialOf(form)}
                submitLabel="保存"
                nameReadOnly
                headersHint={headersHintOf(form)}
                onSubmit={submitForm}
                onCancel={() => { setForm(null); setProbe(null); }}
              />
            );
          }
          return (
            <article className={`mcp-card${row.enabled ? "" : " off"}`} key={row.id}>
              <div className="mcp-card-main">
                <span className="mcp-mark" aria-hidden="true"><Plug size={17} /></span>
                <div className="mcp-card-copy">
                  <div className="mcp-card-head">
                    <span className="mcp-name">{row.name}</span>
                    <span className={`badge ${row.enabled ? "sent" : "failed"}`}>{row.enabled ? "已启用" : "已停用"}</span>
                    <span className="badge unbound">个人</span>
                    <span className="mcp-server mono">{row.server_name}</span>
                  </div>
                  <div className="mcp-card-fields">
                    <span className="mcp-url">
                      <span className="mcp-field-k">URL</span>
                      <span className="mono mcp-url-value">{compactUrl(row.url)}</span>
                      <button
                        type="button"
                        className="icon-btn"
                        aria-label={`复制 ${row.name} 的完整 URL`}
                        title="复制完整 URL"
                        onClick={() => { void copyUrl(row); }}
                      >
                        <Copy size={13} aria-hidden="true" />
                      </button>
                    </span>
                    <span className="mcp-header-info">
                      <span className="mcp-field-k">Headers</span>
                      {row.has_headers ? `${row.header_names.length} 项（${row.header_names.join("、")}）` : "无"}
                    </span>
                  </div>
                  {usage && usage.calls > 0 ? (
                    <div
                      className="ctx-mcp-usage"
                      title={usage.tools.map((tool) => `${tool.name} · ${tool.calls} 次`).join("\n")}
                    >
                      <span className="ctx-mcp-usage-main">
                        累计调用 {formatCount(usage.calls)} 次 · {formatCount(usage.distinct_tools)} 个工具
                      </span>
                      {usage.last_used_at !== null && (
                        <span className="ctx-mcp-usage-meta">最近使用 {formatDateTime(usage.last_used_at)}</span>
                      )}
                      {topUsageTools.length > 0 && (
                        <span className="ctx-mcp-usage-tools">
                          {topUsageTools.map((tool) => (
                            <span className="ctx-mcp-tool" key={tool.name}>
                              {tool.name} · {formatCount(tool.calls)}
                            </span>
                          ))}
                        </span>
                      )}
                    </div>
                  ) : (
                    <div className="ctx-mcp-usage idle">暂无调用记录</div>
                  )}
                </div>
              </div>
              <div className="mcp-card-side">
                <button className="btn sm" onClick={() => { void probeRow(row); }} disabled={busy === `probe-${row.id}`}>
                  {busy === `probe-${row.id}` ? "测试中…" : "测试"}
                </button>
                <button className="btn sm" onClick={() => openEdit(row)}>编辑</button>
                <button className="btn sm" onClick={() => { void toggle(row); }} disabled={busy === `toggle-${row.id}`}>
                  {busy === `toggle-${row.id}` ? "处理中…" : row.enabled ? "停用" : "启用"}
                </button>
                <button className="btn danger sm" onClick={() => setConfirm(row)}>删除</button>
              </div>
              {probe?.id === row.id && (
                <div className={`probe-result ${probe.ok ? "ok" : "err"}`} role="status">{probe.text}</div>
              )}
            </article>
          );
        })}
      </div>

      {compareOpen && (
        <McpCompareDialog
          member={member}
          toast={toast}
          onClose={() => { setCompareOpen(false); void refreshCompareSummary(); }}
          onPlatformDeleted={async () => { await load(); }}
        />
      )}

      {confirm && (
        <ConfirmDialog
          title="删除 MCP"
          message={`确认删除 ${member.user_unique_id} 的 MCP「${confirm.name}」？删除后该成员不再使用此配置，已保存的 Headers 无法恢复。`}
          onConfirm={remove}
          onCancel={() => setConfirm(null)}
        />
      )}
    </div>
  );
}
