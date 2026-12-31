import { useCallback, useEffect, useRef, useState } from "react";
import { ExternalLink, Plus, RefreshCw, ShieldCheck, Upload } from "lucide-react";
import {
  api,
  type VersionInfoOverview,
  type VersionInfoRelease,
  type VersionInfoRepo,
  type VersionInfoSnapshot,
} from "../api";
import RepoFlow from "./version/RepoFlow";
import SnapshotSyncFlow from "./version/SnapshotSyncFlow";
import SnapshotImportFlow from "./version/SnapshotImportFlow";
import ReleaseFlow from "./version/ReleaseFlow";
import ReleaseApplyFlow from "./version/ReleaseApplyFlow";
import { releaseImageText, repoNameById, skillGitVersions, versionStatus, versionSummary } from "./version/model";
import {
  RUN_BADGES,
  RUN_LABELS,
  VERDICT_BADGES,
  VERDICT_LABELS,
  errorMessage,
  formatStamp,
  isHttpUrl,
  kindLabel,
  shortSha,
  verdictOf,
} from "./version/shared";

type VersionInfoModal =
  | { kind: "repo" }
  | { kind: "sync"; repoId: string | number | null }
  | { kind: "import"; snapshot: VersionInfoSnapshot }
  | { kind: "release" }
  | { kind: "apply"; release: VersionInfoRelease; target: "candidate" | "stable" }
  | null;

