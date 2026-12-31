import { useState } from "react";
import { api, type InputModality, type ProviderModelView, type ProviderView } from "../../api";
import FlowModal from "../../components/FlowModal";
import { FlowAlert, ReviewGrid, inputModalitiesLabel, type ReviewItem } from "./shared";

interface Props {
  mode: "create" | "edit";
  provider: ProviderView | null;
  toast: (msg: string, err?: boolean) => void;
  onSaved: (message: string) => void | Promise<void>;
  onClose: () => void;
}

interface ModelDraft {
  name: string;
  input: InputModality[];
  contextWindow: string;
  maxTokens: string;
}

interface Draft {
  name: string;
  displayName: string;
  baseUrl: string;
  apiKey: string;
  enabled: boolean;
  clearKey: boolean;
  models: ModelDraft[];
}

const MAX_PROVIDER_MODELS = 32;
const DEFAULT_MODEL_CONTEXT_WINDOW = "131072";
const DEFAULT_MODEL_MAX_TOKENS = "8192";

function emptyModelDraft(): ModelDraft {
  return {
    name: "",
    input: ["text"],
    contextWindow: DEFAULT_MODEL_CONTEXT_WINDOW,
    maxTokens: DEFAULT_MODEL_MAX_TOKENS,
  };
}

function normalizeModelInput(hasImage: boolean): InputModality[] {
  return hasImage ? ["text", "image"] : ["text"];
}

function modelDraftsFromModels(models: ProviderModelView[]): ModelDraft[] {
  return models.map((model) => ({
    name: model.name,
    input: normalizeModelInput(model.input.includes("image")),
    contextWindow: String(model.contextWindow),
    maxTokens: String(model.maxTokens),
  }));
}

function modelsFromProvider(provider: ProviderView | null): ModelDraft[] {
  if (!provider || provider.models.length === 0) return [emptyModelDraft()];
  return modelDraftsFromModels(provider.models);
}

function modelsMatchPreset(models: ModelDraft[], presetModels: ProviderModelView[]): boolean {
  if (models.length !== presetModels.length) return false;
  return models.every((model, index) => {
    const presetModel = presetModels[index];
    return (
      model.name.trim() === presetModel.name &&
      model.input.includes("image") === presetModel.input.includes("image") &&
      model.contextWindow.trim() === String(presetModel.contextWindow) &&
      model.maxTokens.trim() === String(presetModel.maxTokens)
    );
  });
}

function parsePositiveInt(raw: string, max: number): number | null {
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const value = Number(trimmed);
  if (!Number.isInteger(value) || value < 1 || value > max) return null;
  return value;
}

function modelDraftCapability(model: ModelDraft): string {
  return `输入 ${inputModalitiesLabel(model.input)} · 上下文 ${model.contextWindow.trim() || "—"} · 最大输出 ${model.maxTokens.trim() || "—"}`;
}

function buildModels(models: ModelDraft[]): ProviderModelView[] {
  return models.map((model) => ({
    name: model.name.trim(),
    input: normalizeModelInput(model.input.includes("image")),
    contextWindow: Number(model.contextWindow.trim()),
    maxTokens: Number(model.maxTokens.trim()),
  }));
}

interface ProviderPreset {
  id: string;
  name: string;
  displayName: string;
  baseUrl: string;
  envName: string;
  note?: string;
  models?: ProviderModelView[];
}

