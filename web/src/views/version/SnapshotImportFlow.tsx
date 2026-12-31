import { useState } from "react";
import { api, type VersionInfoSnapshot } from "../../api";
import FlowModal, { type FlowStep } from "../../components/FlowModal";
import { FlowAlert, ReviewGrid, type ReviewItem } from "../models/shared";
import { errorMessage, formatStamp, importActionLabel, kindLabel, shortSha } from "./shared";

interface Props {
  snapshot: VersionInfoSnapshot;
  toast: (msg: string, err?: boolean) => void;
  onImported: () => Promise<void>;
  onClose: () => void;
}

const STEPS: FlowStep[] = [
  { label: "核对快照与版本", hint: "版本号与改动说明" },
  { label: "确认导入", hint: "生成 Skill 版本" },
];

const VERSION_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

export default function SnapshotImportFlow({ snapshot, toast, onImported, onClose }: Props) {
  const parsed = snapshot.parse_result?.skill ?? null;
  const imported = snapshot.skill_import ?? null;
  const [versionChoice, setVersionChoice] = useState("");
  const [customVersion, setCustomVersion] = useState(parsed?.version ?? imported?.version ?? "");
  const [changelog, setChangelog] = useState(parsed?.changelog ?? "");
  const [step, setStep] = useState(0);
  const [maxStep, setMaxStep] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const displayName = parsed?.title || parsed?.name || (imported ? imported.skill_name : "由 Hub 解析快照中的 SKILL.md");
  const autoVersionLabel = parsed?.version
    ? `沿用 SKILL.md 版本（${parsed.version}）`
    : imported
      ? `沿用已导入版本（${imported.version}）`
      : "由 Hub 自动确定版本";
  const existingOption = imported && imported.version !== parsed?.version ? imported.version : null;

  function versionLabel(): string {
    if (versionChoice === "__custom") return customVersion.trim() || "未填写";
    if (versionChoice === "") return parsed?.version ? `沿用 SKILL.md（${parsed.version}）` : imported ? `沿用 ${imported.version}` : "由 Hub 自动确定";
    return versionChoice;
  }

  function validateStep(index: number): string | null {
    if (index === 0) {
      if (versionChoice === "__custom") {
        const value = customVersion.trim();
        if (!value) return "请填写自定义版本号";
        if (!VERSION_RE.test(value)) return "版本号需以字母或数字开头，仅含字母、数字、.、_、-，最长 64 位";
      }
    }
    return null;
  }

  async function submit() {
    const message = validateStep(0);
    if (message) {
      setStep(0);
      setError(message);
      return;
    }
    const body: { snapshot_id: string | number; version?: string; changelog?: string } = { snapshot_id: snapshot.id };
    if (versionChoice === "__custom") body.version = customVersion.trim();
    else if (versionChoice !== "") body.version = versionChoice;
    const changelogText = changelog.trim();
    if (changelogText) body.changelog = changelogText;
    setBusy(true);
    setError(null);
    try {
      const res = await api.importSkillFromSnapshot(body);
      const specs = res.updated_specs.length > 0 ? `，已更新 ${res.updated_specs.length} 个成员规格` : "";
      toast(`${importActionLabel(res.action)} Skill ${res.skill.name} 版本 ${res.skill.current_version}${specs}`);
      await onImported();
      onClose();
    } catch (e) {
      const message = errorMessage(e);
      setError(message);
      toast(`导入 Skill 版本失败：${message}`, true);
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
    { label: "Skill", value: displayName, wide: true },
    { label: "仓库", value: `${snapshot.repo_name} · ${kindLabel(snapshot.kind)}`, mono: true },
    { label: "commit", value: shortSha(snapshot.commit_sha), mono: true },
    { label: "ref", value: snapshot.ref, mono: true },
    { label: "子路径", value: snapshot.subpath || "仓库根目录", mono: true },
    { label: "快照", value: `#${snapshot.id}` },
    { label: "版本号", value: versionLabel(), mono: true },
    { label: "改动说明", value: changelog.trim() || "—", wide: true },
    { label: "已有导入", value: imported ? `${imported.skill_name} · v${imported.version} · ${imported.is_current ? "当前" : "历史"}` : "尚未导入，将新建 Skill" , wide: true },
  ];

  return (
    <FlowModal
      eyebrow="SNAPSHOT · Skill 导入"
      title="导入为 Skill 版本"
      subtitle="把固定 commit 的快照导入为不可变 Skill 版本，并记录仓库、commit 与快照来源。"
      steps={STEPS}
      step={step}
      maxStep={maxStep}
      onStepClick={(index) => {
        setError(null);
        setStep(index);
      }}
      onClose={onClose}
      onBack={() => {
        setError(null);
        setStep((cur) => Math.max(0, cur - 1));
      }}
      onNext={goNext}
      nextLabel={step === STEPS.length - 1 ? "导入 Skill 版本" : "下一步"}
      nextBusyLabel="导入中…"
      busy={busy}
      size="lg"
    >
      <FlowAlert message={error} />
      {step === 0 && (
        <div className="flow-step-pane">
          <div className="version-flow-summary">
            <div className="version-flow-summary-head">
              <span className="badge type">{kindLabel(snapshot.kind)}</span>
              <strong>{snapshot.repo_name}</strong>
              <span className="skill-version-sha" title={snapshot.commit_sha}>{shortSha(snapshot.commit_sha)}</span>
              <span className="badge unbound">ref {snapshot.ref}</span>
              <span className="version-item-id">快照 #{snapshot.id}</span>
            </div>
            {snapshot.commit_subject && <div className="version-message">{snapshot.commit_subject}</div>}
            <div className="version-meta">
              {snapshot.subpath && <span>子路径 <code>{snapshot.subpath}</code></span>}
              <span>文件 {snapshot.file_count}</span>
              <span>提交于 {formatStamp(snapshot.committed_at)}</span>
              {parsed?.description && <span>{parsed.description}</span>}
            </div>
          </div>
          <div className="form-grid">
            <div className="field">
              <label htmlFor="import-flow-version">版本号</label>
              <select
                id="import-flow-version"
                className="input"
                value={versionChoice}
                disabled={busy}
                onChange={(e) => {
                  setVersionChoice(e.target.value);
                  if (e.target.value === "__custom" && !customVersion.trim()) setCustomVersion(parsed?.version ?? imported?.version ?? "");
                  setError(null);
                }}
              >
                <option value="">{autoVersionLabel}</option>
                {existingOption && (
                  <option value={existingOption}>{`沿用已导入版本（${existingOption}）`}</option>
                )}
                <option value="__custom">自定义版本号…</option>
              </select>
              {versionChoice === "__custom" && (
                <input
                  className="input mono"
                  aria-label="自定义 Skill 版本号"
                  value={customVersion}
                  placeholder="例如 1.2.0"
                  autoComplete="off"
                  spellCheck={false}
                  disabled={busy}
                  onChange={(e) => {
                    setCustomVersion(e.target.value);
                    setError(null);
                  }}
                />
              )}
              <span className="hint">通常直接沿用 SKILL.md 中的版本号；只有需要覆盖时再选择自定义。</span>
            </div>
            <div className="field">
              <label htmlFor="import-flow-changelog">改动说明（可选）</label>
              <textarea
                id="import-flow-changelog"
                className="textarea"
                value={changelog}
                placeholder="默认使用 SKILL.md 中的版本说明"
                disabled={busy}
                onChange={(e) => {
                  setChangelog(e.target.value);
                  setError(null);
                }}
              />
              <span className="hint">已从 SKILL.md 自动带入，可按需修改；会记录在版本历史中。</span>
            </div>
          </div>
        </div>
      )}
      {step === 1 && (
        <div className="flow-step-pane">
          <ReviewGrid items={reviewItems} />
          <div className="flow-note">
            导入后会生成或复用该 Skill 的 Git 来源版本；重复导入同一快照不会重复创建版本。导入后可在成员 Agent 中安装或通过 Skill 灰度投放。
          </div>
        </div>
      )}
    </FlowModal>
  );
}
