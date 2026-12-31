import { useEffect, useId, useMemo, useState } from "react";
import { Pencil } from "lucide-react";
import type {
  SkillRollout,
  SkillRolloutEvent,
  SkillRolloutMember,
  SkillVersionView,
  SkillView,
} from "../api";
import { formatDateTime } from "../context-stats";
import FormDialog from "./FormDialog";
import {
  canaryEligibleMembers,
  candidateVersionOptions,
  eventActionLabel,
  eventTransition,
  memberVersionPolicy,
  versionLabel,
} from "../skill-versions";

interface Props {
  skill: SkillView;
  versions: SkillVersionView[];
  rollout: SkillRollout | null;
  members: SkillRolloutMember[];
  events: SkillRolloutEvent[];
  loading: boolean;
  busy: string | null;
  onSave: (input: { candidateVersionId: number | null; canaryMemberIds: number[]; reason?: string }) => Promise<void>;
  onPromote: (candidateVersionId: number, reason?: string) => Promise<void>;
}

const RECENT_EVENT_LIMIT = 12;

export default function SkillRolloutPanel({
  skill,
  versions,
  rollout,
  members,
  events,
  loading,
  busy,
  onSave,
  onPromote,
}: Props) {
  const baseId = useId();
  const activeRollout = rollout ?? skill.rollout;
  const candidateVersionId = activeRollout.candidate_version_id;
  const canaryKey = activeRollout.canary_member_ids.join(",");
  const [selectedCandidate, setSelectedCandidate] = useState(
    candidateVersionId === null ? "" : String(candidateVersionId),
  );
  const [canaryIds, setCanaryIds] = useState<number[]>(activeRollout.canary_member_ids);
  const [reason, setReason] = useState("");
  const [editing, setEditing] = useState(false);

  useEffect(() => {
    setSelectedCandidate(candidateVersionId === null ? "" : String(candidateVersionId));
    setCanaryIds(activeRollout.canary_member_ids);
    setReason("");
  }, [skill.id, activeRollout.stable_version_id, candidateVersionId, canaryKey]);

  const eligibleMembers = useMemo(() => canaryEligibleMembers(members), [members]);
  const eligibleIds = useMemo(() => new Set(eligibleMembers.map((member) => member.member_id)), [eligibleMembers]);
  const candidateVersions = useMemo(
    () => candidateVersionOptions(versions, skill.current_version_id),
    [versions, skill.current_version_id],
  );
  const installedMembers = useMemo(() => members.filter((member) => member.installed), [members]);
  const canarySet = useMemo(() => new Set(activeRollout.canary_member_ids), [activeRollout.canary_member_ids]);
  const canaryEnabled = selectedCandidate !== "";
  const controlsDisabled = busy !== null || loading;

  function toggleCanary(memberId: number) {
    setCanaryIds((current) => (
      current.includes(memberId) ? current.filter((id) => id !== memberId) : [...current, memberId]
    ));
  }

  function openEditor() {
    setSelectedCandidate(candidateVersionId === null ? "" : String(candidateVersionId));
    setCanaryIds(activeRollout.canary_member_ids);
    setReason("");
    setEditing(true);
  }

  function memberName(member: SkillRolloutMember): string {
    return member.real_name_masked || member.real_name || "未命名成员";
  }

  function memberLabel(memberId: number): string {
    const found = members.find((member) => member.member_id === memberId);
    if (!found) return `成员 #${memberId}`;
    return `${memberName(found)}（#${memberId}）`;
  }

  async function save() {
    const parsed = Number(selectedCandidate);
    const candidate = selectedCandidate === "" || !Number.isInteger(parsed) ? null : parsed;
    const canary = candidate === null ? [] : canaryIds.filter((id) => eligibleIds.has(id));
    const trimmed = reason.trim();
    await onSave({
      candidateVersionId: candidate,
      canaryMemberIds: canary,
      ...(trimmed ? { reason: trimmed } : {}),
    });
    setEditing(false);
  }

  async function promote() {
    if (candidateVersionId === null) return;
    const trimmed = reason.trim();
    await onPromote(candidateVersionId, trimmed || undefined);
    setEditing(false);
  }

  return (
    <section className="card card-pad detail-doc skill-rollout">
      <div className="skill-section-head">
        <div>
          <div className="card-title">按成员灰度</div>
          <div className="hint">先指定候选版本，再勾选灰度成员；未勾选的成员继续跟随稳定版本生效。</div>
        </div>
        <div className="row wrap">
          <span className="badge type">灰度发布</span>
          <button
            type="button"
            className="btn sm"
            onClick={openEditor}
            disabled={controlsDisabled}
          >
            <Pencil size={14} aria-hidden="true" />编辑灰度投放
          </button>
        </div>
      </div>
      <div className="skill-rollout-summary">
        <span>稳定版本 <strong>{versionLabel(activeRollout.stable_version || skill.current_version)}</strong></span>
        <span className="detail-dot" />
        <span>候选版本 <strong>{candidateVersionId === null ? "未启用" : versionLabel(activeRollout.candidate_version)}</strong></span>
        <span className="detail-dot" />
        <span>灰度成员 <strong>{activeRollout.canary_member_ids.length}</strong></span>
      </div>
      <div className="skill-rollout-block">
        <div className="skill-block-title">生效版本分配</div>
        {installedMembers.length === 0 ? (
          <div className="hint">暂无成员安装该技能。</div>
        ) : (
          <div className="skill-assign-list">
            {installedMembers.map((member) => {
              const currentCanary = canarySet.has(member.member_id) && candidateVersionId !== null;
              return (
                <div className="skill-assign-row" key={member.member_id}>
                  <div className="skill-assign-main">
                    <span className="skill-assign-name">
                      {memberName(member)} <span className="mono">#{member.member_id}</span>
                    </span>
                    <span className="skill-assign-meta">
                      {member.user_unique_id} · {memberVersionPolicy(member)}
                    </span>
                  </div>
                  <div className="skill-assign-tags">
                    {!member.enabled && <span className="badge unbound">已停用</span>}
                    {member.pinned_version_id !== null && (
                      <span className="badge peak">固定 {versionLabel(member.pinned_version)}</span>
                    )}
                    {currentCanary && <span className="badge type">灰度</span>}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
      <div className="skill-rollout-block">
        <div className="skill-block-title">最近事件</div>
        {events.length === 0 ? (
          <div className="hint">暂无灰度事件记录。</div>
        ) : (
          <div className="skill-event-list">
            {events.slice(0, RECENT_EVENT_LIMIT).map((event) => (
              <div className="skill-event-row" key={event.id}>
                <div className="skill-event-main">
                  <div className="skill-event-head">
                    <span className="skill-event-action">{eventActionLabel(event.action)}</span>
                    <span className="skill-event-subject">
                      {event.member_id === 0 ? "技能级" : memberLabel(event.member_id)}
                    </span>
                    <span className="skill-event-version">
                      {eventTransition(event.from_version, event.version)}
                    </span>
                  </div>
                  <div className="skill-event-meta">
                    {event.reason && <span className="skill-event-reason">原因：{event.reason}</span>}
                    <span>{event.operator ? `操作人：${event.operator}` : "操作人：未知"}</span>
                  </div>
                </div>
                <span className="skill-event-time">{formatDateTime(event.created_at)}</span>
              </div>
            ))}
          </div>
        )}
      </div>
      {editing && (
        <FormDialog
          eyebrow="SKILL · 灰度投放"
          title={`灰度投放：${skill.title || skill.name}`}
          subtitle="先指定候选版本，再勾选灰度成员；未勾选的成员继续跟随稳定版本生效。"
          busy={busy !== null}
          onClose={() => setEditing(false)}
        >
          <div className="cfg-form">
            <div className="skill-rollout-grid">
              <div className="field">
                <label htmlFor={`${baseId}-candidate`}>候选版本</label>
                <select
                  id={`${baseId}-candidate`}
                  className="input"
                  value={selectedCandidate}
                  onChange={(event) => {
                    const value = event.target.value;
                    setSelectedCandidate(value);
                    if (!value) setCanaryIds([]);
                  }}
                  disabled={controlsDisabled}
                >
                  <option value="">不启用候选</option>
                  {candidateVersions.map((version) => (
                    <option key={version.id} value={String(version.id)}>
                      {versionLabel(version.version)}{version.id === candidateVersionId ? "（当前候选）" : ""}
                    </option>
                  ))}
                </select>
                <span className="hint">候选版本会先推给灰度成员，稳定后再提升为当前版本。</span>
              </div>
              <div className="field">
                <label htmlFor={`${baseId}-reason`}>调整原因（可选）</label>
                <input
                  id={`${baseId}-reason`}
                  className="input"
                  value={reason}
                  onChange={(event) => setReason(event.target.value)}
                  placeholder="例如：验证新版工作流"
                  maxLength={200}
                  disabled={controlsDisabled}
                />
                <span className="hint">原因会写入灰度事件，便于后续回溯。</span>
              </div>
            </div>
            <div className="field" role="group" aria-label="灰度成员">
              <span className="skill-rollout-label">灰度成员</span>
              {!canaryEnabled && <div className="hint">选择候选版本后才能勾选灰度成员；不选候选会清空灰度成员。</div>}
              {eligibleMembers.length === 0 ? (
                <div className="hint">暂无已安装且启用的成员，安装技能后即可选择灰度成员。</div>
              ) : (
                <div className="skill-canary-list">
                  {eligibleMembers.map((member) => {
                    const checked = canaryEnabled && canaryIds.includes(member.member_id);
                    const currentCanary = canarySet.has(member.member_id) && candidateVersionId !== null;
                    return (
                      <label
                        className={`skill-canary-option${controlsDisabled || !canaryEnabled ? " disabled" : ""}`}
                        key={member.member_id}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleCanary(member.member_id)}
                          disabled={controlsDisabled || !canaryEnabled}
                        />
                        <span className="skill-canary-main">
                          <span className="skill-canary-name">
                            {memberName(member)} <span className="mono">#{member.member_id}</span>
                          </span>
                          <span className="skill-canary-meta">
                            {member.user_unique_id} · {memberVersionPolicy(member)}
                          </span>
                        </span>
                        {currentCanary && <span className="badge peak">灰度</span>}
                      </label>
                    );
                  })}
                </div>
              )}
            </div>
            <div className="skill-rollout-actions">
              <button
                type="button"
                className="btn primary sm"
                onClick={() => { void save(); }}
                disabled={controlsDisabled}
              >
                {busy === "rollout-save" ? "保存中…" : "保存灰度配置"}
              </button>
              {candidateVersionId !== null && (
                <button
                  type="button"
                  className="btn accent sm"
                  onClick={() => { void promote(); }}
                  disabled={controlsDisabled}
                >
                  {busy === "rollout-promote"
                    ? "提升中…"
                    : `将候选 ${versionLabel(activeRollout.candidate_version)} 提升为稳定`}
                </button>
              )}
              <button
                type="button"
                className="btn ghost sm"
                onClick={() => setEditing(false)}
                disabled={controlsDisabled}
              >
                取消
              </button>
              <span className="hint">保存后 Hub 会同步成员规格并重建受影响的 Agent。</span>
            </div>
          </div>
        </FormDialog>
      )}
    </section>
  );
}
