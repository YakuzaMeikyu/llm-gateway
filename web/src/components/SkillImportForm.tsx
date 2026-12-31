import { useId, useRef, useState } from "react";
import FormDialog from "./FormDialog";

interface Props {
  heading: string;
  submitLabel: string;
  onImport: (file: File) => Promise<void>;
  onCancel: () => void;
}

const MAX_ARCHIVE_BYTES = 2 * 1024 * 1024;

function formatBytes(size: number): string {
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KiB`;
  return `${(size / (1024 * 1024)).toFixed(2)} MiB`;
}

export default function SkillImportForm({ heading, submitLabel, onImport, onCancel }: Props) {
  const baseId = useId();
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  function selectFile(next: File | null) {
    setFile(next);
    setError(null);
  }

  async function submit() {
    if (!file) {
      setError("请先选择要导入的压缩包");
      return;
    }
    if (file.size > MAX_ARCHIVE_BYTES) {
      setError(`压缩包大小为 ${formatBytes(file.size)}，超过 2 MiB 上限`);
      return;
    }
    setError(null);
    setSaving(true);
    try {
      await onImport(file);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <FormDialog eyebrow="SKILL · 压缩包导入" title={heading} busy={saving} onClose={onCancel}>
      <div className="cfg-form">
      <div className="field">
        <label htmlFor={`${baseId}-archive`}>压缩包文件</label>
        <div className="row wrap">
          <input
            ref={inputRef}
            id={`${baseId}-archive`}
            type="file"
            accept=".zip,.tar,.tar.gz,.tgz,application/zip,application/gzip,application/x-tar,application/octet-stream"
            onChange={(e) => selectFile(e.target.files?.[0] ?? null)}
            disabled={saving}
            style={{ display: "none" }}
          />
          <button
            type="button"
            className="btn sm"
            onClick={() => inputRef.current?.click()}
            disabled={saving}
          >
            选择压缩包
          </button>
          {file ? (
            <span className="hint">
              已选择：<span className="mono">{file.name}</span>（{formatBytes(file.size)}）
            </span>
          ) : (
            <span className="hint">尚未选择压缩包</span>
          )}
        </div>
      </div>
      <div className="hint">
        支持 .zip / .tar / .tar.gz / .tgz，单个压缩包不超过 2 MiB。包内需包含一个 SKILL.md（根目录或子目录），系统自动读取 frontmatter 填写名称/描述/分类/CLI 依赖，并把随包文件一起解压到技能目录。SKILL.md 的 frontmatter 还支持 version、changelog、cli_deps[].version、requirements、whenToUse、user-invocable、disable-model-invocation、metadata 字段。
      </div>
      {error && <div className="form-error" role="alert">{error}</div>}
      <div className="row wrap">
        <button className="btn primary sm" onClick={() => { void submit(); }} disabled={saving}>
          {saving ? "导入中…" : submitLabel}
        </button>
        <button className="btn ghost sm" onClick={onCancel} disabled={saving}>取消</button>
      </div>
      </div>
    </FormDialog>
  );
}
