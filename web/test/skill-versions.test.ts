import test from "node:test";
import assert from "node:assert/strict";
import {
  canaryEligibleMembers,
  candidateVersionOptions,
  diffFieldLabel,
  diffLineClass,
  eventActionLabel,
  eventTransition,
  gitSourceSummary,
  memberVersionPolicy,
  parentVersionOf,
  shortContentHash,
  versionCommitMessage,
  versionLabel,
  versionNodeTone,
  versionSha,
} from "../src/skill-versions.ts";
import type { GitSource, SkillRolloutMember, SkillVersionView } from "../src/api.ts";

function member(partial: Partial<SkillRolloutMember> & { member_id: number }): SkillRolloutMember {
  return {
    user_unique_id: `u${partial.member_id}`,
    real_name: "",
    enabled: true,
    installed: true,
    pinned_version_id: null,
    pinned_version: null,
    effective_version_id: 1,
    effective_version: "1",
    ...partial,
  };
}

function version(id: number, label: string): SkillVersionView {
  return {
    id,
    skill_id: 1,
    version: label,
    title: "",
    description: "",
    category: "",
    content: "",
    cli_deps: [],
    files: [],
    frontmatter: {},
    requirements: {},
    content_hash: "",
    changelog: "",
    source: "custom",
    created_by: "hub",
    created_at: 0,
    is_current: false,
    is_candidate: false,
  };
}

test("versionLabel 统一版本号展示", () => {
  assert.equal(versionLabel("2"), "v2");
  assert.equal(versionLabel(" 1.2.0 "), "v1.2.0");
  assert.equal(versionLabel(null), "未指定");
  assert.equal(versionLabel(""), "未指定");
});

test("shortContentHash 截取短哈希", () => {
  assert.equal(shortContentHash("0123456789abcdef"), "0123456789");
  assert.equal(shortContentHash(""), "未知");
  assert.equal(shortContentHash(null), "未知");
});

test("版本树：短 SHA、父子关系、节点状态与提交说明", () => {
  assert.equal(versionSha("0123456789abcdef"), "0123456");
  assert.equal(versionSha(""), "未知");
  const newest = { ...version(3, "1.2.0"), is_candidate: true };
  const middle = version(2, "1.1.0");
  const oldest = { ...version(1, "1"), is_current: true };
  const versions = [newest, middle, oldest];
  assert.equal(parentVersionOf(versions, 3)?.id, 2);
  assert.equal(parentVersionOf(versions, 2)?.id, 1);
  assert.equal(parentVersionOf(versions, 1), null);
  assert.equal(parentVersionOf(versions, 99), null);
  assert.equal(versionNodeTone(newest), "candidate");
  assert.equal(versionNodeTone(oldest), "current");
  assert.equal(versionNodeTone(middle), "history");
  assert.equal(versionCommitMessage({ changelog: " 修正汇总 " }, true), "修正汇总");
  assert.equal(versionCommitMessage({ changelog: "" }, true), "更新技能内容");
  assert.equal(versionCommitMessage({ changelog: "" }, false), "初始版本");
});

test("diff 字段与行类型映射可读", () => {
  assert.equal(diffFieldLabel("content"), "技能说明");
  assert.equal(diffFieldLabel("unknown_field"), "unknown_field");
  assert.equal(diffLineClass("+新增"), "skill-diff-line add");
  assert.equal(diffLineClass("-删除"), "skill-diff-line del");
  assert.equal(diffLineClass("@@ -1,2 +1,2 @@"), "skill-diff-line hunk");
  assert.equal(diffLineClass(" 上下文"), "skill-diff-line");
});

test("Git 来源摘要展示仓库、短 commit、ref 与快照", () => {
  const source: GitSource = {
    repo_id: "repo-1",
    repo_name: "wechat-skills",
    snapshot_id: "snap-9",
    commit_sha: "0123456789abcdef0123456789abcdef01234567",
    ref: "main",
    subpath: "skills/wechat-qrcode",
    tree_digest: "abcdef0123456789",
    tree_sha: "fedcba9876543210",
  };
  assert.equal(gitSourceSummary(source), "wechat-skills · 0123456 · main · 快照 snap-9");
  assert.equal(gitSourceSummary(null), "");
  assert.equal(
    gitSourceSummary({ ...source, repo_name: "", commit_sha: "", ref: "", snapshot_id: 7 }),
    "未知仓库 · 未知 · 未知 ref · 快照 7",
  );
});

test("事件动作标签与版本流转文案", () => {
  assert.equal(eventActionLabel("activate"), "切换当前版本");
  assert.equal(eventActionLabel("rollout_update"), "更新灰度配置");
  assert.equal(eventActionLabel("custom_action"), "custom_action");
  assert.equal(eventTransition("1", "2"), "v1 变更为 v2");
  assert.equal(eventTransition("1", "1"), "v1");
  assert.equal(eventTransition(null, "2"), "v2");
  assert.equal(eventTransition("1", null), "v1 已移除");
  assert.equal(eventTransition(null, null), "未指定版本");
});

test("memberVersionPolicy 区分固定与跟随灰度", () => {
  assert.equal(
    memberVersionPolicy(member({ member_id: 1, pinned_version_id: 3, pinned_version: "3", effective_version: "3" })),
    "固定 v3 · 生效 v3",
  );
  assert.equal(
    memberVersionPolicy(member({ member_id: 2, effective_version: "2" })),
    "跟随灰度 · 生效 v2",
  );
  assert.equal(
    memberVersionPolicy(member({ member_id: 3, installed: false, effective_version: null })),
    "未安装",
  );
});

test("灰度成员与候选版本过滤", () => {
  const members = [
    member({ member_id: 1 }),
    member({ member_id: 2, enabled: false }),
    member({ member_id: 3, installed: false }),
    member({ member_id: 4 }),
  ];
  assert.deepEqual(
    canaryEligibleMembers(members).map((item) => item.member_id),
    [1, 4],
  );
  const versions = [version(1, "1"), version(2, "2"), version(3, "3")];
  assert.deepEqual(
    candidateVersionOptions(versions, 1).map((item) => item.version),
    ["2", "3"],
  );
});
