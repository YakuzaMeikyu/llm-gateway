import type {
  VersionInfoOverview,
  VersionInfoRelease,
  VersionInfoRepo,
  VersionInfoRun,
  VersionInfoSkill,
  VersionInfoSkillVersion,
} from "../../api.ts";

export interface VersionServiceStatus {
  configured: boolean;
  healthy: boolean;
  canSync: boolean;
  statusLabel: string;
  statusTone: "unbound" | "failed" | "sent";
}

export interface VersionSummary {
  repos: VersionInfoRepo[];
  runs: VersionInfoRun[];
  snapshots: VersionInfoOverview["snapshots"];
  releases: VersionInfoRelease[];
  gitSkills: VersionInfoSkill[];
  rollout: VersionInfoOverview["rollout"] | null;
  repoTotal: number;
  enabledRepos: number;
  snapshotTotal: number;
  releaseTotal: number;
  passedReleases: number;
  latestRun: VersionInfoRun | null;
  latestSyncAt: string | number | null;
}

export function versionStatus(overview: VersionInfoOverview | null): VersionServiceStatus {
  const configured = overview?.configured ?? false;
  const healthy = overview?.healthy ?? false;
  const statusLabel = !overview ? "加载中" : !configured ? "未配置" : !healthy ? "不可达" : "运行正常";
  const statusTone = !overview ? "unbound" : !configured ? "unbound" : !healthy ? "failed" : "sent";
  return { configured, healthy, canSync: configured && healthy, statusLabel, statusTone };
}

export function versionSummary(overview: VersionInfoOverview | null): VersionSummary {
  const repos = overview?.repos ?? [];
  const runs = overview?.runs ?? [];
  const snapshots = overview?.snapshots ?? [];
  const releases = overview?.releases ?? [];
  const gitSkills = overview?.skills ?? [];
  const service = overview?.service ?? null;
  const latestRun = runs.find((run) => run.status !== "running") ?? runs[0] ?? null;
  return {
    repos,
    runs,
    snapshots,
    releases,
    gitSkills,
    rollout: overview?.rollout ?? null,
    repoTotal: service?.repos?.total ?? repos.length,
    enabledRepos: repos.filter((repo) => repo.enabled).length,
    snapshotTotal: service?.snapshots ?? snapshots.length,
    releaseTotal: service?.releases ?? releases.length,
    passedReleases: releases.filter((release) => (release.verification_verdict ?? "pending") === "pass").length,
    latestRun,
    latestSyncAt: service?.last_synced_at ?? latestRun?.started_at ?? null,
  };
}

export function repoNameById(repos: VersionInfoRepo[], id: string | number | null | undefined): string {
  if (id === null || id === undefined) return "";
  const found = repos.find((repo) => String(repo.id) === String(id));
  return found ? found.name : `#${id}`;
}

export function releaseImageText(release: Pick<VersionInfoRelease, "pinned_image" | "image_ref" | "image_digest">): string {
  return release.pinned_image || `${release.image_ref}@${release.image_digest}`;
}

export function skillGitVersions(skill: VersionInfoSkill): VersionInfoSkillVersion[] {
  return skill.versions.filter((version) => Boolean(version.git_source));
}
