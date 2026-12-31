import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type {
  AgentRollout,
  VersionInfoOverview,
  VersionInfoRelease,
  VersionInfoRepo,
  VersionInfoRun,
  VersionInfoSkill,
  VersionInfoSkillVersion,
  VersionInfoSnapshot,
} from "../src/api.ts";
import {
  COMMIT_SHA_RE,
  IMAGE_DIGEST_RE,
  KIND_LABELS,
  KIND_OPTIONS,
  POLL_OPTIONS,
  REF_PRESETS,
  RUN_BADGES,
  RUN_LABELS,
  VERDICT_BADGES,
  VERDICT_LABELS,
  VERDICT_OPTIONS,
  WEIGHT_PRESETS,
  commitShaError,
  errorMessage,
  formatStamp,
  imageCandidates,
  imageDigestError,
  imageRefError,
  importActionLabel,
  isHttpUrl,
  kindLabel,
  pinnedImage,
  repoNameFromUrl,
  shortSha,
  splitPinnedImage,
  uniqueStrings,
  verdictOf,
} from "../src/views/version/shared.ts";
import {
  releaseImageText,
  repoNameById,
  skillGitVersions,
  versionStatus,
  versionSummary,
} from "../src/views/version/model.ts";

function repoOf(overrides: Partial<VersionInfoRepo> = {}): VersionInfoRepo {
  return {
    id: 1,
    name: "demo-repo",
    kind: "skill",
    url: "https://example.test/demo-repo.git",
    ref: "main",
    subpath: "",
    credential_id: null,
    poll_interval_seconds: 60,
    enabled: true,
    last_synced_at: 1767225600,
    last_commit_sha: "a".repeat(40),
    created_at: 1767225600,
    updated_at: 1767225600,
    latest_run: null,
    snapshot_count: 2,
    ...overrides,
  };
}

function runOf(overrides: Partial<VersionInfoRun> = {}): VersionInfoRun {
  return {
    id: 1,
    repo_id: 1,
    trigger: "manual",
    requested_ref: "main",
    resolved_sha: "a".repeat(40),
    status: "success",
    snapshot_id: 1,
    reused: false,
    error_code: null,
    error_message: null,
    started_at: 1767225600,
    finished_at: 1767225660,
    ...overrides,
  };
}

function releaseOf(overrides: Partial<VersionInfoRelease> = {}): VersionInfoRelease {
  return {
    id: 1,
    repo_id: 1,
    commit_sha: "abcdef1234567890abcdef1234567890abcdef12",
    image_ref: "registry.example/agent:1.0",
    image_digest: `sha256:${"b".repeat(64)}`,
    pinned_image: `registry.example/agent:1.0@sha256:${"b".repeat(64)}`,
    agent_version: "0.1.0",
    contract_suite_version: "1.0.0",
    verification_verdict: "pass",
    verification_manifest_path: ".task/evidence/run/manifest.json",
    ci_run_url: "https://example.test/actions/runs/1",
    notes: "release notes",
    created_at: 1767225600,
    rollout_match: "stable",
    ...overrides,
  };
}

function snapshotOf(overrides: Partial<VersionInfoSnapshot> = {}): VersionInfoSnapshot {
  return {
    id: 1,
    repo_id: 1,
    repo_name: "demo-repo",
    repo_kind: "skill",
    kind: "skill",
    ref: "main",
    commit_sha: "abcdef1234567890abcdef1234567890abcdef12",
    commit_subject: "demo commit",
    commit_author: "tester",
    committed_at: 1767225600,
    subpath: "skills/demo",
    tree_sha: "c".repeat(40),
    tree_digest: "d".repeat(40),
    file_count: 3,
    total_bytes: 1234,
    parse_result: { skill: { name: "demo-skill", title: "Demo Skill", version: "1.0.0" } },
    parser_version: "1",
    created_at: 1767225600,
    skill_import: null,
    ...overrides,
  };
}

