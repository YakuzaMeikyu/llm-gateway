import { createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { computeCostMicros, effectivePrices, isPeak, parseClockMinutes, parsePeakSchedule } from "../contracts/pricing.ts";
import { rolloutBucketOf } from "../contracts/routing.ts";

function signAgentToken(agentId, secret) {
  if (typeof agentId !== "string" || agentId.length === 0) throw new Error("agentId 必须是非空字符串");
  if (typeof secret !== "string" || secret.length === 0) throw new Error("secret 必须是非空字符串");
  const encodedId = Buffer.from(agentId, "utf8").toString("base64url");
  const signature = createHmac("sha256", secret).update(agentId, "utf8").digest("base64url");
  return `wr_${encodedId}.${signature}`;
}

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const vectors = JSON.parse(readFileSync(join(root, "contracts", "pricing-vectors.json"), "utf8"));
let checked = 0;
const failures = [];

function check(label, actual, expected) {
  checked += 1;
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    failures.push(`${label}: 期望 ${JSON.stringify(expected)} 实际 ${JSON.stringify(actual)}`);
  }
}

for (const item of vectors.clockVectors) {
  check(`clock ${JSON.stringify(item.text)}`, parseClockMinutes(item.text), item.minutes);
}
for (const item of vectors.peakVectors) {
  check(`peak ${item.label}`, isPeak(item.schedule, item.tsMs), item.isPeak);
}
for (const item of vectors.priceVectors) {
  check(`price ${item.label}`, effectivePrices(item.target, item.tsMs), item.expected);
}
for (const item of vectors.costVectors) {
  check(
    `cost ${item.promptTokens}/${item.completionTokens}/${item.inputPricePerM}/${item.outputPricePerM}`,
    computeCostMicros(
      item.promptTokens,
      item.completionTokens,
      item.inputPricePerM,
      item.outputPricePerM,
      item.cacheCreationTokens,
      item.cacheReadTokens,
      item.cacheCreationPricePerM,
      item.cacheReadPricePerM,
    ),
    item.expected,
  );
}
for (const item of vectors.rolloutVectors) {
  check(`rollout ${item.agentId}`, rolloutBucketOf(item.agentId), item.bucket);
}
for (const item of vectors.tokenVectors) {
  check(`token ${item.agentId}`, signAgentToken(item.agentId, item.secret), item.token);
}
for (const item of vectors.scheduleValidationVectors) {
  let valid = true;
  try {
    parsePeakSchedule(item.schedule);
  } catch {
    valid = false;
  }
  check(`schedule ${item.label}`, valid, item.valid);
}

if (failures.length > 0) {
  console.error(`contract-check 失败 ${failures.length}/${checked}：\n${failures.join("\n")}`);
  process.exit(1);
}
console.log(`contract-check 通过：${checked} 个共享契约用例`);
