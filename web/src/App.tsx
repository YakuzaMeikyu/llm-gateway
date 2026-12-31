import { useCallback, useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { api, type Overview } from "./api";
import Toasts, { type ToastItem } from "./components/Toast";
import ThemeToggle from "./components/ThemeToggle";
import OverviewView from "./views/OverviewView";
import ContactsView from "./views/ContactsView";
import ModelsView from "./views/ModelsView";
import UsageView from "./views/UsageView";
import PenetrationView from "./views/PenetrationView";
import PenetrationSession from "./views/PenetrationSession";
import RolloutView from "./views/RolloutView";
import VersionInfoView from "./views/VersionInfoView";
import SkillMarketView from "./views/SkillMarketView";
import PluginMarketView from "./views/PluginMarketView";
import ContextStatsView from "./views/ContextStatsView";
import {
  applyTheme,
  prefersReducedMotion,
  readStoredTheme,
  switchThemeWithAnimation,
  writeStoredTheme,
  type Theme,
  type ThemeOrigin,
} from "./theme";

type Tab = "overview" | "penetrate" | "contacts" | "skills" | "plugins" | "versions" | "rollout" | "models" | "usage" | "context";

const TAB_TITLE: Record<Tab, string> = {
  overview: "总览",
  penetrate: "容器穿透",
  contacts: "通讯录",
  skills: "Skill 市场",
  plugins: "插件市场",
  versions: "版本信息",
  rollout: "镜像发布",
  models: "模型网关",
  usage: "用量统计",
  context: "上下文工程",
};

type MarketTab = "skills" | "plugins";

interface HashRoute {
  penetrateId: number | null;
  market: { tab: MarketTab; key: string | null } | null;
}

function routeFromHash(): HashRoute {
  const hash = window.location.hash;
  const penetrate = /^#\/penetrate\/([1-9]\d*)$/.exec(hash);
  if (penetrate) return { penetrateId: Number(penetrate[1]), market: null };
  const skill = /^#\/market\/skills(?:\/(.+))?$/.exec(hash);
  if (skill) return { penetrateId: null, market: { tab: "skills", key: skill[1] ? decodeURIComponent(skill[1]) : null } };
  const plugin = /^#\/market\/plugins(?:\/(.+))?$/.exec(hash);
  if (plugin) return { penetrateId: null, market: { tab: "plugins", key: plugin[1] ? decodeURIComponent(plugin[1]) : null } };
  return { penetrateId: null, market: null };
}

function initialTab(): Tab {
  const route = routeFromHash();
  if (route.penetrateId !== null) return "penetrate";
  if (route.market) return route.market.tab;
  return "overview";
}

export default function App() {
  const [tab, setTab] = useState<Tab>(initialTab);
  const [sessionMemberId, setSessionMemberId] = useState<number | null>(() => routeFromHash().penetrateId);
  const [marketKey, setMarketKey] = useState<string | null>(() => routeFromHash().market?.key ?? null);
  const [overview, setOverview] = useState<Overview | null>(null);
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [online, setOnline] = useState(true);
  const [theme, setTheme] = useState<Theme>(() => readStoredTheme(window.localStorage));
  const idRef = useRef(1);

  const toast = useCallback((msg: string, err?: boolean) => {
    const id = idRef.current++;
    setToasts((t) => [...t, { id, msg, err }]);
    window.setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 3200);
  }, []);

  useEffect(() => {
    applyTheme(theme);
  }, [theme]);

  function selectTheme(next: Theme, origin?: ThemeOrigin): void {
    if (next === theme) return;
    switchThemeWithAnimation(
      () => {
        applyTheme(next);
        writeStoredTheme(window.localStorage, next);
        flushSync(() => setTheme(next));
      },
      origin,
      {
        viewport: { width: window.innerWidth, height: window.innerHeight },
        reducedMotion: prefersReducedMotion(),
      },
    );
  }

  const overviewInFlight = useRef(false);
  const healthInFlight = useRef(false);
  const loadOverview = useCallback(async () => {
    if (overviewInFlight.current) return;
    overviewInFlight.current = true;
    try {
      const o = await api.overview();
      setOverview(o);
      setOnline(true);
    } catch { setOnline(false); }
    finally { overviewInFlight.current = false; }
  }, []);

  const loadHealth = useCallback(async () => {
    if (healthInFlight.current) return;
    healthInFlight.current = true;
    try {
      await api.health();
      setOnline(true);
    } catch { setOnline(false); }
    finally { healthInFlight.current = false; }
  }, []);

  useEffect(() => {
    const refresh = (): void => {
      if (document.visibilityState !== "visible") return;
      if (tab === "overview") void loadOverview();
      else void loadHealth();
    };
    refresh();
    const t = window.setInterval(refresh, 6000);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.clearInterval(t);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [tab, loadOverview, loadHealth]);

  useEffect(() => {
    const syncFromLocation = (): void => {
      const route = routeFromHash();
      if (route.penetrateId !== null) {
        setSessionMemberId(route.penetrateId);
        setMarketKey(null);
        setTab("penetrate");
        return;
      }
      setSessionMemberId(null);
      if (route.market) {
        setTab(route.market.tab);
        setMarketKey(route.market.key);
        return;
      }
      setMarketKey(null);
    };
    window.addEventListener("hashchange", syncFromLocation);
    window.addEventListener("popstate", syncFromLocation);
    return () => {
      window.removeEventListener("hashchange", syncFromLocation);
      window.removeEventListener("popstate", syncFromLocation);
    };
  }, []);

  useEffect(() => {
    const el = document.querySelector(".content");
    if (el) el.scrollTop = 0;
  }, [tab, marketKey]);

  function selectTab(next: Tab): void {
    setSessionMemberId(null);
    setMarketKey(null);
    setTab(next);
    if (window.location.hash) {
      window.history.replaceState(null, "", window.location.pathname + window.location.search);
    }
  }

  function enterSession(memberId: number): void {
    setTab("penetrate");
    setSessionMemberId(memberId);
    window.history.pushState({ portal: memberId }, "", `#/penetrate/${memberId}`);
  }

  function exitSession(): void {
    const state = window.history.state as { portal?: unknown } | null;
    if (state && typeof state === "object" && typeof state.portal === "number") {
      window.history.back();
      return;
    }
    window.history.replaceState(null, "", window.location.pathname + window.location.search);
    setSessionMemberId(null);
    setTab("penetrate");
  }

  function openMarketDetail(nextTab: MarketTab, key: string): void {
    setTab(nextTab);
    setMarketKey(key);
    window.history.pushState({ market: key }, "", `#/market/${nextTab}/${encodeURIComponent(key)}`);
  }

  function closeMarketDetail(): void {
    const listTab: MarketTab = tab === "plugins" ? "plugins" : "skills";
    setMarketKey(null);
    window.history.replaceState(null, "", `#/market/${listTab}`);
  }

  if (sessionMemberId !== null) {
    return (
      <>
        <PenetrationSession memberId={sessionMemberId} onExit={exitSession} />
        <Toasts items={toasts} onClose={(id) => setToasts((t) => t.filter((x) => x.id !== id))} />
      </>
    );
  }

  return (
    <div className="app">
      <aside className="sidebar">
        <div className="brand">
          <div className="brand-mark">W</div>
          <div>
            <div className="brand-name">wechat-push</div>
            <div className="brand-sub">微信推送控制台</div>
          </div>
        </div>
        <nav className="nav">
          <div className="nav-label">Workbench</div>
          <button className={`nav-item${tab === "overview" ? " active" : ""}`} onClick={() => selectTab("overview")}>
            <span className="dot" />总览
          </button>
          <button className={`nav-item${tab === "penetrate" ? " active" : ""}`} onClick={() => selectTab("penetrate")}>
            <span className="dot portal-dot" />容器穿透
          </button>
          <button className={`nav-item${tab === "contacts" ? " active" : ""}`} onClick={() => selectTab("contacts")}>
            <span className="dot" />通讯录
          </button>
          <div className="nav-label">Marketplace</div>
          <button className={`nav-item${tab === "skills" ? " active" : ""}`} onClick={() => selectTab("skills")}>
            <span className="dot" />Skill 市场
          </button>
          <button className={`nav-item${tab === "plugins" ? " active" : ""}`} onClick={() => selectTab("plugins")}>
            <span className="dot" />插件市场
          </button>
          <div className="nav-label">Insights</div>
          <button className={`nav-item${tab === "context" ? " active" : ""}`} onClick={() => selectTab("context")}>
            <span className="dot" />上下文工程
          </button>
          <div className="nav-label">Gateway</div>
          <button className={`nav-item${tab === "models" ? " active" : ""}`} onClick={() => selectTab("models")}>
            <span className="dot" />模型网关
          </button>
          <button className={`nav-item${tab === "usage" ? " active" : ""}`} onClick={() => selectTab("usage")}>
            <span className="dot" />用量统计
          </button>
          <div className="nav-label">System</div>
          <button className={`nav-item${tab === "versions" ? " active" : ""}`} onClick={() => selectTab("versions")}>
            <span className="dot" />版本信息
          </button>
          <button className={`nav-item${tab === "rollout" ? " active" : ""}`} onClick={() => selectTab("rollout")}>
            <span className="dot" />镜像发布
          </button>
        </nav>
        <div className="sidebar-foot">
          <span className={`health-pill${online ? "" : " down"}`}>
            <i className="pulse" />{online ? "服务正常" : "服务不可达"}
          </span>
        </div>
      </aside>

      <main className="main">
        <header className="topbar">
          <h1>{TAB_TITLE[tab]}</h1>
          <ThemeToggle theme={theme} onChange={selectTheme} />
        </header>

        <div className="content">
          <div className="view-stage" key={tab}>
            {tab === "overview" && (
              <OverviewView
                overview={overview}
                onOpenContacts={() => selectTab("contacts")}
                onOpenModels={() => selectTab("models")}
              />
            )}
            {tab === "penetrate" && (
              <PenetrationView
                onEnter={enterSession}
                onOpenContacts={() => selectTab("contacts")}
                toast={toast}
              />
            )}
            {tab === "contacts" && (
              <ContactsView toast={toast} />
            )}
            {tab === "skills" && (
              <SkillMarketView
                toast={toast}
                detailKey={marketKey}
                onOpenDetail={(key) => openMarketDetail("skills", key)}
                onCloseDetail={closeMarketDetail}
              />
            )}
            {tab === "plugins" && (
              <PluginMarketView
                detailKey={marketKey}
                onOpenDetail={(key) => openMarketDetail("plugins", key)}
                onCloseDetail={closeMarketDetail}
              />
            )}
            {tab === "versions" && (
              <VersionInfoView toast={toast} />
            )}
            {tab === "rollout" && (
              <RolloutView toast={toast} />
            )}
            {tab === "models" && (
              <ModelsView toast={toast} />
            )}
            {tab === "usage" && (
              <UsageView toast={toast} />
            )}
            {tab === "context" && (
              <ContextStatsView toast={toast} />
            )}
          </div>
        </div>
      </main>

      <Toasts items={toasts} onClose={(id) => setToasts((t) => t.filter((x) => x.id !== id))} />
    </div>
  );
}
