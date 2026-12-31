import type { MemberView } from "../api";

interface Props {
  members: MemberView[];
  selectedId: number | null;
  installed: Set<number>;
  onSelect: (memberId: number) => void;
}

function initialOf(member: MemberView): string {
  const name = member.real_name_masked.replace(/[*·\s]/g, "");
  return (name || member.user_unique_id).slice(0, 1).toUpperCase();
}

export default function AgentPicker({ members, selectedId, installed, onSelect }: Props) {
  if (members.length === 0) {
    return <div className="agent-empty">暂无启用成员，可先到「通讯录」启用成员。</div>;
  }
  return (
    <div className="agent-picker" role="radiogroup" aria-label="选择目标成员 Agent">
      {members.map((member) => {
        const active = member.id === selectedId;
        const isInstalled = installed.has(member.id);
        return (
          <button
            type="button"
            key={member.id}
            role="radio"
            aria-checked={active}
            className={`agent-option${active ? " active" : ""}`}
            onClick={() => onSelect(member.id)}
          >
            <span className="agent-avatar" aria-hidden="true">{initialOf(member)}</span>
            <span className="agent-info">
              <span className="agent-name">{member.real_name_masked || "未命名成员"}</span>
              <span className="agent-uu mono">{member.user_unique_id}</span>
            </span>
            {isInstalled && <span className="badge sent">已安装</span>}
            <span className={`agent-radio${active ? " active" : ""}`} aria-hidden="true" />
          </button>
        );
      })}
    </div>
  );
}
