import { useMemo, useState } from "react";
import {
  api,
  type AgentRollout,
  type AgentRolloutResult,
  type AgentStatusView,
  type VersionInfoRelease,
} from "../../api";
import FlowModal, { type FlowStep } from "../../components/FlowModal";
import { FlowAlert, ReviewGrid, type ReviewItem } from "../models/shared";
import {
  WEIGHT_PRESETS,
  errorMessage,
  imageCandidates,
} from "../version/shared";
import {
  candidateMemberIds,
  normalizeRolloutDraft,
  saveRolloutPayload,
  validateRolloutDraft,
  type RolloutDraft,
} from "../rollout";

interface Props {
  savedRollout: AgentRollout;
  items: AgentStatusView[];
  releases: VersionInfoRelease[];
  toast: (msg: string, err?: boolean) => void;
  onSaved: (res: AgentRolloutResult) => void;
  onClose: () => void;
}

const STEPS: FlowStep[] = [
  { label: "选择镜像", hint: "稳定与候选镜像" },
  { label: "灰度权重", hint: "分桶命中预览" },
  { label: "确认保存", hint: "核对后应用" },
];

function memberName(items: AgentStatusView[], id: number): string {
  const found = items.find((item) => item.member_id === id);
  return found ? found.real_name : `#${id}`;
}

