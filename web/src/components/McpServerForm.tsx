import { useId, useState } from "react";
import { api } from "../api";
import FormDialog from "./FormDialog";

export interface McpFormSubmit {
  name: string;
  serverName: string;
  url: string;
  headers?: Record<string, string>;
  enabled: boolean;
}

export interface McpFormInitial extends McpFormSubmit {
  headersText: string;
}

interface Props {
  heading: string;
  initial: McpFormInitial;
  submitLabel: string;
  nameReadOnly?: boolean;
  headersHint: string;
  enabledLabel?: string;
  nameHint?: string;
  onSubmit: (value: McpFormSubmit) => Promise<void>;
  onCancel: () => void;
}

const SERVER_NAME_RE = /^[A-Za-z0-9_-]{1,32}$/;
const HEADER_NAME_RE = /^[A-Za-z0-9!#$%&'*+.^_`|~-]+$/;

export function parseHeaderLines(text: string): { headers?: Record<string, string>; error?: string } {
  const lines = text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  if (lines.length === 0) return {};
  const headers: Record<string, string> = {};
  for (const line of lines) {
    const idx = line.indexOf(":");
    if (idx <= 0) return { error: `Headers 行格式应为 Key: Value：${line}` };
    const key = line.slice(0, idx).trim();
    const value = line.slice(idx + 1).trim();
    if (!HEADER_NAME_RE.test(key)) return { error: `Header 名称无效：${key}` };
    if (!value) return { error: `Header ${key} 的值不能为空` };
    headers[key] = value;
  }
  return { headers };
}

export default function McpServerForm({
  heading,
  initial,
  submitLabel,
  nameReadOnly,
  headersHint,
  enabledLabel = "启用",
  nameHint,
  onSubmit,
  onCancel,
}: Props) {
  const baseId = useId();
  const [name, setName] = useState(initial.name);
  const [serverName, setServerName] = useState(initial.serverName);
  const [url, setUrl] = useState(initial.url);
  const [headersText, setHeadersText] = useState(initial.headersText);
  const [enabled, setEnabled] = useState(initial.enabled);
  const [error, setError] = useState<string | null>(null);
  const [probe, setProbe] = useState<{ ok: boolean; text: string } | null>(null);
  const [saving, setSaving] = useState(false);
  const [probing, setProbing] = useState(false);

  function validate(): { ok: true; value: McpFormSubmit } | { ok: false; error: string } {
    const n = name.trim();
    if (!n) return { ok: false, error: "请填写名称" };
    if (n.length > 64) return { ok: false, error: "名称不能超过 64 个字符" };
    const sn = serverName.trim();
    if (sn && !SERVER_NAME_RE.test(sn)) return { ok: false, error: "server_name 需匹配 [A-Za-z0-9_-]{1,32}，留空则自动派生" };
    const u = url.trim();
    if (!/^https?:\/\//i.test(u)) return { ok: false, error: "URL 需以 http:// 或 https:// 开头" };
    const parsed = parseHeaderLines(headersText);
    if (parsed.error) return { ok: false, error: parsed.error };
    return { ok: true, value: { name: n, serverName: sn, url: u, ...(parsed.headers ? { headers: parsed.headers } : {}), enabled } };
  }

  async function probeConnection() {
    setProbe(null);
    const u = url.trim();
    if (!/^https?:\/\//i.test(u)) { setError("URL 需以 http:// 或 https:// 开头"); return; }
    const parsed = parseHeaderLines(headersText);
    if (parsed.error) { setError(parsed.error); return; }
    setError(null);
    setProbing(true);
    try {
      const r = await api.probeMcp({ url: u, ...(parsed.headers ? { headers: parsed.headers } : {}) });
      const tools = r.tools.map((t) => t.name);
      const info = r.server_info?.name ? `${r.server_info.name}${r.server_info.version ? ` ${r.server_info.version}` : ""}` : "";
      const text = r.ok
        ? `连接成功：发现 ${r.tools.length} 个工具${info ? `（${info}）` : ""}${tools.length ? ` · ${tools.slice(0, 6).join("、")}${tools.length > 6 ? " …" : ""}` : ""}`
        : `连接失败：${r.error ?? "未知错误"}`;
      setProbe({ ok: r.ok, text });
    } catch (e) {
      setProbe({ ok: false, text: `连接失败：${(e as Error).message}` });
    } finally {
      setProbing(false);
    }
  }

  async function save() {
    const checked = validate();
    if (!checked.ok) { setError(checked.error); return; }
    setError(null);
    setSaving(true);
    try {
      await onSubmit(checked.value);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <FormDialog eyebrow="MCP · 个人服务" title={heading} busy={saving} onClose={onCancel}>
      <div className="cfg-form">
      <div className="form-grid">
        <div className="field">
          <label htmlFor={`${baseId}-name`}>名称</label>
          <input
            id={`${baseId}-name`}
            className="input"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="如 帆软云-lsh"
            readOnly={nameReadOnly}
            aria-readonly={nameReadOnly || undefined}
          />
          <span className="hint">{nameHint ?? (nameReadOnly ? "名称不可修改" : "同名时更新已有配置")}</span>
        </div>
        <div className="field">
          <label htmlFor={`${baseId}-server`}>server_name（可选）</label>
          <input
            id={`${baseId}-server`}
            className="input mono"
            value={serverName}
            onChange={(e) => setServerName(e.target.value)}
            placeholder="留空自动派生"
          />
          <span className="hint">{"匹配 [A-Za-z0-9_-]{1,32}"}</span>
        </div>
        <div className="field" style={{ gridColumn: "1 / -1" }}>
          <label htmlFor={`${baseId}-url`}>URL</label>
          <input
            id={`${baseId}-url`}
            className="input mono"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            placeholder="https://mcp.example.com/mcp"
          />
        </div>
        <div className="field" style={{ gridColumn: "1 / -1" }}>
          <label htmlFor={`${baseId}-headers`}>Headers（每行一个 Key: Value）</label>
          <textarea
            id={`${baseId}-headers`}
            className="textarea"
            style={{ minHeight: 84 }}
            value={headersText}
            onChange={(e) => setHeadersText(e.target.value)}
            placeholder={"Authorization: Bearer <token>\nX-Api-Key: <key>"}
            spellCheck={false}
          />
          <span className="hint">{headersHint}</span>
        </div>
      </div>
      <label className="row" style={{ gap: 6, fontSize: 12.5, width: "fit-content" }}>
        <input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} />
        {enabledLabel}
      </label>
      {error && <div className="form-error" role="alert">{error}</div>}
      {probe && <div className={`probe-result ${probe.ok ? "ok" : "err"}`} role="status">{probe.text}</div>}
      <div className="row wrap">
        <button className="btn primary sm" onClick={() => { void save(); }} disabled={saving || probing}>
          {saving ? "保存中…" : submitLabel}
        </button>
        <button className="btn sm" onClick={() => { void probeConnection(); }} disabled={saving || probing}>
          {probing ? "测试中…" : "测试连接"}
        </button>
        <button className="btn ghost sm" onClick={onCancel} disabled={saving}>取消</button>
      </div>
      </div>
    </FormDialog>
  );
}
