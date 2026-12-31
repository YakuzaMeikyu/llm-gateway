import { useCallback, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { ArrowRight } from "lucide-react";
import QRCode from "qrcode";
import { api, type AccountView, type AttachmentSuggestion, type BindSessionView, type MemberView, type SyncResult } from "../api";
import MemberConfigDrawer from "../components/MemberConfigDrawer";
import McpServersPanel from "./McpServersPanel";

interface Props {
  toast: (msg: string, err?: boolean) => void;
}

const EMPTY_DRAFT = { real_name: "", note: "" };

export default function ContactsView({ toast }: Props) {
  const [tab, setTab] = useState<"members" | "mcp">("members");
  const [members, setMembers] = useState<MemberView[]>([]);
  const [unattached, setUnattached] = useState<AccountView[]>([]);
  const [suggestions, setSuggestions] = useState<AttachmentSuggestion[]>([]);
  const [search, setSearch] = useState("");
  const [showDisabled, setShowDisabled] = useState(false);
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [lastSync, setLastSync] = useState<SyncResult | null>(null);
  const [creating, setCreating] = useState(false);
  const [draft, setDraft] = useState(EMPTY_DRAFT);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [picks, setPicks] = useState<Record<number, number>>({});
  const [bind, setBind] = useState<{
    member: MemberView;
    session: BindSessionView;
    qr: { image: string; content: string } | null;
    state: string;
    hint?: string;
  } | null>(null);
  const [qrImage, setQrImage] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [m, s] = await Promise.all([
        api.members(search || undefined, showDisabled),
        api.directorySuggestions(),
      ]);
      setMembers(m.items);
      setUnattached(s.unattached);
      setSuggestions(s.suggestions);
    } catch (e) {
      toast((e as Error).message, true);
    } finally {
      setLoading(false);
    }
  }, [search, showDisabled, toast]);

  useEffect(() => {
    const t = window.setTimeout(() => { void load(); }, 260);
    return () => window.clearTimeout(t);
  }, [load]);

  useEffect(() => {
    const content = bind?.qr?.content;
    const image = bind?.qr?.image;
    if (!bind) { setQrImage(null); return; }
    if (image?.startsWith("data:")) { setQrImage(image); return; }
    // qrcode_img_content 是微信登录短链；只有拿不到短链时才退回 sessionKey
    const payload = image?.startsWith("http") ? image : content;
    if (!payload) { setQrImage(null); return; }
    let cancelled = false;
    void QRCode.toDataURL(payload, { width: 220, margin: 1 })
      .then((url) => { if (!cancelled) setQrImage(url); })
      .catch(() => { if (!cancelled) setQrImage(null); });
    return () => { cancelled = true; };
  }, [bind?.qr?.content, bind?.qr?.image]);

  async function startBind(member: MemberView) {
    try {
      const r = await api.createBind(member.id);
      setBind({ member, session: r.session, qr: r.qr?.qr ?? null, state: r.qr?.state ?? "starting", hint: r.qr?.hint });
    } catch (e) {
      toast((e as Error).message, true);
    }
  }

  useEffect(() => {
    if (!bind) return;
    let stopped = false;
    let ticking = false;
    const tick = async () => {
      try {
        const r = await api.bindQr(bind.session.id);
        if (stopped) return;
        if (r.session.status === "bound") {
          toast(`已绑定：${bind.member.user_unique_id}`);
          setBind(null);
          await load();
          return;
        }
        if (r.session.status === "failed") {
          stopped = true;
          setBind((cur) => (cur ? { ...cur, session: r.session, qr: null, state: "failed", hint: r.session.error || r.hint || "绑定失败" } : cur));
          return;
        }
        if (r.session.status === "expired") {
          stopped = true;
          setBind((cur) => (cur ? { ...cur, session: r.session, qr: null, state: "expired", hint: r.hint ?? "绑定会话已过期，请刷新二维码后重试" } : cur));
          return;
        }
        if (r.state === "failed") {
          setBind((cur) => (cur ? { ...cur, session: r.session, qr: null, state: "starting", hint: undefined } : cur));
          return;
        }
        setBind((cur) => (cur ? { ...cur, session: r.session, qr: r.qr ?? cur.qr, state: r.state, hint: r.hint ?? cur.hint } : cur));
      } catch {
        /* 容器可能还在启动，继续轮询 */
      }
    };
    const run = async () => {
      if (stopped || ticking || document.visibilityState !== "visible") return;
      ticking = true;
      await tick();
      ticking = false;
    };
    let timer: number | undefined;
    const schedule = () => {
      timer = window.setTimeout(async () => {
        await run();
        if (!stopped) schedule();
      }, 2000);
    };
    const onVisibility = (): void => {
      if (document.visibilityState === "visible") void run();
    };
    document.addEventListener("visibilitychange", onVisibility);
    void run();
    schedule();
    return () => {
      stopped = true;
      document.removeEventListener("visibilitychange", onVisibility);
      if (timer) window.clearTimeout(timer);
    };
  }, [bind?.session.id, bind?.session.created_at, load, toast]);

  async function refreshQr() {
    if (!bind) return;
    try {
      const r = await api.refreshBind(bind.session.id);
      setBind({ ...bind, session: r.session, qr: r.qr?.qr ?? null, state: r.qr?.state ?? "starting", hint: r.qr?.hint });
      toast("二维码已刷新");
    } catch (e) {
      toast((e as Error).message, true);
    }
  }

  async function cancelBind() {
    if (!bind) return;
    try {
      await api.cancelBind(bind.session.id);
    } catch {
      /* 会话可能已失效，忽略 */
    }
    setBind(null);
  }

  async function sync() {
    setSyncing(true);
    try {
      const r = await api.syncDirectory();
      setLastSync(r.result);
      toast(`同步完成：部门 ${r.result.departments} · 成员 ${r.result.users} · 新增 ${r.result.created} · 更新 ${r.result.updated} · 失效 ${r.result.invalidated}`);
      await load();
    } catch (e) {
      toast((e as Error).message, true);
    } finally {
      setSyncing(false);
    }
  }

  async function create() {
    try {
      const r = await api.createMember({
        real_name: draft.real_name,
        note: draft.note || undefined,
      });
      toast(`已创建成员 ${r.member.user_unique_id}`);
      setDraft(EMPTY_DRAFT);
      setCreating(false);
      await load();
    } catch (e) {
      toast((e as Error).message, true);
    }
  }

  async function toggle(m: MemberView) {
    try {
      await api.updateMember(m.id, { enabled: !m.enabled });
      await load();
    } catch (e) {
      toast((e as Error).message, true);
    }
  }

  async function confirmSuggestion(s: AttachmentSuggestion) {
    try {
      await api.attachAccount(s.accountId, s.memberId);
      toast(`已挂接 ${s.name} 到 ${s.user_unique_id}`);
      await load();
    } catch (e) {
      toast((e as Error).message, true);
    }
  }

  async function attachManual(account: AccountView) {
    const memberId = picks[account.id];
    if (!memberId) { toast("先选择一个成员", true); return; }
    try {
      await api.attachAccount(account.id, memberId);
      toast("已挂接");
      await load();
    } catch (e) {
      toast((e as Error).message, true);
    }
  }

  const suggestionOf = (accountId: number) => suggestions.find((s) => s.accountId === accountId);
  const editing = editingId === null ? null : members.find((m) => m.id === editingId) ?? null;

  return (
    <>
      <div className="fade-in">
        <div className="row wrap" style={{ justifyContent: "space-between", marginBottom: 14 }}>
          <div className="tabs" role="tablist" aria-label="通讯录视图">
            <button role="tab" aria-selected={tab === "members"} className={tab === "members" ? "active" : ""} onClick={() => setTab("members")}>成员</button>
            <button role="tab" aria-selected={tab === "mcp"} className={tab === "mcp" ? "active" : ""} onClick={() => setTab("mcp")}>MCP 服务</button>
          </div>
        </div>

        {tab === "members" && (
          <>
            <div className="row wrap" style={{ justifyContent: "space-between", marginBottom: 12 }}>
              <div className="row wrap">
                <input
                  className="input" placeholder="搜索 user_unique_id / 真实姓名"
                  style={{ width: 240 }} value={search} onChange={(e) => setSearch(e.target.value)}
                />
                <label className="hint row" style={{ gap: 6 }}>
                  <input type="checkbox" checked={showDisabled} onChange={(e) => setShowDisabled(e.target.checked)} />
                  显示停用
                </label>
                <button className="btn sm" onClick={() => { void load(); }}>刷新</button>
              </div>
              <div className="row">
                {lastSync && (
                  <span className="hint">
                    最近同步：新增 {lastSync.created} · 更新 {lastSync.updated} · 失效 {lastSync.invalidated}
                  </span>
                )}
                <button className="btn sm" disabled={syncing} onClick={() => { void sync(); }}>
                  {syncing ? "同步中…" : "同步简道云"}
                </button>
                <button className="btn sm primary" onClick={() => setCreating((v) => !v)}>新建成员</button>
              </div>
            </div>

            {creating && (
              <div className="card card-pad" style={{ marginBottom: 16 }}>
                <div className="card-title">新建成员</div>
                <div className="row wrap">
                  <input
                    className="input" placeholder="真实姓名"
                    value={draft.real_name}
                    onChange={(e) => setDraft({ ...draft, real_name: e.target.value })}
                  />
                  <input
                    className="input" placeholder="备注（可选）"
                    value={draft.note}
                    onChange={(e) => setDraft({ ...draft, note: e.target.value })}
                  />
                  <button className="btn sm primary" onClick={() => { void create(); }}>保存</button>
                  <button className="btn sm ghost" onClick={() => setCreating(false)}>取消</button>
                </div>
              </div>
            )}

            {unattached.length > 0 && (
              <>
                <div className="section-title">
                  待挂接 <span className="hint">{unattached.length} 个</span>
                </div>
                <div className="card" style={{ marginBottom: 16 }}>
                  <div className="list-head" style={{ gridTemplateColumns: "1.2fr 1fr 1fr 1.6fr" }}>
                    <span>账号</span><span>姓名</span><span>部门</span><span>操作</span>
                  </div>
                  <div className="rows">
                    {unattached.map((account) => {
                      const suggestion = suggestionOf(account.id);
                      const name = String(account.extra_info.name ?? "");
                      const depts = Array.isArray(account.extra_info.dept_names)
                        ? (account.extra_info.dept_names as string[]).join(" / ")
                        : "";
                      return (
                        <div className="rowitem" key={account.id} style={{ gridTemplateColumns: "1.2fr 1fr 1fr 1.6fr" }}>
                          <span className="mono">{account.platform_user_id_masked}</span>
                          <span>{name || "—"}</span>
                          <span className="hint">{depts || "—"}</span>
                          <span className="row">
                            {suggestion ? (
                              <>
                                <span className="badge type">建议<ArrowRight size={12} aria-hidden="true" />{suggestion.user_unique_id}</span>
                                <button className="btn sm" onClick={() => { void confirmSuggestion(suggestion); }}>确认挂接</button>
                              </>
                            ) : (
                              <>
                                <select
                                  className="input" style={{ width: 160 }}
                                  value={picks[account.id] ?? ""}
                                  onChange={(e) => setPicks({ ...picks, [account.id]: Number(e.target.value) })}
                                >
                                  <option value="">选择成员…</option>
                                  {members.map((m) => (
                                    <option key={m.id} value={m.id}>{m.user_unique_id} · {m.real_name_masked}</option>
                                  ))}
                                </select>
                                <button className="btn sm" onClick={() => { void attachManual(account); }}>挂接</button>
                              </>
                            )}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </>
            )}

            <div className="section-title">
              成员 <span className="hint">{members.length} 人{loading ? " · 加载中…" : ""}</span>
            </div>
            <div className="card">
              <div className="list-head" style={{ gridTemplateColumns: "1.2fr 1fr 1.4fr 1.2fr 1.4fr" }}>
                <span>user_unique_id</span><span>真实姓名</span><span>平台账号</span><span>微信绑定</span><span>操作</span>
              </div>
              <div className="rows">
                {members.length === 0 && <div className="empty"><div className="glyph">◇</div>还没有成员</div>}
                {members.map((member) => {
                  const wechat = member.accounts.filter((a) => a.application === "wechat");
                  const jdy = member.accounts.filter((a) => a.application === "jiandaoyun");
                  return (
                    <div className="rowitem" key={member.id} style={{ gridTemplateColumns: "1.2fr 1fr 1.4fr 1.2fr 1.4fr" }}>
                      <span className="mono">{member.user_unique_id}</span>
                      <span className="row wrap" style={{ gap: 4 }}>
                        {member.real_name_masked}
                        {member.full_access && <span className="badge queued">完全权限</span>}
                        {!member.enabled && <span className="hint"> · 停用</span>}
                      </span>
                      <span className="row wrap" style={{ gap: 4 }}>
                        {jdy.map((a) => (
                          <span key={a.id} className={`badge ${a.status === "active" ? "sent" : "unbound"}`}>
                            简道云 {a.platform_user_id_masked}
                          </span>
                        ))}
                        {jdy.length === 0 && <span className="hint">未挂接</span>}
                      </span>
                      <span className="row wrap" style={{ gap: 4 }}>
                        {wechat.map((a) => (
                          <span key={a.id} className="badge sent">
                            微信 已绑定
                          </span>
                        ))}
                        {wechat.length === 0 && <span className="hint">未绑定</span>}
                      </span>
                      <span className="row">
                        <button className="btn ghost sm" onClick={() => setEditingId(member.id)}>配置</button>
                        <button className="btn ghost sm" onClick={() => { void toggle(member); }}>
                          {member.enabled ? "停用" : "启用"}
                        </button>
                        <button className="btn sm" onClick={() => { void startBind(member); }}>绑定</button>
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          </>
        )}

        {tab === "mcp" && <McpServersPanel toast={toast} />}
      </div>

      {editing && createPortal(
        <MemberConfigDrawer
          member={editing}
          toast={toast}
          onClose={() => setEditingId(null)}
          onChanged={async () => { await load(); }}
        />,
        document.body,
      )}

      {bind && createPortal(
        <>
          <div className="overlay show" onClick={() => { void cancelBind(); }} />
          <aside className="drawer show" role="dialog" aria-modal="true" aria-label="绑定微信">
            <div className="drawer-head">
              <strong>绑定微信</strong>
              <span className="badge type mono">{bind.member.user_unique_id}</span>
              <button className="btn ghost sm close" onClick={() => { void cancelBind(); }}>关闭</button>
            </div>
            <div className="drawer-body">
              <div className="hint">用要接收推送的微信扫码，扫码完成即绑定。</div>
              <div style={{ marginTop: 16, textAlign: "center" }}>
                {(qrImage ?? bind.qr?.image) ? (
                  <img
                    src={qrImage ?? bind.qr!.image}
                    alt="绑定二维码"
                    style={{ width: 220, height: 220, background: "#fff", borderRadius: 12, padding: 8 }}
                  />
                ) : (
                  <div
                    className="empty"
                    role={bind.state === "failed" ? "alert" : undefined}
                    style={{ padding: 30, color: bind.state === "failed" ? "var(--danger)" : undefined }}
                  >
                    {bind.hint ?? "容器启动中，正在获取二维码…"}
                  </div>
                )}
              </div>
              <div className="row" style={{ justifyContent: "center", marginTop: 10 }}>
                <span className={`badge ${bind.state === "online" ? "sent" : bind.state === "failed" || bind.state === "expired" ? "failed" : "queued"}`}>{bind.state}</span>
                <span className="hint">
                  会话 #{bind.session.id} · {new Date(bind.session.expires_at * 1000).toLocaleTimeString()} 过期
                </span>
              </div>
              <div className="row" style={{ justifyContent: "center", marginTop: 16 }}>
                <button className="btn sm" onClick={() => { void refreshQr(); }}>刷新二维码</button>
                <button className="btn ghost sm" onClick={() => { void cancelBind(); }}>取消</button>
              </div>
            </div>
          </aside>
        </>,
        document.body,
      )}
    </>
  );
}
