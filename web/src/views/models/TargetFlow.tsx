import {
  EFFORT_LEVELS,
  type EffortLevel,
  type ProviderView,
  type TargetView,
} from "../../api";
import FlowModal from "../../components/FlowModal";
import { FlowAlert, modelCapabilitySummary } from "./shared";
import { HolidaySyncBox } from "./target-flow/HolidaySyncBox";
import { ScheduleWindowList } from "./target-flow/ScheduleWindowList";
import { TargetStepReview } from "./target-flow/TargetStepReview";
import { TargetStepWeight } from "./target-flow/TargetStepWeight";
import { WeekdayChips } from "./target-flow/WeekdayChips";
import { presetLabel } from "./target-flow/pricing";
import { useTargetFlow } from "./target-flow/useTargetFlow";

interface Props {
  mode: "create" | "edit";
  modelName: string;
  target: TargetView | null;
  targets: TargetView[];
  providers: ProviderView[];
  toast: (msg: string, err?: boolean) => void;
  onSaved: (message: string) => void | Promise<void>;
  onClose: () => void;
}

export default function TargetFlow({ mode, modelName, target, targets, providers, toast, onSaved, onClose }: Props) {
  const {
    isEdit,
    STEPS,
    draft,
    step,
    maxStep,
    error,
    busy,
    presets,
    holidayCalendar,
    holidayCalendarLoading,
    holidayCalendarError,
    selectedProvider,
    selectedModel,
    matchedPreset,
    selectedPreset,
    holidayTokens,
    offsetOptions,
    presetHint,
    providerReview,
    weightOk,
    previewTotal,
    draftShare,
    previewSegments,
    showPreviewBar,
    draftActive,
    setStep,
    setError,
    patch,
    patchPricing,
    toggleAutoHolidays,
    changeProvider,
    changeUpstreamModel,
    selectPreset,
    toggleWeekday,
    addWindow,
    removeWindow,
    patchWindow,
    loadHolidayCalendar,
    goNext,
  } = useTargetFlow({ mode, target, targets, providers, toast, onSaved });

  return (
    <FlowModal
      eyebrow="TARGET · 权重路由节点"
      title={isEdit ? "编辑 Target" : "添加 Target"}
      subtitle={isEdit ? `${modelName} · ${target?.upstreamModel ?? ""}` : modelName}
      steps={STEPS}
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
      nextLabel={step === STEPS.length - 1 ? (isEdit ? "保存修改" : "添加 Target") : "下一步"}
      busy={busy}
      size="lg"
    >
      <FlowAlert message={error} />
      {step === 0 && (
        <div className="flow-step-pane">
          <div className="field">
            <label>Provider</label>
            {providers.length === 0 ? (
              <div className="flow-note">还没有 Provider，请先关闭本窗口并新建 Provider。</div>
            ) : (
              <div className="choice-grid" role="radiogroup" aria-label="Provider">
                {providers.map((p) => (
                  <label key={p.id} className={`choice-card${draft.providerId === String(p.id) ? " selected" : ""}`}>
                    <input
                      type="radio"
                      name="target-provider"
                      value={p.id}
                      checked={draft.providerId === String(p.id)}
                      onChange={() => changeProvider(p)}
                    />
                    <span className="choice-main">
                      <span className="choice-title">{p.displayName || p.name}</span>
                      <span className="choice-sub">
                        <span className="mono">{p.name}</span> · <span className="mono">{p.baseUrl}</span>
                      </span>
                    </span>
                    <span className="choice-badges">
                      {p.enabled && p.hasApiKey && <span className="badge sent">可用</span>}
                      {!p.enabled && <span className="badge queued">已停用</span>}
                      {!p.hasApiKey && <span className="badge queued">未配置 Key</span>}
                    </span>
                  </label>
                ))}
              </div>
            )}
            <div className="hint">停用或未配置 Key 的 Provider 可保存，但恢复后才可用。</div>
          </div>
          {selectedProvider && (
            <>
              <div className="field">
                <label htmlFor="target-upstream">upstreamModel</label>
                {selectedProvider.models.length === 0 ? (
                  <div className="flow-note">该 Provider 尚未配置模型能力，请先添加模型。</div>
                ) : (
                  <select
                    id="target-upstream"
                    className="input mono"
                    value={draft.upstreamModel}
                    onChange={(e) => changeUpstreamModel(e.target.value)}
                  >
                    {selectedProvider.models.map((model) => (
                      <option key={model.name} value={model.name}>{model.name}</option>
                    ))}
                    {draft.upstreamModel && !selectedProvider.models.some((m) => m.name === draft.upstreamModel) && (
                      <option value={draft.upstreamModel}>{draft.upstreamModel}（未在 Provider 模型能力中配置）</option>
                    )}
                  </select>
                )}
                <div className="hint">上游接口实际接收的模型名；网关转发时把 {modelName} 替换为它。</div>
              </div>
              {selectedModel && (
                <div className="credential-state">
                  <span className="credential-state-k">模型能力</span>
                  <span className="credential-state-v mono">{selectedModel.name}</span>
                  <span className="hint">{modelCapabilitySummary(selectedModel)} Tokens</span>
                </div>
              )}
              {selectedProvider.models.length > 0 && !selectedModel && (
                <div className="flow-note">所选模型未在 Provider 模型能力中配置，请重新选择。</div>
              )}
            </>
          )}
          <div className="field">
            <label htmlFor="target-effort">effort</label>
            <select
              id="target-effort"
              className="input"
              value={draft.effort}
              onChange={(e) => patch({ effort: e.target.value as EffortLevel })}
            >
              {EFFORT_LEVELS.map((level) => (
                <option key={level} value={level}>{level}</option>
              ))}
            </select>
            <div className="hint">网关按命中的 Target 注入 effort；off 表示不注入，默认 medium。</div>
          </div>
        </div>
      )}
      {step === 1 && (
        <div className="flow-step-pane">
          <TargetStepWeight
            draft={draft}
            patch={patch}
            weightOk={weightOk}
            previewTotal={previewTotal}
            draftShare={draftShare}
            previewSegments={previewSegments}
            showPreviewBar={showPreviewBar}
            draftActive={draftActive}
          />
        </div>
      )}
      {step === 2 && (
        <div className="flow-step-pane">
          <div className="pricing-preset-bar">
            <div className="pricing-preset-row">
              <div className="field pricing-preset-field">
                <label htmlFor="target-pricing-preset">计费预设</label>
                <select
                  id="target-pricing-preset"
                  className="input pricing-preset-select"
                  value={draft.presetId ?? ""}
                  onChange={(e) => selectPreset(e.target.value)}
                  disabled={presets.length === 0}
                >
                  <option value="">手动填写</option>
                  {presets.map((preset) => (
                    <option key={preset.id} value={preset.id}>
                      {presetLabel(preset)}
                    </option>
                  ))}
                </select>
              </div>
              {matchedPreset && (
                <span className={`badge ${selectedPreset?.id === matchedPreset.id ? "sent" : "queued"}`}>
                  {selectedPreset?.id === matchedPreset.id ? "已套用匹配预设" : "检测到匹配预设"}
                </span>
              )}
              {draft.pricingTouched && <span className="badge unbound">手动调整</span>}
            </div>
            <div className="hint">{presetHint}</div>
            {selectedPreset && (selectedPreset.note || selectedPreset.sourceUrl) && (
              <div className="preset-detail">
                {selectedPreset.note && <div className="hint">{selectedPreset.note}</div>}
                {selectedPreset.sourceUrl && (
                  <div className="preset-detail-row">
                    <span className="preset-detail-k">价格来源</span>
                    <a className="preset-source mono" href={selectedPreset.sourceUrl} target="_blank" rel="noreferrer">
                      {selectedPreset.sourceUrl}
                    </a>
                  </div>
                )}
              </div>
            )}
          </div>

          <div className="price-section">
            <div className="price-section-head">
              <span className="mini-title">低峰时段价格</span>
              <span className="hint">低峰（空闲）时段价格，单位：每百万 token；未启用分时计费时全时段按此价格计费。</span>
            </div>
            <div className="form-grid">
              <div className="field">
                <label htmlFor="target-input-price">低峰输入价格（每百万 token）</label>
                <input
                  id="target-input-price"
                  className="input"
                  type="number"
                  min={0}
                  step="any"
                  value={draft.inputPrice}
                  placeholder="留空表示未配置"
                  onChange={(e) => patchPricing({ inputPrice: e.target.value })}
                />
              </div>
              <div className="field">
                <label htmlFor="target-output-price">低峰输出价格（每百万 token）</label>
                <input
                  id="target-output-price"
                  className="input"
                  type="number"
                  min={0}
                  step="any"
                  value={draft.outputPrice}
                  placeholder="留空表示未配置"
                  onChange={(e) => patchPricing({ outputPrice: e.target.value })}
                />
              </div>
              <div className="field">
                <label htmlFor="target-cache-creation-price">低峰缓存创建价格（每百万 token）</label>
                <input
                  id="target-cache-creation-price"
                  className="input"
                  type="number"
                  min={0}
                  step="any"
                  value={draft.cacheCreationPrice}
                  placeholder="留空按低峰输入价格计费"
                  onChange={(e) => patchPricing({ cacheCreationPrice: e.target.value })}
                />
              </div>
              <div className="field">
                <label htmlFor="target-cache-read-price">低峰缓存读取价格（每百万 token）</label>
                <input
                  id="target-cache-read-price"
                  className="input"
                  type="number"
                  min={0}
                  step="any"
                  value={draft.cacheReadPrice}
                  placeholder="留空按低峰输入价格计费"
                  onChange={(e) => patchPricing({ cacheReadPrice: e.target.value })}
                />
              </div>
            </div>
            <div className="hint">
              缓存创建/读取留空时按低峰输入价格计费；高峰时段未配置高峰价格的维度沿用低峰价格。
            </div>
          </div>

          <div className="check-card">
            <label className="check-row">
              <input
                id="target-peak-toggle"
                type="checkbox"
                checked={draft.scheduleEnabled}
                onChange={(e) => patchPricing({ scheduleEnabled: e.target.checked })}
              />
              <span>启用高峰/低峰分时计费（高峰时段规则）</span>
            </label>
            <div className="hint">
              开启后，落在高峰时段规则内的请求按高峰价格计费（未配置的维度沿用低峰价格），其余时段按低峰价格计费；关闭后全时段按低峰价格计费。
            </div>
          </div>

          {draft.scheduleEnabled && (
            <>
              <div className="price-section">
                <div className="price-section-head">
                  <span className="mini-title">高峰时段价格</span>
                  <span className="hint">高峰时段价格，单位：每百万 token；留空沿用低峰价格。</span>
                </div>
                <div className="form-grid">
                  <div className="field">
                    <label htmlFor="target-peak-input-price">高峰输入价格（每百万 token）</label>
                    <input
                      id="target-peak-input-price"
                      className="input"
                      type="number"
                      min={0}
                      step="any"
                      value={draft.peakInputPrice}
                      placeholder="留空沿用低峰价格"
                      onChange={(e) => patchPricing({ peakInputPrice: e.target.value })}
                    />
                  </div>
                  <div className="field">
                    <label htmlFor="target-peak-output-price">高峰输出价格（每百万 token）</label>
                    <input
                      id="target-peak-output-price"
                      className="input"
                      type="number"
                      min={0}
                      step="any"
                      value={draft.peakOutputPrice}
                      placeholder="留空沿用低峰价格"
                      onChange={(e) => patchPricing({ peakOutputPrice: e.target.value })}
                    />
                  </div>
                  <div className="field">
                    <label htmlFor="target-peak-cache-creation-price">高峰缓存创建价格（每百万 token）</label>
                    <input
                      id="target-peak-cache-creation-price"
                      className="input"
                      type="number"
                      min={0}
                      step="any"
                      value={draft.peakCacheCreationPrice}
                      placeholder="留空沿用低峰缓存价格"
                      onChange={(e) => patchPricing({ peakCacheCreationPrice: e.target.value })}
                    />
                  </div>
                  <div className="field">
                    <label htmlFor="target-peak-cache-read-price">高峰缓存读取价格（每百万 token）</label>
                    <input
                      id="target-peak-cache-read-price"
                      className="input"
                      type="number"
                      min={0}
                      step="any"
                      value={draft.peakCacheReadPrice}
                      placeholder="留空沿用低峰缓存价格"
                      onChange={(e) => patchPricing({ peakCacheReadPrice: e.target.value })}
                    />
                  </div>
                </div>
                <div className="hint">
                  高峰缓存创建/读取留空时沿用对应低峰缓存价格；低峰缓存价格也未配置时按有效输入价格计费（高峰输入价格优先，其次低峰输入价格）。
                </div>
              </div>

              <div className="price-section">
                <div className="price-section-head">
                  <span className="mini-title">高峰时段规则</span>
                  <span className="hint">按本地时间判定；命中星期、落在任一时间段且非节假日即为高峰时段。</span>
                </div>
                <div className="form-grid">
                  <div className="field">
                    <label htmlFor="target-peak-utc-offset">时区</label>
                    <select
                      id="target-peak-utc-offset"
                      className="input"
                      value={draft.utcOffsetMinutes}
                      onChange={(e) => patchPricing({ utcOffsetMinutes: e.target.value })}
                    >
                      {offsetOptions.map((option) => (
                        <option key={option.value} value={option.value}>
                          {option.label}
                        </option>
                      ))}
                    </select>
                    <div className="hint">本地时间 = UTC + 偏移；北京时间对应 UTC+08:00。</div>
                  </div>
                  <div className="field">
                    <label>星期</label>
                    <WeekdayChips weekdays={draft.weekdays} onToggle={toggleWeekday} />
                    <div className="hint">至少选择一天；周一至周六为 1–6，周日为 0。</div>
                  </div>
                </div>
                <div className="field">
                  <label>时间段（本地时间）</label>
                  <ScheduleWindowList
                    windows={draft.windows}
                    onPatch={patchWindow}
                    onRemove={removeWindow}
                    onAdd={addWindow}
                  />
                </div>
                <div className="field">
                  <label htmlFor={draft.autoHolidays ? undefined : "target-peak-holidays"}>
                    节假日（全天按低峰价格计费）
                  </label>
                  <label className="check-row">
                    <input
                      id="target-auto-holidays"
                      type="checkbox"
                      checked={draft.autoHolidays}
                      onChange={(e) => toggleAutoHolidays(e.target.checked)}
                    />
                    <span>自动同步中国法定节假日（从 holiday-cn 同步，每年自动更新，无需手动编辑）</span>
                  </label>
                  {draft.autoHolidays ? (
                    <HolidaySyncBox
                      calendar={holidayCalendar}
                      loading={holidayCalendarLoading}
                      onRefresh={() => void loadHolidayCalendar(true)}
                    />
                  ) : (
                    <textarea
                      id="target-peak-holidays"
                      className="textarea"
                      rows={4}
                      value={draft.holidays}
                      placeholder="YYYY-MM-DD，每行一个或用逗号/空格分隔；留空表示无节假日"
                      onChange={(e) => patchPricing({ holidays: e.target.value })}
                    />
                  )}
                  {holidayCalendarError && (
                    <div className="hint holiday-sync-warn">同步失败：{holidayCalendarError}</div>
                  )}
                  {!holidayCalendarError && holidayCalendar?.stale && holidayCalendar.error && (
                    <div className="hint holiday-sync-warn">
                      {holidayCalendar.fallback
                        ? "在线数据源暂不可用，当前使用内置回退列表；恢复后会自动更新。"
                        : "在线同步失败，已沿用上次同步结果；稍后会自动重试。"}
                    </div>
                  )}
                  <div className="hint">
                    {draft.autoHolidays
                      ? `由服务器定时从 holiday-cn 同步中国法定节假日并自动更新已保存的 Target，无需手动增补；当前 ${holidayTokens.length} 天。`
                      : `0–366 个合法的 YYYY-MM-DD 本地日期，列出的日期即使命中星期与时间段也按低峰价格计费；当前 ${holidayTokens.length} 天。`}
                  </div>
                </div>
              </div>
            </>
          )}

          <div className="price-section">
            <div className="price-section-head">
              <span className="mini-title">币种与价格版本</span>
              <span className="hint">低峰与高峰价格共用同一币种与价格版本。</span>
            </div>
            <div className="form-grid">
              <div className="field">
                <label htmlFor="target-currency">币种</label>
                <input
                  id="target-currency"
                  className="input"
                  value={draft.currency}
                  placeholder="USD"
                  onChange={(e) => patchPricing({ currency: e.target.value })}
                />
                <div className="hint">最长 8 个字符；留空默认 USD。</div>
              </div>
              <div className="field">
                <label htmlFor="target-price-version">priceVersion</label>
                <input
                  id="target-price-version"
                  className="input mono"
                  value={draft.priceVersion}
                  placeholder="如 v1（可选）"
                  onChange={(e) => patchPricing({ priceVersion: e.target.value })}
                />
                <div className="hint">最长 64 个字符。</div>
              </div>
            </div>
          </div>
        </div>
      )}
      {step === 3 && (
        <div className="flow-step-pane">
          <TargetStepReview
            modelName={modelName}
            providerReview={providerReview}
            draft={draft}
            selectedModel={selectedModel}
            selectedPreset={selectedPreset}
            weightOk={weightOk}
            previewTotal={previewTotal}
            draftShare={draftShare}
          />
        </div>
      )}
    </FlowModal>
  );
}
