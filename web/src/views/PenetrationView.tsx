import { useMemo, useState, type CSSProperties, type KeyboardEvent, type PointerEvent } from "react";
import { ArrowRight } from "lucide-react";
import type { AgentContainerView } from "../api";
import {
  PORTAL_STATE_HINT,
  PORTAL_STATE_LABEL,
  formatClock,
  portalStateOf,
  useAgentContainers,
  wechatLabel,
} from "./penetration";
import { agentContainerName } from "../portalNaming";

type Filter = "all" | "ready" | "not-ready";

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

const tiltPending = new WeakMap<HTMLElement, { x: number; y: number }>();
const tiltFrames = new WeakMap<HTMLElement, number>();
let reducedMotion: MediaQueryList | null = null;

function motionAllowed(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return true;
  if (!reducedMotion) reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
  return !reducedMotion.matches;
}

function applyTilt(el: HTMLElement, point: { x: number; y: number }): void {
  const rect = el.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return;
  const px = clamp((point.x - rect.left) / rect.width, 0, 1);
  const py = clamp((point.y - rect.top) / rect.height, 0, 1);
  el.style.setProperty("--mx", `${(px * 100).toFixed(1)}%`);
  el.style.setProperty("--my", `${(py * 100).toFixed(1)}%`);
  el.style.setProperty("--ry", `${((px - 0.5) * 7).toFixed(2)}deg`);
  el.style.setProperty("--rx", `${((0.5 - py) * 7).toFixed(2)}deg`);
}

function tiltMove(event: PointerEvent<HTMLElement>): void {
  if (event.pointerType !== "mouse" || !motionAllowed()) return;
  const el = event.currentTarget;
  const point = { x: event.clientX, y: event.clientY };
  tiltPending.set(el, point);
  if (tiltFrames.has(el)) return;
  const handle = requestAnimationFrame(() => {
    tiltFrames.delete(el);
    const pending = tiltPending.get(el);
    if (!pending) return;
    tiltPending.delete(el);
    applyTilt(el, pending);
  });
  tiltFrames.set(el, handle);
}

function tiltLeave(event: PointerEvent<HTMLElement>): void {
  const el = event.currentTarget;
  const handle = tiltFrames.get(el);
  if (handle !== undefined) {
    cancelAnimationFrame(handle);
    tiltFrames.delete(el);
  }
  tiltPending.delete(el);
  el.style.setProperty("--mx", "50%");
  el.style.setProperty("--my", "0%");
  el.style.setProperty("--rx", "0deg");
  el.style.setProperty("--ry", "0deg");
}

function previewTitle(item: AgentContainerView, state: ReturnType<typeof portalStateOf>): string {
  if (state === "ready") return "实时通道就绪";
  if (state === "booting") return "Agent 页面启动中";
  if (state === "offline") return "等待容器上线";
  if (state === "disabled") return "成员已停用";
  return "尚未部署容器";
}

