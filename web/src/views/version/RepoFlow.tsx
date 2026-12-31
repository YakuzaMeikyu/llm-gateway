import { useState } from "react";
import { api, type GitRepoCreateInput, type GitRepoKind } from "../../api";
import FlowModal, { type FlowStep } from "../../components/FlowModal";
import { FlowAlert, ReviewGrid, type ReviewItem } from "../models/shared";
import {
  KIND_LABELS,
  KIND_OPTIONS,
  POLL_OPTIONS,
  REF_PRESETS,
  errorMessage,
  repoNameFromUrl,
} from "./shared";

interface Props {
  toast: (msg: string, err?: boolean) => void;
  onSaved: () => Promise<void>;
  onClose: () => void;
}

interface Draft {
  name: string;
  kind: GitRepoKind;
  url: string;
  ref: string;
  subpath: string;
  pollChoice: string;
  pollCustom: string;
  enabled: boolean;
  nameTouched: boolean;
}

const STEPS: FlowStep[] = [
  { label: "填写仓库来源", hint: "URL 自动识别名称" },
  { label: "选择同步策略", hint: "ref 与轮询间隔" },
  { label: "确认注册", hint: "核对后提交" },
];

const EMPTY_DRAFT: Draft = {
  name: "",
  kind: "skill",
  url: "",
  ref: "main",
  subpath: "",
  pollChoice: "",
  pollCustom: "",
  enabled: true,
  nameTouched: false,
};

