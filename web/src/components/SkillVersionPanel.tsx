import { useEffect, useRef, useState } from "react";
import { ArrowRight } from "lucide-react";
import { api, type SkillDiff, type SkillVersionView, type SkillView } from "../api";
import { formatDateTime } from "../context-stats";
import {
  diffFieldLabel,
  diffLineClass,
  gitSourceSummary,
  parentVersionOf,
  versionCommitMessage,
  versionLabel,
  versionNodeTone,
  versionSha,
} from "../skill-versions";

interface Props {
  skill: SkillView;
  versions: SkillVersionView[];
  loading: boolean;
  busy: string | null;
  onActivate: (version: SkillVersionView) => Promise<void>;
}

interface ComparePair {
  fromId: number;
  toId: number;
}

export default function SkillVersionPanel({ skill, versions, loading, busy, onActivate }: Props) {
  const [compare, setCompare] = useState<ComparePair | null>(null);
  const [diff, setDiff] = useState<SkillDiff | null>(null);
  const [diffLoading, setDiffLoading] = useState(false);
  const [diffError, setDiffError] = useState<string | null>(null);
  const diffRequest = useRef(0);

  useEffect(() => {
    diffRequest.current += 1;
    setCompare(null);
    setDiff(null);
    setDiffLoading(false);
    setDiffError(null);
  }, [skill.id, skill.current_version_id]);

  const currentVersion = versions.find((version) => version.id === skill.current_version_id) ?? null;
  const candidateVersion = versions.find((version) => version.id === skill.rollout.candidate_version_id) ?? null;
  const canaryCount = skill.rollout.canary_member_ids.length;
  const latestVersion = versions[0] ?? null;

  function closeDiff() {
    diffRequest.current += 1;
    setCompare(null);
    setDiff(null);
    setDiffLoading(false);
    setDiffError(null);
  }

  async function loadDiff(pair: ComparePair) {
    const requestId = diffRequest.current + 1;
    diffRequest.current = requestId;
    setCompare(pair);
    setDiffError(null);
    if (pair.fromId === pair.toId) {
      setDiff(null);
      setDiffLoading(false);
      return;
    }
    setDiff(null);
    setDiffLoading(true);
    try {
      const result = await api.skillDiff(skill.id, pair.fromId, pair.toId);
      if (diffRequest.current !== requestId) return;
      setDiff(result.diff);
    } catch (e) {
      if (diffRequest.current === requestId) setDiffError((e as Error).message);
    } finally {
      if (diffRequest.current === requestId) setDiffLoading(false);
    }
  }

  function compareWith(version: SkillVersionView, targetId: number) {
    if (version.id === targetId) return;
    if (compare?.fromId === version.id && compare.toId === targetId && diff) {
      closeDiff();
      return;
    }
    void loadDiff({ fromId: version.id, toId: targetId });
  }

  return (
    <section className="card card-pad detail-doc skill-versions">
      <div className="skill-section-head">
        <div>
          <div className="card-title">版本树</div>
          <div className="hint">每次新建、编辑或导入生成一个不可变版本；版本号递增，短 SHA 与父子关系类似 git 提交。</div>
        </div>
        <span className="rollout-version-count">共 {skill.version_count} 个版本</span>
      </div>
      <div className="skill-version-overview">
        <div className="skill-version-metric stable">
          <span className="skill-version-metric-label">STABLE · 当前版本</span>
          <strong>{versionLabel(skill.current_version)}</strong>
          <code>{versionSha(currentVersion?.content_hash)}</code>
        </div>
        <div className={`skill-version-metric ${candidateVersion ? "candidate" : ""}`}>
          <span className="skill-version-metric-label">CANDIDATE · 候选版本</span>
          <strong>{candidateVersion ? versionLabel(candidateVersion.version) : "未设置"}</strong>
          <span className="hint">
            {candidateVersion ? `灰度 ${canaryCount} 名成员` : "暂无进行中的灰度"}
          </span>
        </div>
        <div className="skill-version-metric count">
          <span className="skill-version-metric-label">VERSIONS · 版本</span>
          <strong>{skill.version_count}</strong>
          <span className="hint">最新提交 {versionSha(latestVersion?.content_hash)}</span>
        </div>
      </div>
      {loading && versions.length > 0 && <div className="hint">正在刷新版本树…</div>}
      {loading && versions.length === 0 ? (
        <div className="hint">加载版本树…</div>
      ) : versions.length === 0 ? (
        <div className="hint skill-version-empty">暂无版本记录</div>
      ) : (
        <ol className="skill-version-tree">
          {versions.map((version, index) => {
            const parent = parentVersionOf(versions, version.id);
            const tone = versionNodeTone(version);
            const activating = busy === `activate-${version.id}`;
            const isCurrent = version.is_current;
            const isCandidate = version.is_candidate;
            const selected = compare?.fromId === version.id;
            const comparing = compare?.fromId === version.id && compare.toId === skill.current_version_id;
            return (
              <li
                className={`skill-version-row${isCurrent ? " current" : ""}${selected ? " selected" : ""}`}
                key={version.id}
              >
                <div className="skill-version-rail" aria-hidden="true">
                  <span className={`skill-version-node node-${tone}`} />
                  {index < versions.length - 1 && <span className="skill-version-rail-line" />}
                </div>
                <div className="skill-version-card">
                  <div className="skill-version-top">
                    <span
                      className="skill-version-sha"
                      title={`内容 SHA-256：${version.content_hash || "未知"}`}
                    >
                      {versionSha(version.content_hash)}
                    </span>
                    <span className="skill-version-label">{versionLabel(version.version)}</span>
                    {isCurrent && <span className="badge sent">当前</span>}
                    {isCandidate && (
                      <span className="badge peak">
                        候选{canaryCount > 0 ? ` · 灰度 ${canaryCount} 人` : ""}
                      </span>
                    )}
                    <time className="skill-version-time">{formatDateTime(version.created_at)}</time>
                  </div>
                  <div className="skill-version-message">{versionCommitMessage(version, parent !== null)}</div>
                  <div className="skill-version-meta">
                    <span>{parent ? `父版本 ${versionLabel(parent.version)}` : "初始版本 · 无父版本"}</span>
                    <span>提交 {versionSha(version.content_hash)}</span>
                    <span>来源 {version.source === "builtin" ? "内置" : "自定义"}</span>
                    {version.created_by && <span>写入 {version.created_by}</span>}
                    {version.git_source && (
                      <span className="skill-version-git">Git 来源 {gitSourceSummary(version.git_source)}</span>
                    )}
                  </div>
                  <div className="skill-version-actions">
                    {!isCurrent && (
                      <>
                        <button
                          type="button"
                          className="btn sm primary"
                          onClick={() => { void onActivate(version); }}
                          disabled={busy !== null || loading}
                        >
                          {activating ? "切换中…" : "设为当前版本"}
                        </button>
                        <button
                          type="button"
                          className="btn sm"
                          onClick={() => compareWith(version, skill.current_version_id)}
                          disabled={compare?.fromId === version.id && compare.toId === skill.current_version_id && diffLoading}
                        >
                          {comparing && diff ? "收起对比" : "对比当前"}
                        </button>
                      </>
                    )}
                    {isCurrent && (
                      <>
                        <span className="hint">当前生效版本</span>
                        {latestVersion && latestVersion.id !== version.id && (
                          <button
                            type="button"
                            className="btn sm"
                            onClick={() => compareWith(version, latestVersion.id)}
                            disabled={compare?.toId === latestVersion.id && compare.fromId === version.id && diffLoading}
                          >
                            {compare?.fromId === version.id && compare.toId === latestVersion.id && diff ? "收起对比" : "对比最新"}
                          </button>
                        )}
                      </>
                    )}
                  </div>
                </div>
              </li>
            );
          })}
        </ol>
      )}
      {compare !== null && (
        <div className="skill-diff-panel">
          <div className="skill-diff-head">
            <strong>版本对比</strong>
            <div className="skill-diff-selects">
              <select
                className="input"
                aria-label="对比基准版本"
                value={String(compare.fromId)}
                onChange={(event) => {
                  const fromId = Number(event.target.value);
                  if (Number.isInteger(fromId)) void loadDiff({ fromId, toId: compare.toId });
                }}
              >
                {versions.map((version) => (
                  <option key={version.id} value={String(version.id)}>
                    {versionLabel(version.version)}{version.is_current ? "（当前）" : ""}
                  </option>
                ))}
              </select>
              <ArrowRight size={14} aria-hidden="true" />
              <select
                className="input"
                aria-label="对比目标版本"
                value={String(compare.toId)}
                onChange={(event) => {
                  const toId = Number(event.target.value);
                  if (Number.isInteger(toId)) void loadDiff({ fromId: compare.fromId, toId });
                }}
              >
                {versions.map((version) => (
                  <option key={version.id} value={String(version.id)}>
                    {versionLabel(version.version)}{version.is_current ? "（当前）" : ""}
                  </option>
                ))}
              </select>
            </div>
            <button type="button" className="btn ghost sm" onClick={closeDiff}>收起</button>
          </div>
          {compare.fromId === compare.toId && <div className="hint">请选择两个不同的版本进行对比。</div>}
          {diffLoading && <div className="hint">正在计算版本差异…</div>}
          {diffError && <div className="form-error" role="alert">{diffError}</div>}
          {diff && diff.changes.length === 0 && <div className="hint">两个版本内容一致，没有字段差异。</div>}
          {diff && diff.changes.length > 0 && (
            <>
              <div className="skill-diff-fields">
                {diff.changes.map((change) => (
                  <span className="skill-diff-field" key={change.field}>
                    {diffFieldLabel(change.field)}
                  </span>
                ))}
              </div>
              <div className="skill-diff-blocks">
                {diff.changes.map((change) => (
                  <div className="skill-diff-block" key={change.field}>
                    <div className="skill-diff-field-title">{diffFieldLabel(change.field)}</div>
                    {change.diff ? (
                      <pre className="skill-diff-text">
                        {change.diff.split("\n").map((line, index) => (
                          <span className={diffLineClass(line)} key={index}>{line || " "}</span>
                        ))}
                      </pre>
                    ) : (
                      <div className="hint">该字段存在差异，但无法按行展示。</div>
                    )}
                  </div>
                ))}
              </div>
            </>
          )}
        </div>
      )}
    </section>
  );
}