function PortalCard({
  item,
  index,
  onActivate,
}: {
  item: AgentContainerView;
  index: number;
  onActivate: (item: AgentContainerView) => void;
}) {
  const state = portalStateOf(item);
  const interactive = state === "ready";
  const health = item.health;
  const agentId = item.agent_id || `u${item.member_id}`;
  const containerName = agentContainerName(agentId);
  const style = { "--delay": `${Math.min(index, 8) * 60}ms` } as CSSProperties;

  function onKeyDown(event: KeyboardEvent<HTMLElement>): void {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      onActivate(item);
    }
  }

  return (
    <article
      className={`portal-card state-${state}${interactive ? "" : " inert"}`}
      style={style}
      role="button"
      tabIndex={0}
      aria-label={`${interactive ? "进入" : "查看"} ${item.real_name} 的 Agent 容器（${containerName}）`}
      aria-disabled={!interactive}
      onPointerMove={interactive ? tiltMove : undefined}
      onPointerLeave={interactive ? tiltLeave : undefined}
      onClick={() => onActivate(item)}
      onKeyDown={onKeyDown}
    >
      <span className="portal-card-glow" aria-hidden="true" />
      <header className="portal-card-head">
        <div className="portal-node-wrap">
          <span className={`portal-orb ${state}`} aria-hidden="true"><i /></span>
          <div className="portal-node-text">
            <span className="portal-agent mono">{agentId}</span>
            <span className="portal-container mono">{containerName}</span>
          </div>
        </div>
        <span className={`portal-pill ${state}`} title={health.error ?? PORTAL_STATE_LABEL[state]}><i aria-hidden="true" />{PORTAL_STATE_LABEL[state]}</span>
      </header>

      <div className="portal-preview" aria-hidden="true">
        <div className="portal-preview-bar">
          <span /><span /><span />
          <em>AGENT WEB</em>
          <b className="portal-signal"><i /><i /><i /><i /><i /></b>
        </div>
        <div className="portal-preview-stage">
          <span className="portal-preview-grid" />
          <span className="portal-preview-beam" />
          <span className="portal-preview-hint">
            <strong>{previewTitle(item, state)}</strong>
            <em>{health.dsh_version ? `Agent ${health.dsh_version}` : item.image}</em>
          </span>
        </div>
      </div>

      <div className="portal-who">
        <h3>{item.real_name}</h3>
        <p>
          <span>@{item.user_unique_id || `member-${item.member_id}`}</span>
          <em>·</em>
          <span>#{item.member_id}</span>
        </p>
      </div>

      <dl className="portal-facts">
        <div>
          <dt>微信</dt>
          <dd data-on={health.online && health.wechat_logged_in ? "true" : "false"}>{wechatLabel(health)}</dd>
        </div>
        <div><dt>会话</dt><dd>{health.online ? health.users : "—"}</dd></div>
        <div><dt>技能</dt><dd>{health.online ? health.skills.length : "—"}</dd></div>
        <div><dt>探测</dt><dd>{health.latency_ms != null ? `${health.latency_ms} ms` : "—"}</dd></div>
      </dl>

      <footer className="portal-card-foot">
        <span className="portal-image mono" title={item.image}>{item.image}</span>
        <span className={`portal-cta${interactive ? "" : " off"}`}>
          {interactive ? "进入 Agent" : state === "booting" ? "启动中" : "不可穿透"}
          <ArrowRight size={15} strokeWidth={2.4} aria-hidden="true" />
        </span>
      </footer>
    </article>
  );
}

