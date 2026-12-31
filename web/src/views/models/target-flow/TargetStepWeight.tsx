import { WEIGHT_PRESETS } from "./draft";
import type { Draft, PreviewSegment } from "./types";

export function TargetStepWeight({
  draft,
  patch,
  weightOk,
  previewTotal,
  draftShare,
  previewSegments,
  showPreviewBar,
  draftActive,
}: {
  draft: Draft;
  patch: (partial: Partial<Draft>) => void;
  weightOk: boolean;
  previewTotal: number;
  draftShare: number;
  previewSegments: PreviewSegment[];
  showPreviewBar: boolean;
  draftActive: boolean;
}) {
  return (
    <div className="weight-editor">
      <div className="field">
        <label htmlFor="target-weight">权重（0–1000000 的整数）</label>
        <div className="weight-input-row">
          <input
            id="target-weight"
            className="input weight-input"
            type="number"
            min={0}
            max={1000000}
            step={1}
            value={draft.weight}
            onChange={(e) => patch({ weight: e.target.value })}
          />
          <div className="weight-presets" role="group" aria-label="常用权重">
            {WEIGHT_PRESETS.map((value) => (
              <button
                type="button"
                key={value}
                className={`chip${draft.weight === String(value) ? " active" : ""}`}
                onClick={() => patch({ weight: String(value) })}
              >
                {value}
              </button>
            ))}
          </div>
        </div>
        <div className="hint">启用的 Target 共享权重池，按权重比例分流。</div>
      </div>
      <div className="weight-preview">
        <div className="weight-preview-head">
          <span className="weight-preview-title">分流预览</span>
          <span className="hint">
            {!draft.enabled
              ? "该 Target 已停用，不参与分流预览"
              : !weightOk
                ? "权重需为 0–1000000 的整数"
                : previewTotal > 0
                  ? `保存后启用权重合计 ${previewTotal}，该 Target 占 ${draftShare}%`
                  : "保存后启用权重合计为 0，暂不分流"}
          </span>
        </div>
        {showPreviewBar ? (
          <>
            <div className="weight-bar">
              {previewSegments.map((seg) => (
                <span
                  key={seg.key}
                  className={`weight-seg seg-${seg.tone}${seg.isSelf ? " self" : ""}`}
                  style={{ flexGrow: seg.weight, flexBasis: 0 }}
                  title={`${seg.label} · ${seg.model} · effort ${seg.effort} · 权重 ${seg.weight}`}
                />
              ))}
            </div>
            <div className="weight-legend">
              {previewSegments.map((seg) => (
                <span key={seg.key} className={`weight-legend-item${seg.isSelf ? " self" : ""}`}>
                  <i className={`swatch seg-${seg.tone}`} />
                  <span>{seg.label}</span>
                  <span className="mono weight-legend-model">{seg.model}</span>
                  <span className="hint">effort {seg.effort}</span>
                  <strong>{seg.share}%</strong>
                  <span className="hint">权重 {seg.weight}</span>
                </span>
              ))}
            </div>
          </>
        ) : (
          <div className="weight-empty">
            {draftActive && weightOk
              ? "该 Target 权重为 0 或尚无其他启用权重，流量不会分配到任何 Target。"
              : "当前没有可分配的启用权重；启用该 Target 并填写大于 0 的权重后会显示分流占比。"}
          </div>
        )}
      </div>
      <div className="check-card">
        <label className="check-row">
          <input
            type="checkbox"
            checked={draft.enabled}
            onChange={(e) => patch({ enabled: e.target.checked })}
          />
          <span>启用该 Target（参与权重分流）</span>
        </label>
        <div className="hint">停用后保留配置与价格，不参与分流。</div>
      </div>
    </div>
  );
}
