import { useId, useState } from "react";
import { api, type AccountView, type MemberView } from "../api";
import McpConfigPanel from "./McpConfigPanel";

type ConfigTab = "info" | "mcp";

interface Props {
  member: MemberView;
  toast: (msg: string, err?: boolean) => void;
  onClose: () => void;
  onChanged: () => Promise<void>;
}

export default function MemberConfigDrawer({ member, toast, onClose, onChanged }: Props) {
  const baseId = useId();
  const [tab, setTab] = useState<ConfigTab>("info");
  const [name, setName] = useState(member.real_name);
  const [note, setNote] = useState(member.note);
  const [fullAccess, setFullAccess] = useState(member.full_access);
  const [busy, setBusy] = useState<string | null>(null);

  async function saveInfo() {
    setBusy("info");
    try {
      await api.updateMember(member.id, { real_name: name, note, full_access: fullAccess });
      toast("成员已更新");
      await onChanged();
    } catch (e) {
      toast((e as Error).message, true);
    } finally {
      setBusy(null);
    }
  }

  async function unbind(account: AccountView) {
    setBusy(`unbind-${account.id}`);
    try {
      await api.deleteMemberAccount(member.id, account.id);
      toast("已解绑");
      await onChanged();
    } catch (e) {
      toast((e as Error).message, true);
    } finally {
      setBusy(null);
    }
  }

  return (
    <>
      <div className="overlay show" onClick={onClose} />
      <aside className="drawer wide show" role="dialog" aria-modal="true" aria-label="成员配置">
        <div className="drawer-head">
          <strong>成员配置</strong>
          <span className="badge type mono">{member.user_unique_id}</span>
          <span className="hint">{member.real_name_masked}</span>
          <button className="btn ghost sm close" onClick={onClose}>关闭</button>
        </div>
        <div className="drawer-tabbar">
          <div className="tabs" role="tablist" aria-label="成员配置">
            <button role="tab" aria-selected={tab === "info"} className={tab === "info" ? "active" : ""} onClick={() => setTab("info")}>基本信息</button>
            <button role="tab" aria-selected={tab === "mcp"} className={tab === "mcp" ? "active" : ""} onClick={() => setTab("mcp")}>MCP 服务</button>
          </div>
          {!member.enabled && <span className="badge failed">成员已停用</span>}
        </div>
        <div className="drawer-body">
          {tab === "info" && (
            <div className="cfg-section">
              <div className="field">
                <label htmlFor={`${baseId}-name`}>真实姓名</label>
                <input id={`${baseId}-name`} className="input" value={name} onChange={(e) => setName(e.target.value)} />
              </div>
              <div className="field">
                <label htmlFor={`${baseId}-note`}>备注</label>
                <input id={`${baseId}-note`} className="input" value={note} onChange={(e) => setNote(e.target.value)} />
              </div>
              <div className="field">
                <label htmlFor={`${baseId}-full-access`}>执行权限</label>
                <label className="switch">
                  <input
                    id={`${baseId}-full-access`}
                    type="checkbox"
                    checked={fullAccess}
                    onChange={(e) => setFullAccess(e.target.checked)}
                  />
                  <span className="switch-track"><span className="switch-thumb" /></span>
                  <span className="switch-label">启用完全权限</span>
                </label>
                <div className="hint">
                  默认关闭：Agent 使用 workspace-write 沙箱并按需请求权限审批。开启后该成员规格写入 DSH_PERMISSION_MODE=danger-full-access（沙箱不限制文件访问、审批策略为 never），保存后重建容器并对新会话生效。
                </div>
              </div>
              <div>
                <div className="card-title">平台账号</div>
                <div className="cfg-list">
                  {member.accounts.length === 0 && <div className="hint">暂无平台账号</div>}
                  {member.accounts.map((a) => (
                    <div key={a.id} className="cfg-card">
                      <div className="row" style={{ justifyContent: "space-between" }}>
                        <span className="mono">{a.application} · {a.platform_user_id_masked}</span>
                        <span className="row">
                          <span className={`badge ${a.status === "active" ? "sent" : "unbound"}`}>{a.status}</span>
                          {a.application === "wechat" && (
                            <button
                              className="btn danger sm"
                              onClick={() => { void unbind(a); }}
                              disabled={busy === `unbind-${a.id}`}
                            >
                              {busy === `unbind-${a.id}` ? "处理中…" : "解绑"}
                            </button>
                          )}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
              <div className="row">
                <button className="btn primary sm" onClick={() => { void saveInfo(); }} disabled={busy === "info"}>
                  {busy === "info" ? "保存中…" : "保存"}
                </button>
              </div>
            </div>
          )}
          {tab === "mcp" && <McpConfigPanel member={member} toast={toast} />}
        </div>
      </aside>
    </>
  );
}