function skillOf(overrides: Partial<VersionInfoSkill> = {}): VersionInfoSkill {
  return {
    id: 1,
    name: "demo-skill",
    title: "Demo Skill",
    current_version_id: 2,
    current_version: "1.1.0",
    versions: [
      { id: 1, version: "1.0.0", git_source: { repo_id: 1, repo_name: "demo-repo", snapshot_id: 1, commit_sha: "a".repeat(40), ref: "main", subpath: "", tree_digest: "d".repeat(40), tree_sha: "c".repeat(40) } },
      { id: 2, version: "1.1.0", git_source: null },
    ],
    ...overrides,
  };
}

function overviewOf(overrides: Partial<VersionInfoOverview> = {}): VersionInfoOverview {
  return {
    ok: true,
    configured: true,
    healthy: true,
    service: {
      service: "git-sync",
      version: "1.0.0",
      repos: { total: 3, enabled: 2 },
      snapshots: 5,
      releases: 4,
      last_synced_at: 1767226000,
    },
    repos: [
      repoOf({ id: 1, enabled: true }),
      repoOf({ id: 2, enabled: false }),
      repoOf({ id: 3, enabled: true }),
    ],
    runs: [
      runOf({ id: 1, status: "running", started_at: 1767225500 }),
      runOf({ id: 2, status: "success", started_at: 1767225600 }),
    ],
    snapshots: [snapshotOf()],
    releases: [
      releaseOf({ id: 1, verification_verdict: "pass" }),
      releaseOf({ id: 2, verification_verdict: "fail" }),
      releaseOf({ id: 3, verification_verdict: null }),
    ],
    skills: [skillOf()],
    rollout: { stable_image: "registry.example/agent:1.0@sha256:" + "b".repeat(64), candidate_image: "", candidate_weight: 0 },
    ...overrides,
  };
}

test("共享常量表覆盖类型、状态与校验选项", () => {
  assert.deepEqual(KIND_OPTIONS, ["skill", "agent_image", "workspace", "contract_suite"]);
  assert.deepEqual(Object.keys(KIND_LABELS).sort(), [...KIND_OPTIONS].sort());
  assert.deepEqual(Object.keys(RUN_LABELS).sort(), ["failed", "noop", "running", "success"]);
  assert.deepEqual(Object.keys(RUN_BADGES).sort(), Object.keys(RUN_LABELS).sort());
  assert.deepEqual(VERDICT_OPTIONS, ["pass", "fail", "pending"]);
  assert.deepEqual(Object.keys(VERDICT_LABELS).sort(), [...VERDICT_OPTIONS].sort());
  assert.deepEqual(Object.keys(VERDICT_BADGES).sort(), [...VERDICT_OPTIONS].sort());
  assert.deepEqual(REF_PRESETS, ["main", "master", "develop", "release"]);
  assert.deepEqual(WEIGHT_PRESETS, [0, 10, 25, 50, 75, 100]);
  assert.equal(POLL_OPTIONS[POLL_OPTIONS.length - 1].value, "0");
  assert.equal(POLL_OPTIONS[POLL_OPTIONS.length - 1].seconds, 0);
  assert.ok(POLL_OPTIONS.every((option) => option.seconds === Number(option.value)));
  assert.match("a".repeat(40), COMMIT_SHA_RE);
  assert.doesNotMatch("a".repeat(39), COMMIT_SHA_RE);
  assert.match(`sha256:${"f".repeat(64)}`, IMAGE_DIGEST_RE);
});

