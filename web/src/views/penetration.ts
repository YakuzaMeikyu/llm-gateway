import { useCallback, useEffect, useRef, useState } from "react";
import { api, type AgentContainerView, type AgentHealthView } from "../api";

export type PortalState = "ready" | "booting" | "offline" | "disabled" | "undeployed";

export const PORTAL_STATE_LABEL: Record<PortalState, string> = {
  ready: "在线 · 可穿透",
  booting: "在线 · Agent 启动中",
  offline: "容器离线",
  disabled: "成员已停用",
  undeployed: "尚未部署",
};

export const PORTAL_STATE_HINT: Record<PortalState, string> = {
  ready: "点击卡片，直接穿透进入该容器内的 Agent 页面",
  booting: "容器在线，Agent 页面仍在启动，请稍候再试",
  offline: "容器当前离线，请确认容器已启动后重试",
  disabled: "该成员已停用，启用后由 agent-watcher 拉起容器",
  undeployed: "该成员尚未部署 Agent 容器，完成绑定后自动创建",
};

export function portalStateOf(container: AgentContainerView): PortalState {
  if (!container.enabled) return "disabled";
  if (!container.spec_exists) return "undeployed";
  if (!container.health.online) return "offline";
  if (!container.web_ready) return "booting";
  return "ready";
}

export function wechatLabel(health: AgentHealthView): string {
  if (!health.online) return "—";
  if (health.wechat_logged_in) return "已登录";
  if (health.wechat_qr_ready) return "等待扫码";
  if (health.wechat_phase === "waiting-qr" || health.wechat_phase === "scaned") return "等待扫码";
  if (health.wechat_phase === "failed") return "登录失败";
  if (health.wechat_phase === "starting") return "启动中";
  return health.wechat_phase ? health.wechat_phase : "—";
}

export function formatClock(ts: number): string {
  return new Date(ts).toLocaleTimeString("zh-CN", { hour12: false });
}

export interface AgentContainersState {
  items: AgentContainerView[];
  checkedAt: number | null;
  loading: boolean;
  error: string | null;
  reload: () => Promise<void>;
}

export function useAgentContainers(intervalMs = 4000): AgentContainersState {
  const [items, setItems] = useState<AgentContainerView[]>([]);
  const [checkedAt, setCheckedAt] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const inFlight = useRef(false);
  const load = useCallback(async () => {
    if (inFlight.current) return;
    inFlight.current = true;
    try {
      const res = await api.containers();
      setItems(res.items);
      setCheckedAt(res.checked_at);
      setError(null);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      inFlight.current = false;
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
    const refresh = (): void => {
      if (document.visibilityState === "visible") void load();
    };
    const timer = window.setInterval(refresh, intervalMs);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [load, intervalMs]);

  return { items, checkedAt, loading, error, reload: load };
}
