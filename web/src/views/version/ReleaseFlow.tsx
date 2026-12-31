import { useMemo, useState } from "react";
import {
  api,
  type AgentRollout,
  type ReleaseCreateInput,
  type ReleaseVerdict,
  type VersionInfoRelease,
  type VersionInfoRepo,
  type VersionInfoSnapshot,
} from "../../api";
import FlowModal, { type FlowStep } from "../../components/FlowModal";
import { FlowAlert, ReviewGrid, type ReviewItem } from "../models/shared";
import {
  VERDICT_LABELS,
  VERDICT_OPTIONS,
  commitShaError,
  errorMessage,
  imageCandidates,
  imageDigestError,
  imageRefError,
  isHttpUrl,
  kindLabel,
  pinnedImage,
  shortSha,
  uniqueStrings,
} from "./shared";

interface Props {
  repos: VersionInfoRepo[];
  snapshots: VersionInfoSnapshot[];
  releases: VersionInfoRelease[];
  rollout: AgentRollout | null;
  toast: (msg: string, err?: boolean) => void;
  onCreated: () => Promise<void>;
  onClose: () => void;
}

const STEPS: FlowStep[] = [
  { label: "选择提交", hint: "快照下拉或手动 SHA" },
  { label: "填写镜像", hint: "镜像名、digest 与版本" },
  { label: "验收与证据", hint: "结论、清单与备注" },
  { label: "确认登记", hint: "核对后提交" },
];

const MANIFEST_PRESETS = [".task/verify/latest.json"];

function initialCommitSource(snapshots: VersionInfoSnapshot[]): string {
  return snapshots.length > 0 ? `snapshot:${snapshots[0].id}` : "manual";
}