test("基础格式化与简单标签函数", () => {
  assert.equal(errorMessage(new Error("boom")), "boom");
  assert.equal(errorMessage("text"), "text");
  assert.equal(errorMessage(42), "42");
  assert.equal(errorMessage(null), "null");

  assert.equal(shortSha(null), "—");
  assert.equal(shortSha(undefined), "—");
  assert.equal(shortSha("   "), "—");
  assert.equal(shortSha("  abcdef123456  "), "abcdef1");

  assert.equal(formatStamp(null), "—");
  assert.equal(formatStamp(undefined), "—");
  assert.equal(formatStamp(""), "—");
  assert.equal(formatStamp(0), "—");
  assert.equal(formatStamp(-1), "—");
  assert.equal(formatStamp(Number.NaN), "—");
  const local = new Date(2026, 0, 2, 3, 4, 0, 0).getTime();
  assert.equal(formatStamp(local), "2026-01-02 03:04");
  assert.equal(formatStamp(Math.floor(local / 1000)), "2026-01-02 03:04");
  assert.equal(formatStamp(new Date(local).toISOString()), "2026-01-02 03:04");
  assert.equal(formatStamp("not-a-date"), "not-a-date");

  assert.equal(isHttpUrl("https://example.test/a"), true);
  assert.equal(isHttpUrl(" http://example.test "), true);
  assert.equal(isHttpUrl("HTTPS://example.test"), true);
  assert.equal(isHttpUrl("ftp://example.test"), false);
  assert.equal(isHttpUrl(""), false);
  assert.equal(isHttpUrl(null), false);
  assert.equal(isHttpUrl(undefined), false);

  assert.equal(verdictOf(releaseOf({ verification_verdict: "pass" })), "pass");
  assert.equal(verdictOf(releaseOf({ verification_verdict: "fail" })), "fail");
  assert.equal(verdictOf(releaseOf({ verification_verdict: "pending" })), "pending");
  assert.equal(verdictOf(releaseOf({ verification_verdict: null })), "pending");

  assert.equal(kindLabel("skill"), "Skill");
  assert.equal(kindLabel("agent_image"), "Agent 镜像");
  assert.equal(kindLabel("workspace"), "工作区");
  assert.equal(kindLabel("contract_suite"), "契约套件");
  assert.equal(kindLabel(null), "未知类型");
  assert.equal(kindLabel(undefined), "未知类型");
  assert.equal(kindLabel("custom"), "custom");

  assert.equal(importActionLabel("created"), "已导入");
  assert.equal(importActionLabel("create"), "已导入");
  assert.equal(importActionLabel("updated"), "已更新");
  assert.equal(importActionLabel("update"), "已更新");
  assert.equal(importActionLabel(""), "已处理");
  assert.equal(importActionLabel("other"), "other");
});

test("仓库 URL 名称推断与唯一字符串去重", () => {
  assert.equal(repoNameFromUrl("https://example.test/owner/demo-repo.git"), "demo-repo");
  assert.equal(repoNameFromUrl("https://example.test/owner/demo-repo/"), "demo-repo");
  assert.equal(repoNameFromUrl("https://example.test/owner/demo-repo.git?ref=main#readme"), "demo-repo");
  assert.equal(repoNameFromUrl("git@example.test:owner/demo-repo.git"), "demo-repo");
  assert.equal(repoNameFromUrl("https://user:pass@example.test/owner/demo-repo"), "demo-repo");
  assert.equal(repoNameFromUrl("ssh://git@example.test/owner/demo-repo.git"), "demo-repo");
  assert.equal(repoNameFromUrl("demo-repo"), "demo-repo");
  assert.equal(repoNameFromUrl("   "), "");
  assert.equal(repoNameFromUrl("https://example.test"), "example.test");
  assert.equal(repoNameFromUrl("https://example.test/owner/demo-repo/tree/main"), "main");

  assert.deepEqual(uniqueStrings([" a ", "b", null, undefined, "", "a", "c", " c "]), ["a", "b", "c"]);
  assert.deepEqual(uniqueStrings([]), []);
});

