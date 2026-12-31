import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { LucideIcon } from "lucide-react";
import {
  ArrowLeft,
  Braces,
  ChartColumn,
  ClipboardList,
  Clock,
  Download,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  Sparkles,
  Telescope,
  Trash2,
  Upload,
  Users,
  Wrench,
} from "lucide-react";
import {
  api,
  type ContextSkillStat,
  type MemberView,
  type SkillInput,
  type SkillRollout,
  type SkillRolloutEvent,
  type SkillRolloutMember,
  type SkillVersionView,
  type SkillView,
} from "../api";
import AgentPicker from "../components/AgentPicker";
import ConfirmDialog from "../components/ConfirmDialog";
import MarketCard from "../components/MarketCard";
import MarketHero from "../components/MarketHero";
import MarketIcon from "../components/MarketIcon";
import MarkdownDoc from "../components/MarkdownDoc";
import SkillForm from "../components/SkillForm";
import SkillImportForm from "../components/SkillImportForm";
import SkillRolloutPanel from "../components/SkillRolloutPanel";
import SkillVersionPanel from "../components/SkillVersionPanel";
import { formatBytes, formatDate } from "../format";
import { formatCount, formatDateTime, formatPercent } from "../context-stats";
import { categoryAccent, type MarketAccent } from "../market/categories";
import { versionLabel } from "../skill-versions";

interface Props {
  toast: (msg: string, err?: boolean) => void;
  detailKey: string | null;
  onOpenDetail: (key: string) => void;
  onCloseDetail: () => void;
}

type FormState = { mode: "create" } | { mode: "import" } | { mode: "edit"; skill: SkillView };

interface SkillEntry {
  key: string;
  title: string;
  name: string;
  description: string;
  category: string;
  icon: LucideIcon;
  accent: MarketAccent;
  skill: SkillView;
  installedCount: number;
}

function iconForCategory(category: string): LucideIcon {
  if (category.includes("验证")) return ShieldCheck;
  if (category.includes("工程")) return Braces;
  if (category.includes("工具")) return Wrench;
  if (category.includes("办公")) return ClipboardList;
  if (category.includes("研究")) return Telescope;
  if (category.includes("数据")) return ChartColumn;
  return Sparkles;
}

function entryFromSkill(skill: SkillView): SkillEntry {
  const category = skill.category || "通用";
  return {
    key: `skill-${skill.id}`,
    title: skill.title || skill.name,
    name: skill.name,
    description: skill.description,
    category,
    icon: iconForCategory(category),
    accent: categoryAccent(category),
    skill,
    installedCount: skill.installed_count ?? 0,
  };
}

function resolveDetail(
  detailKey: string | null,
  catalog: SkillView[],
  entries: SkillEntry[],
): SkillEntry | null {
  if (!detailKey) return null;
  const direct = entries.find((entry) => entry.key === detailKey);
  if (direct) return direct;
  if (detailKey.startsWith("skill-")) {
    const id = Number(detailKey.slice("skill-".length));
    const real = Number.isInteger(id) ? catalog.find((skill) => skill.id === id) : undefined;
    return real ? entryFromSkill(real) : null;
  }
  return null;
}