export default function ReleaseFlow({
  repos,
  snapshots,
  releases,
  rollout,
  toast,
  onCreated,
  onClose,
}: Props) {
  const candidates = useMemo(
    () => imageCandidates(releases, rollout).filter((candidate) => Boolean(candidate.imageDigest)),
    [releases, rollout],
  );
  const existingAgentVersions = useMemo(
    () => uniqueStrings(releases.map((release) => release.agent_version)),
    [releases],
  );
  const existingContractVersions = useMemo(
    () => uniqueStrings(releases.map((release) => release.contract_suite_version)),
    [releases],
  );
  const existingManifests = useMemo(
    () => uniqueStrings([
      ...MANIFEST_PRESETS,
      ...releases.map((release) => release.verification_manifest_path),
    ]),
    [releases],
  );

  const [commitSource, setCommitSource] = useState(() => initialCommitSource(snapshots));
  const [repoId, setRepoId] = useState("");
  const [manualCommitSha, setManualCommitSha] = useState("");
  const [imageSource, setImageSource] = useState(() => candidates[0]?.key ?? "custom");
  const [customImageRef, setCustomImageRef] = useState("");
  const [customImageDigest, setCustomImageDigest] = useState("");
  const [agentVersionChoice, setAgentVersionChoice] = useState(() => existingAgentVersions[0] ?? "");
  const [customAgentVersion, setCustomAgentVersion] = useState("");
  const [contractChoice, setContractChoice] = useState(() => existingContractVersions[0] ?? "");
  const [customContractVersion, setCustomContractVersion] = useState("");
  const [verdict, setVerdict] = useState<ReleaseVerdict>("pending");
  const [manifestChoice, setManifestChoice] = useState("");
  const [customManifest, setCustomManifest] = useState("");
  const [ciRunUrl, setCiRunUrl] = useState("");
  const [notes, setNotes] = useState("");
  const [step, setStep] = useState(0);
  const [maxStep, setMaxStep] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const selectedSnapshot = commitSource.startsWith("snapshot:")
    ? (snapshots.find((item) => `snapshot:${item.id}` === commitSource) ?? null)
    : null;
  const selectedRepo = repos.find((item) => String(item.id) === repoId) ?? null;
  const effectiveRepoId = selectedSnapshot ? String(selectedSnapshot.repo_id) : repoId;
  const effectiveRepoName = selectedSnapshot
    ? selectedSnapshot.repo_name
    : selectedRepo?.name ?? (effectiveRepoId ? `#${effectiveRepoId}` : "");
  const effectiveCommitSha = selectedSnapshot ? selectedSnapshot.commit_sha : manualCommitSha.trim();
  const selectedCandidate = candidates.find((item) => item.key === imageSource) ?? null;
  const effectiveImageRef = selectedCandidate ? selectedCandidate.imageRef : customImageRef.trim();
  const effectiveImageDigest = selectedCandidate ? selectedCandidate.imageDigest : customImageDigest.trim();
  const effectivePinned = pinnedImage(effectiveImageRef, effectiveImageDigest);
  const effectiveAgentVersion = agentVersionChoice === "__custom"
    ? customAgentVersion.trim()
    : agentVersionChoice;
  const effectiveContractVersion = contractChoice === "__custom"
    ? customContractVersion.trim()
    : contractChoice;
  const effectiveManifest = manifestChoice === "__custom"
    ? customManifest.trim()
    : manifestChoice;

  function clearError() {
    setError(null);
  }

  function validateStep(index: number): string | null {
    if (index === 0) {
      if (commitSource.startsWith("snapshot:") && !selectedSnapshot) return "请选择要关联的快照";
      if (!selectedSnapshot) {
        const shaMessage = commitShaError(manualCommitSha);
        if (shaMessage) return shaMessage;
      }
    }
    if (index === 1) {
      const refMessage = imageRefError(effectiveImageRef);
      if (refMessage) return refMessage;
      const digestMessage = imageDigestError(effectiveImageDigest);
      if (digestMessage) return digestMessage;
    }
    if (index === 2) {
      const url = ciRunUrl.trim();
      if (url && !isHttpUrl(url)) return "ci_run_url 需以 http:// 或 https:// 开头";
    }
    return null;
  }

  async function submit() {
    for (let i = 0; i < STEPS.length - 1; i += 1) {
      const message = validateStep(i);
      if (message) {
        setStep(i);
        setError(message);
        return;
      }
    }
    const body: ReleaseCreateInput = {
      commit_sha: effectiveCommitSha.trim(),
      image_ref: effectiveImageRef,
      image_digest: effectiveImageDigest,
      verification_verdict: verdict,
    };
    if (effectiveRepoId) {
      const repo = repos.find((item) => String(item.id) === effectiveRepoId);
      if (repo) body.repo_id = repo.id;
      else if (selectedSnapshot) body.repo_id = selectedSnapshot.repo_id;
    }
    if (effectiveAgentVersion) body.agent_version = effectiveAgentVersion;
    if (effectiveContractVersion) body.contract_suite_version = effectiveContractVersion;
    if (effectiveManifest) body.verification_manifest_path = effectiveManifest;
    const url = ciRunUrl.trim();
    if (url) body.ci_run_url = url;
    const noteText = notes.trim();
    if (noteText) body.notes = noteText;
    setBusy(true);
    setError(null);
    try {
      const res = await api.createRelease(body);
      toast(res.created
        ? `已登记发布记录 ${shortSha(res.release.commit_sha)} · ${res.release.image_ref}`
        : `发布记录已存在，复用现有记录 ${shortSha(res.release.commit_sha)} · ${res.release.image_ref}`);
      await onCreated();
      onClose();
    } catch (e) {
      const message = errorMessage(e);
      setError(message);
      toast(`登记发布记录失败：${message}`, true);
    } finally {
      setBusy(false);
    }
  }

  function goNext() {
    if (busy) return;
    const message = validateStep(step);
    if (message) {
      setError(message);
      return;
    }
    if (step === STEPS.length - 1) {
      void submit();
      return;
    }
    const next = step + 1;
    setStep(next);
    setMaxStep((cur) => Math.max(cur, next));
  }

  const reviewItems: ReviewItem[] = [
    { label: "关联仓库", value: effectiveRepoName || "未关联仓库" },
    { label: "commit SHA", value: effectiveCommitSha || "—", mono: true, wide: true },
    { label: "image_ref", value: effectiveImageRef || "—", mono: true, wide: true },
    { label: "image_digest", value: effectiveImageDigest || "—", mono: true, wide: true },
    { label: "固定镜像", value: effectivePinned || "—", mono: true, wide: true },
    { label: "验收结论", value: VERDICT_LABELS[verdict] },
    { label: "Agent 版本", value: effectiveAgentVersion || "—" },
    { label: "契约套件版本", value: effectiveContractVersion || "—" },
    { label: "验收清单", value: effectiveManifest || "—", mono: true, wide: true },
    { label: "CI 运行链接", value: ciRunUrl.trim() || "—", mono: true, wide: true },
    { label: "备注", value: notes.trim() || "—", wide: true },
  ];

  return (
    <FlowModal
      eyebrow="RELEASE · 镜像发布"
      title="登记发布记录"
      subtitle="登记 commit、镜像名与 digest 的对应关系；同一 commit、镜像名与 digest 重复登记会复用现有记录。"
      steps={STEPS}
      step={step}
      maxStep={maxStep}
      onStepClick={(index) => {
        clearError();
        setStep(index);
      }}
      onClose={onClose}
      onBack={() => {
        clearError();
        setStep((cur) => Math.max(0, cur - 1));
      }}
      onNext={goNext}
      nextLabel={step === STEPS.length - 1 ? "登记发布记录" : "下一步"}
      nextBusyLabel="登记中…"
      busy={busy}
      size="lg"
    >
      <FlowAlert message={error} />
      {step === 0 && (
        <div className="flow-step-pane">
          <div className="form-grid">
            <div className="field span-2">
              <label htmlFor="release-flow-source">提交来源</label>
              <select
                id="release-flow-source"
                className="input"
                value={commitSource}
                disabled={busy}
                onChange={(e) => {
                  setCommitSource(e.target.value);
                  clearError();
                }}
              >
                {snapshots.map((snapshot) => (
                  <option key={`snapshot:${snapshot.id}`} value={`snapshot:${snapshot.id}`}>
                    {snapshot.repo_name} · {shortSha(snapshot.commit_sha)}
                    {snapshot.commit_subject ? ` · ${snapshot.commit_subject.slice(0, 36)}` : ""}
                    {`（快照 #${snapshot.id}）`}
                  </option>
                ))}
                <option value="manual">手动填写 commit SHA…</option>
              </select>
              <span className="hint">从已有版本快照下拉选择可自动带入仓库与完整 commit SHA，避免手填 40 位 SHA。</span>
            </div>
            {selectedSnapshot ? (
              <div className="field span-2">
                <div className="version-flow-summary">
                  <div className="version-flow-summary-head">
                    <span className="badge type">{kindLabel(selectedSnapshot.kind)}</span>
                    <strong>{selectedSnapshot.repo_name}</strong>
                    <span className="skill-version-sha" title={selectedSnapshot.commit_sha}>
                      {shortSha(selectedSnapshot.commit_sha)}
                    </span>
                    <span className="badge unbound">ref {selectedSnapshot.ref}</span>
                    <span className="version-item-id">快照 #{selectedSnapshot.id}</span>
                  </div>
                  {selectedSnapshot.commit_subject && <div className="version-message">{selectedSnapshot.commit_subject}</div>}
                </div>
              </div>
            ) : (
              <>
                <div className="field">
                  <label htmlFor="release-flow-repo">关联仓库（可选）</label>
                  <select
                    id="release-flow-repo"
                    className="input"
                    value={repoId}
                    disabled={busy}
                    onChange={(e) => {
                      setRepoId(e.target.value);
                      clearError();
                    }}
                  >
                    <option value="">不关联仓库</option>
                    {repos.map((repo) => (
                      <option key={String(repo.id)} value={String(repo.id)}>{repo.name}</option>
                    ))}
                  </select>
                  <span className="hint">关联仓库后便于在发布记录中回溯来源。</span>
                </div>
                <div className="field">
                  <label htmlFor="release-flow-commit">commit SHA</label>
                  <input
                    id="release-flow-commit"
                    className="input mono"
                    value={manualCommitSha}
                    placeholder="完整的 40 位 commit SHA"
                    autoComplete="off"
                    spellCheck={false}
                    disabled={busy}
                    onChange={(e) => {
                      setManualCommitSha(e.target.value);
                      clearError();
                    }}
                  />
                  <span className="hint">没有对应快照时手动填写 40 位十六进制 commit SHA。</span>
                </div>
              </>
            )}
          </div>
        </div>
      )}
      {step === 1 && (
        <div className="flow-step-pane">
          <div className="form-grid">
            <div className="field span-2">
              <label htmlFor="release-flow-image-source">镜像来源</label>
              <select
                id="release-flow-image-source"
                className="input"
                value={imageSource}
                disabled={busy}
                onChange={(e) => {
                  setImageSource(e.target.value);
                  clearError();
                }}
              >
                {candidates.map((candidate) => (
                  <option key={candidate.key} value={candidate.key}>{candidate.label}</option>
                ))}
                <option value="custom">自定义镜像名与 digest…</option>
              </select>
              <span className="hint">可从当前稳定/候选镜像或已有发布记录下拉复用；选择「自定义」时手动填写镜像名与 digest。</span>
            </div>
            {selectedCandidate ? (
              <div className="field span-2">
                <div className="version-readonly-block">
                  <div><span className="version-readonly-k">image_ref</span><code>{selectedCandidate.imageRef}</code></div>
                  <div><span className="version-readonly-k">image_digest</span><code>{selectedCandidate.imageDigest}</code></div>
                </div>
                <span className="hint">使用已发布镜像时自动带入不可变镜像名与 digest，无需手填。</span>
              </div>
            ) : (
              <>
                <div className="field">
                  <label htmlFor="release-flow-image-ref">image_ref</label>
                  <input
                    id="release-flow-image-ref"
                    className="input mono"
                    value={customImageRef}
                    placeholder="例如 registry.example.com/wechat-push-agent:0.3.0"
                    autoComplete="off"
                    spellCheck={false}
                    disabled={busy}
                    onChange={(e) => {
                      setCustomImageRef(e.target.value);
                      clearError();
                    }}
                  />
                  <span className="hint">不能包含空白或 @；digest 单独填写。</span>
                </div>
                <div className="field">
                  <label htmlFor="release-flow-image-digest">image_digest</label>
                  <input
                    id="release-flow-image-digest"
                    className="input mono"
                    value={customImageDigest}
                    placeholder="sha256:64位十六进制"
                    autoComplete="off"
                    spellCheck={false}
                    disabled={busy}
                    onChange={(e) => {
                      setCustomImageDigest(e.target.value);
                      clearError();
                    }}
                  />
                  <span className="hint">必须是 sha256: 加 64 位十六进制，禁止使用可变 tag 作为发布目标。</span>
                </div>
              </>
            )}
            <div className="field span-2">
              <label>固定镜像（自动计算）</label>
              <div className="version-readonly mono">{effectivePinned || "填写镜像名与 digest 后自动生成"}</div>
              <span className="hint">发布记录固定为 image_ref@image_digest；同一 commit、镜像名与 digest 重复登记会复用现有记录。</span>
            </div>
            <div className="field">
              <label htmlFor="release-flow-agent-version">Agent 版本（可选）</label>
              <select
                id="release-flow-agent-version"
                className="input"
                value={agentVersionChoice}
                disabled={busy}
                onChange={(e) => {
                  setAgentVersionChoice(e.target.value);
                  clearError();
                }}
              >
                <option value="">不填写</option>
                {existingAgentVersions.map((value) => (
                  <option key={value} value={value}>{value}</option>
                ))}
                <option value="__custom">自定义 Agent 版本…</option>
              </select>
              {agentVersionChoice === "__custom" && (
                <input
                  className="input mono"
                  aria-label="自定义 Agent 版本"
                  value={customAgentVersion}
                  placeholder="例如 0.3.0-rc.4"
                  autoComplete="off"
                  disabled={busy}
                  onChange={(e) => {
                    setCustomAgentVersion(e.target.value);
                    clearError();
                  }}
                />
              )}
              <span className="hint">从已有发布记录下拉复用，或选择自定义填写。</span>
            </div>
            <div className="field">
              <label htmlFor="release-flow-contract">契约套件版本（可选）</label>
              <select
                id="release-flow-contract"
                className="input"
                value={contractChoice}
                disabled={busy}
                onChange={(e) => {
                  setContractChoice(e.target.value);
                  clearError();
                }}
              >
                <option value="">不填写</option>
                {existingContractVersions.map((value) => (
                  <option key={value} value={value}>{value}</option>
                ))}
                <option value="__custom">自定义契约套件版本…</option>
              </select>
              {contractChoice === "__custom" && (
                <input
                  className="input mono"
                  aria-label="自定义契约套件版本"
                  value={customContractVersion}
                  placeholder="契约套件版本"
                  autoComplete="off"
                  disabled={busy}
                  onChange={(e) => {
                    setCustomContractVersion(e.target.value);
                    clearError();
                  }}
                />
              )}
              <span className="hint">从已有发布记录下拉复用，或选择自定义填写。</span>
            </div>
          </div>
        </div>
      )}
      {step === 2 && (
        <div className="flow-step-pane">
          <div className="form-grid">
            <div className="field">
              <label htmlFor="release-flow-verdict">验收结论</label>
              <select
                id="release-flow-verdict"
                className="input"
                value={verdict}
                disabled={busy}
                onChange={(e) => {
                  setVerdict(e.target.value as ReleaseVerdict);
                  clearError();
                }}
              >
                {VERDICT_OPTIONS.map((option) => (
                  <option key={option} value={option}>{VERDICT_LABELS[option]}</option>
                ))}
              </select>
              <span className="hint">只有验收结论为「通过」的发布记录才能设为候选或稳定镜像。</span>
            </div>
            <div className="field">
              <label htmlFor="release-flow-manifest">验收清单路径（可选）</label>
              <select
                id="release-flow-manifest"
                className="input"
                value={manifestChoice}
                disabled={busy}
                onChange={(e) => {
                  setManifestChoice(e.target.value);
                  clearError();
                }}
              >
                <option value="">不填写</option>
                {existingManifests.map((value) => (
                  <option key={value} value={value}>{value}</option>
                ))}
                <option value="__custom">自定义清单路径…</option>
              </select>
              {manifestChoice === "__custom" && (
                <input
                  className="input mono"
                  aria-label="自定义验收清单路径"
                  value={customManifest}
                  placeholder="例如 .task/evidence/<run-id>/manifest.json"
                  autoComplete="off"
                  spellCheck={false}
                  disabled={busy}
                  onChange={(e) => {
                    setCustomManifest(e.target.value);
                    clearError();
                  }}
                />
              )}
              <span className="hint">默认提供 .task/verify/latest.json，也可选择历史路径或自定义。</span>
            </div>
            <div className="field span-2">
              <label htmlFor="release-flow-ci">CI 运行链接（可选）</label>
              <input
                id="release-flow-ci"
                className="input mono"
                value={ciRunUrl}
                placeholder="https://..."
                autoComplete="off"
                spellCheck={false}
                disabled={busy}
                onChange={(e) => {
                  setCiRunUrl(e.target.value);
                  clearError();
                }}
              />
              <span className="hint">填写完整的 http:// 或 https:// 链接，登记后会在发布记录中展示入口。</span>
            </div>
            <div className="field span-2">
              <label htmlFor="release-flow-notes">备注（可选）</label>
              <textarea
                id="release-flow-notes"
                className="textarea version-notes"
                value={notes}
                placeholder="版本说明、验证范围、回滚注意事项"
                disabled={busy}
                onChange={(e) => {
                  setNotes(e.target.value);
                  clearError();
                }}
              />
            </div>
          </div>
        </div>
      )}
      {step === 3 && (
        <div className="flow-step-pane">
          <ReviewGrid items={reviewItems} />
          <div className="flow-note">
            固定镜像为 image_ref@image_digest；同一 commit、镜像名与 digest 重复登记会复用现有记录。验收通过后可在发布记录中设为候选或稳定镜像。
          </div>
        </div>
      )}
    </FlowModal>
  );
}