export default function RepoFlow({ toast, onSaved, onClose }: Props) {
  const [draft, setDraft] = useState<Draft>(EMPTY_DRAFT);
  const [step, setStep] = useState(0);
  const [maxStep, setMaxStep] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  function patch(partial: Partial<Draft>) {
    setDraft((cur) => ({ ...cur, ...partial }));
    setError(null);
  }

  function updateUrl(value: string) {
    setDraft((cur) => ({
      ...cur,
      url: value,
      name: cur.nameTouched ? cur.name : repoNameFromUrl(value),
    }));
    setError(null);
  }

  function pollSeconds(): number | null {
    if (draft.pollChoice === "") return null;
    if (draft.pollChoice === "custom") {
      const parsed = Number(draft.pollCustom.trim());
      return Number.isInteger(parsed) && parsed > 0 ? parsed : NaN;
    }
    return Number(draft.pollChoice);
  }

  function pollLabel(): string {
    if (draft.pollChoice === "") return "服务默认（300 秒）";
    if (draft.pollChoice === "custom") return /^\d+$/.test(draft.pollCustom.trim()) ? `${draft.pollCustom.trim()} 秒` : "未填写";
    if (draft.pollChoice === "0") return "不自动轮询";
    const found = POLL_OPTIONS.find((option) => option.value === draft.pollChoice);
    return found ? found.label : `${draft.pollChoice} 秒`;
  }

  function validateStep(index: number): string | null {
    if (index === 0) {
      if (!draft.url.trim()) return "请填写仓库 URL";
      if (/\s/.test(draft.url.trim())) return "仓库 URL 不能包含空白字符";
      if (!draft.name.trim()) return "请填写仓库名称，或填写可自动识别名称的仓库 URL";
    }
    if (index === 1) {
      if (!draft.ref.trim()) return "请填写 ref，例如 main";
      if (draft.pollChoice === "custom") {
        const seconds = pollSeconds();
        if (seconds === null || Number.isNaN(seconds)) return "自定义轮询间隔需为正整数秒";
        if (seconds > 31536000) return "自定义轮询间隔不能超过 31536000 秒";
      }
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
    const body: GitRepoCreateInput = {
      name: draft.name.trim(),
      kind: draft.kind,
      url: draft.url.trim(),
      enabled: draft.enabled,
    };
    const ref = draft.ref.trim();
    if (ref) body.ref = ref;
    const subpath = draft.subpath.trim();
    if (subpath) body.subpath = subpath;
    const seconds = pollSeconds();
    if (seconds !== null) {
      if (Number.isNaN(seconds)) {
        setStep(1);
        setError("自定义轮询间隔需为正整数秒");
        return;
      }
      body.poll_interval_seconds = seconds;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await api.createGitRepo(body);
      toast(`已注册 Git 仓库 ${res.repo.name}`);
      await onSaved();
      onClose();
    } catch (e) {
      const message = errorMessage(e);
      setError(message);
      toast(`注册 Git 仓库失败：${message}`, true);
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

  const refIsPreset = REF_PRESETS.includes(draft.ref);
  const reviewItems: ReviewItem[] = [
    { label: "仓库名称", value: draft.name.trim() || "—", mono: true },
    { label: "类型", value: KIND_LABELS[draft.kind] },
    { label: "仓库 URL", value: draft.url.trim() || "—", mono: true, wide: true },
    { label: "解析 ref", value: draft.ref.trim() || "—", mono: true },
    { label: "子路径", value: draft.subpath.trim() || "仓库根目录", mono: true },
    { label: "轮询间隔", value: pollLabel() },
    { label: "初始状态", value: draft.enabled ? "启用" : "停用" },
  ];

  return (
    <FlowModal
      eyebrow="GIT REPO · 仓库注册"
      title="注册 Git 仓库"
      subtitle="仓库内容固定到 commit 快照；仓库凭证由 git-sync 独立管理，Hub 不保存。"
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
      nextLabel={step === STEPS.length - 1 ? "注册仓库" : "下一步"}
      nextBusyLabel="注册中…"
      busy={busy}
      size="lg"
    >
      <FlowAlert message={error} />
      {step === 0 && (
        <div className="flow-step-pane">
          <div className="form-grid">
            <div className="field span-2">
              <label htmlFor="repo-flow-url">仓库 URL</label>
              <input
                id="repo-flow-url"
                className="input mono"
                value={draft.url}
                placeholder="https://github.com/org/repo 或 ssh://git@host/org/repo"
                autoComplete="off"
                spellCheck={false}
                onChange={(e) => updateUrl(e.target.value)}
              />
              <span className="hint">支持 https、ssh 与 git-sync 允许的本地路径；允许的主机与本地根目录由 git-sync 配置决定。</span>
            </div>
            <div className="field">
              <label htmlFor="repo-flow-name">仓库名称</label>
              <input
                id="repo-flow-name"
                className="input mono"
                value={draft.name}
                placeholder="填写 URL 后自动生成"
                onChange={(e) => patch({ name: e.target.value, nameTouched: true })}
              />
              <span className="hint">默认从 URL 最后一段自动生成，可按需修改。</span>
            </div>
            <div className="field">
              <label htmlFor="repo-flow-kind">类型</label>
              <select
                id="repo-flow-kind"
                className="input"
                value={draft.kind}
                onChange={(e) => patch({ kind: e.target.value as GitRepoKind })}
              >
                {KIND_OPTIONS.map((kind) => (
                  <option key={kind} value={kind}>{KIND_LABELS[kind]}</option>
                ))}
              </select>
              <span className="hint">类型决定仓库可生成哪些快照与发布记录。</span>
            </div>
          </div>
        </div>
      )}
      {step === 1 && (
        <div className="flow-step-pane">
          <div className="form-grid">
            <div className="field">
              <label htmlFor="repo-flow-ref">解析 ref</label>
              <select
                id="repo-flow-ref"
                className="input"
                value={refIsPreset ? draft.ref : "__custom"}
                onChange={(e) => {
                  const value = e.target.value;
                  patch({ ref: value === "__custom" ? "" : value });
                }}
              >
                {REF_PRESETS.map((ref) => (
                  <option key={ref} value={ref}>{ref}</option>
                ))}
                <option value="__custom">自定义 ref…</option>
              </select>
              {!refIsPreset && (
                <input
                  className="input mono"
                  aria-label="自定义 ref"
                  value={draft.ref}
                  placeholder="例如 release/2026 或 v1.0.0"
                  autoComplete="off"
                  spellCheck={false}
                  onChange={(e) => patch({ ref: e.target.value })}
                />
              )}
              <span className="hint">ref 只用于解析 commit；快照内容固定到解析出的 commit SHA。</span>
            </div>
            <div className="field">
              <label htmlFor="repo-flow-poll">轮询间隔</label>
              <select
                id="repo-flow-poll"
                className="input"
                value={draft.pollChoice}
                onChange={(e) => patch({ pollChoice: e.target.value })}
              >
                <option value="">服务默认（300 秒）</option>
                {POLL_OPTIONS.map((option) => (
                  <option key={option.value} value={option.value}>{option.label}</option>
                ))}
                <option value="custom">自定义间隔…</option>
              </select>
              {draft.pollChoice === "custom" && (
                <input
                  className="input mono"
                  type="number"
                  min={1}
                  step={1}
                  aria-label="自定义轮询间隔（秒）"
                  value={draft.pollCustom}
                  placeholder="正整数秒，例如 120"
                  onChange={(e) => patch({ pollCustom: e.target.value })}
                />
              )}
              <span className="hint">轮询由 git-sync 调度；选择「不自动轮询」时只通过手动同步生成快照。</span>
            </div>
            <div className="field span-2">
              <label htmlFor="repo-flow-subpath">子路径（可选）</label>
              <input
                id="repo-flow-subpath"
                className="input mono"
                value={draft.subpath}
                placeholder="留空表示仓库根目录，例如 skills/wechat-qrcode"
                autoComplete="off"
                spellCheck={false}
                onChange={(e) => patch({ subpath: e.target.value })}
              />
              <span className="hint">只同步该子目录下的内容；Skill 仓库通常填写技能所在目录。</span>
            </div>
            <div className="field span-2">
              <label className="check-row">
                <input
                  type="checkbox"
                  checked={draft.enabled}
                  onChange={(e) => patch({ enabled: e.target.checked })}
                />
                <span>注册后立即启用仓库轮询</span>
              </label>
              <span className="hint">停用的仓库保留已有快照，但不再参与自动轮询。</span>
            </div>
          </div>
        </div>
      )}
      {step === 2 && (
        <div className="flow-step-pane">
          <ReviewGrid items={reviewItems} />
          <div className="flow-note">
            注册后由 git-sync 负责拉取与校验；支持 https、ssh 与允许的本地路径。Hub 不保存仓库凭证，凭证由 git-sync 独立管理。
          </div>
        </div>
      )}
    </FlowModal>
  );
}
