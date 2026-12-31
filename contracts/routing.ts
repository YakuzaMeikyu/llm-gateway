import { createHash } from "node:crypto";

export const FIXED_MODEL_NAME = "AGI";
export const AGENT_IMAGE_ROLLOUT_PERCENT = 100;

export function rolloutBucketOf(agentId: string): number {
  const digest = createHash("sha256").update(`AGENT_IMAGE:${agentId}`).digest();
  return digest.readUInt32BE(0) % AGENT_IMAGE_ROLLOUT_PERCENT;
}