export default function PenetrationView({
  onEnter,
  onOpenContacts,
  toast,
}: {
  onEnter: (memberId: number) => void;
  onOpenContacts: () => void;
  toast: (message: string, error?: boolean) => void;
}) {
  const { items, checkedAt, loading, error, reload } = useAgentContainers(4000);
  const [filter, setFilter] = useState<Filter>("all");
  const readyCount = items.filter((item) => portalStateOf(item) === "ready").length;
  const onlineCount = items.filter((item) => item.health.online).length;
  const notReadyCount = items.length - readyCount;
  const orbitChips = items.slice(0, 4);

  const visible = useMemo(() => {
    if (filter === "ready") return items.filter((item) => portalStateOf(item) === "ready");
    if (filter === "not-ready") return items.filter((item) => portalStateOf(item) !== "ready");
    return items;
  }, [items, filter]);

  function activate(item: AgentContainerView): void {
    const state = portalStateOf(item);
    if (state === "ready") {
      onEnter(item.member_id);
      return;
    }
    toast(PORTAL_STATE_HINT[state], state !== "booting");
  }

  return (
    <div className="fade-in portal-page">
      <section className="portal-hero">
        <div className="portal-hero-copy">
          <div className="hero-eyebrow">AGENT CONTAINER · VISUAL PENETRATION</div>
          <h2 className="hero-title">选择容器，直接走进 Agent</h2>
          <p className="hero-sub">
            点击任意在线容器卡片，即可在当前窗口直达该容器内的 Agent 页面。像云控制台的 Web 终端入口一样一键进入，但呈现的是完整的可视化界面，而不是终端。
          </p>
          <div className="portal-hero-stats">
            <span className="portal-stat"><strong>{readyCount}</strong><em>可穿透</em></span>
            <span className="portal-stat"><strong>{onlineCount}</strong><em>容器在线</em></span>
            <span className="portal-stat"><strong>{items.length}</strong><em>成员总数</em></span>
            <span className="portal-hero-note"><i aria-hidden="true" />Agent 页面经 Hub 反向代理，不暴露容器端口</span>
          </div>
        </div>
        <div className="portal-hero-visual" aria-hidden="true">
          <span className="portal-ring r1" />
          <span className="portal-ring r2" />
          <span className="portal-ring r3" />
          <span className="portal-sweep" />
          <span className="portal-core">
            <b>AGENT</b>
            <em>{readyCount} 条通道就绪</em>
          </span>
          {orbitChips.map((item, idx) => (
            <span key={item.member_id} className={`portal-chip c${idx + 1} ${portalStateOf(item) === "ready" ? "on" : "off"}`}>
              {item.agent_id || `u${item.member_id}`}
            </span>
          ))}
        </div>
      </section>

      <div className="portal-toolbar">
        <div className="chips" role="group" aria-label="筛选 Agent 容器">
          <button className={`chip${filter === "all" ? " active" : ""}`} onClick={() => setFilter("all")}>全部 {items.length}</button>
          <button className={`chip${filter === "ready" ? " active" : ""}`} onClick={() => setFilter("ready")}>可穿透 {readyCount}</button>
          <button className={`chip${filter === "not-ready" ? " active" : ""}`} onClick={() => setFilter("not-ready")}>未就绪 {notReadyCount}</button>
        </div>
        <div className="portal-toolbar-side">
          <span className="portal-scan"><i aria-hidden="true" />{loading && !checkedAt ? "正在探测容器状态…" : checkedAt ? `最近探测 ${formatClock(checkedAt)}` : "尚未探测"}</span>
          <button className="btn sm" onClick={() => void reload()}>重新探测</button>
        </div>
      </div>

      {error && (
        <div className="portal-alert" role="alert">
          <span className="portal-alert-dot" aria-hidden="true" />
          <span>探测 Agent 容器失败：{error}</span>
          <button className="btn sm" onClick={() => void reload()}>重试</button>
        </div>
      )}

      {loading && items.length === 0 ? (
        <div className="portal-grid" aria-label="正在探测 Agent 容器">
          {[0, 1, 2].map((idx) => (
            <div key={idx} className="portal-card portal-skeleton" style={{ "--delay": `${idx * 90}ms` } as CSSProperties}>
              <span className="portal-skeleton-line w34" />
              <span className="portal-skeleton-box" />
              <span className="portal-skeleton-line w68" />
              <span className="portal-skeleton-line w48" />
              <span className="portal-skeleton-line w84" />
            </div>
          ))}
        </div>
      ) : items.length === 0 ? (
        <div className="card portal-empty">
          <div className="empty">
            <div className="empty-mark">◈</div>
            <div className="empty-title">还没有可穿透的 Agent 容器</div>
            <div className="empty-sub">在「通讯录」中创建并启用成员后，agent-watcher 会自动拉起专属容器；容器就绪后即可在这里一键穿透到 Agent 页面。</div>
            <button className="btn primary sm" onClick={onOpenContacts}>前往通讯录</button>
          </div>
        </div>
      ) : visible.length === 0 ? (
        <div className="card portal-empty">
          <div className="empty">
            <div className="empty-mark">◎</div>
            <div className="empty-title">该筛选下没有容器</div>
            <div className="empty-sub">切换到「全部」查看所有成员容器。</div>
            <button className="btn sm" onClick={() => setFilter("all")}>查看全部</button>
          </div>
        </div>
      ) : (
        <div className="portal-grid">
          {visible.map((item, idx) => (
            <PortalCard key={item.member_id} item={item} index={idx} onActivate={activate} />
          ))}
        </div>
      )}
    </div>
  );
}
