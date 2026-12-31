import { useState } from "react";
import { api, type VersionInfoRepo } from "../../api";
import FlowModal, { type FlowStep } from "../../components/FlowModal";
import { FlowAlert, ReviewGrid, type ReviewItem } from "../models/shared";
import { errorMessage, formatStamp, kindLabel, shortSha } from "./shared";

interface Props {
  repos: VersionInfoRepo[];
  initialRepoId?: string | number | null;
  toast: (msg: string, err?: boolean) => void;
  onSynced: () => Promise<void>;
  onClose: () => void;
}

const STEPS: FlowStep[] = [
  { label: "选择同步仓库", hint: "仓库与解析 ref" },
  { label: "确认同步", hint: "生成不可变快照" },
];

function initialRepo(repos: VersionInfoRepo[], initialRepoId?: string | number | null): string {
  if (initialRepoId !== null && initialRepoId !== undefined) {
    const found = repos.find((repo) => String(repo.id) === String(initialRepoId));
    if (found) return String(found.id);
  }
  const enabled = repos.find((repo) => repo.enabled);
  return enabled ? String(enabled.id) : repos.length > 0 ? String(repos[0].id) : "";
}

export default function SnapshotSyncFlow({ repos, initialRepoId, toast, onSynced, onClose }: Props) {
  const [repoId, setRepoId] = useState(() => initialRepo(repos, initialRepoId));
  const [refMode, setRefMode] = useState<"default" | "custom">("default");
  const [customRef, setCustomRef] = useState("");
  const [step, setStep] = useState(0);
  const [maxStep, setMaxStep] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const repo = repos.find((item) => String(item.id) === repoId) ?? null;
  const resolvedRef = refMode === "custom" ? customRef.trim() : (repo?.ref ?? "");

  function clearError() {
    setError(null);
  }

  function validateStep(index: number): string | null {
    if (index === 0) {
      if (!repo) return "请选择一个 Git 仓库";
      if (!resolvedRef) return "请填写要解析的 ref";
    }
    return null;
  }

  async function submit() {
    if (!repo) {
      setStep(0);
      setError("请选择一个 Git 仓库");
      return;
    }
    const ref = refMode === "custom" ? customRef.trim() : "";
    if (refMode === "custom" && !ref) {
      setStep(0);
      setError("请填写要解析的 ref");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await api.syncGitRepo(repo.id, ref ? { ref } : {});
      if (res.run.status === "failed") {
        const message = res.run.error_message ?? res.run.error_code ?? "未知错误";
        toast(`同步 ${repo.name} 失败：${message}`, true);
        setError(`同步失败：${message}`);
        await onSynced();
        return;
      }
      if (res.run.status === "noop") {
        toast(`同步 ${repo.name} 无变更，复用已有快照`);
      } else if (res.snapshot) {
        toast(`同步 ${repo.name} 成功，快照提交 ${shortSha(res.snapshot.commit_sha)}`);
      } else {
        toast(`同步 ${repo.name} 成功`);
      }
      await onSynced();
      onClose();
    } catch (e) {
      const message = errorMessage(e);
      setError(message);
      toast(`同步 ${repo.name} 失败：${message}`, true);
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

  const reviewItems: ReviewItem[] = repo
    ? [
        { label: "仓库", value: `${repo.name}（#${repo.id}）`, mono: true },
        { label: "类型", value: kindLabel(repo.kind) },
        { label: "仓库 URL", value: repo.url, mono: true, wide: true },
        { label: "解析 ref", value: resolvedRef || "—", mono: true },
        { label: "快照子路径", value: repo.subpath || "仓库根目录", mono: true },
        { label: "已有快照", value: `${repo.snapshot_count} 个` },
        { label: "最近同步", value: formatStamp(repo.last_synced_at) },
      ]
    : [];

  return (
    <FlowModal
      eyebrow="SNAPSHOT · 版本快照"
      title="同步生成快照"
      subtitle="由 git-sync 拉取 ref 解析为固定 commit，并生成不可变快照与文件清单。"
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
      nextLabel={step === STEPS.length - 1 ? "开始同步" : "下一步"}
      nextBusyLabel="同步中…"
      busy={busy}
      size="lg"
    >
      <FlowAlert message={error} />
      {step === 0 && (
        <div className="flow-step-pane">
          <div className="form-grid">
            <div className="field span-2">
              <label htmlFor="sync-flow-repo">Git 仓库</label>
              <select
                id="sync-flow-repo"
                className="input"
                value={repoId}
                disabled={busy}
                onChange={(e) => {
                  setRepoId(e.target.value);
                  setRefMode("default");
                  setCustomRef("");
                  clearError();
                }}
              >
                {repos.map((item) => (
                  <option key={String(item.id)} value={String(item.id)}>
                    {item.name} · {kindLabel(item.kind)}{item.enabled ? "" : "（已停用）"}
                  </option>
                ))}
              </select>
              {repo && (
                <span className="hint">
                  {repo.url} · 默认 ref <code>{repo.ref}</code> · 已有 {repo.snapshot_count} 个快照 · 最近同步 {formatStamp(repo.last_synced_at)}
                </span>
              )}
            </div>
            <div className="field">
              <label htmlFor="sync-flow-ref-mode">解析 ref</label>
              <select
                id="sync-flow-ref-mode"
                className="input"
                value={refMode}
                disabled={busy}
                onChange={(e) => {
                  setRefMode(e.target.value as "default" | "custom");
                  clearError();
                }}
              >
                <option value="default">使用仓库默认 ref{repo ? `（${repo.ref}）` : ""}</option>
                <option value="custom">本次覆盖为其他 ref…</option>
              </select>
              {refMode === "custom" && (
                <input
                  className="input mono"
                  aria-label="本次同步使用的 ref"
                  value={customRef}
                  placeholder="例如 main、release/2026 或 v1.0.0"
                  autoComplete="off"
                  spellCheck={false}
                  disabled={busy}
                  onChange={(e) => {
                    setCustomRef(e.target.value);
                    clearError();
                  }}
                />
              )}
              <span className="hint">覆盖的 ref 只用于本次同步，不修改仓库默认 ref；解析结果固定到 commit SHA。</span>
            </div>
            <div className="field">
              <label>当前最近提交</label>
              <div className="version-readonly">
                {repo?.last_commit_sha ? shortSha(repo.last_commit_sha) : "尚未同步"}
              </div>
              <span className="hint">commit 未变化时复用已有快照，不重复创建。</span>
            </div>
          </div>
        </div>
      )}
      {step === 1 && (
        <div className="flow-step-pane">
          <ReviewGrid items={reviewItems} />
          <div className="flow-note">
            同步成功后可在「版本快照」中看到新快照；Skill 类型的快照可进一步导入为 Skill 版本。
          </div>
        </div>
      )}
    </FlowModal>
  );
}
