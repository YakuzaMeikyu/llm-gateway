import { useState } from "react";
import { api, type AgentRollout, type VersionInfoRelease } from "../../api";
import FlowModal, { type FlowStep } from "../../components/FlowModal";
import { FlowAlert, ReviewGrid, type ReviewItem } from "../models/shared";
import { errorMessage, shortSha } from "./shared";

interface Props {
  release: VersionInfoRelease;
  initialTarget: "candidate" | "stable";
  rollout: AgentRollout | null;
  toast: (msg: string, err?: boolean) => void;
  onApplied: () => Promise<void>;
  onClose: () => void;
}

const STEPS: FlowStep[] = [
  { label: "选择发布目标", hint: "候选或稳定镜像" },
  { label: "确认应用", hint: "核对后提交" },
];

const WEIGHT_OPTIONS = ["10", "25", "50", "75", "100"];

export default function ReleaseApplyFlow({
  release,
  initialTarget,
  rollout,
  toast,
  onApplied,
  onClose,
}: Props) {
  const image = release.pinned_image || `${release.image_ref}@${release.image_digest}`;
  const defaultWeight = rollout && rollout.candidate_weight > 0
    ? (WEIGHT_OPTIONS.includes(String(rollout.candidate_weight)) ? String(rollout.candidate_weight) : "__custom")
    : "50";
  const [target, setTarget] = useState<"candidate" | "stable">(initialTarget);
  const [weightChoice, setWeightChoice] = useState(defaultWeight);
  const [customWeight, setCustomWeight] = useState(
    defaultWeight === "__custom" ? String(rollout?.candidate_weight ?? 50) : "",
  );
  const [step, setStep] = useState(0);
  const [maxStep, setMaxStep] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  function selectedWeight(): number | null {
    if (weightChoice === "__custom") {
      const parsed = Number(customWeight.trim());
      return Number.isInteger(parsed) && parsed >= 0 && parsed <= 100 ? parsed : null;
    }
    return Number(weightChoice);
  }

  const weight = selectedWeight();

  function validateStep(): string | null {
    if (target === "candidate" && weight === null) return "灰度权重必须是 0-100 的整数";
    return null;
  }

  async function submit() {
    const message = validateStep();
    if (message) {
      setStep(0);
      setError(message);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = target === "candidate"
        ? await api.applyRelease(release.id, { target, ...(weight !== null ? { weight } : {}) })
        : await api.applyRelease(release.id, { target });
      const specs = res.updated_specs.length > 0 ? `，已更新 ${res.updated_specs.length} 个成员规格` : "";
      toast(`已将 ${image} 设为${target === "stable" ? "稳定镜像" : "候选镜像"}${specs}`);
      await onApplied();
      onClose();
    } catch (e) {
      const message = errorMessage(e);
      setError(message);
      toast(`设置${target === "stable" ? "稳定镜像" : "候选镜像"}失败：${message}`, true);
    } finally {
      setBusy(false);
    }
  }

  function goNext() {
    if (busy) return;
    const message = validateStep();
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

  const targetLabel = target === "stable" ? "稳定镜像" : "候选镜像";
  const reviewItems: ReviewItem[] = [
    { label: "发布目标", value: targetLabel },
    { label: "固定镜像", value: image, mono: true, wide: true },
    { label: "commit", value: shortSha(release.commit_sha), mono: true },
    ...(target === "candidate" ? [{ label: "灰度权重", value: `${weight ?? 0}%` }] : []),
    {
      label: "生效范围",
      value: target === "stable"
        ? "所有成员使用该镜像；规格发生变化的成员容器会重建"
        : "候选镜像按灰度权重生效；规格发生变化的成员容器会重建",
      wide: true,
    },
  ];

  return (
    <FlowModal
      eyebrow="RELEASE · 镜像应用"
      title={`设为${targetLabel}`}
      subtitle="固定镜像来自发布记录；应用后仅重建镜像发生变化的成员容器。"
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
      nextLabel={step === STEPS.length - 1 ? `确认设为${targetLabel}` : "下一步"}
      nextBusyLabel="应用中…"
      busy={busy}
      size="md"
    >
      <FlowAlert message={error} />
      {step === 0 && (
        <div className="flow-step-pane">
          <div className="version-readonly-block">
            <div><span className="version-readonly-k">发布记录</span><code>#{release.id} · commit {shortSha(release.commit_sha)}</code></div>
            <div><span className="version-readonly-k">固定镜像</span><code>{image}</code></div>
          </div>
          <div className="form-grid">
            <div className="field">
              <label htmlFor="apply-flow-target">发布目标</label>
              <select
                id="apply-flow-target"
                className="input"
                value={target}
                disabled={busy}
                onChange={(e) => {
                  setTarget(e.target.value as "candidate" | "stable");
                  setError(null);
                }}
              >
                <option value="candidate">候选镜像（按灰度权重生效）</option>
                <option value="stable">稳定镜像（所有成员使用）</option>
              </select>
              <span className="hint">只有验收结论为「通过」的发布记录可以设为镜像。</span>
            </div>
            {target === "candidate" && (
              <div className="field">
                <label htmlFor="apply-flow-weight">灰度权重</label>
                <select
                  id="apply-flow-weight"
                  className="input"
                  value={weightChoice}
                  disabled={busy}
                  onChange={(e) => {
                    setWeightChoice(e.target.value);
                    setError(null);
                  }}
                >
                  {WEIGHT_OPTIONS.map((value) => (
                    <option key={value} value={value}>{value}%</option>
                  ))}
                  <option value="__custom">自定义权重…</option>
                </select>
                {weightChoice === "__custom" && (
                  <input
                    className="input mono"
                    type="number"
                    min={0}
                    max={100}
                    step={1}
                    aria-label="自定义灰度权重（0-100）"
                    value={customWeight}
                    placeholder="0-100 的整数"
                    disabled={busy}
                    onChange={(e) => {
                      setCustomWeight(e.target.value);
                      setError(null);
                    }}
                  />
                )}
                <span className="hint">按成员分桶命中灰度：权重 100% 表示全部成员使用候选镜像。</span>
              </div>
            )}
          </div>
        </div>
      )}
      {step === 1 && (
        <div className="flow-step-pane">
          <ReviewGrid items={reviewItems} />
        </div>
      )}
    </FlowModal>
  );
}