export default function RolloutFlow({ savedRollout, items, releases, toast, onSaved, onClose }: Props) {
  const candidates = useMemo(() => imageCandidates(releases, savedRollout, true), [releases, savedRollout]);
  const stableMatch = candidates.find((candidate) => candidate.pinned === savedRollout.stable_image);
  const candidateMatch = savedRollout.candidate_image
    ? candidates.find((candidate) => candidate.pinned === savedRollout.candidate_image)
    : null;
  const initialWeight = savedRollout.candidate_weight;
  const weightIsPreset = WEIGHT_PRESETS.includes(initialWeight) && initialWeight > 0;

  const [stableSource, setStableSource] = useState(stableMatch ? stableMatch.key : "custom");
  const [customStable, setCustomStable] = useState(stableMatch ? "" : savedRollout.stable_image);
  const [candidateSource, setCandidateSource] = useState(
    !savedRollout.candidate_image ? "" : candidateMatch ? candidateMatch.key : "custom",
  );
  const [customCandidate, setCustomCandidate] = useState(
    savedRollout.candidate_image && !candidateMatch ? savedRollout.candidate_image : "",
  );
  const [weightChoice, setWeightChoice] = useState(
    !savedRollout.candidate_image ? "50" : weightIsPreset ? String(initialWeight) : "custom",
  );
  const [customWeight, setCustomWeight] = useState(
    savedRollout.candidate_image && !weightIsPreset ? String(initialWeight) : "50",
  );
  const [step, setStep] = useState(0);
  const [maxStep, setMaxStep] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const stableCandidate = candidates.find((candidate) => candidate.key === stableSource) ?? null;
  const candidateCandidate = candidates.find((candidate) => candidate.key === candidateSource) ?? null;
  const stableImage = stableCandidate ? stableCandidate.pinned : customStable.trim();
  const candidateImage = candidateSource === ""
    ? ""
    : candidateCandidate
      ? candidateCandidate.pinned
      : customCandidate.trim();
  const parsedWeight = weightChoice === "custom"
    ? Number(customWeight.trim())
    : Number(weightChoice);
  const weight = candidateImage
    ? Number.isInteger(parsedWeight) ? Math.min(100, Math.max(0, parsedWeight)) : NaN
    : 0;
  const draft: RolloutDraft = {
    stable_image: stableImage,
    candidate_image: candidateImage,
    candidate_weight: weight,
  };
  const normalized = normalizeRolloutDraft(draft);
  const previewIds = candidateMemberIds(draft, items);
  const previewNames = previewIds.map((id) => memberName(items, id));

  function clearError() {
    setError(null);
  }

  function validateStep(index: number): string | null {
    if (index === 0) {
      return validateRolloutDraft(draft);
    }
    if (index === 1) {
      if (candidateImage) {
        if (!Number.isInteger(parsedWeight) || parsedWeight < 0 || parsedWeight > 100) {
          return "灰度权重必须是 0-100 的整数";
        }
      }
      return validateRolloutDraft(draft);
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
    setBusy(true);
    setError(null);
    try {
      const res = await api.updateAgentRollout(saveRolloutPayload(draft));
      toast(res.updated_specs.length > 0
        ? `镜像发布配置已保存，已更新 ${res.updated_specs.length} 个成员规格`
        : "镜像发布配置已保存，没有成员规格变化");
      onSaved(res);
      onClose();
    } catch (e) {
      const message = errorMessage(e);
      setError(message);
      toast(`保存镜像发布配置失败：${message}`, true);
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
    { label: "稳定镜像", value: normalized.stable_image || "—", mono: true, wide: true },
    { label: "候选镜像", value: normalized.candidate_image || "未设置（无灰度）", mono: true, wide: true },
    {
      label: "灰度权重",
      value: normalized.candidate_image ? `${normalized.candidate_weight}%` : "—",
    },
    {
      label: "命中候选成员",
      value: previewNames.length > 0 ? `${previewNames.join("、")}（${previewIds.length} / ${items.length}）` : `无（0 / ${items.length}）`,
      wide: true,
    },
    {
      label: "生效规则",
      value: "sha256(AGENT_IMAGE:u<id>) % 100 < 权重时使用候选镜像；保存后仅重建镜像发生变化的成员容器",
      wide: true,
    },
  ];

  return (
    <FlowModal
      eyebrow="ROLLOUT · 镜像发布"
      title="编辑发布配置"
      subtitle="按成员分桶命中灰度；保存后仅重建镜像发生变化的成员容器，微信登录态与 Agent 会话保留。"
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
      nextLabel={step === STEPS.length - 1 ? "保存并应用" : "下一步"}
      nextBusyLabel="保存中…"
      busy={busy}
      size="lg"
    >
      <FlowAlert message={error} />
      {step === 0 && (
        <div className="flow-step-pane">
          <div className="form-grid">
            <div className="field span-2">
              <label htmlFor="rollout-flow-stable">稳定镜像</label>
              <select
                id="rollout-flow-stable"
                className="input"
                value={stableSource}
                disabled={busy}
                onChange={(e) => {
                  setStableSource(e.target.value);
                  clearError();
                }}
              >
                {candidates.map((candidate) => (
                  <option key={candidate.key} value={candidate.key}>{candidate.label}</option>
                ))}
                <option value="custom">自定义稳定镜像…</option>
              </select>
              {stableSource === "custom" && (
                <input
                  className="input mono"
                  aria-label="自定义稳定镜像"
                  value={customStable}
                  placeholder="例如 wechat-agent:0.3.0 或 image_ref@sha256:…"
                  autoComplete="off"
                  spellCheck={false}
                  disabled={busy}
                  onChange={(e) => {
                    setCustomStable(e.target.value);
                    clearError();
                  }}
                />
              )}
              <span className="hint">可从验收通过的发布记录或当前镜像下拉选择；必须是不可变镜像名或 digest，禁止使用可变 tag 作为发布目标。</span>
            </div>
            <div className="field span-2">
              <label htmlFor="rollout-flow-candidate">候选镜像</label>
              <select
                id="rollout-flow-candidate"
                className="input"
                value={candidateSource}
                disabled={busy}
                onChange={(e) => {
                  setCandidateSource(e.target.value);
                  clearError();
                }}
              >
                <option value="">不设置候选镜像（无灰度）</option>
                {candidates.map((candidate) => (
                  <option key={candidate.key} value={candidate.key}>{candidate.label}</option>
                ))}
                <option value="custom">自定义候选镜像…</option>
              </select>
              {candidateSource === "custom" && (
                <input
                  className="input mono"
                  aria-label="自定义候选镜像"
                  value={customCandidate}
                  placeholder="留空表示没有进行中的灰度"
                  autoComplete="off"
                  spellCheck={false}
                  disabled={busy}
                  onChange={(e) => {
                    setCustomCandidate(e.target.value);
                    clearError();
                  }}
                />
              )}
              <span className="hint">候选镜像为空时灰度权重归零，所有成员回到稳定镜像。</span>
            </div>
          </div>
        </div>
      )}
      {step === 1 && (
        <div className="flow-step-pane">
          <div className="form-grid">
            <div className="field">
              <label htmlFor="rollout-flow-weight">灰度权重</label>
              <select
                id="rollout-flow-weight"
                className="input"
                value={weightChoice}
                disabled={busy || !candidateImage}
                onChange={(e) => {
                  setWeightChoice(e.target.value);
                  clearError();
                }}
              >
                {WEIGHT_PRESETS.filter((value) => value > 0).map((value) => (
                  <option key={value} value={String(value)}>{value}%</option>
                ))}
                <option value="custom">自定义权重…</option>
              </select>
              {weightChoice === "custom" && (
                <input
                  className="input mono"
                  type="number"
                  min={0}
                  max={100}
                  step={1}
                  aria-label="自定义灰度权重（0-100）"
                  value={customWeight}
                  placeholder="0-100 的整数"
                  disabled={busy || !candidateImage}
                  onChange={(e) => {
                    setCustomWeight(e.target.value);
                    clearError();
                  }}
                />
              )}
              <span className="hint">
                {candidateImage
                  ? "按成员分桶命中灰度，权重 100% 表示全部成员使用候选镜像；分桶结果在成员增减时保持稳定。"
                  : "未设置候选镜像，灰度权重自动为 0%。"}
              </span>
            </div>
            <div className="field">
              <label>预计命中</label>
              <div className="version-readonly">
                {normalized.candidate_image
                  ? `${previewIds.length} / ${items.length} 名成员使用候选镜像`
                  : "未设置候选镜像"}
              </div>
              <span className="hint">分桶 = sha256(AGENT_IMAGE:u&lt;id&gt;) 前 4 字节取模 100；分桶值小于灰度权重的成员使用候选镜像。</span>
            </div>
            <div className="field span-2">
              <label>命中成员预览（自动计算）</label>
              <div className="version-readonly-block">
                {items.length === 0 ? (
                  <span className="hint">暂无成员，请先在通讯录创建成员。</span>
                ) : previewIds.length === 0 ? (
                  <span className="hint">当前权重下没有成员命中候选镜像</span>
                ) : (
                  items.map((item) => {
                    const selected = previewIds.includes(item.member_id);
                    const target = selected && normalized.candidate_image
                      ? normalized.candidate_image
                      : normalized.stable_image;
                    return (
                      <div key={item.member_id}>
                        <span className={`badge ${selected ? "queued" : "unbound"}`}>
                          #{item.member_id} 分桶 {item.rollout_bucket}
                        </span>
                        <span className="version-readonly-name">{item.real_name}</span>
                        <code>{target || "—"}</code>
                      </div>
                    );
                  })
                )}
              </div>
              <span className="hint">分桶值小于灰度权重的成员使用候选镜像，其余成员使用稳定镜像。</span>
            </div>
          </div>
        </div>
      )}
      {step === 2 && (
        <div className="flow-step-pane">
          <ReviewGrid items={reviewItems} />
          <div className="flow-note">
            保存后生成新的发布版本记录，并同步更新成员规格；镜像发生变化的成员容器会重建，微信登录态与 Agent 会话保留。
          </div>
        </div>
      )}
    </FlowModal>
  );
}
