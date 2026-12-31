import test from "node:test";
import assert from "node:assert/strict";
import {
  candidateMemberIds,
  draftFromRollout,
  normalizeRolloutDraft,
  promotePayload,
  rollbackPayload,
  rolloutActionLabel,
  rolloutDraftsEqual,
  rolloutVersionTime,
  saveRolloutPayload,
  targetImageFor,
  usesCandidateImage,
  validateRolloutDraft,
} from "../src/views/rollout.ts";

test("draftFromRollout 复制权重配置", () => {
  const saved = { stable_image: "stable:1", candidate_image: "candidate:2", candidate_weight: 50 };
  const draft = draftFromRollout(saved);
  draft.candidate_weight = 75;
  draft.candidate_image = "candidate:3";
  assert.deepEqual(saved, { stable_image: "stable:1", candidate_image: "candidate:2", candidate_weight: 50 });
});

test("normalizeRolloutDraft 去除镜像首尾空白、取整权重并在无候选时归零", () => {
  assert.deepEqual(
    normalizeRolloutDraft({ stable_image: "  stable:1 ", candidate_image: " candidate:2 ", candidate_weight: 33.6 }),
    { stable_image: "stable:1", candidate_image: "candidate:2", candidate_weight: 34 },
  );
  assert.deepEqual(
    normalizeRolloutDraft({ stable_image: "stable:1", candidate_image: "   ", candidate_weight: 80 }),
    { stable_image: "stable:1", candidate_image: "", candidate_weight: 0 },
  );
  assert.deepEqual(
    normalizeRolloutDraft({ stable_image: "stable:1", candidate_image: "candidate:2", candidate_weight: 150 }),
    { stable_image: "stable:1", candidate_image: "candidate:2", candidate_weight: 100 },
  );
});

test("validateRolloutDraft 校验镜像必填与长度上限、权重范围", () => {
  assert.equal(validateRolloutDraft({ stable_image: "stable:1", candidate_image: "", candidate_weight: 0 }), null);
  assert.equal(validateRolloutDraft({ stable_image: "  ", candidate_image: "", candidate_weight: 0 }), "稳定镜像不能为空");
  assert.match(validateRolloutDraft({ stable_image: "x".repeat(201), candidate_image: "", candidate_weight: 0 }) ?? "", /稳定镜像不能超过/);
  assert.match(validateRolloutDraft({ stable_image: "stable:1", candidate_image: "x".repeat(201), candidate_weight: 0 }) ?? "", /候选镜像不能超过/);
  assert.match(validateRolloutDraft({ stable_image: "stable:1", candidate_image: "candidate:2", candidate_weight: 101 }) ?? "", /灰度权重必须是 0-100 的整数/);
  assert.match(validateRolloutDraft({ stable_image: "stable:1", candidate_image: "candidate:2", candidate_weight: -1 }) ?? "", /灰度权重必须是 0-100 的整数/);
  assert.equal(validateRolloutDraft({ stable_image: "stable:1", candidate_image: "candidate:2", candidate_weight: 50 }), null);
});

test("rolloutDraftsEqual 忽略格式差异并识别权重变化", () => {
  const base = { stable_image: "stable:1", candidate_image: "candidate:2", candidate_weight: 50 };
  assert.equal(rolloutDraftsEqual({ stable_image: " stable:1 ", candidate_image: "candidate:2 ", candidate_weight: 50 }, base), true);
  assert.equal(rolloutDraftsEqual({ ...base, candidate_weight: 75 }, base), false);
  assert.equal(rolloutDraftsEqual({ ...base, candidate_weight: 0, candidate_image: "" }, { stable_image: "stable:1", candidate_image: "  ", candidate_weight: 75 }), true);
});

test("usesCandidateImage 与 targetImageFor 按分桶与权重决定成员镜像", () => {
  const draft = { stable_image: "stable:1", candidate_image: "candidate:2", candidate_weight: 50 };
  assert.equal(usesCandidateImage(25, 50), true);
  assert.equal(usesCandidateImage(50, 50), false);
  assert.equal(usesCandidateImage(25, 0), false);
  assert.equal(targetImageFor(draft, 25), "candidate:2");
  assert.equal(targetImageFor(draft, 73), "stable:1");
  assert.equal(targetImageFor({ ...draft, candidate_image: "" }, 25), "stable:1");
  assert.equal(targetImageFor({ ...draft, candidate_weight: 100 }, 99), "candidate:2");
});

test("candidateMemberIds 按分桶列出预计使用候选镜像的成员", () => {
  const members = [
    { member_id: 3, rollout_bucket: 97 },
    { member_id: 1, rollout_bucket: 25 },
    { member_id: 2, rollout_bucket: 73 },
  ];
  assert.deepEqual(candidateMemberIds({ stable_image: "stable:1", candidate_image: "candidate:2", candidate_weight: 50 }, members), [1]);
  assert.deepEqual(candidateMemberIds({ stable_image: "stable:1", candidate_image: "candidate:2", candidate_weight: 75 }, members), [1, 2]);
  assert.deepEqual(candidateMemberIds({ stable_image: "stable:1", candidate_image: "candidate:2", candidate_weight: 0 }, members), []);
  assert.deepEqual(candidateMemberIds({ stable_image: "stable:1", candidate_image: "", candidate_weight: 100 }, members), []);
});

test("回滚清空候选镜像与权重，全量发布把候选镜像提升为稳定镜像", () => {
  assert.deepEqual(rollbackPayload(), { candidate_image: "", candidate_weight: 0 });
  assert.deepEqual(promotePayload(" candidate:2 "), { stable_image: "candidate:2", candidate_image: "", candidate_weight: 0 });
  assert.throws(() => promotePayload("   "), /候选镜像为空/);
});

test("saveRolloutPayload 发送归一化后的三字段", () => {
  assert.deepEqual(
    saveRolloutPayload({ stable_image: " stable:1 ", candidate_image: " candidate:2 ", candidate_weight: 25 }),
    { stable_image: "stable:1", candidate_image: "candidate:2", candidate_weight: 25 },
  );
  assert.deepEqual(
    saveRolloutPayload({ stable_image: "stable:1", candidate_image: "", candidate_weight: 75 }),
    { stable_image: "stable:1", candidate_image: "", candidate_weight: 0 },
  );
});

test("版本时间与动作标签格式化稳定", () => {
  const local = new Date(2026, 0, 2, 3, 4, 5).getTime();
  assert.equal(rolloutVersionTime(local), "2026-01-02 03:04");
  assert.equal(rolloutVersionTime(Number.NaN), "未知时间");
  assert.equal(rolloutActionLabel("initial"), "初始版本");
  assert.equal(rolloutActionLabel("canary"), "灰度发布");
  assert.equal(rolloutActionLabel("promote"), "全量发布");
  assert.equal(rolloutActionLabel("rollback"), "回滚");
  assert.equal(rolloutActionLabel("update"), "配置更新");
});