test("commit SHA、镜像名与 digest 校验给出明确错误", () => {
  assert.equal(commitShaError(""), "请填写完整的 40 位 commit SHA");
  assert.equal(commitShaError("   "), "请填写完整的 40 位 commit SHA");
  assert.equal(commitShaError("abc"), "commit SHA 需为 40 位十六进制");
  assert.equal(commitShaError("g".repeat(40)), "commit SHA 需为 40 位十六进制");
  assert.equal(commitShaError("a".repeat(39)), "commit SHA 需为 40 位十六进制");
  assert.equal(commitShaError("a".repeat(41)), "commit SHA 需为 40 位十六进制");
  assert.equal(commitShaError("a".repeat(40)), null);
  assert.equal(commitShaError(`${"A".repeat(40)}`), null);
  assert.equal(commitShaError(`  ${"a".repeat(40)}  `), null);

  assert.equal(imageRefError(""), "请填写或选择镜像名 image_ref");
  assert.equal(imageRefError("x".repeat(513)), "image_ref 不能超过 512 个字符");
  assert.equal(imageRefError("x".repeat(512)), null);
  assert.equal(imageRefError("bad ref"), "image_ref 不能包含空白、@ 或控制字符；digest 请填写在 image_digest");
  assert.equal(imageRefError("bad@digest"), "image_ref 不能包含空白、@ 或控制字符；digest 请填写在 image_digest");
  assert.equal(imageRefError("bad\u0000ref"), "image_ref 不能包含空白、@ 或控制字符；digest 请填写在 image_digest");
  assert.equal(imageRefError("registry.example/team/agent:1.0"), null);

  assert.equal(imageDigestError(""), "请填写 image_digest");
  assert.equal(imageDigestError("sha256:abc"), "image_digest 需为 sha256: 加 64 位十六进制");
  assert.equal(imageDigestError(`md5:${"a".repeat(64)}`), "image_digest 需为 sha256: 加 64 位十六进制");
  assert.equal(imageDigestError(`sha256:${"g".repeat(64)}`), "image_digest 需为 sha256: 加 64 位十六进制");
  assert.equal(imageDigestError(`sha256:${"a".repeat(64)}`), null);
  assert.equal(imageDigestError(`  sha256:${"A".repeat(64)}  `), null);
});