const PRESETS: ProviderPreset[] = [
  {
    id: "openai",
    name: "openai",
    displayName: "OpenAI",
    baseUrl: "https://api.openai.com/v1",
    envName: "OPENAI_API_KEY",
  },
  {
    id: "deepseek",
    name: "deepseek",
    displayName: "DeepSeek",
    baseUrl: "https://api.deepseek.com",
    envName: "DEEPSEEK_API_KEY",
    models: [
      { name: "deepseek-flash", input: ["text", "image"], contextWindow: 1048576, maxTokens: 393216 },
      { name: "deepseek-v4-pro", input: ["text"], contextWindow: 1048576, maxTokens: 393216 },
    ],
    note: "已预填 deepseek-flash 与 deepseek-v4-pro 模型能力（1M 上下文、384K 最大输出），可在「模型能力」步骤修改；Target 可套用 DeepSeek 预设计费（高峰/低峰分时计费，CNY）。",
  },
  {
    id: "google",
    name: "google",
    displayName: "Google Gemini",
    baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
    envName: "GEMINI_API_KEY",
  },
  {
    id: "openrouter",
    name: "openrouter",
    displayName: "OpenRouter",
    baseUrl: "https://openrouter.ai/api/v1",
    envName: "OPENROUTER_API_KEY",
    note: "上游模型名通常带厂商前缀，如 openai/gpt-4o-mini。",
  },
  {
    id: "groq",
    name: "groq",
    displayName: "Groq",
    baseUrl: "https://api.groq.com/openai/v1",
    envName: "GROQ_API_KEY",
  },
  {
    id: "xai",
    name: "xai",
    displayName: "xAI",
    baseUrl: "https://api.x.ai/v1",
    envName: "XAI_API_KEY",
  },
  {
    id: "mistral",
    name: "mistral",
    displayName: "Mistral",
    baseUrl: "https://api.mistral.ai/v1",
    envName: "MISTRAL_API_KEY",
  },
  {
    id: "moonshotai",
    name: "moonshotai",
    displayName: "Moonshot AI（Kimi）",
    baseUrl: "https://api.moonshot.ai/v1",
    envName: "MOONSHOT_API_KEY",
    note: "中国区可改用 https://api.moonshot.cn/v1。",
  },
  {
    id: "together",
    name: "together",
    displayName: "Together AI",
    baseUrl: "https://api.together.ai/v1",
    envName: "TOGETHER_API_KEY",
  },
  {
    id: "cerebras",
    name: "cerebras",
    displayName: "Cerebras",
    baseUrl: "https://api.cerebras.ai/v1",
    envName: "CEREBRAS_API_KEY",
  },
  {
    id: "nvidia",
    name: "nvidia",
    displayName: "NVIDIA NIM",
    baseUrl: "https://integrate.api.nvidia.com/v1",
    envName: "NVIDIA_API_KEY",
  },
];

const CUSTOM_PRESET: ProviderPreset = {
  id: "custom",
  name: "",
  displayName: "自定义",
  baseUrl: "",
  envName: "",
};

const EDIT_STEPS = [
  { label: "基础信息" },
  { label: "接入凭证" },
  { label: "模型能力" },
  { label: "确认保存" },
];

const CREATE_STEPS = [
  { label: "选择预设" },
  { label: "基础信息" },
  { label: "接入凭证" },
  { label: "模型能力" },
  { label: "确认保存" },
];

function initialDraft(provider: ProviderView | null): Draft {
  if (!provider) {
    return {
      name: "",
      displayName: "",
      baseUrl: "",
      apiKey: "",
      enabled: true,
      clearKey: false,
      models: [emptyModelDraft()],
    };
  }
  return {
    name: provider.name,
    displayName: provider.displayName ?? "",
    baseUrl: provider.baseUrl,
    apiKey: "",
    enabled: provider.enabled,
    clearKey: false,
    models: modelsFromProvider(provider),
  };
}

