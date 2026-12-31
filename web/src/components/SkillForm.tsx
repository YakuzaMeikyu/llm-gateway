import { useId, useState } from "react";
import type { SkillCliDep, SkillInput, SkillView } from "../api";
import FormDialog from "./FormDialog";

interface Props {
  heading: string;
  submitLabel: string;
  initial?: SkillView;
  onSubmit: (payload: SkillInput) => Promise<void>;
  onCancel: () => void;
}

const SLUG_RE = /^[a-z0-9][a-z0-9_-]{0,47}$/;
const CLI_NAME_RE = /^[a-z0-9][a-z0-9_-]{0,31}$/;
const VERSION_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const CLI_VERSION_RE = /^[A-Za-z0-9][A-Za-z0-9._+^~/-]{0,63}$/;

export default function SkillForm({ heading, submitLabel, initial, onSubmit, onCancel }: Props) {
  const baseId = useId();
  const editing = Boolean(initial);
  const [name, setName] = useState(initial?.name ?? "");
  const [title, setTitle] = useState(initial?.title ?? "");
  const [description, setDescription] = useState(initial?.description ?? "");
  const [category, setCategory] = useState(initial?.category ?? "");
  const [content, setContent] = useState(initial?.content ?? "");
  const [version, setVersion] = useState("");
  const [changelog, setChangelog] = useState("");
  const [cliDeps, setCliDeps] = useState<SkillCliDep[]>(
    initial ? initial.cli_deps.map((d) => ({ name: d.name, install: d.install, ...(d.version ? { version: d.version } : {}) })) : [],
  );
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  function addDep() {
    setCliDeps((rows) => [...rows, { name: "", install: "" }]);
  }

  function updateDep(index: number, patch: Partial<SkillCliDep>) {
    setCliDeps((rows) => rows.map((row, i) => (i === index ? { ...row, ...patch } : row)));
  }

  function removeDep(index: number) {
    setCliDeps((rows) => rows.filter((_, i) => i !== index));
  }

  function collectDeps(): { ok: true; deps: SkillCliDep[] } | { ok: false; error: string } {
    const deps: SkillCliDep[] = [];
    for (let i = 0; i < cliDeps.length; i++) {
      const dn = cliDeps[i].name.trim();
      const install = cliDeps[i].install.trim();
      const depVersion = (cliDeps[i].version ?? "").trim();
      if (!dn && !install && !depVersion) continue;
      if (!dn || !install) return { ok: false, error: `第 ${i + 1} 个 CLI 依赖需要同时填写命令名与安装命令` };
      if (!CLI_NAME_RE.test(dn)) return { ok: false, error: `CLI 命令名「${dn}」需以小写字母或数字开头，仅含小写字母、数字、_、-，最长 32 位` };
      if (depVersion && !CLI_VERSION_RE.test(depVersion)) return { ok: false, error: `CLI 依赖「${dn}」的版本号格式无效` };
      if (deps.some((d) => d.name === dn)) return { ok: false, error: `CLI 命令名重复：${dn}` };
      deps.push({ name: dn, install, ...(depVersion ? { version: depVersion } : {}) });
    }
    if (deps.length > 8) return { ok: false, error: "CLI 依赖最多 8 项" };
    return { ok: true, deps };
  }

  async function save() {
    const n = name.trim();
    if (!editing) {
      if (!SLUG_RE.test(n)) {
        setError("名称需以小写字母或数字开头，仅含小写字母、数字、_、-，最长 48 位");
        return;
      }
    }
    const collected = collectDeps();
    if (!collected.ok) { setError(collected.error); return; }
    const versionValue = version.trim();
    if (versionValue && !VERSION_RE.test(versionValue)) {
      setError("版本号需以字母或数字开头，仅含字母、数字、.、_、-，最长 64 位");
      return;
    }
    const changelogValue = changelog.trim();
    const versionFields: SkillInput = {
      ...(versionValue ? { version: versionValue } : {}),
      ...(changelogValue ? { changelog: changelogValue } : {}),
    };
    const payload: SkillInput = editing
      ? { title: title.trim(), description: description.trim(), category: category.trim(), content, cliDeps: collected.deps, ...versionFields }
      : { name: n, title: title.trim(), description: description.trim(), category: category.trim(), content, cliDeps: collected.deps, ...versionFields };
    setError(null);
    setSaving(true);
    try {
      await onSubmit(payload);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <FormDialog eyebrow="SKILL · 技能" title={heading} busy={saving} onClose={onCancel}>
      <div className="cfg-form">
        <div className="form-grid">
        <div className="field">
          <label htmlFor={`${baseId}-name`}>名称（slug）</label>
          <input
            id={`${baseId}-name`}
            className="input mono"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="如 wechat-qrcode"
            readOnly={editing}
            aria-readonly={editing || undefined}
          />
          <span className="hint">
            {editing ? "名称不可修改；留空版本号时内容变化会自动生成新版本" : "小写字母/数字开头，仅含小写字母、数字、_、-，最长 48 位"}
          </span>
        </div>
        <div className="field">
          <label htmlFor={`${baseId}-title`}>标题</label>
          <input
            id={`${baseId}-title`}
            className="input"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="留空使用名称"
          />
        </div>
        <div className="field">
          <label htmlFor={`${baseId}-category`}>分类</label>
          <input
            id={`${baseId}-category`}
            className="input"
            value={category}
            onChange={(e) => setCategory(e.target.value)}
            placeholder="如 微信 / 效率 / 通用"
          />
        </div>
        <div className="field">
          <label htmlFor={`${baseId}-desc`}>描述</label>
          <input
            id={`${baseId}-desc`}
            className="input"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="一句话说明技能用途"
          />
        </div>
        <div className="field">
          <label htmlFor={`${baseId}-version`}>版本号（可选）</label>
          <input
            id={`${baseId}-version`}
            className="input mono"
            value={version}
            onChange={(e) => setVersion(e.target.value)}
            placeholder={editing ? "留空自动生成新版本号" : "留空自动生成（如 2）"}
          />
          <span className="hint">
            {editing && initial
              ? `当前版本 ${initial.current_version}；留空时如内容有变化会自动生成新版本号`
              : "仅含字母、数字、.、_、-，最长 64 位；同版本号需内容一致"}
          </span>
        </div>
        <div className="field">
          <label htmlFor={`${baseId}-changelog`}>改动说明（可选）</label>
          <input
            id={`${baseId}-changelog`}
            className="input"
            value={changelog}
            onChange={(e) => setChangelog(e.target.value)}
            placeholder="例如：修复二维码过期处理"
          />
          <span className="hint">会记录在版本历史与灰度事件中，便于回滚时确认变更内容。</span>
        </div>
        <div className="field" style={{ gridColumn: "1 / -1" }}>
          <label htmlFor={`${baseId}-content`}>技能说明（Markdown 正文）</label>
          <textarea
            id={`${baseId}-content`}
            className="textarea"
            style={{ minHeight: 150 }}
            value={content}
            onChange={(e) => setContent(e.target.value)}
            placeholder="技能正文（无需 frontmatter）"
            spellCheck={false}
          />
        </div>
      </div>
      {editing && (
        <div className="hint">未改动的 frontmatter（whenToUse、user-invocable、disable-model-invocation、metadata）、requirements 与随包文件会保留。</div>
      )}
      <div className="cfg-form-head">
        <span className="cfg-form-title">CLI 依赖</span>
        <button className="btn sm" onClick={addDep} disabled={cliDeps.length >= 8}>添加 CLI 依赖</button>
      </div>
      <div className="hint">
        容器启动时执行安装命令；可用 CLI_DIR、CLI_HOME、DATA_DIR、WORKSPACE，PATH 已含 $CLI_DIR/node_modules/.bin 与 $CLI_DIR/bin。版本号可选，用于记录期望的 CLI 版本。
      </div>
      {cliDeps.length === 0 && (
        <div className="hint">未声明 CLI 依赖。</div>
      )}
      {cliDeps.map((dep, i) => (
        <div className="cli-row" key={i}>
          <input
            className="input mono"
            placeholder="命令名，如 qrcode"
            aria-label={`CLI 依赖 ${i + 1} 命令名`}
            value={dep.name}
            onChange={(e) => updateDep(i, { name: e.target.value })}
          />
          <input
            className="input mono"
            placeholder='安装命令，如 npm install --prefix "$CLI_DIR" qrcode'
            aria-label={`CLI 依赖 ${i + 1} 安装命令`}
            value={dep.install}
            onChange={(e) => updateDep(i, { install: e.target.value })}
          />
          <input
            className="input mono"
            placeholder="2.3.0（可选）"
            aria-label={`CLI 依赖 ${i + 1} 版本`}
            value={dep.version ?? ""}
            onChange={(e) => updateDep(i, { version: e.target.value })}
          />
          <button className="btn ghost sm" onClick={() => removeDep(i)} aria-label={`移除 CLI 依赖 ${i + 1}`}>移除</button>
        </div>
      ))}
      {error && <div className="form-error" role="alert">{error}</div>}
      <div className="row wrap">
        <button className="btn primary sm" onClick={() => { void save(); }} disabled={saving}>
          {saving ? "保存中…" : submitLabel}
        </button>
        <button className="btn ghost sm" onClick={onCancel} disabled={saving}>取消</button>
      </div>
      </div>
    </FormDialog>
  );
}