export default function SkillMarketView({ toast, detailKey, onOpenDetail, onCloseDetail }: Props) {
  const [members, setMembers] = useState<MemberView[]>([]);
  const [catalog, setCatalog] = useState<SkillView[]>([]);
  const [installedByMember, setInstalledByMember] = useState<Record<number, Set<number>>>({});
  const [skillStats, setSkillStats] = useState<Record<string, ContextSkillStat>>({});
  const [targetId, setTargetId] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [form, setForm] = useState<FormState | null>(null);
  const [confirm, setConfirm] = useState<SkillView | null>(null);
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState("全部");
  const [versions, setVersions] = useState<SkillVersionView[]>([]);
  const [rollout, setRollout] = useState<SkillRollout | null>(null);
  const [rolloutMembers, setRolloutMembers] = useState<SkillRolloutMember[]>([]);
  const [rolloutEvents, setRolloutEvents] = useState<SkillRolloutEvent[]>([]);
  const [skillDataFor, setSkillDataFor] = useState<number | null>(null);
  const [skillDataLoading, setSkillDataLoading] = useState(false);
  const [detailReload, setDetailReload] = useState(0);
  const skillDataRequest = useRef(0);
  const loadedSkillRef = useRef<number | null>(null);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [memberResult, skillResult, statsResult] = await Promise.all([
        api.members(),
        api.skills(),
        api.contextStats().catch(() => null),
      ]);
      const enabled = memberResult.items.filter((member) => member.enabled);
      setMembers(enabled);
      setCatalog(skillResult.items);
      const statMap: Record<string, ContextSkillStat> = {};
      for (const stat of statsResult?.skills ?? []) statMap[stat.name] = stat;
      setSkillStats(statMap);
      setTargetId((current) => (current !== null && enabled.some((member) => member.id === current) ? current : (enabled[0]?.id ?? null)));
      const installed: Record<number, Set<number>> = {};
      await Promise.all(enabled.map(async (member) => {
        try {
          const result = await api.memberSkills(member.id);
          installed[member.id] = new Set(result.items.map((item) => item.id));
        } catch {
          installed[member.id] = new Set();
        }
      }));
      setInstalledByMember(installed);
    } catch (e) {
      toast((e as Error).message, true);
    } finally {
      setLoading(false);
    }
  }, [toast]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const loadSkillData = useCallback(async (skillId: number) => {
    const requestId = skillDataRequest.current + 1;
    skillDataRequest.current = requestId;
    setSkillDataLoading(true);
    try {
      const [versionResult, rolloutResult] = await Promise.all([
        api.skillVersions(skillId),
        api.skillRollout(skillId),
      ]);
      if (skillDataRequest.current !== requestId) return;
      setVersions(versionResult.items);
      setRollout(rolloutResult.rollout);
      setRolloutMembers(rolloutResult.members);
      setRolloutEvents(rolloutResult.events);
      setSkillDataFor(skillId);
    } catch (e) {
      if (skillDataRequest.current === requestId) toast((e as Error).message, true);
    } finally {
      if (skillDataRequest.current === requestId) setSkillDataLoading(false);
    }
  }, [toast]);

  const entries = useMemo(() => catalog.map(entryFromSkill), [catalog]);

  const categories = useMemo(() => {
    return ["全部", ...Array.from(new Set(entries.map((entry) => entry.category || "通用")))];
  }, [entries]);

  const filtered = useMemo(() => {
    const keyword = search.trim().toLowerCase();
    return entries.filter((entry) => {
      if (category !== "全部" && (entry.category || "通用") !== category) return false;
      if (!keyword) return true;
      return `${entry.title} ${entry.name} ${entry.description} ${entry.category}`.toLowerCase().includes(keyword);
    });
  }, [entries, category, search]);

  const detailEntry = useMemo(() => resolveDetail(detailKey, catalog, entries), [detailKey, catalog, entries]);
  const detailSkillId = detailEntry?.skill?.id ?? null;

  useEffect(() => {
    if (detailSkillId === null) {
      skillDataRequest.current += 1;
      loadedSkillRef.current = null;
      setVersions([]);
      setRollout(null);
      setRolloutMembers([]);
      setRolloutEvents([]);
      setSkillDataFor(null);
      setSkillDataLoading(false);
      return;
    }
    if (loadedSkillRef.current !== detailSkillId) {
      loadedSkillRef.current = detailSkillId;
      setVersions([]);
      setRollout(null);
      setRolloutMembers([]);
      setRolloutEvents([]);
      setSkillDataFor(null);
    }
    void loadSkillData(detailSkillId);
    return () => {
      skillDataRequest.current += 1;
    };
  }, [detailSkillId, detailReload, loadSkillData]);

  const activeSkillData = detailSkillId !== null && skillDataFor === detailSkillId;
  const activeVersions = activeSkillData ? versions : [];
  const activeRollout = activeSkillData ? rollout : null;
  const activeRolloutMembers = activeSkillData ? rolloutMembers : [];
  const activeRolloutEvents = activeSkillData ? rolloutEvents : [];
  const selectedMember = targetId === null ? null : members.find((member) => member.id === targetId) ?? null;
  const selectedRolloutMember = targetId === null || !activeSkillData
    ? null
    : rolloutMembers.find((member) => member.member_id === targetId) ?? null;
  const installedSet = useMemo(() => {
    if (detailEntry) {
      return new Set(members.filter((member) => installedByMember[member.id]?.has(detailEntry.skill.id)).map((member) => member.id));
    }
    return new Set<number>();
  }, [detailEntry, members, installedByMember]);
  const installedForSelected = detailEntry !== null && targetId !== null
    ? Boolean(installedByMember[targetId]?.has(detailEntry.skill.id))
    : false;

  function closeDetail() {
    setForm(null);
    setConfirm(null);
    onCloseDetail();
  }

  function reloadDetailData() {
    setDetailReload((current) => current + 1);
  }

  async function activateVersion(skill: SkillView, version: SkillVersionView) {
    setBusy(`activate-${version.id}`);
    try {
      await api.activateSkillVersion(skill.id, version.id, { reason: `切换当前版本到 ${versionLabel(version.version)}` });
      toast(`已将 ${skill.title || skill.name} 切换到 ${versionLabel(version.version)}`);
      await loadAll();
      reloadDetailData();
    } catch (e) {
      toast((e as Error).message, true);
    } finally {
      setBusy(null);
    }
  }

  async function saveRollout(
    skill: SkillView,
    input: { candidateVersionId: number | null; canaryMemberIds: number[]; reason?: string },
  ) {
    setBusy("rollout-save");
    try {
      await api.updateSkillRollout(skill.id, input);
      toast(input.candidateVersionId === null ? "已保存灰度配置并清空候选版本" : "已保存灰度配置");
      await loadAll();
      reloadDetailData();
    } catch (e) {
      toast((e as Error).message, true);
    } finally {
      setBusy(null);
    }
  }

  async function promoteCandidate(skill: SkillView, candidateVersionId: number, reason?: string) {
    setBusy("rollout-promote");
    try {
      await api.updateSkillRollout(skill.id, {
        stableVersionId: candidateVersionId,
        candidateVersionId: null,
        canaryMemberIds: [],
        ...(reason ? { reason } : {}),
      });
      toast("已将候选版本提升为稳定版本");
      await loadAll();
      reloadDetailData();
    } catch (e) {
      toast((e as Error).message, true);
    } finally {
      setBusy(null);
    }
  }

  async function setMemberVersion(skill: SkillView, memberId: number, versionId: number | null) {
    const member = members.find((item) => item.id === memberId);
    const targetVersion = versionId === null ? null : versions.find((version) => version.id === versionId) ?? null;
    const memberLabel = member?.user_unique_id ?? "成员";
    setBusy("member-version");
    try {
      await api.setMemberSkillVersion(memberId, skill.id, versionId);
      toast(
        versionId === null
          ? `${memberLabel} 已恢复跟随灰度`
          : `${memberLabel} 已固定到 ${versionLabel(targetVersion?.version)}`,
      );
      await loadAll();
      reloadDetailData();
    } catch (e) {
      toast((e as Error).message, true);
    } finally {
      setBusy(null);
    }
  }

  async function install(entry: SkillEntry) {
    if (targetId === null) {
      toast("请先选择要安装的成员", true);
      return;
    }
    const member = members.find((item) => item.id === targetId);
    setBusy("install");
    try {
      await api.installSkill(targetId, entry.skill.id);
      toast(`已安装 ${entry.title}${member ? ` 到 ${member.user_unique_id}` : ""}`);
      await loadAll();
      reloadDetailData();
    } catch (e) {
      toast((e as Error).message, true);
      await loadAll();
      reloadDetailData();
    } finally {
      setBusy(null);
    }
  }

  async function uninstall(entry: SkillEntry) {
    if (targetId === null) return;
    const member = members.find((item) => item.id === targetId);
    setBusy("uninstall");
    try {
      await api.uninstallSkill(targetId, entry.skill.id);
      toast(`已从 ${member ? member.user_unique_id : "成员"} 卸载 ${entry.title}`);
      await loadAll();
      reloadDetailData();
    } catch (e) {
      toast((e as Error).message, true);
    } finally {
      setBusy(null);
    }
  }

  async function createSkill(payload: SkillInput) {
    const res = await api.createSkill(payload);
    setForm(null);
    await loadAll();
    onOpenDetail(`skill-${res.skill.id}`);
    toast(`已创建技能：${res.skill.title || res.skill.name}`);
  }

  async function importSkill(file: File) {
    const res = await api.importSkill(file);
    setForm(null);
    await loadAll();
    onOpenDetail(`skill-${res.skill.id}`);
    toast(`${res.action === "updated" ? "已更新技能" : "已导入技能"}：${res.skill.title || res.skill.name}`);
  }

  async function updateSkill(skill: SkillView, payload: SkillInput) {
    const res = await api.updateSkill(skill.id, payload);
    setForm(null);
    await loadAll();
    reloadDetailData();
    toast(`已更新技能：${res.skill.title || res.skill.name}`);
  }

  async function remove() {
    if (!confirm) return;
    try {
      await api.deleteSkill(confirm.id);
      toast(`已删除技能：${confirm.title || confirm.name}`);
      setConfirm(null);
      await loadAll();
      closeDetail();
    } catch (e) {
      toast((e as Error).message, true);
    }
  }

  function openCreate() {
    setForm({ mode: "create" });
  }

  function openImport() {
    setForm({ mode: "import" });
  }

  if (detailKey) {
    if (!detailEntry && loading) {
      return (
        <div className="market-page fade-in">
          <div className="detail-nav">
            <button className="btn ghost sm" onClick={closeDetail}><ArrowLeft size={15} aria-hidden="true" />返回 Skill 市场</button>
          </div>
          <div className="card"><div className="empty"><div className="glyph">◇</div>加载技能详情…</div></div>
        </div>
      );
    }
    if (!detailEntry) {
      return (
        <div className="market-page fade-in">
          <div className="detail-nav">
            <button className="btn ghost sm" onClick={closeDetail}><ArrowLeft size={15} aria-hidden="true" />返回 Skill 市场</button>
          </div>
          <div className="card">
            <div className="empty">
              <div className="glyph">◇</div>
              <div className="empty-title">未找到该技能</div>
              <div className="empty-sub">它可能已被删除，或链接已失效。</div>
              <button className="btn sm primary" onClick={closeDetail}>返回 Skill 市场</button>
            </div>
          </div>
        </div>
      );
    }
    const entry = detailEntry;
    const skill = entry.skill;
    const skillStat = skillStats[skill.name] ?? null;
    const editing = form?.mode === "edit" && form.skill.id === skill.id;
    const targetLabel = selectedMember ? `${selectedMember.real_name_masked || "成员"} · ${selectedMember.user_unique_id}` : "所选成员";
    const detailDataLoading = skillDataLoading || !activeSkillData;
    const frontmatter = skill.frontmatter ?? {};
    const requirements = skill.requirements ?? {};
    const versionedDeps = skill.cli_deps.filter((dep) => dep.version);
    const hasDeclarative = Boolean(
      frontmatter.whenToUse ||
      frontmatter["user-invocable"] !== undefined ||
      frontmatter["disable-model-invocation"] !== undefined ||
      frontmatter.metadata ||
      (requirements.runtime?.length ?? 0) > 0 ||
      (requirements.binaries?.length ?? 0) > 0 ||
      requirements.network !== undefined ||
      versionedDeps.length > 0,
    );
    const memberPinnedVersionId = selectedRolloutMember?.pinned_version_id ?? null;
    const memberEffectiveVersion = selectedRolloutMember?.effective_version ?? skill.current_version ?? null;
    return (
      <div className="market-page fade-in">
        <div className="detail-nav">
          <button className="btn ghost sm" onClick={closeDetail}><ArrowLeft size={15} aria-hidden="true" />返回 Skill 市场</button>
          <span className="hint">Skill 详情</span>
        </div>

        <section className="detail-hero">
          <MarketIcon icon={entry.icon} accent={entry.accent} size="lg" />
          <div className="detail-hero-main">
            <div className="detail-title-row">
              <h2>{entry.title}</h2>
              <span className="badge sent">当前 {versionLabel(skill.current_version)}</span>
              <span className="badge unbound">{skill.version_count} 个版本</span>
              <span className={`badge ${skill.source === "builtin" ? "type" : "sent"}`}>{skill.source === "builtin" ? "内置" : "自定义"}</span>
              {skill.default_installed && <span className="badge queued">默认安装</span>}
              <span className="badge unbound">{entry.category || "通用"}</span>
            </div>
            <div className="detail-sub">
              <span className="mono">{entry.name}</span>
              <span className="detail-dot" />
              <span>更新于 {formatDate(skill.updated_at)}</span>
            </div>
            <p className="detail-desc">{entry.description}</p>
            <div className="detail-meta">
              <span><Users size={14} aria-hidden="true" />{skill.installed_count} 人已安装</span>
              {skill.cli_deps.length > 0 && <span><Sparkles size={14} aria-hidden="true" />{skill.cli_deps.length} 项 CLI 依赖</span>}
              {(skill.files?.length ?? 0) > 0 && <span><Braces size={14} aria-hidden="true" />{skill.files?.length} 个随包文件</span>}
              <span><Clock size={14} aria-hidden="true" />来源：{skill.source === "builtin" ? "内置技能" : "自定义技能"}</span>
            </div>
          </div>
        </section>

        <div className="detail-layout">
          <div className="detail-main">
            <>
                <section className="card card-pad detail-doc">
                  <div className="card-title">技能说明</div>
                  <MarkdownDoc content={(skill.content || "").trim() || "（暂无说明）"} />
                </section>

                <SkillVersionPanel
                  skill={skill}
                  versions={activeVersions}
                  loading={detailDataLoading}
                  busy={busy}
                  onActivate={(version) => activateVersion(skill, version)}
                />

                <SkillRolloutPanel
                  skill={skill}
                  versions={activeVersions}
                  rollout={activeRollout}
                  members={activeRolloutMembers}
                  events={activeRolloutEvents}
                  loading={detailDataLoading}
                  busy={busy}
                  onSave={(input) => saveRollout(skill, input)}
                  onPromote={(candidateVersionId, reason) => promoteCandidate(skill, candidateVersionId, reason)}
                />

                <section className="card card-pad detail-doc ctx-skill-usage">
                    <div className="card-title">使用统计</div>
                    {skillStat ? (
                      <div className="ctx-skill-usage-grid">
                        <div className="ctx-usage-item">
                          <span className="ctx-usage-label">已安装 Agent</span>
                          <span className="ctx-usage-value">{formatCount(skillStat.installed_agents)}</span>
                        </div>
                        <div className="ctx-usage-item">
                          <span className="ctx-usage-label">已配置 Agent</span>
                          <span className="ctx-usage-value">{formatCount(skillStat.configured_agents)}</span>
                        </div>
                        <div className="ctx-usage-item">
                          <span className="ctx-usage-label">暴露 Agent</span>
                          <span className="ctx-usage-value">{formatCount(skillStat.exposed_agents)}</span>
                        </div>
                        <div className="ctx-usage-item">
                          <span className="ctx-usage-label">激活 Agent</span>
                          <span className="ctx-usage-value">{formatCount(skillStat.activated_agents)}</span>
                        </div>
                        <div className="ctx-usage-item">
                          <span className="ctx-usage-label">激活率</span>
                          <span className="ctx-usage-value">{formatPercent(skillStat.activation_rate)}</span>
                        </div>
                        <div className="ctx-usage-item">
                          <span className="ctx-usage-label">工具调用</span>
                          <span className="ctx-usage-value">{formatCount(skillStat.tool_calls)}</span>
                        </div>
                        <div className="ctx-usage-item">
                          <span className="ctx-usage-label">用户显式调用</span>
                          <span className="ctx-usage-value">{formatCount(skillStat.user_invocations)}</span>
                        </div>
                        <div className="ctx-usage-item">
                          <span className="ctx-usage-label">最近使用</span>
                          <span className="ctx-usage-value">{formatDateTime(skillStat.last_used_at)}</span>
                        </div>
                      </div>
                    ) : (
                      <div className="hint">尚无扫描数据覆盖该技能；在「上下文工程」页立即扫描后可查看各 Agent 的暴露与激活情况。</div>
                    )}
                    <div className="hint">统计数据来自成员 Agent 的上下文工程扫描，按技能名称聚合；未安装或未扫描的成员不计入。</div>
                  </section>

                {hasDeclarative && (
                  <section className="card card-pad detail-doc">
                    <div className="card-title">声明式配置</div>
                    <div className="skill-meta-grid">
                      {frontmatter.whenToUse && (
                        <div className="skill-meta-row">
                          <span className="skill-meta-key">whenToUse</span>
                          <span className="skill-meta-value">{frontmatter.whenToUse}</span>
                        </div>
                      )}
                      {frontmatter["user-invocable"] !== undefined && (
                        <div className="skill-meta-row">
                          <span className="skill-meta-key">user-invocable</span>
                          <span className="skill-meta-value">{frontmatter["user-invocable"] ? "是" : "否"}</span>
                        </div>
                      )}
                      {frontmatter["disable-model-invocation"] !== undefined && (
                        <div className="skill-meta-row">
                          <span className="skill-meta-key">disable-model-invocation</span>
                          <span className="skill-meta-value">{frontmatter["disable-model-invocation"] ? "是" : "否"}</span>
                        </div>
                      )}
                      {frontmatter.metadata && (
                        <div className="skill-meta-row">
                          <span className="skill-meta-key">metadata</span>
                          <pre className="skill-meta-json">{JSON.stringify(frontmatter.metadata, null, 2)}</pre>
                        </div>
                      )}
                      {(requirements.runtime?.length ?? 0) > 0 && (
                        <div className="skill-meta-row">
                          <span className="skill-meta-key">requirements.runtime</span>
                          <span className="skill-meta-value">{requirements.runtime?.join("、")}</span>
                        </div>
                      )}
                      {(requirements.binaries?.length ?? 0) > 0 && (
                        <div className="skill-meta-row">
                          <span className="skill-meta-key">requirements.binaries</span>
                          <span className="skill-meta-value">{requirements.binaries?.join("、")}</span>
                        </div>
                      )}
                      {requirements.network !== undefined && (
                        <div className="skill-meta-row">
                          <span className="skill-meta-key">requirements.network</span>
                          <span className="skill-meta-value">{requirements.network ? "需要联网" : "不需要联网"}</span>
                        </div>
                      )}
                      {versionedDeps.length > 0 && (
                        <div className="skill-meta-row">
                          <span className="skill-meta-key">CLI 依赖版本</span>
                          <span className="skill-meta-value">
                            {versionedDeps.map((dep) => `${dep.name} ${dep.version}`).join("、")}
                          </span>
                        </div>
                      )}
                    </div>
                  </section>
                )}

                {skill.cli_deps.length > 0 && (
                  <section className="card card-pad detail-doc">
                    <div className="card-title">CLI 依赖</div>
                    <div className="detail-deps">
                      {skill.cli_deps.map((dep) => (
                        <div className="detail-dep" key={dep.name}>
                          <div className="detail-dep-head">
                            <span className="detail-dep-name mono">{dep.name}</span>
                            {dep.version && <span className="badge type">版本 {dep.version}</span>}
                          </div>
                          <code className="detail-dep-install">{dep.install}</code>
                        </div>
                      ))}
                    </div>
                    <div className="hint">CLI 随技能安装在成员 Agent 内，卸载技能后不再启用对应命令。</div>
                  </section>
                )}

                {(skill.files?.length ?? 0) > 0 && (
                  <section className="card card-pad detail-doc">
                    <div className="card-title">随包文件</div>
                    <div className="detail-files">
                      {skill.files?.map((file) => (
                        <div className="detail-file" key={file.path}>
                          <span className="mono">{file.path}</span>
                          <span className="hint">{formatBytes(file.size)}</span>
                        </div>
                      ))}
                    </div>
                  </section>
                )}

                <div className="detail-admin">
                  <span className="hint">技能目录全局共享，安装按成员生效；编辑后已安装成员会同步更新。</span>
                  <span className="detail-admin-spacer" />
                  <button className="btn sm" onClick={() => setForm({ mode: "edit", skill })}>
                    <Pencil size={13} aria-hidden="true" />编辑技能
                  </button>
                  <button className="btn danger sm" onClick={() => setConfirm(skill)}>
                    <Trash2 size={13} aria-hidden="true" />删除技能
                  </button>
                </div>
              </>
          </div>

          <aside className="detail-side">
            <section className="card card-pad install-panel">
              <div className="install-head">
                <div>
                  <div className="card-title" style={{ marginBottom: 2 }}>安装到 Agent</div>
                  <div className="install-sub">按需安装到指定成员的 Agent</div>
                </div>
                <span className="badge type">按需安装</span>
              </div>
              <AgentPicker
                members={members}
                selectedId={targetId}
                installed={installedSet}
                onSelect={setTargetId}
              />
              {selectedMember && (
                <div className={`install-state${installedForSelected ? " ok" : ""}`}>
                  <span className={`install-dot${installedForSelected ? " on" : ""}`} />
                  {installedForSelected
                    ? `已在 ${targetLabel} 的 Agent 中启用`
                    : `尚未在 ${targetLabel} 的 Agent 中安装`}
                </div>
              )}
              {installedForSelected && (
                <div className="field skill-policy-field">
                  <label htmlFor={`skill-policy-${skill.id}`}>该成员的版本策略</label>
                  <select
                    id={`skill-policy-${skill.id}`}
                    className="input"
                    value={memberPinnedVersionId === null ? "" : String(memberPinnedVersionId)}
                    onChange={(event) => {
                      const value = event.target.value;
                      if (targetId === null) return;
                      void setMemberVersion(skill, targetId, value === "" ? null : Number(value));
                    }}
                    disabled={busy !== null || targetId === null || detailDataLoading}
                  >
                    <option value="">跟随灰度（当前生效 {versionLabel(memberEffectiveVersion)}）</option>
                    {activeVersions.map((version) => (
                      <option key={version.id} value={String(version.id)}>
                        固定 {versionLabel(version.version)}
                        {version.is_current ? "（当前）" : ""}
                        {version.is_candidate ? "（候选）" : ""}
                      </option>
                    ))}
                  </select>
                  <span className="hint">
                    {selectedRolloutMember?.pinned_version_id
                      ? `已固定到 ${versionLabel(selectedRolloutMember.pinned_version)}，实际生效 ${versionLabel(selectedRolloutMember.effective_version)}。`
                      : `当前生效 ${versionLabel(memberEffectiveVersion)}；跟随灰度时由当前版本与灰度成员配置决定。`}
                  </span>
                </div>
              )}
              {installedForSelected ? (
                <button className="btn install-btn" onClick={() => { void uninstall(entry); }} disabled={busy !== null || targetId === null}>
                  <Trash2 size={15} aria-hidden="true" />{busy === "uninstall" ? "卸载中…" : "从当前 Agent 卸载"}
                </button>
              ) : (
                <button className="btn primary install-btn" onClick={() => { void install(entry); }} disabled={busy !== null || targetId === null}>
                  <Download size={15} aria-hidden="true" />{busy === "install" ? "安装中…" : "安装到所选 Agent"}
                </button>
              )}
              <div className="hint">
                安装或卸载后 Hub 会重写成员规格并在同步后重建 Agent 容器；微信登录态与 Agent 会话保持不变。
              </div>
            </section>
          </aside>
        </div>

        {confirm && (
          <ConfirmDialog
            title="删除技能"
            message={`确认删除技能「${confirm.title || confirm.name}」？已安装成员的记录与对应 CLI 依赖会一并移除；${confirm.source === "builtin" ? "内置技能删除后不会重新生成，" : ""}此操作不可恢复。`}
            onConfirm={remove}
            onCancel={() => setConfirm(null)}
          />
        )}

        {editing && (
          <SkillForm
            key={`edit-${skill.id}`}
            heading={`编辑技能：${skill.title || skill.name}`}
            submitLabel="保存"
            initial={skill}
            onSubmit={(payload) => updateSkill(skill, payload)}
            onCancel={() => setForm(null)}
          />
        )}
      </div>
    );
  }

  return (
    <div className="market-page fade-in">
      <MarketHero
        eyebrow="MARKETPLACE · SKILLS"
        title="Skill 市场"
        subtitle="挑选技能，进入卡片详情页选择成员 Agent 按需安装；卸载后随技能下发的 CLI 依赖一并清理。"
        stats={[
          { value: entries.length, label: "个技能" },
          { value: members.length, label: "个成员 Agent" },
        ]}
        actions={(
          <>
            <button className="btn sm hero-refresh" onClick={openImport}>
              <Upload size={14} aria-hidden="true" />导入压缩包
            </button>
            <button className="btn sm accent" onClick={openCreate}>
              <Plus size={14} aria-hidden="true" />新建自定义技能
            </button>
          </>
        )}
      />

      {form?.mode === "import" && (
        <SkillImportForm
          key="import-skill"
          heading="导入压缩包"
          submitLabel="导入技能"
          onImport={importSkill}
          onCancel={() => setForm(null)}
        />
      )}

      {form?.mode === "create" && (
        <SkillForm
          key="create-skill"
          heading="新建自定义技能"
          submitLabel="保存"
          onSubmit={createSkill}
          onCancel={() => setForm(null)}
        />
      )}

      <div className="market-toolbar">
        <div className="market-search">
          <Search size={15} aria-hidden="true" />
          <input
            className="input"
            type="search"
            placeholder="搜索技能名称、描述或分类"
            aria-label="搜索技能"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
        </div>
        <div className="chips" role="group" aria-label="技能分类">
          {categories.map((item) => (
            <button
              type="button"
              key={item}
              className={`chip${category === item ? " active" : ""}`}
              onClick={() => setCategory(item)}
            >
              {item}
            </button>
          ))}
        </div>
        <span className="hint market-count">{loading ? "加载中…" : `${filtered.length} / ${entries.length}`}</span>
        <button className="btn sm" onClick={() => { void loadAll(); }} disabled={loading}>
          <RefreshCw size={14} aria-hidden="true" />刷新
        </button>
      </div>

      {filtered.length === 0 && !loading ? (
        <div className="card">
          <div className="empty">
            <div className="glyph">◇</div>
            <div className="empty-title">没有匹配的技能</div>
            <div className="empty-sub">试试更换关键词或分类，也可以导入压缩包或新建自定义技能。</div>
          </div>
        </div>
      ) : (
        <div className="market-cards">
          {filtered.map((entry) => {
            const skill = entry.skill;
            const stat = skillStats[skill.name] ?? null;
            const hasScanData = stat !== null && (stat.exposed_agents > 0 || stat.calls > 0);
            return (
              <MarketCard
                key={entry.key}
                href={`#/market/skills/${encodeURIComponent(entry.key)}`}
                title={entry.title}
                subtitle={entry.name}
                description={entry.description}
                icon={entry.icon}
                accent={entry.accent}
                badges={(
                  <>
                    <span className={`badge ${skill.source === "builtin" ? "type" : "sent"}`}>
                      {skill.source === "builtin" ? "内置" : "自定义"}
                    </span>
                    {skill.default_installed && <span className="badge queued">默认安装</span>}
                  </>
                )}
                tags={[
                  entry.category || "通用",
                  `版本 · ${versionLabel(skill.current_version)}`,
                  ...(skill.cli_deps.length ? [`CLI · ${skill.cli_deps.length}`] : []),
                  ...((skill.files?.length ?? 0) > 0 ? [`文件 · ${skill.files?.length}`] : []),
                  ...(hasScanData && stat
                    ? [`激活率 ${formatPercent(stat.activation_rate)} · 调用 ${formatCount(stat.calls)}`]
                    : []),
                ]}
                footerMeta={`${entry.installedCount} 人已安装`}
                onOpen={() => onOpenDetail(entry.key)}
              />
            );
          })}
        </div>
      )}
    </div>
  );
}
