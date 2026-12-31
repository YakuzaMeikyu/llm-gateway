import type { AgentRollout, AgentRolloutAction, AgentRolloutInput } from "../api";

export const ROLLOUT_IMAGE_MAX_LENGTH = 200;
export const ROLLOUT_WEIGHT_MAX = 100;

export interface RolloutDraft {
  stable_image: string;
  candidate_image: string;
  candidate_weight: number;
}

export interface RolloutMember {
  member_id: number;
  rollout_bucket: number;
}

export function draftFromRollout(rollout: AgentRollout): RolloutDraft {
  return {
    stable_image: rollout.stable_image,
    candidate_image: rollout.candidate_image,
    candidate_weight: rollout.candidate_weight,
  };
}

export function normalizeRolloutDraft(draft: RolloutDraft): RolloutDraft {
  const stable = draft.stable_image.trim();
  const candidate = draft.candidate_image.trim();
  const rawWeight = Number(draft.candidate_weight);
  const weight = candidate && Number.isFinite(rawWeight)
    ? Math.min(ROLLOUT_WEIGHT_MAX, Math.max(0, Math.round(rawWeight)))
    : 0;
  return { stable_image: stable, candidate_image: candidate, candidate_weight: weight };
}

export function validateRolloutDraft(draft: RolloutDraft): string | null {
  const normalized = normalizeRolloutDraft(draft);
  if (!normalized.stable_image) return "稳定镜像不能为空";
  if (normalized.stable_image.length > ROLLOUT_IMAGE_MAX_LENGTH) return `稳定镜像不能超过 ${ROLLOUT_IMAGE_MAX_LENGTH} 个字符`;
  if (normalized.candidate_image.length > ROLLOUT_IMAGE_MAX_LENGTH) return `候选镜像不能超过 ${ROLLOUT_IMAGE_MAX_LENGTH} 个字符`;
  if (normalized.candidate_image) {
    const weight = Number(draft.candidate_weight);
    if (!Number.isInteger(weight) || weight < 0 || weight > ROLLOUT_WEIGHT_MAX) {
      return `灰度权重必须是 0-${ROLLOUT_WEIGHT_MAX} 的整数`;
    }
  }
  return null;
}

export function rolloutDraftsEqual(a: RolloutDraft, b: RolloutDraft): boolean {
  const left = normalizeRolloutDraft(a);
  const right = normalizeRolloutDraft(b);
  return left.stable_image === right.stable_image
    && left.candidate_image === right.candidate_image
    && left.candidate_weight === right.candidate_weight;
}

export function usesCandidateImage(bucket: number, weight: number): boolean {
  return Number.isInteger(weight) && weight > 0 && bucket < weight;
}

export function targetImageFor(draft: RolloutDraft, bucket: number): string {
  const normalized = normalizeRolloutDraft(draft);
  if (normalized.candidate_image && usesCandidateImage(bucket, normalized.candidate_weight)) return normalized.candidate_image;
  return normalized.stable_image;
}

export function candidateMemberIds(draft: RolloutDraft, members: RolloutMember[]): number[] {
  const normalized = normalizeRolloutDraft(draft);
  if (!normalized.candidate_image || normalized.candidate_weight <= 0) return [];
  return members
    .filter((member) => usesCandidateImage(member.rollout_bucket, normalized.candidate_weight))
    .map((member) => member.member_id)
    .sort((a, b) => a - b);
}

export function rollbackPayload(): AgentRolloutInput {
  return { candidate_image: "", candidate_weight: 0 };
}

export function promotePayload(candidateImage: string): AgentRolloutInput {
  const image = candidateImage.trim();
  if (!image) throw new Error("候选镜像为空，无法全量发布");
  return { stable_image: image, candidate_image: "", candidate_weight: 0 };
}

export function saveRolloutPayload(draft: RolloutDraft): AgentRolloutInput {
  const normalized = normalizeRolloutDraft(draft);
  return {
    stable_image: normalized.stable_image,
    candidate_image: normalized.candidate_image,
    candidate_weight: normalized.candidate_weight,
  };
}

export function rolloutVersionTime(createdAt: number): string {
  if (!Number.isFinite(createdAt) || createdAt <= 0) return "未知时间";
  const date = new Date(createdAt);
  const pad = (value: number): string => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function rolloutActionLabel(action: AgentRolloutAction): string {
  if (action === "initial") return "初始版本";
  if (action === "canary") return "灰度发布";
  if (action === "promote") return "全量发布";
  if (action === "rollback") return "回滚";
  return "配置更新";
}