export default function ProviderFlow({ mode, provider, toast, onSaved, onClose }: Props) {
  const isEdit = mode === "edit";
  const steps = isEdit ? EDIT_STEPS : CREATE_STEPS;
  const hasPresetStep = !isEdit;
  const basicStep = hasPresetStep ? 1 : 0;
  const credentialStep = basicStep + 1;
  const modelStep = credentialStep + 1;
  const confirmStep = modelStep + 1;
  const [draft, setDraft] = useState<Draft>(() => initialDraft(provider));
  const [presetId, setPresetId] = useState<string | null>(null);
  const [step, setStep] = useState(0);
  const [maxStep, setMaxStep] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const selectedPreset = PRESETS.find((p) => p.id === presetId) ?? null;
  const activePreset = presetId === "custom" ? CUSTOM_PRESET : selectedPreset;

  function patch(partial: Partial<Draft>) {
    setDraft((cur) => ({ ...cur, ...partial }));
    setError(null);
  }

  function patchModel(index: number, partial: Partial<ModelDraft>) {
    setDraft((cur) => ({
      ...cur,
      models: cur.models.map((model, i) => (i === index ? { ...model, ...partial } : model)),
    }));
    setError(null);
  }

  function toggleModelImage(index: number) {
    setDraft((cur) => ({
      ...cur,
      models: cur.models.map((model, i) =>
        i === index ? { ...model, input: normalizeModelInput(!model.input.includes("image")) } : model,
      ),
    }));
    setError(null);
  }

  function addModel() {
    setDraft((cur) => {
      if (cur.models.length >= MAX_PROVIDER_MODELS) return cur;
      return { ...cur, models: [...cur.models, emptyModelDraft()] };
    });
    setError(null);
  }

  function removeModel(index: number) {
    setDraft((cur) => {
      if (cur.models.length <= 1) return cur;
      return { ...cur, models: cur.models.filter((_, i) => i !== index) };
    });
    setError(null);
  }

  function validateModels(): string | null {
    if (draft.models.length < 1) return "至少配置一个模型";
    if (draft.models.length > MAX_PROVIDER_MODELS) return `最多配置 ${MAX_PROVIDER_MODELS} 个模型`;
    const seen = new Set<string>();
    for (let i = 0; i < draft.models.length; i += 1) {
      const model = draft.models[i];
      const prefix = `模型 ${i + 1}`;
      const name = model.name.trim();
      if (!name) return `${prefix}：模型名不能为空`;
      if (name.length > 128) return `${prefix}：模型名最长为 128 个字符`;
      if (seen.has(name)) return `${prefix}：模型名「${name}」重复，请保持同一 Provider 内唯一`;
      seen.add(name);
      if (parsePositiveInt(model.contextWindow, 10000000) === null) {
        return `${prefix}：contextWindow 必须是 1–10000000 的整数`;
      }
      if (parsePositiveInt(model.maxTokens, 1000000) === null) {
        return `${prefix}：maxTokens 必须是 1–1000000 的整数`;
      }
    }
    return null;
  }

  function applyPreset(id: string) {
    const previousPreset = PRESETS.find((p) => p.id === presetId);
    if (id === "custom") {
      setDraft((cur) => {
        const matchesPrev =
          !!previousPreset &&
          cur.name === previousPreset.name &&
          cur.displayName === previousPreset.displayName &&
          cur.baseUrl === previousPreset.baseUrl;
        const keepModels = !previousPreset?.models || !modelsMatchPreset(cur.models, previousPreset.models);
        return {
          ...cur,
          ...(matchesPrev ? { name: "", displayName: "", baseUrl: "" } : {}),
          ...(keepModels ? {} : { models: [emptyModelDraft()] }),
        };
      });
    } else {
      const preset = PRESETS.find((p) => p.id === id);
      if (!preset) return;
      setDraft((cur) => {
        let models = cur.models;
        if (preset.models) {
          models = modelDraftsFromModels(preset.models);
        } else if (previousPreset?.models && modelsMatchPreset(cur.models, previousPreset.models)) {
          models = [emptyModelDraft()];
        }
        return { ...cur, name: preset.name, displayName: preset.displayName, baseUrl: preset.baseUrl, models };
      });
    }
    setPresetId(id);
    setError(null);
  }

  function validateStep(index: number): string | null {
    if (hasPresetStep && index === 0) {
      return presetId ? null : "请选择一个服务商预设（或选择「自定义」）";
    }
    if (index === basicStep) {
      const name = draft.name.trim();
      if (!name) return "Provider 的 name 不能为空";
      if (name.length > 64) return "Provider 的 name 最长为 64 个字符";
      const baseUrl = draft.baseUrl.trim();
      if (!baseUrl) return "Base URL 不能为空";
      if (!/^https?:\/\//.test(baseUrl)) return "Base URL 必须以 http:// 或 https:// 开头";
      return null;
    }
    if (index === credentialStep && !isEdit && !draft.apiKey.trim()) {
      return "创建 Provider 时必须填写 API Key";
    }
    if (index === modelStep) return validateModels();
    return null;
  }

  function goNext() {
    if (step < steps.length - 1) {
      const msg = validateStep(step);
      if (msg) {
        setError(msg);
        return;
      }
      setError(null);
      const next = step + 1;
      setStep(next);
      setMaxStep((m) => Math.max(m, next));
      return;
    }
    void submit();
  }

  async function submit() {
    for (let i = 0; i < confirmStep; i += 1) {
      const msg = validateStep(i);
      if (msg) {
        setStep(i);
        setError(msg);
        return;
      }
    }
    const models = buildModels(draft.models);
    setBusy(true);
    setError(null);
    try {
      if (!isEdit) {
        await api.createProvider({
          name: draft.name.trim(),
          displayName: draft.displayName.trim() || undefined,
          baseUrl: draft.baseUrl.trim(),
          apiKey: draft.apiKey.trim(),
          models,
          enabled: draft.enabled,
        });
        await onSaved("Provider 已创建");
        return;
      }
      if (!provider) throw new Error("Provider 不存在或已被删除");
      const body: {
        name: string;
        displayName: string;
        baseUrl: string;
        enabled: boolean;
        models: ProviderModelView[];
        apiKey?: string;
      } = {
        name: draft.name.trim(),
        displayName: draft.displayName.trim(),
        baseUrl: draft.baseUrl.trim(),
        enabled: draft.enabled,
        models,
      };
      if (draft.clearKey) body.apiKey = "";
      else if (draft.apiKey.trim()) body.apiKey = draft.apiKey.trim();
      await api.updateProvider(provider.id, body);
      await onSaved("Provider 已更新");
    } catch (e) {
      const message = (e as Error).message;
      setError(message);
      toast(message, true);
    } finally {
      setBusy(false);
    }
  }

  const keyState = !isEdit
    ? "保存后加密存储，不再回显"
    : draft.clearKey
      ? "保存后清空"
      : draft.apiKey.trim()
        ? "保存后替换为新 Key"
        : provider?.hasApiKey
          ? "保持现有 Key"
          : "保持未配置";

  const modelsReview = (
    <span style={{ display: "flex", flexDirection: "column", gap: 4 }}>
      {draft.models.map((model, index) => (
        <span key={index}>
          <span className="mono">{model.name.trim() || "未命名模型"}</span>
          <span className="hint"> · {modelDraftCapability(model)}</span>
        </span>
      ))}
    </span>
  );

  const reviewItems: ReviewItem[] = isEdit
    ? [
        { label: "Provider 标识", value: draft.name.trim(), mono: true },
        { label: "显示名称", value: draft.displayName.trim() || "—" },
        { label: "Base URL", value: draft.baseUrl.trim(), mono: true, wide: true },
        { label: "API Key", value: keyState, wide: true },
        { label: "模型能力", value: modelsReview, wide: true },
        { label: "状态", value: draft.enabled ? "启用" : "停用" },
      ]
    : [
        { label: "服务商预设", value: activePreset ? activePreset.displayName : "未选择" },
        { label: "状态", value: draft.enabled ? "启用" : "停用" },
        { label: "Provider 标识", value: draft.name.trim(), mono: true },
        { label: "显示名称", value: draft.displayName.trim() || "—" },
        { label: "Base URL", value: draft.baseUrl.trim(), mono: true, wide: true },
        { label: "API Key", value: keyState, wide: true },
        { label: "模型能力", value: modelsReview, wide: true },
      ];

  return (
    <FlowModal
      eyebrow="PROVIDER · 上游模型服务商"
      title={isEdit ? "编辑 Provider" : "新建 Provider"}
      subtitle={isEdit ? `provider · ${provider?.name ?? ""}` : undefined}
      steps={steps}
      step={step}
      maxStep={maxStep}
      onStepClick={(i) => {
        setError(null);
        setStep(i);
      }}
      onClose={onClose}
      onBack={() => {
        setError(null);
        setStep((s) => Math.max(0, s - 1));
      }}
      onNext={goNext}
      nextLabel={step === steps.length - 1 ? (isEdit ? "保存修改" : "创建 Provider") : "下一步"}
      busy={busy}
      size="lg"
    >
      <FlowAlert message={error} />
      {hasPresetStep && step === 0 && (
        <div className="flow-step-pane">
          <div className="preset-grid" role="radiogroup" aria-label="服务商预设">
            {PRESETS.map((p) => (
              <label key={p.id} className={`preset-card${presetId === p.id ? " selected" : ""}`}>
                <input
                  type="radio"
                  name="provider-preset"
                  value={p.id}
                  checked={presetId === p.id}
                  onChange={() => applyPreset(p.id)}
                />
                <span className="preset-main">
                  <span className="preset-name">{p.displayName}</span>
                  <span className="preset-url mono">{p.baseUrl.replace(/^https?:\/\//, "")}</span>
                </span>
              </label>
            ))}
            <label className={`preset-card${presetId === "custom" ? " selected" : ""}`}>
              <input
                type="radio"
                name="provider-preset"
                value="custom"
                checked={presetId === "custom"}
                onChange={() => applyPreset("custom")}
              />
              <span className="preset-main">
                <span className="preset-name">自定义</span>
                <span className="preset-url">手动填写 Base URL</span>
              </span>
            </label>
          </div>
          {activePreset ? (
            <div className="preset-detail">
              {activePreset.id === "custom" ? (
                <div className="hint">手动填写 Base URL，适用于自建网关、代理或未列出的 OpenAI 兼容服务。</div>
              ) : (
                <>
                  <div className="preset-detail-row">
                    <span className="preset-detail-k">Base URL</span>
                    <span className="mono">{activePreset.baseUrl}</span>
                  </div>
                  <div className="preset-detail-row">
                    <span className="preset-detail-k">环境变量参考</span>
                    <span className="mono">{activePreset.envName}</span>
                  </div>
                  {activePreset.note && <div className="hint">{activePreset.note}</div>}
                </>
              )}
            </div>
          ) : null}
          <div className="hint">
            仅支持 OpenAI 兼容端点；Anthropic 原生 Messages 协议不在支持范围。
          </div>
        </div>
      )}
      {step === basicStep && (
        <div className="flow-step-pane">
          {hasPresetStep && activePreset && activePreset.id !== "custom" && (
            <div className="preset-applied">
              <span className="preset-applied-k">已套用预设</span>
              <span className="preset-applied-v">{activePreset.displayName}</span>
            </div>
          )}
          <div className="form-grid">
            <div className="field">
              <label htmlFor="provider-name">name（唯一标识）</label>
              <input
                id="provider-name"
                className="input mono"
                value={draft.name}
                placeholder="如 provider-a"
                onChange={(e) => patch({ name: e.target.value })}
              />
              <div className="hint">1–64 字符，全局唯一。</div>
            </div>
            <div className="field">
              <label htmlFor="provider-display">显示名称</label>
              <input
                id="provider-display"
                className="input"
                value={draft.displayName}
                placeholder="展示用名称（可选）"
                onChange={(e) => patch({ displayName: e.target.value })}
              />
              <div className="hint">列表中优先展示；留空显示 name。</div>
            </div>
            <div className="field span-2">
              <label htmlFor="provider-base">Base URL</label>
              <input
                id="provider-base"
                className="input mono"
                value={draft.baseUrl}
                placeholder="https://api.example.com/v1"
                onChange={(e) => patch({ baseUrl: e.target.value })}
              />
              <div className="hint">以 http:// 或 https:// 开头；保存时去除末尾 /。</div>
            </div>
          </div>
        </div>
      )}
      {step === credentialStep && (
        <div className="flow-step-pane">
          {isEdit ? (
            <div className={`credential-state ${provider?.hasApiKey ? "ok" : "warn"}`}>
              <span className="credential-state-k">当前凭证状态</span>
              <span className="credential-state-v">API Key {provider?.hasApiKey ? "已配置" : "未配置"}</span>
              <span className="hint">已保存的 Key 不回显；留空保持原值。</span>
            </div>
          ) : (
            activePreset &&
            activePreset.id !== "custom" && (
              <div className="preset-applied">
                <span className="preset-applied-k">服务商</span>
                <span className="preset-applied-v">{activePreset.displayName}</span>
              </div>
            )
          )}
          <div className="field">
            <label htmlFor="provider-key">API Key</label>
            <input
              id="provider-key"
              className="input mono"
              type="password"
              autoComplete="new-password"
              value={draft.apiKey}
              placeholder={isEdit ? "留空则保持现有 API Key" : "必填，保存后不再回显"}
              disabled={isEdit && draft.clearKey}
              onChange={(e) => patch({ apiKey: e.target.value })}
            />
            {isEdit ? (
              <label className="check-row">
                <input
                  type="checkbox"
                  checked={draft.clearKey}
                  onChange={(e) => patch({ clearKey: e.target.checked, apiKey: e.target.checked ? "" : draft.apiKey })}
                />
                <span>清空已保存的 API Key（保存后生效）</span>
              </label>
            ) : (
              <div className="hint">保存后不再展示明文。</div>
            )}
          </div>
          <div className="check-card">
            <label className="check-row">
              <input
                type="checkbox"
                checked={draft.enabled}
                onChange={(e) => patch({ enabled: e.target.checked })}
              />
              <span>启用该 Provider</span>
            </label>
            <div className="hint">停用后保留配置，可随时重新启用。</div>
          </div>
        </div>
      )}
      {step === modelStep && (
        <div className="flow-step-pane">
          {activePreset?.id === "deepseek" && (
            <div className="flow-note">
              已按 DeepSeek 预设预填模型能力：deepseek-flash（文本 / 图片，1M 上下文，384K 最大输出）与 deepseek-v4-pro（文本，1M 上下文，384K 最大输出），可在此修改；Target 可套用 DeepSeek 预设计费（高峰/低峰分时计费，CNY）。
            </div>
          )}
          <div className="model-list-head">
            <div>
              <div className="mini-title">Provider 模型能力</div>
              <div className="hint">每个条目对应一个上游模型；Target 的 upstreamModel 从这里选择。</div>
            </div>
            <button
              type="button"
              className="btn ghost sm"
              onClick={addModel}
              disabled={busy || draft.models.length >= MAX_PROVIDER_MODELS}
            >
              + 添加模型
            </button>
          </div>
          <div className="model-list">
            {draft.models.map((model, index) => (
              <div className="model-entry" key={index}>
                <div className="model-entry-head">
                  <span className="model-entry-index mono" aria-hidden="true">
                    {String(index + 1).padStart(2, "0")}
                  </span>
                  <span className="mini-title">模型 {index + 1}</span>
                  <span className="spacer" />
                  <button
                    type="button"
                    className="btn danger sm"
                    onClick={() => removeModel(index)}
                    disabled={busy || draft.models.length <= 1}
                  >
                    移除
                  </button>
                </div>
                <div className="form-grid">
                  <div className="field span-2">
                    <label htmlFor={`provider-model-name-${index}`}>模型名 name（上游 upstreamModel）</label>
                    <input
                      id={`provider-model-name-${index}`}
                      className="input mono"
                      value={model.name}
                      placeholder="如 gpt-4o-mini / deepseek-chat"
                      onChange={(e) => patchModel(index, { name: e.target.value })}
                    />
                    <div className="hint">1–128 字符，同一 Provider 内唯一；需与上游接口实际接收的模型名一致。</div>
                  </div>
                  <div className="field">
                    <label>输入模态 input</label>
                    <div className="row wrap" style={{ gap: 12 }}>
                      <label className="check-row">
                        <input type="checkbox" checked readOnly disabled />
                        <span>文本 <span className="mono hint">text</span>（必选）</span>
                      </label>
                      <label className="check-row">
                        <input
                          type="checkbox"
                          checked={model.input.includes("image")}
                          onChange={() => toggleModelImage(index)}
                        />
                        <span>图片 <span className="mono hint">image</span></span>
                      </label>
                    </div>
                    <div className="hint">仅当模型支持图片输入时勾选 image。</div>
                  </div>
                  <div className="field">
                    <label htmlFor={`provider-model-context-${index}`}>上下文窗口 contextWindow</label>
                    <input
                      id={`provider-model-context-${index}`}
                      className="input mono"
                      inputMode="numeric"
                      value={model.contextWindow}
                      placeholder={DEFAULT_MODEL_CONTEXT_WINDOW}
                      onChange={(e) => patchModel(index, { contextWindow: e.target.value })}
                    />
                    <div className="hint">1–10000000 的整数，缺省 {DEFAULT_MODEL_CONTEXT_WINDOW}。</div>
                  </div>
                  <div className="field">
                    <label htmlFor={`provider-model-max-${index}`}>最大输出 Tokens maxTokens</label>
                    <input
                      id={`provider-model-max-${index}`}
                      className="input mono"
                      inputMode="numeric"
                      value={model.maxTokens}
                      placeholder={DEFAULT_MODEL_MAX_TOKENS}
                      onChange={(e) => patchModel(index, { maxTokens: e.target.value })}
                    />
                    <div className="hint">1–1000000 的整数，缺省 {DEFAULT_MODEL_MAX_TOKENS}。</div>
                  </div>
                </div>
              </div>
            ))}
          </div>
          {isEdit && provider && provider.models.length > 0 && (
            <div className="hint">保存时整体替换模型列表；被 Target 引用的模型不可移除。</div>
          )}
        </div>
      )}
      {step === confirmStep && (
        <div className="flow-step-pane">
          <ReviewGrid items={reviewItems} />
        </div>
      )}
    </FlowModal>
  );
}
