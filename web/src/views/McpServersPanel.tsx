import { useCallback, useEffect, useState } from "react";
import { RefreshCw, ShieldCheck } from "lucide-react";
import { api, type ContextMcpMemberStat, type MemberView } from "../api";
import McpConfigPanel from "../components/McpConfigPanel";
import { formatCount, memberMcpTotals } from "../context-stats";

interface Props {
  toast: (msg: string, err?: boolean) => void;
}

function memberInitial(member: MemberView): string {
  const name = member.real_name_masked.replace(/[*·\s]/g, "");
  return (name || member.user_unique_id).slice(0, 1).toUpperCase();
}

export default function McpServersPanel({ toast }: Props) {
  const [members, setMembers] = useState<MemberView[]>([]);
  const [targetId, setTargetId] = useState<number | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [mcpStats, setMcpStats] = useState<ContextMcpMemberStat[] | null>(null);

  const loadMembers = useCallback(async () => {
    try {
      const [r, statsResult] = await Promise.all([
        api.members(),
        api.contextStats().catch(() => null),
      ]);
      const enabled = r.items.filter((m) => m.enabled);
      setMembers(enabled);
      setMcpStats(statsResult?.mcp ?? []);
      setTargetId((cur) => (cur !== null && enabled.some((m) => m.id === cur) ? cur : (enabled[0]?.id ?? null)));
    } catch (e) {
      toast((e as Error).message, true);
    } finally {
      setLoaded(true);
    }
  }, [toast]);

  useEffect(() => {
    void loadMembers();
  }, [loadMembers]);

  const target = targetId === null ? null : members.find((m) => m.id === targetId) ?? null;
  const targetUsage = target ? memberMcpTotals(mcpStats ?? [], target.id) : null;

  return (
    <div className="fade-in mcp-page">
      <section className="mcp-picker card">
        <div className="mcp-picker-row">
          <label className="mcp-picker-field">
            <span className="card-title" style={{ marginBottom: 0 }}>配置成员</span>
            <select
              className="input"
              value={targetId ?? ""}
              onChange={(e) => setTargetId(e.target.value ? Number(e.target.value) : null)}
              aria-label="配置成员"
            >
              {members.length === 0 && <option value="">暂无启用成员</option>}
              {members.map((m) => (
                <option key={m.id} value={m.id}>{m.user_unique_id} · {m.real_name_masked}</option>
              ))}
            </select>
          </label>
          {target && (
            <div className="mcp-target">
              <span className="agent-avatar" aria-hidden="true">{memberInitial(target)}</span>
              <div className="mcp-target-copy">
                <strong>{target.real_name_masked || "未命名成员"}</strong>
                <span className="mono">{target.user_unique_id}</span>
                {targetUsage && mcpStats !== null && (
                  <span className="ctx-mcp-target-usage">
                    累计调用 {formatCount(targetUsage.calls)} 次 · {formatCount(targetUsage.distinct_tools)} 个工具
                  </span>
                )}
              </div>
            </div>
          )}
          <span className="mcp-picker-spacer" />
          <button className="btn sm" onClick={() => { void loadMembers(); }}>
            <RefreshCw size={14} aria-hidden="true" />刷新
          </button>
        </div>
        <div className="mcp-picker-note">
          <ShieldCheck size={15} aria-hidden="true" />
          <span>每位成员的个人 MCP 独立保存，仅对所选成员生效；修改后由 Hub 重写成员规格并同步到其 Agent。</span>
        </div>
      </section>

      {loaded && members.length === 0 && (
        <div className="card">
          <div className="empty">
            <div className="glyph">◇</div>
            <div className="empty-title">暂无启用成员</div>
            <div className="empty-sub">可先到「成员」启用成员，再回来配置个人 MCP。</div>
          </div>
        </div>
      )}

      {target && (
        <McpConfigPanel key={target.id} member={target} toast={toast} mcpStats={mcpStats ?? undefined} />
      )}
    </div>
  );
}