test("固定镜像拆分、拼接与候选列表去重排序", () => {
  assert.equal(splitPinnedImage(null), null);
  assert.equal(splitPinnedImage(undefined), null);
  assert.equal(splitPinnedImage("  "), null);
  assert.deepEqual(splitPinnedImage("registry.example/agent:1.0"), { imageRef: "registry.example/agent:1.0", imageDigest: "" });
  assert.deepEqual(splitPinnedImage(" registry.example/agent:1.0@sha256:abc "), { imageRef: "registry.example/agent:1.0", imageDigest: "sha256:abc" });
  assert.deepEqual(splitPinnedImage("repo@partial@sha256:abc"), { imageRef: "repo@partial", imageDigest: "sha256:abc" });
  assert.deepEqual(splitPinnedImage("@sha256:abc"), { imageRef: "@sha256:abc", imageDigest: "" });

  assert.equal(pinnedImage("", ""), "");
  assert.equal(pinnedImage("  ", "sha256:abc"), "");
  assert.equal(pinnedImage(" repo:1 ", ""), "repo:1");
  assert.equal(pinnedImage(" repo:1 ", " sha256:abc "), "repo:1@sha256:abc");
  assert.equal(pinnedImage("repo:1", "sha256:abc"), "repo:1@sha256:abc");

  const digestA = `sha256:${"a".repeat(64)}`;
  const digestB = `sha256:${"b".repeat(64)}`;
  const digestC = `sha256:${"c".repeat(64)}`;
  const digestStable = `sha256:${"e".repeat(64)}`;
  const digestCandidate = `sha256:${"f".repeat(64)}`;
  const rollout: AgentRollout = {
    stable_image: `registry.example/stable@${digestStable}`,
    candidate_image: `registry.example/candidate@${digestCandidate}`,
    candidate_weight: 50,
  };
  const releases: VersionInfoRelease[] = [
    releaseOf({ id: 1, commit_sha: "1111111111111111111111111111111111111111", image_ref: "registry.example/stable", image_digest: digestA, pinned_image: `registry.example/stable@${digestA}`, verification_verdict: "pass" }),
    releaseOf({ id: 2, commit_sha: "2222222222222222222222222222222222222222", image_ref: "registry.example/candidate", image_digest: digestB, pinned_image: "", verification_verdict: "fail" }),
    releaseOf({ id: 3, commit_sha: "3333333333333333333333333333333333333333", image_ref: "registry.example/agent", image_digest: digestC, pinned_image: `registry.example/agent@${digestC}`, verification_verdict: null }),
    releaseOf({ id: 4, commit_sha: "4444444444444444444444444444444444444444", image_ref: "", image_digest: "", pinned_image: "", verification_verdict: "pass" }),
  ];
  const candidates = imageCandidates(releases, rollout);
  assert.deepEqual(candidates.map((candidate) => candidate.key), ["rollout:stable", "rollout:candidate", "release:1", "release:2", "release:3"]);
  assert.equal(candidates[0].label, "当前稳定镜像");
  assert.equal(candidates[0].pinned, `registry.example/stable@${digestStable}`);
  assert.equal(candidates[1].label, "当前候选镜像");
  assert.equal(candidates[1].pinned, `registry.example/candidate@${digestCandidate}`);
  assert.ok(candidates.some((candidate) => candidate.key === "release:2" && candidate.pinned === `registry.example/candidate@${digestB}`));
  assert.equal(candidates.find((candidate) => candidate.key === "release:1")?.label, "发布记录 #1 · 1111111 · 通过");
  assert.equal(candidates.find((candidate) => candidate.key === "release:2")?.label, "发布记录 #2 · 2222222 · 未通过");
  assert.equal(candidates.find((candidate) => candidate.key === "release:3")?.label, "发布记录 #3 · 3333333 · 待验证");
  const uniquePins = new Set(candidates.map((candidate) => candidate.pinned));
  assert.equal(uniquePins.size, candidates.length);

  const deduped = imageCandidates(releases, {
    stable_image: `registry.example/stable@${digestA}`,
    candidate_image: `registry.example/stable@${digestA}`,
    candidate_weight: 50,
  });
  assert.deepEqual(deduped.map((candidate) => candidate.key), ["rollout:stable", "release:2", "release:3"]);

  const passOnly = imageCandidates(releases, null, true);
  assert.deepEqual(passOnly.map((candidate) => candidate.key), ["release:1"]);
  assert.deepEqual(imageCandidates([], null), []);
  const noPinned = imageCandidates([releaseOf({ id: 9, pinned_image: "", image_ref: "repo:9", image_digest: "sha256:9", verification_verdict: "pass" })], null);
  assert.deepEqual(noPinned.map((candidate) => ({ key: candidate.key, pinned: candidate.pinned })), [{ key: "release:9", pinned: "repo:9@sha256:9" }]);
});

test("versionStatus 映射加载、未配置、不可达与健康状态", () => {
  assert.deepEqual(versionStatus(null), {
    configured: false,
    healthy: false,
    canSync: false,
    statusLabel: "加载中",
    statusTone: "unbound",
  });
  assert.deepEqual(versionStatus(overviewOf({ configured: false, healthy: false })), {
    configured: false,
    healthy: false,
    canSync: false,
    statusLabel: "未配置",
    statusTone: "unbound",
  });
  assert.deepEqual(versionStatus(overviewOf({ configured: true, healthy: false })), {
    configured: true,
    healthy: false,
    canSync: false,
    statusLabel: "不可达",
    statusTone: "failed",
  });
  assert.deepEqual(versionStatus(overviewOf({ configured: true, healthy: true })), {
    configured: true,
    healthy: true,
    canSync: true,
    statusLabel: "运行正常",
    statusTone: "sent",
  });
});