export default function VersionInfoView({ toast }: { toast: (msg: string, err?: boolean) => void }) {
  const [overview, setOverview] = useState<VersionInfoOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [modal, setModal] = useState<VersionInfoModal>(null);
  const requestRef = useRef(0);

  const load = useCallback(async (showSpinner = true): Promise<void> => {
    const seq = ++requestRef.current;
    if (showSpinner) setLoading(true);
    try {
      const res = await api.versionInfo();
      if (requestRef.current !== seq) return;
      setOverview(res);
      setLoadError(null);
    } catch (e) {
      if (requestRef.current !== seq) return;
      setLoadError(errorMessage(e));
    } finally {
      if (requestRef.current === seq) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
    return () => {
      requestRef.current += 1;
    };
  }, [load]);

  const { configured, healthy, canSync, statusLabel, statusTone } = versionStatus(overview);
  const service = overview?.service ?? null;
  const {
    repos,
    snapshots,
    releases,
    gitSkills,
    rollout,
    repoTotal,
    enabledRepos,
    snapshotTotal,
    releaseTotal,
    passedReleases,
    latestSyncAt,
  } = versionSummary(overview);
  const modalBusy = busy !== null;

  async function toggleRepo(repo: VersionInfoRepo): Promise<void> {
    if (busy !== null) return;
    const nextEnabled = !repo.enabled;
    setBusy(`repo:toggle:${repo.id}`);
    try {
      await api.updateGitRepo(repo.id, { enabled: nextEnabled });
      toast(nextEnabled ? `已启用 Git 仓库 ${repo.name}` : `已停用 Git 仓库 ${repo.name}`);
      await load(false);
    } catch (e) {
      toast(`${nextEnabled ? "启用" : "停用"} Git 仓库失败：${errorMessage(e)}`, true);
    } finally {
      setBusy(null);
    }
  }

  async function removeRepo(repo: VersionInfoRepo): Promise<void> {
    if (busy !== null) return;
    if (!window.confirm(`确认删除 Git 仓库「${repo.name}」？已有快照的仓库无法删除，请先停用。`)) return;
    setBusy(`repo:delete:${repo.id}`);
    try {
      await api.deleteGitRepo(repo.id);
      toast(`已删除 Git 仓库 ${repo.name}`);
      await load(false);
    } catch (e) {
      toast(`删除 Git 仓库失败：${errorMessage(e)}`, true);
    } finally {
      setBusy(null);
    }
  }

  async function reloadOverview(): Promise<void> {
    await load(false);
  }

  if (loading && !overview) {
    return (
      <div className="version-page">
        <section className="card">
          <div className="empty">
            <div className="glyph">◇</div>
            <div className="empty-title">正在读取版本信息</div>
            <div className="empty-sub">正在查询 Git 同步服务状态与 Hub 版本记录…</div>
          </div>
        </section>
      </div>
    );
  }

  if (!overview) {
    return (
      <div className="version-page">
        <section className="card">
          <div className="empty">
            <div className="glyph">◇</div>
            <div className="empty-title">读取版本信息失败</div>
            <div className="empty-sub">{loadError ?? "无法连接 Hub，请稍后重试。"}</div>
            <button className="btn sm primary" onClick={() => { void load(); }} disabled={loading}>
              <RefreshCw size={14} aria-hidden="true" />重试
            </button>
          </div>
        </section>
      </div>
    );
  }

  return (
    <div className="version-page">
      <section className="card card-pad version-summary">
        <div className="row version-summary-head">
          <div>
            <div className="card-title" style={{ marginBottom: 4 }}>Git 同步服务</div>
            <p className="hint" style={{ margin: 0 }}>
              仓库内容固定到 commit 快照，镜像发布固定到 image digest；Hub 只读取同步结果，不保存仓库凭证。
            </p>
          </div>
          <div className="version-summary-actions">
            {loading && <span className="hint">加载中…</span>}
            <button
              type="button"
              className="btn sm"
              onClick={() => { void load(); }}
              disabled={loading || modalBusy}
            >
              <RefreshCw size={14} aria-hidden="true" />刷新
            </button>
          </div>
        </div>
        <div className="version-status-row">
          <span className={`badge ${statusTone}`}>{statusLabel}</span>
          {configured && service && (
            <span className="hint">
              {service.service} {service.version} · 最近同步 {formatStamp(latestSyncAt)}
            </span>
          )}
          {!configured && <span className="hint">未配置 Git 同步服务，仅展示 Hub 本地的 Skill 与镜像发布状态。</span>}
        </div>
        {overview.error && (
          <div className="form-error version-error" role="alert">Git 同步服务不可达：{overview.error}</div>
        )}
        {loadError && (
          <div className="form-error version-error" role="alert">刷新版本信息失败：{loadError}</div>
        )}
        <div className="version-metrics">
          <div className="version-metric version-metric-repo">
            <span className="version-metric-label">REPOS · 仓库</span>
            <strong className="version-metric-value">{repoTotal}</strong>
            <span className="hint">启用 {enabledRepos} 个</span>
          </div>
          <div className="version-metric version-metric-snapshot">
            <span className="version-metric-label">SNAPSHOTS · 快照</span>
            <strong className="version-metric-value">{snapshotTotal}</strong>
            <span className="hint">当前展示最近 {snapshots.length} 条</span>
          </div>
          <div className="version-metric version-metric-release">
            <span className="version-metric-label">RELEASES · 发布记录</span>
            <strong className="version-metric-value">{releaseTotal}</strong>
            <span className="hint">已通过 {passedReleases} 条</span>
          </div>
          <div className="version-metric version-metric-skill">
            <span className="version-metric-label">GIT SKILLS · 来源 Skill</span>
            <strong className="version-metric-value">{gitSkills.length}</strong>
            <span className="hint">含 Git 来源版本</span>
          </div>
        </div>
        <div className="version-images">
          <div className="rollout-image-line">
            <span className="rollout-image-label">稳定</span>
            <code>{rollout?.stable_image || "未设置"}</code>
          </div>
          <div className="rollout-image-line">
            <span className="rollout-image-label">候选</span>
            <code>
              {rollout?.candidate_image || "未设置"}
              {rollout && rollout.candidate_image && rollout.candidate_weight > 0 ? ` · 灰度 ${rollout.candidate_weight}%` : ""}
            </code>
          </div>
        </div>
      </section>

      {!configured && (
        <section className="card card-pad version-notice">
          <div className="version-notice-head">
            <ShieldCheck size={16} aria-hidden="true" />
            <strong>Git 同步服务尚未配置</strong>
          </div>
          <p className="hint" style={{ margin: 0 }}>
            在 Hub 环境变量中配置 GIT_SYNC_URL 与 GIT_SYNC_TOKEN（未设置 GIT_SYNC_TOKEN 时回退到 HUB_INTERNAL_TOKEN），并启动 git-sync 服务后，即可在此注册仓库、查看版本快照与登记镜像发布记录。下方仍会展示 Hub 本地的 Git 来源 Skill 版本。
          </p>
        </section>
      )}

      {configured && !healthy && (
        <section className="card card-pad version-notice">
          <div className="version-notice-head">
            <ShieldCheck size={16} aria-hidden="true" />
            <strong>Git 同步服务暂不可达</strong>
          </div>
          <p className="hint" style={{ margin: 0 }}>
            Hub 已配置 GIT_SYNC_URL，但当前无法连接 git-sync{overview.error ? `：${overview.error}` : ""}。仓库、快照与发布记录暂不可用；Hub 本地的 Skill 版本与镜像发布状态仍可查看。
          </p>
        </section>
      )}

      {canSync && (
        <>
          <section className="version-section">
            <div className="version-section-head">
              <div>
                <h2 className="version-section-title">Git 仓库</h2>
                <p className="hint" style={{ margin: 0 }}>
                  注册仓库后由 git-sync 负责拉取；ref 只用于解析，快照内容固定到 commit SHA。
                </p>
              </div>
              <div className="version-section-actions">
                <span className="version-count">{repos.length} 个仓库</span>
                <button
                  type="button"
                  className="btn sm primary"
                  disabled={modalBusy || loading}
                  onClick={() => setModal({ kind: "repo" })}
                >
                  <Plus size={14} aria-hidden="true" />注册 Git 仓库
                </button>
              </div>
            </div>
            {repos.length === 0 ? (
              <div className="card">
                <div className="empty">
                  <div className="glyph">◇</div>
                  <div className="empty-title">还没有 Git 仓库</div>
                  <div className="empty-sub">点击右上角「注册 Git 仓库」打开注册流程，注册后可同步生成第一个版本快照。</div>
                </div>
              </div>
            ) : (
              <div className="version-list">
                {repos.map((repo) => {
                  const run = repo.latest_run;
                  const toggling = busy === `repo:toggle:${repo.id}`;
                  const deleting = busy === `repo:delete:${repo.id}`;
                  return (
                    <article className={`card version-item${repo.enabled ? "" : " off"}`} key={String(repo.id)}>
                      <div className="version-item-head">
                        <span className="badge type">{kindLabel(repo.kind)}</span>
                        <strong className="version-item-name">{repo.name}</strong>
                        <span className={`badge ${repo.enabled ? "sent" : "unbound"}`}>{repo.enabled ? "已启用" : "已停用"}</span>
                        {run && (
                          <span className={`badge ${RUN_BADGES[run.status] ?? "unbound"}`}>
                            最近同步 {RUN_LABELS[run.status] ?? run.status}
                          </span>
                        )}
                        <span className="version-item-id">#{repo.id}</span>
                      </div>
                      <div className="version-url">{repo.url}</div>
                      <div className="version-meta">
                        <span>ref <code>{repo.ref}</code></span>
                        {repo.subpath && <span>子路径 <code>{repo.subpath}</code></span>}
                        {repo.poll_interval_seconds !== null && <span>轮询 {repo.poll_interval_seconds} 秒</span>}
                        <span>快照 {repo.snapshot_count}</span>
                        {repo.last_commit_sha && <span>最近提交 <code>{shortSha(repo.last_commit_sha)}</code></span>}
                        <span>最近同步 {formatStamp(repo.last_synced_at)}</span>
                      </div>
                      {run && (
                        <div className="version-meta">
                          <span>
                            最近运行 {RUN_LABELS[run.status] ?? run.status} · {run.trigger === "manual" ? "手动" : "轮询"} · {formatStamp(run.started_at)}
                          </span>
                        </div>
                      )}
                      {run?.error_message && (
                        <div className="form-error version-inline-error" role="alert">
                          {run.error_code ? `${run.error_code}：` : ""}{run.error_message}
                        </div>
                      )}
                      <div className="version-actions">
                        <button
                          type="button"
                          className="btn sm"
                          disabled={modalBusy}
                          onClick={() => setModal({ kind: "sync", repoId: repo.id })}
                        >
                          <RefreshCw size={14} aria-hidden="true" />立即同步
                        </button>
                        <button
                          type="button"
                          className="btn sm"
                          disabled={modalBusy}
                          onClick={() => { void toggleRepo(repo); }}
                        >
                          {toggling ? "处理中…" : repo.enabled ? "停用" : "启用"}
                        </button>
                        <button
                          type="button"
                          className="btn sm danger"
                          disabled={modalBusy}
                          onClick={() => { void removeRepo(repo); }}
                        >
                          {deleting ? "删除中…" : "删除"}
                        </button>
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </section>

          <section className="version-section">
            <div className="version-section-head">
              <div>
                <h2 className="version-section-title">版本快照</h2>
                <p className="hint" style={{ margin: 0 }}>
                  快照按 commit 固定；同一仓库、commit、子路径与解析版本只生成一次。展示最近 {snapshots.length} 条。
                </p>
              </div>
              <div className="version-section-actions">
                <span className="version-count">{snapshotTotal} 个快照</span>
                <button
                  type="button"
                  className="btn sm primary"
                  disabled={modalBusy || repos.length === 0}
                  onClick={() => setModal({ kind: "sync", repoId: null })}
                >
                  <RefreshCw size={14} aria-hidden="true" />同步生成快照
                </button>
              </div>
            </div>
            {snapshots.length === 0 ? (
              <div className="card">
                <div className="empty">
                  <div className="glyph">◇</div>
                  <div className="empty-title">还没有版本快照</div>
                  <div className="empty-sub">点击右上角「同步生成快照」选择仓库并同步，成功后这里会出现最新快照。</div>
                </div>
              </div>
            ) : (
              <div className="version-list">
                {snapshots.map((snapshot) => {
                  const parsed = snapshot.parse_result?.skill;
                  const imported = snapshot.skill_import ?? null;
                  return (
                    <article className="card version-item" key={String(snapshot.id)}>
                      <div className="version-item-head">
                        <span className="badge type">{kindLabel(snapshot.kind)}</span>
                        <strong className="version-item-name">{snapshot.repo_name}</strong>
                        <span className="skill-version-sha" title={snapshot.commit_sha}>{shortSha(snapshot.commit_sha)}</span>
                        <span className="badge unbound">ref {snapshot.ref}</span>
                        <span className="version-item-id">快照 #{snapshot.id}</span>
                      </div>
                      {snapshot.commit_subject && <div className="version-message">{snapshot.commit_subject}</div>}
                      <div className="version-meta">
                        {snapshot.subpath && <span>子路径 <code>{snapshot.subpath}</code></span>}
                        <span>tree <code>{shortSha(snapshot.tree_digest)}</code></span>
                        <span>文件 {snapshot.file_count}</span>
                        <span>提交于 {formatStamp(snapshot.committed_at)}</span>
                        <span>创建于 {formatStamp(snapshot.created_at)}</span>
                        {snapshot.commit_author && <span>作者 {snapshot.commit_author}</span>}
                      </div>
                      {parsed && (
                        <div className="version-parse">
                          <span className="version-parse-label">SKILL.md</span>
                          <span>{parsed.name || parsed.title || "未命名 Skill"}</span>
                          {parsed.version && <span className="badge type">v{parsed.version}</span>}
                        </div>
                      )}
                      {imported && (
                        <div className="version-parse">
                          <span className="version-parse-label">已关联 Skill 版本</span>
                          <span className={`badge ${imported.is_current ? "sent" : "unbound"}`}>
                            {imported.skill_name} · v{imported.version} · {imported.is_current ? "当前" : "历史"}
                          </span>
                        </div>
                      )}
                      {snapshot.kind === "skill" && (
                        <div className="version-actions">
                          <button
                            type="button"
                            className="btn sm primary"
                            disabled={modalBusy}
                            onClick={() => setModal({ kind: "import", snapshot })}
                          >
                            <Upload size={14} aria-hidden="true" />导入为 Skill 版本
                          </button>
                          {imported && <span className="hint">再次导入会更新该 Skill 的 Git 来源版本</span>}
                          {!parsed && <span className="hint">快照根目录未解析到 SKILL.md，导入时由 Hub 做完整校验</span>}
                        </div>
                      )}
                    </article>
                  );
                })}
              </div>
            )}
          </section>

          <section className="version-section">
            <div className="version-section-head">
              <div>
                <h2 className="version-section-title">镜像发布记录</h2>
                <p className="hint" style={{ margin: 0 }}>
                  登记 commit、镜像名与 digest 的对应关系；只有验收结论为「通过」的记录才能设为候选或稳定镜像。
                </p>
              </div>
              <div className="version-section-actions">
                <span className="version-count">{releaseTotal} 条记录</span>
                <button
                  type="button"
                  className="btn sm primary"
                  disabled={modalBusy || loading}
                  onClick={() => setModal({ kind: "release" })}
                >
                  <Plus size={14} aria-hidden="true" />登记发布记录
                </button>
              </div>
            </div>
            {releases.length === 0 ? (
              <div className="card">
                <div className="empty">
                  <div className="glyph">◇</div>
                  <div className="empty-title">还没有镜像发布记录</div>
                  <div className="empty-sub">点击右上角「登记发布记录」，通过流程填写 commit、镜像名与 digest 后，验收通过的记录可以设为候选或稳定镜像。</div>
                </div>
              </div>
            ) : (
              <div className="version-list">
                {releases.map((release) => {
                  const verdict = verdictOf(release);
                  const match = release.rollout_match ?? null;
                  const image = releaseImageText(release);
                  const ciUrl = isHttpUrl(release.ci_run_url) ? release.ci_run_url.trim() : null;
                  return (
                    <article className="card version-item" key={String(release.id)}>
                      <div className="version-item-head">
                        <span className={`badge ${VERDICT_BADGES[verdict]}`}>验收 {VERDICT_LABELS[verdict]}</span>
                        {match === "stable" && <span className="badge sent">当前稳定镜像</span>}
                        {match === "candidate" && <span className="badge peak">当前候选镜像</span>}
                        {release.repo_id !== null && release.repo_id !== undefined && (
                          <span className="version-item-name">{repoNameById(repos, release.repo_id)}</span>
                        )}
                        <span className="version-item-id">{formatStamp(release.created_at)}</span>
                      </div>
                      <div className="version-pinned">
                        <span className="version-parse-label">固定镜像</span>
                        <code>{image}</code>
                      </div>
                      <div className="version-meta">
                        <span>提交 <code>{shortSha(release.commit_sha)}</code></span>
                        {release.agent_version && <span>Agent 版本 {release.agent_version}</span>}
                        {release.contract_suite_version && <span>契约套件 {release.contract_suite_version}</span>}
                        {release.verification_manifest_path && <span>验收清单 <code>{release.verification_manifest_path}</code></span>}
                      </div>
                      {release.notes && <div className="version-note">{release.notes}</div>}
                      {ciUrl && (
                        <div className="version-links">
                          <a className="version-link" href={ciUrl} target="_blank" rel="noreferrer">
                            <ExternalLink size={13} aria-hidden="true" />查看 CI 运行记录
                          </a>
                        </div>
                      )}
                      <div className="version-actions">
                        <button
                          type="button"
                          className="btn sm"
                          disabled={verdict !== "pass" || modalBusy}
                          onClick={() => setModal({ kind: "apply", release, target: "candidate" })}
                        >
                          <ShieldCheck size={14} aria-hidden="true" />设为候选镜像
                        </button>
                        <button
                          type="button"
                          className="btn sm primary"
                          disabled={verdict !== "pass" || modalBusy}
                          onClick={() => setModal({ kind: "apply", release, target: "stable" })}
                        >
                          <ShieldCheck size={14} aria-hidden="true" />设为稳定镜像
                        </button>
                        {verdict !== "pass" && <span className="hint">仅验收结论为「通过」的发布记录可以设为镜像</span>}
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </section>
        </>
      )}

      <section className="version-section">
        <div className="version-section-head">
          <div>
            <h2 className="version-section-title">Git 来源的 Skill 版本</h2>
            <p className="hint" style={{ margin: 0 }}>
              通过快照导入的 Skill 版本会记录仓库、commit 与快照，Skill 详情的版本树中也会展示这些来源信息。
            </p>
          </div>
          <span className="version-count">{gitSkills.length} 个 Skill</span>
        </div>
        {gitSkills.length === 0 ? (
          <div className="card">
            <div className="empty">
              <div className="glyph">◇</div>
              <div className="empty-title">还没有 Git 来源的 Skill 版本</div>
              <div className="empty-sub">对 Skill 类型的快照点击「导入为 Skill 版本」后，导入结果会出现在这里。</div>
            </div>
          </div>
        ) : (
          <div className="version-list">
            {gitSkills.map((skill) => {
              const gitVersions = skillGitVersions(skill);
              return (
                <article className="card version-item" key={skill.id}>
                  <div className="version-item-head">
                    <strong className="version-item-name">{skill.title || skill.name}</strong>
                    <span className="version-item-id">{skill.name}</span>
                    <span className="badge type">当前 v{skill.current_version}</span>
                    <span className="version-item-id">{gitVersions.length} 个 Git 版本</span>
                  </div>
                  {gitVersions.length === 0 ? (
                    <div className="hint">该 Skill 的版本尚未关联 Git 快照。</div>
                  ) : (
                    <div className="version-git-list">
                      {gitVersions.map((version) => {
                        const source = version.git_source;
                        if (!source) return null;
                        const current = version.id === skill.current_version_id;
                        return (
                          <div className="version-git-item" key={version.id}>
                            <span className={`badge ${current ? "sent" : "unbound"}`}>
                              v{version.version}{current ? " · 当前" : " · 历史"}
                            </span>
                            <span className="version-git-repo">{source.repo_name}</span>
                            <span className="version-git-meta">commit <code>{shortSha(source.commit_sha)}</code></span>
                            <span className="version-git-meta">ref <code>{source.ref}</code></span>
                            <span className="version-git-meta">快照 #{source.snapshot_id}</span>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </article>
              );
            })}
          </div>
        )}
      </section>

      {modal?.kind === "repo" && (
        <RepoFlow
          toast={toast}
          onSaved={reloadOverview}
          onClose={() => setModal(null)}
        />
      )}
      {modal?.kind === "sync" && (
        <SnapshotSyncFlow
          repos={repos}
          initialRepoId={modal.repoId}
          toast={toast}
          onSynced={reloadOverview}
          onClose={() => setModal(null)}
        />
      )}
      {modal?.kind === "import" && (
        <SnapshotImportFlow
          snapshot={modal.snapshot}
          toast={toast}
          onImported={reloadOverview}
          onClose={() => setModal(null)}
        />
      )}
      {modal?.kind === "release" && (
        <ReleaseFlow
          repos={repos}
          snapshots={snapshots}
          releases={releases}
          rollout={rollout}
          toast={toast}
          onCreated={reloadOverview}
          onClose={() => setModal(null)}
        />
      )}
      {modal?.kind === "apply" && (
        <ReleaseApplyFlow
          release={modal.release}
          initialTarget={modal.target}
          rollout={rollout}
          toast={toast}
          onApplied={reloadOverview}
          onClose={() => setModal(null)}
        />
      )}
    </div>
  );
}
