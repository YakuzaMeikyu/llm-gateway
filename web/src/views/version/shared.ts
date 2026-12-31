import { formatDateTime } from "../../context-stats.ts";
import type {
  AgentRollout,
  GitRepoKind,
  GitRunStatus,
  ReleaseVerdict,
  VersionInfoRelease,
} from "../../api";

export const KIND_LABELS: Record<GitRepoKind, string> = {
  skill: "Skill",
  agent_image: "Agent 镜像",
  workspace: "工作区",
  contract_suite: "契约套件",
};

export const KIND_OPTIONS: GitRepoKind[] = ["skill", "agent_image", "workspace", "contract_suite"];

export const RUN_LABELS: Record<GitRunStatus, string> = {
  running: "同步中",
  success: "成功",
  noop: "无变更",
  failed: "失败",
};

export const RUN_BADGES: Record<GitRunStatus, string> = {
  running: "queued",
  success: "sent",
  noop: "unbound",
  failed: "failed",
};

export const VERDICT_LABELS: Record<ReleaseVerdict, string> = {
  pass: "通过",
  fail: "未通过",
  pending: "待验证",
};

export const VERDICT_BADGES: Record<ReleaseVerdict, string> = {
  pass: "sent",
  fail: "failed",
  pending: "queued",
};

export const VERDICT_OPTIONS: ReleaseVerdict[] = ["pass", "fail", "pending"];

export const REF_PRESETS = ["main", "master", "develop", "release"];

export const POLL_OPTIONS = [
  { value: "60", label: "每 1 分钟", seconds: 60 },
  { value: "900", label: "每 15 分钟", seconds: 900 },
  { value: "1800", label: "每 30 分钟", seconds: 1800 },
  { value: "3600", label: "每 1 小时", seconds: 3600 },
  { value: "0", label: "不自动轮询", seconds: 0 },
];

export const WEIGHT_PRESETS = [0, 10, 25, 50, 75, 100];

export const COMMIT_SHA_RE = /^[0-9a-f]{40}$/i;
export const IMAGE_DIGEST_RE = /^sha256:[0-9a-f]{64}$/i;
const CONTROL_RE = /[\u0000-\u001f\u007f]/;

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function shortSha(value: string | null | undefined): string {
  const text = (value ?? "").trim();
  return text ? text.slice(0, 7) : "—";
}

export function formatStamp(value: string | number | null | undefined): string {
  if (value === null || value === undefined || value === "") return "—";
  if (typeof value === "number") {
    if (!Number.isFinite(value) || value <= 0) return "—";
    const seconds = value < 1e12 ? value : Math.floor(value / 1000);
    return formatDateTime(seconds);
  }
  const parsed = Date.parse(value);
  if (Number.isNaN(parsed)) return value;
  return formatDateTime(Math.floor(parsed / 1000));
}

export function isHttpUrl(value: string | null | undefined): value is string {
  return Boolean(value && /^https?:\/\//i.test(value.trim()));
}

export function verdictOf(release: VersionInfoRelease): ReleaseVerdict {
  return release.verification_verdict ?? "pending";
}

export function kindLabel(kind: string | null | undefined): string {
  if (!kind) return "未知类型";
  return KIND_LABELS[kind as GitRepoKind] ?? kind;
}

export function importActionLabel(action: string): string {
  if (action === "created" || action === "create") return "已导入";
  if (action === "updated" || action === "update") return "已更新";
  return action || "已处理";
}

export function repoNameFromUrl(value: string): string {
  const text = value.trim().replace(/[\\/]+$/, "");
  if (!text) return "";
  const withoutScheme = text.replace(/^[a-z][a-z0-9+.-]*:\/\//i, "");
  const withoutQuery = withoutScheme.replace(/[?#].*$/, "");
  const withoutGit = withoutQuery.replace(/\.git$/i, "");
  const parts = withoutGit.split(/[\\/:]+/).filter(Boolean);
  return parts.length > 0 ? parts[parts.length - 1] : "";
}

export function commitShaError(value: string): string | null {
  const text = value.trim();
  if (!text) return "请填写完整的 40 位 commit SHA";
  if (!COMMIT_SHA_RE.test(text)) return "commit SHA 需为 40 位十六进制";
  return null;
}

export function imageRefError(value: string): string | null {
  const text = value.trim();
  if (!text) return "请填写或选择镜像名 image_ref";
  if (text.length > 512) return "image_ref 不能超过 512 个字符";
  if (CONTROL_RE.test(text) || /\s/.test(text) || text.includes("@")) {
    return "image_ref 不能包含空白、@ 或控制字符；digest 请填写在 image_digest";
  }
  return null;
}

export function imageDigestError(value: string): string | null {
  const text = value.trim();
  if (!text) return "请填写 image_digest";
  if (!IMAGE_DIGEST_RE.test(text)) return "image_digest 需为 sha256: 加 64 位十六进制";
  return null;
}

export function uniqueStrings(values: Array<string | null | undefined>): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const raw of values) {
    const value = (raw ?? "").trim();
    if (!value || seen.has(value)) continue;
    seen.add(value);
    result.push(value);
  }
  return result;
}

export interface ImageCandidate {
  key: string;
  label: string;
  imageRef: string;
  imageDigest: string;
  pinned: string;
}

export function splitPinnedImage(value: string | null | undefined): { imageRef: string; imageDigest: string } | null {
  const text = (value ?? "").trim();
  if (!text) return null;
  const at = text.lastIndexOf("@");
  if (at <= 0) return { imageRef: text, imageDigest: "" };
  return { imageRef: text.slice(0, at), imageDigest: text.slice(at + 1) };
}

export function pinnedImage(imageRef: string, imageDigest: string): string {
  const ref = imageRef.trim();
  const digest = imageDigest.trim();
  if (!ref) return "";
  return digest ? `${ref}@${digest}` : ref;
}

export function imageCandidates(
  releases: VersionInfoRelease[],
  rollout: AgentRollout | null,
  passOnly = false,
): ImageCandidate[] {
  const result: ImageCandidate[] = [];
  const seen = new Set<string>();
  const add = (key: string, label: string, raw: string | null | undefined) => {
    const parsed = splitPinnedImage(raw);
    if (!parsed) return;
    const pinned = pinnedImage(parsed.imageRef, parsed.imageDigest);
    if (!pinned || seen.has(pinned)) return;
    seen.add(pinned);
    result.push({ key, label, imageRef: parsed.imageRef, imageDigest: parsed.imageDigest, pinned });
  };
  add("rollout:stable", "当前稳定镜像", rollout?.stable_image);
  add("rollout:candidate", "当前候选镜像", rollout?.candidate_image);
  for (const release of releases) {
    if (passOnly && verdictOf(release) !== "pass") continue;
    const raw = release.pinned_image || pinnedImage(release.image_ref, release.image_digest);
    add(`release:${release.id}`, `发布记录 #${release.id} · ${shortSha(release.commit_sha)} · ${VERDICT_LABELS[verdictOf(release)]}`, raw);
  }
  return result;
}