test("versionSummary 汇总服务指标、回退数组长度并选择最近同步时间", () => {
  const empty = versionSummary(null);
  assert.deepEqual(empty.repos, []);
  assert.deepEqual(empty.runs, []);
  assert.deepEqual(empty.snapshots, []);
  assert.deepEqual(empty.releases, []);
  assert.deepEqual(empty.gitSkills, []);
  assert.equal(empty.rollout, null);
  assert.equal(empty.repoTotal, 0);
  assert.equal(empty.enabledRepos, 0);
  assert.equal(empty.snapshotTotal, 0);
  assert.equal(empty.releaseTotal, 0);
  assert.equal(empty.passedReleases, 0);
  assert.equal(empty.latestRun, null);
  assert.equal(empty.latestSyncAt, null);

  const overview = overviewOf();
  const summary = versionSummary(overview);
  assert.equal(summary.repoTotal, 3);
  assert.equal(summary.enabledRepos, 2);
  assert.equal(summary.snapshotTotal, 5);
  assert.equal(summary.releaseTotal, 4);
  assert.equal(summary.passedReleases, 1);
  assert.equal(summary.latestRun?.id, 2);
  assert.equal(summary.latestSyncAt, 1767226000);
  assert.equal(summary.rollout, overview.rollout);
  assert.equal(summary.gitSkills.length, 1);

  const fallback = overviewOf({
    service: null,
    repos: [repoOf({ id: 1, enabled: true }), repoOf({ id: 2, enabled: false })],
    snapshots: [snapshotOf(), snapshotOf({ id: 2 })],
    releases: [releaseOf({ id: 1, verification_verdict: "pass" }), releaseOf({ id: 2, verification_verdict: "pass" })],
    runs: [runOf({ id: 1, status: "running", started_at: 111 }), runOf({ id: 2, status: "running", started_at: 222 })],
  });
  const fallbackSummary = versionSummary(fallback);
  assert.equal(fallbackSummary.repoTotal, 2);
  assert.equal(fallbackSummary.enabledRepos, 1);
  assert.equal(fallbackSummary.snapshotTotal, 2);
  assert.equal(fallbackSummary.releaseTotal, 2);
  assert.equal(fallbackSummary.passedReleases, 2);
  assert.equal(fallbackSummary.latestRun?.id, 1);
  assert.equal(fallbackSummary.latestSyncAt, 111);

  const serviceSyncedNull = overviewOf({
    service: { service: "git-sync", version: "1.0.0", repos: { total: 0, enabled: 0 }, snapshots: 0, releases: 0, last_synced_at: null },
    runs: [runOf({ id: 7, status: "success", started_at: 300 })],
  });
  assert.equal(versionSummary(serviceSyncedNull).latestSyncAt, 300);
  const noRuns = overviewOf({ service: { service: "git-sync", version: "1.0.0", repos: { total: 0, enabled: 0 }, snapshots: 0, releases: 0, last_synced_at: null }, runs: [] });
  assert.equal(versionSummary(noRuns).latestSyncAt, null);
  assert.equal(versionSummary(noRuns).latestRun, null);
});

