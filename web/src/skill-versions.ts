import type { GitSource, SkillRolloutMember, SkillVersionView } from "./api";

const EVENT_ACTION_LABELS: Record<string, string> = {
  version_created: "创建版本",
  activate: "切换当前版本",
  rollout_update: "更新灰度配置",
  deploy: "生效版本变更",
  install: "安装",
  uninstall: "卸载",
  pin: "固定版本",
};

const DIFF_FIELD_LABELS: Record<string, string> = {
  title: "标题",
  description: "描述",
  category: "分类",
  content: "技能说明",
  cli_deps: "CLI 依赖",
  files: "随包文件",
  frontmatter: "Frontmatter",
  requirements: "环境要求",
  changelog: "改动说明",
};

export function versionLabel(version: string | null | undefined): string {
  const value = (version ?? "").trim();
  return value ? `v${value}` : "未指定";
}

export function shortContentHash(hash: string | null | undefined): string {
  const value = (hash ?? "").trim();
  return value ? value.slice(0, 10) : "未知";
}

export function versionSha(hash: string | null | undefined): string {
  const value = (hash ?? "").trim();
  return value ? value.slice(0, 7) : "未知";
}

export function gitSourceSummary(source: GitSource | null | undefined): string {
  if (!source) return "";
  const commit = (source.commit_sha ?? "").trim().slice(0, 7) || "未知";
  const snapshot = source.snapshot_id ?? "未知";
  const repo = source.repo_name || "未知仓库";
  const ref = source.ref || "未知 ref";
  return `${repo} · ${commit} · ${ref} · 快照 ${snapshot}`;
}

export function parentVersionOf(versions: SkillVersionView[], versionId: number): SkillVersionView | null {
  const index = versions.findIndex((version) => version.id === versionId);
  if (index < 0) return null;
  return versions[index + 1] ?? null;
}

export type VersionNodeTone = "current" | "candidate" | "history";

export function versionNodeTone(version: Pick<SkillVersionView, "is_current" | "is_candidate">): VersionNodeTone {
  if (version.is_candidate) return "candidate";
  if (version.is_current) return "current";
  return "history";
}

export function versionCommitMessage(version: Pick<SkillVersionView, "changelog">, hasParent: boolean): string {
  const text = version.changelog.trim();
  if (text) return text;
  return hasParent ? "更新技能内容" : "初始版本";
}

export function diffFieldLabel(field: string): string {
  return DIFF_FIELD_LABELS[field] ?? field;
}

export function diffLineClass(line: string): string {
  if (line.startsWith("@@")) return "skill-diff-line hunk";
  if (line.startsWith("+") && !line.startsWith("+++")) return "skill-diff-line add";
  if (line.startsWith("-") && !line.startsWith("---")) return "skill-diff-line del";
  return "skill-diff-line";
}

export function eventActionLabel(action: string): string {
  return EVENT_ACTION_LABELS[action] ?? action;
}

export function eventTransition(
  from: string | null | undefined,
  to: string | null | undefined,
): string {
  const before = (from ?? "").trim();
  const after = (to ?? "").trim();
  if (before && after && before !== after) return `${versionLabel(before)} 变更为 ${versionLabel(after)}`;
  if (after) return versionLabel(after);
  if (before) return `${versionLabel(before)} 已移除`;
  return "未指定版本";
}

export function memberVersionPolicy(member: SkillRolloutMember): string {
  if (!member.installed) return "未安装";
  const effective = versionLabel(member.effective_version);
  if (member.pinned_version_id !== null && member.pinned_version) {
    return `固定 ${versionLabel(member.pinned_version)} · 生效 ${effective}`;
  }
  return `跟随灰度 · 生效 ${effective}`;
}

export function canaryEligibleMembers(members: SkillRolloutMember[]): SkillRolloutMember[] {
  return members.filter((member) => member.installed && member.enabled);
}

export function candidateVersionOptions(
  versions: SkillVersionView[],
  currentVersionId: number,
): SkillVersionView[] {
  return versions.filter((version) => version.id !== currentVersionId);
}
