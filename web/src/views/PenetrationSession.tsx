import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowLeft, ExternalLink, Maximize2, Minimize2, RotateCw } from "lucide-react";
import WhaleBackdrop from "../components/WhaleBackdrop";
import {
  PORTAL_STATE_HINT,
  portalStateOf,
  useAgentContainers,
  wechatLabel,
} from "./penetration";
import { agentContainerName } from "../portalNaming";

const MIN_TUNNEL_MS = 720;
const TUNNEL_FALLBACK_MS = 7000;

function isReadyState(state: string | null): boolean {
  return state === "ready";
}

export default function PenetrationSession({
  memberId,
  onExit,
}: {
  memberId: number;
  onExit: () => void;
}) {
  const { items, loading, error, reload } = useAgentContainers(3500);
  const current = items.find((item) => item.member_id === memberId) ?? null;
  const state = current ? portalStateOf(current) : null;
  const [frameKey, setFrameKey] = useState(0);
  const [phase, setPhase] = useState<"tunnel" | "live">("tunnel");
  const [fullscreen, setFullscreen] = useState(false);
  const frameStartedAt = useRef(Date.now());
  const shellRef = useRef<HTMLDivElement>(null);
  const previousReady = useRef<boolean | null>(null);

  useEffect(() => {
    frameStartedAt.current = Date.now();
    setPhase("tunnel");
    const fallback = window.setTimeout(() => setPhase("live"), TUNNEL_FALLBACK_MS);
    return () => window.clearTimeout(fallback);
  }, [frameKey]);

  useEffect(() => {
    if (state === null) return;
    const ready = isReadyState(state);
    if (previousReady.current === false && ready) setFrameKey((key) => key + 1);
    previousReady.current = ready;
  }, [state]);

  useEffect(() => {
    const onChange = (): void => setFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener("fullscreenchange", onChange);
    return () => document.removeEventListener("fullscreenchange", onChange);
  }, []);

  const reveal = useCallback(() => {
    const wait = Math.max(0, MIN_TUNNEL_MS - (Date.now() - frameStartedAt.current));
    window.setTimeout(() => setPhase("live"), wait);
  }, []);

  function retry(): void {
    setFrameKey((key) => key + 1);
    void reload();
  }

  function toggleFullscreen(): void {
    if (document.fullscreenElement) {
      void document.exitFullscreen().catch(() => undefined);
      return;
    }
    const shell = shellRef.current;
    if (shell && typeof shell.requestFullscreen === "function") {
      void shell.requestFullscreen().catch(() => undefined);
    }
  }

  const agentId = current?.agent_id || `u${memberId}`;
  const containerName = agentContainerName(agentId);
  const webPath = current?.web_path ?? `/agent-web/${memberId}/`;
  const title = current ? current.real_name : `成员 #${memberId}`;
  const connectLabel = phase === "tunnel" ? "穿透中" : state === "ready" ? "已连接" : state === "booting" ? "等待 Agent" : state === "disabled" || state === "undeployed" ? "不可穿透" : "等待容器";
  const connectTone = phase === "live" && state === "ready" ? "on" : phase === "tunnel" ? "pending" : "off";
  const frameVisible = loading || current !== null;
  const bannerMessage = !current && !loading && !error
    ? null
    : error && !current
      ? `无法获取容器状态：${error}`
      : current && state !== "ready"
        ? PORTAL_STATE_HINT[state ?? "offline"]
        : null;
  const bannerTone = error && !current ? "bad" : state === "booting" ? "warn" : "bad";

  return (
    <div className={`portal-session${phase === "live" ? " live" : ""}`} ref={shellRef}>
      <header className="portal-bar">
        <button className="portal-back" type="button" onClick={onExit} aria-label="返回容器列表">
          <ArrowLeft size={16} aria-hidden="true" />容器列表
        </button>
        <div className="portal-bar-id">
          <span className={`portal-orb ${state ?? "offline"}`} aria-hidden="true"><i /></span>
          <div className="portal-bar-text">
            <div className="portal-bar-title">
              <strong>{title}</strong>
              <span className="portal-bar-agent mono">{agentId}</span>
            </div>
            <div className="portal-bar-sub mono">{containerName} · {webPath}</div>
          </div>
          <span className={`portal-live ${connectTone}`}><i aria-hidden="true" />{connectLabel}</span>
        </div>
        <div className="portal-bar-meta">
          <span><em>微信</em>{current ? wechatLabel(current.health) : "—"}</span>
          <span><em>会话</em>{current?.health.online ? current.health.users : "—"}</span>
          <span><em>探测</em>{current?.health.latency_ms != null ? `${current.health.latency_ms} ms` : "—"}</span>
        </div>
        <div className="portal-bar-actions">
          <button className="portal-tool" type="button" onClick={retry} title="重新加载 Agent 页面">
            <RotateCw size={14} aria-hidden="true" />刷新
          </button>
          <button className="portal-tool" type="button" onClick={toggleFullscreen} title={fullscreen ? "退出全屏" : "全屏"}>
            {fullscreen ? <Minimize2 size={14} aria-hidden="true" /> : <Maximize2 size={14} aria-hidden="true" />}{fullscreen ? "退出全屏" : "全屏"}
          </button>
          <a className="portal-tool" href={webPath} target="_blank" rel="noreferrer" title="在新标签页打开 Agent 页面">
            <ExternalLink size={14} aria-hidden="true" />新标签打开
          </a>
        </div>
      </header>

      <div className="portal-frame-wrap">
        {frameVisible && (
          <iframe
            key={frameKey}
            className="portal-frame"
            src={webPath}
            title={`${title} 的 Agent 页面`}
            allow="clipboard-read; clipboard-write; fullscreen"
            allowFullScreen
            onLoad={reveal}
          />
        )}
        {!loading && !current && (
          <div className="portal-missing">
            <div className="empty-mark">◈</div>
            <div className="empty-title">找不到成员 #{memberId} 的 Agent 容器</div>
            <div className="empty-sub">该成员可能已被删除，或当前控制台无法访问其容器。请返回容器列表重新选择。</div>
            <button className="btn primary sm" type="button" onClick={onExit}>返回容器列表</button>
          </div>
        )}
        {bannerMessage && (
          <div className={`portal-banner ${bannerTone}`} role="status">
            <span className="portal-banner-dot" aria-hidden="true" />
            <span>{bannerMessage}</span>
            {state !== "disabled" && state !== "undeployed" && (
              <button className="portal-banner-btn" type="button" onClick={retry}>重新连接</button>
            )}
            <button className="portal-banner-btn ghost" type="button" onClick={onExit}>返回列表</button>
          </div>
        )}
      </div>

      <div className={`portal-tunnel${phase === "live" ? " hide" : ""}`} aria-hidden={phase === "live"}>
        <WhaleBackdrop active={phase === "tunnel"} />
        <div className="portal-tunnel-copy">
          <div className="hero-eyebrow">ESTABLISHING VISUAL TUNNEL</div>
          <h2>正在穿透到 {title} 的 Agent 页面</h2>
          <p className="mono">{containerName} · 建立可视化通道</p>
        </div>
        <ul className="portal-tunnel-steps">
          <li className="done">定位 Agent 容器</li>
          <li className="done">注入 Agent 会话凭证</li>
          <li className="live">加载 Agent 可视化界面</li>
        </ul>
      </div>
    </div>
  );
}