test("仓库名称解析、发布镜像文本与 Git 来源 Skill 版本", () => {
  const repos = [repoOf({ id: 1, name: "repo-one" }), repoOf({ id: "repo-two" as never, name: "repo-two" })];
  assert.equal(repoNameById(repos, null), "");
  assert.equal(repoNameById(repos, undefined), "");
  assert.equal(repoNameById(repos, 1), "repo-one");
  assert.equal(repoNameById(repos, "1"), "repo-one");
  assert.equal(repoNameById(repos, "repo-two"), "repo-two");
  assert.equal(repoNameById(repos, 99), "#99");
  assert.equal(repoNameById(repos, "missing"), "#missing");

  assert.equal(
    releaseImageText({ pinned_image: "repo@sha256:abc", image_ref: "repo", image_digest: "sha256:abc" }),
    "repo@sha256:abc",
  );
  assert.equal(
    releaseImageText({ pinned_image: "", image_ref: "repo", image_digest: "sha256:abc" }),
    "repo@sha256:abc",
  );

  const skill = skillOf();
  const gitVersions = skillGitVersions(skill);
  assert.equal(gitVersions.length, 1);
  assert.equal(gitVersions[0].id, 1);
  assert.equal(skillGitVersions(skillOf({ versions: [{ id: 1, version: "1.0.0", git_source: null }] })).length, 0);
  const versionWithoutSource: VersionInfoSkillVersion = { id: 3, version: "2.0.0", git_source: null };
  assert.equal(skillGitVersions(skillOf({ versions: [versionWithoutSource] })).length, 0);
});

test("VersionInfoView 接入汇总模型、核心区块与提交浮窗", () => {
  const view = readFileSync(new URL("../src/views/VersionInfoView.tsx", import.meta.url), "utf8");
  const model = readFileSync(new URL("../src/views/version/model.ts", import.meta.url), "utf8");
  assert.doesNotMatch(model, /from "react"/);
  for (const helper of ["versionStatus", "versionSummary", "repoNameById", "releaseImageText", "skillGitVersions"]) {
    assert.ok(view.includes(helper), `VersionInfoView 应使用 ${helper}`);
  }
  for (const marker of [
    "api",
    ".versionInfo()",
    "正在读取版本信息",
    "读取版本信息失败",
    "重试",
    "Git 同步服务",
    "REPOS · 仓库",
    "SNAPSHOTS · 快照",
    "RELEASES · 发布记录",
    "GIT SKILLS · 来源 Skill",
    "Git 同步服务尚未配置",
    "Git 同步服务暂不可达",
    "Git 仓库",
    "版本快照",
    "镜像发布记录",
    "Git 来源的 Skill 版本",
    "注册 Git 仓库",
    "同步生成快照",
    "登记发布记录",
    "设为候选镜像",
    "设为稳定镜像",
    "RepoFlow",
    "SnapshotSyncFlow",
    "SnapshotImportFlow",
    "ReleaseFlow",
    "ReleaseApplyFlow",
    "toggleRepo",
    "removeRepo",
    "reloadOverview",
    "setModal({ kind: \"repo\" })",
    "setModal({ kind: \"sync\", repoId: repo.id })",
    "setModal({ kind: \"import\", snapshot })",
    "setModal({ kind: \"release\" })",
    "setModal({ kind: \"apply\", release, target: \"candidate\" })",
    "setModal({ kind: \"apply\", release, target: \"stable\" })",
    "verdict !== \"pass\"",
    "RUN_LABELS[run.status]",
    "RUN_BADGES[run.status]",
    "VERDICT_LABELS[verdict]",
    "VERDICT_BADGES[verdict]",
    "isHttpUrl(release.ci_run_url)",
    "formatStamp(",
    "release.rollout_match",
  ]) {
    assert.ok(view.includes(marker), `VersionInfoView 应保留：${marker}`);
  }

  const flows: Array<[string, string]> = [
    ["RepoFlow.tsx", "api.createGitRepo"],
    ["SnapshotSyncFlow.tsx", "api.syncGitRepo"],
    ["SnapshotImportFlow.tsx", "api.importSkillFromSnapshot"],
    ["ReleaseFlow.tsx", "api.createRelease"],
    ["ReleaseApplyFlow.tsx", "api.applyRelease"],
  ];
  for (const [file, apiCall] of flows) {
    const source = readFileSync(new URL(`../src/views/version/${file}`, import.meta.url), "utf8");
    assert.ok(source.includes("<FlowModal"), `${file} 应通过 FlowModal 提交`);
    assert.ok(source.includes(apiCall), `${file} 应调用 ${apiCall}`);
  }
});
