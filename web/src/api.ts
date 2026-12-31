import { buildUsageStatsSearchParams } from "./usage-stats.generated.ts";
import type { UsageMetrics, UsageStats, UsageStatsQuery } from "./usage-stats.generated.ts";

export type {
  PricePeriod,
  UsageCurrencyCost,
  UsageFacets,
  UsageMetrics,
  UsageProviderRow,
  UsagePricePeriodRow,
  UsageRecord,
  UsageSeriesPoint,
  UsageStats,
  UsageStatsQuery,
  UsageTargetFacet,
  UsageTargetRow,
  UsageTotals,
  UsageUserFacet,
  UsageUserInfo,
  UsageUserRow,
  UsageUserTargetRow,
} from "./usage-stats.generated.ts";

export interface AccountView {
  id: number;
  application: string;
  platform_user_id: string;
  platform_user_id_masked: string;
  status: string;
  container_ref: string;
  bound_at: number | null;
  extra_info: Record<string, unknown>;
}

export interface MemberView {
  id: number;
  user_unique_id: string;
  real_name: string;
  real_name_masked: string;
  note: string;
  enabled: boolean;
  full_access: boolean;
  created_at: number;
  updated_at: number;
  accounts: AccountView[];
}

export interface AttachmentSuggestion {
  accountId: number;
  memberId: number;
  user_unique_id: string;
  real_name_masked: string;
  dept_names: string[];
  name: string;
}

export interface BindSessionView {
  id: number;
  member_id: number;
  application: string;
  status: "pending" | "scanned" | "bound" | "failed" | "expired" | "cancelled";
  account_id: string;
  container_ref: string;
  created_at: number;
  expires_at: number;
  bound_at: number | null;
  error?: string;
}

export interface BindQr {
  state: string;
  qr: { image: string; content: string } | null;
  hint?: string;
}

export interface SyncResult {
  departments: number;
  users: number;
  created: number;
  updated: number;
  invalidated: number;
}

export interface OverviewProvider {
  id: number;
  name: string;
  displayName: string;
  enabled: boolean;
  models: number;
  targets: number;
  usage: UsageMetrics;
}

export interface OverviewLlm {
  providers: OverviewProvider[];
  targets: number;
  usage: UsageMetrics;
  unattributed: UsageMetrics;
}

export interface Overview {
  ok: boolean;
  members: { total: number; enabled: number };
  agents: { total: number; online: number; offline: number };
  llm: OverviewLlm;
}

export interface AgentHealthView {
  online: boolean;
  state: string | null;
  dsh_version: string | null;
  dsh_web: boolean;
  wechat_phase: string | null;
  wechat_logged_in: boolean;
  wechat_qr_ready: boolean;
  users: number;
  session_id: string | null;
  bind_pending: boolean;
  bind_error: string;
  skills: string[];
  cli: Array<{ name: string; ok: boolean }>;
  latency_ms: number | null;
  checked_at: number;
  error: string | null;
}

export type AgentRolloutAction = "initial" | "update" | "canary" | "promote" | "rollback";

export interface AgentRollout {
  stable_image: string;
  candidate_image: string;
  candidate_weight: number;
}

export interface AgentRolloutVersion {
  id: number;
  parent_id: number | null;
  sha: string;
  action: AgentRolloutAction;
  message: string;
  stable_image: string;
  candidate_image: string;
  candidate_weight: number;
  created_at: number;
}

export interface AgentStatusView {
  member_id: number;
  user_unique_id: string;
  real_name: string;
  agent_id: string;
  container_ref: string;
  image: string;
  rollout_bucket: number;
  enabled: boolean;
  spec_exists: boolean;
  wechat: { account_id: string; wxid: string; bind_pending: boolean };
}

export interface AgentRolloutInput {
  stable_image?: string;
  candidate_image?: string;
  candidate_weight?: number;
}

export interface AgentRolloutResult {
  ok: boolean;
  rollout: AgentRollout;
  versions: AgentRolloutVersion[];
  updated_specs: number[];
  items: AgentStatusView[];
}

export interface AgentContainerView extends AgentStatusView {
  health: AgentHealthView;
  web_path: string;
  web_ready: boolean;
}

export type InputModality = "text" | "image";

export interface ProviderModelView {
  name: string;
  input: InputModality[];
  contextWindow: number;
  maxTokens: number;
}

export interface ProviderView {
  id: number;
  name: string;
  displayName: string;
  baseUrl: string;
  models: ProviderModelView[];
  enabled: boolean;
  hasApiKey: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface PeakWindow {
  start: string;
  end: string;
}

export interface PeakSchedule {
  utcOffsetMinutes: number;
  weekdays: number[];
  windows: PeakWindow[];
  holidays: string[];
  autoHolidays?: boolean;
}

export interface CnHolidayCalendar {
  dates: string[];
  years: number[];
  source: string;
  sourceUrl: string;
  fetchedAt: number | null;
  stale: boolean;
  fallback: boolean;
  error: string | null;
}

export interface PricingPresetView {
  id: string;
  providerName: string;
  providerDisplayName: string;
  model: string;
  displayName: string;
  currency: string;
  inputPricePerM: number | null;
  outputPricePerM: number | null;
  cacheCreationPricePerM: number | null;
  cacheReadPricePerM: number | null;
  peakInputPricePerM: number | null;
  peakOutputPricePerM: number | null;
  peakCacheCreationPricePerM: number | null;
  peakCacheReadPricePerM: number | null;
  peakSchedule: PeakSchedule | null;
  priceVersion: string;
  note: string;
  sourceUrl: string;
}

export const EFFORT_LEVELS = ["off", "minimal", "low", "medium", "high", "xhigh", "max"] as const;

export type EffortLevel = (typeof EFFORT_LEVELS)[number];

export interface ModelConfigView {
  name: string;
  input: InputModality[];
  contextWindow: number;
  maxTokens: number;
}

export interface TargetView {
  id: number;
  providerId: number;
  providerName: string;
  upstreamModel: string;
  effort: EffortLevel;
  weight: number;
  enabled: boolean;
  inputPricePerM: number | null;
  outputPricePerM: number | null;
  cacheCreationPricePerM: number | null;
  cacheReadPricePerM: number | null;
  peakInputPricePerM: number | null;
  peakOutputPricePerM: number | null;
  peakCacheCreationPricePerM: number | null;
  peakCacheReadPricePerM: number | null;
  peakSchedule: PeakSchedule | null;
  currency: string;
  priceVersion: string;
  createdAt: number;
  updatedAt: number;
}

export interface ProviderInput {
  name: string;
  displayName?: string;
  baseUrl: string;
  apiKey: string;
  models: ProviderModelView[];
  enabled?: boolean;
}

export interface ProviderPatch {
  name?: string;
  displayName?: string;
  baseUrl?: string;
  enabled?: boolean;
  apiKey?: string;
  models?: ProviderModelView[];
}

export interface TargetInput {
  providerId: number;
  upstreamModel: string;
  effort?: EffortLevel;
  weight: number;
  enabled?: boolean;
  inputPricePerM?: number | null;
  outputPricePerM?: number | null;
  cacheCreationPricePerM?: number | null;
  cacheReadPricePerM?: number | null;
  peakInputPricePerM?: number | null;
  peakOutputPricePerM?: number | null;
  peakCacheCreationPricePerM?: number | null;
  peakCacheReadPricePerM?: number | null;
  peakSchedule?: PeakSchedule | null;
  currency?: string;
  priceVersion?: string;
}

export type TargetPatch = Partial<TargetInput>;

export interface SkillCliDep {
  name: string;
  install: string;
  version?: string;
}

export interface SkillFileMeta {
  path: string;
  size: number;
}

export interface SkillFrontmatter {
  whenToUse?: string;
  "user-invocable"?: boolean;
  "disable-model-invocation"?: boolean;
  metadata?: Record<string, unknown>;
}

export interface SkillRequirements {
  runtime?: string[];
  binaries?: string[];
  network?: boolean;
}

export interface SkillRollout {
  stable_version_id: number;
  stable_version: string;
  candidate_version_id: number | null;
  candidate_version: string | null;
  canary_member_ids: number[];
}

export interface GitSource {
  repo_id: string | number;
  repo_name: string;
  snapshot_id: string | number;
  commit_sha: string;
  ref: string;
  subpath: string;
  tree_digest: string;
  tree_sha: string;
}

export interface SkillView {
  id: number;
  name: string;
  title: string;
  description: string;
  category: string;
  content: string;
  cli_deps: SkillCliDep[];
  files?: SkillFileMeta[];
  source: "builtin" | "custom";
  default_installed: boolean;
  installed?: boolean;
  installed_at?: number | null;
  installed_count: number;
  created_at: number;
  updated_at: number;
  current_version_id: number;
  current_version: string;
  version_count: number;
  changelog: string;
  frontmatter: SkillFrontmatter;
  requirements: SkillRequirements;
  rollout: SkillRollout;
  installed_version_id?: number | null;
  installed_version?: string | null;
  pinned_version_id?: number | null;
  pinned_version?: string | null;
  git_source?: GitSource | null;
}

export interface SkillVersionView {
  id: number;
  skill_id: number;
  version: string;
  title: string;
  description: string;
  category: string;
  content: string;
  cli_deps: SkillCliDep[];
  files: SkillFileMeta[];
  frontmatter: SkillFrontmatter;
  requirements: SkillRequirements;
  content_hash: string;
  changelog: string;
  source: "builtin" | "custom";
  created_by: string;
  created_at: number;
  is_current: boolean;
  is_candidate: boolean;
  git_source?: GitSource | null;
}

export interface SkillRolloutMember {
  member_id: number;
  user_unique_id: string;
  real_name: string;
  real_name_masked: string;
  enabled: boolean;
  installed: boolean;
  pinned_version_id: number | null;
  pinned_version: string | null;
  effective_version_id: number | null;
  effective_version: string | null;
}

export interface SkillRolloutEvent {
  id: number;
  skill_id: number;
  member_id: number;
  version_id: number | null;
  version: string | null;
  from_version_id: number | null;
  from_version: string | null;
  action: string;
  reason: string;
  operator: string;
  created_at: number;
}

export interface SkillDiffChange {
  field: string;
  before: string;
  after: string;
  diff: string;
}

export interface SkillDiff {
  from: { id: number; version: string };
  to: { id: number; version: string };
  changes: SkillDiffChange[];
  diff: string;
}

export interface SkillRolloutInput {
  stableVersionId?: number;
  candidateVersionId?: number | null;
  canaryMemberIds?: number[];
  reason?: string;
  operator?: string;
}

export interface SkillRolloutSnapshot {
  rollout: SkillRollout;
  members: SkillRolloutMember[];
  events: SkillRolloutEvent[];
}

export interface SkillRolloutResult extends SkillRolloutSnapshot {
  ok: boolean;
  skill: SkillView;
  updated_specs: number[];
}

export interface SkillInput {
  name?: string;
  title?: string;
  description?: string;
  category?: string;
  content?: string;
  cliDeps?: SkillCliDep[];
  version?: string;
  changelog?: string;
  whenToUse?: string;
  "user-invocable"?: boolean;
  "disable-model-invocation"?: boolean;
  metadata?: Record<string, unknown>;
  requirements?: SkillRequirements;
}

export interface MemberSkillsResult {
  ok: boolean;
  items: SkillView[];
  installed_at?: number;
  updated_specs: number[];
}

export interface SkillImportResult {
  ok: boolean;
  action: "created" | "updated";
  skill: SkillView;
  installed: boolean;
  installed_at: number | null;
  updated_specs: number[];
  items?: SkillView[];
}

export type GitRepoKind = "skill" | "agent_image" | "workspace" | "contract_suite";

export type GitRunStatus = "running" | "success" | "noop" | "failed";

export type GitRunTrigger = "manual" | "poll";

export type ReleaseVerdict = "pass" | "fail" | "pending";

export interface VersionInfoService {
  ok: boolean;
  service: string;
  version: string;
  repos: { total: number; enabled: number };
  snapshots: number;
  releases: number;
  last_synced_at: string | number | null;
}

export interface VersionInfoRun {
  id: string | number;
  repo_id: string | number;
  trigger: GitRunTrigger;
  requested_ref: string;
  resolved_sha: string | null;
  status: GitRunStatus;
  snapshot_id: string | number | null;
  reused: boolean;
  error_code: string | null;
  error_message: string | null;
  started_at: string | number | null;
  finished_at: string | number | null;
}

export interface VersionInfoRepo {
  id: string | number;
  name: string;
  kind: GitRepoKind;
  url: string;
  ref: string;
  subpath: string;
  credential_id: string | number | null;
  poll_interval_seconds: number | null;
  enabled: boolean;
  last_synced_at: string | number | null;
  last_commit_sha: string | null;
  created_at: string | number | null;
  updated_at: string | number | null;
  latest_run: VersionInfoRun | null;
  snapshot_count: number;
}

export interface VersionInfoSkillParse {
  name?: string;
  title?: string;
  description?: string;
  version?: string;
  changelog?: string;
}

export interface VersionInfoSkillImport {
  skill_id: number;
  skill_name: string;
  version_id: number;
  version: string;
  is_current: boolean;
}

export interface VersionInfoSnapshot {
  id: string | number;
  repo_id: string | number;
  repo_name: string;
  repo_kind: GitRepoKind;
  kind: GitRepoKind;
  ref: string;
  commit_sha: string;
  commit_subject: string | null;
  commit_author: string | null;
  committed_at: string | number | null;
  subpath: string;
  tree_sha: string;
  tree_digest: string;
  file_count: number;
  total_bytes: number;
  parse_result: { skill?: VersionInfoSkillParse } | null;
  parser_version: string;
  created_at: string | number | null;
  skill_import?: VersionInfoSkillImport | null;
}

export interface VersionInfoRelease {
  id: string | number;
  repo_id: string | number | null;
  commit_sha: string;
  image_ref: string;
  image_digest: string;
  pinned_image: string;
  agent_version: string | null;
  contract_suite_version: string | null;
  verification_verdict: ReleaseVerdict | null;
  verification_manifest_path: string | null;
  ci_run_url: string | null;
  notes: string | null;
  created_at: string | number | null;
  rollout_match?: "stable" | "candidate" | null;
}

export interface VersionInfoSkillVersion {
  id: number;
  version: string;
  git_source: GitSource | null;
}

export interface VersionInfoSkill {
  id: number;
  name: string;
  title: string;
  current_version_id: number;
  current_version: string;
  versions: VersionInfoSkillVersion[];
}

export interface VersionInfoOverview {
  ok: boolean;
  configured: boolean;
  healthy: boolean;
  error?: string;
  service: VersionInfoService | null;
  repos: VersionInfoRepo[];
  runs: VersionInfoRun[];
  snapshots: VersionInfoSnapshot[];
  releases: VersionInfoRelease[];
  skills: VersionInfoSkill[];
  rollout: AgentRollout;
}

export interface GitRepoCreateInput {
  name: string;
  kind: GitRepoKind;
  url: string;
  ref?: string;
  subpath?: string;
  credential_id?: string | number;
  poll_interval_seconds?: number;
  enabled?: boolean;
}

export interface GitRepoPatchInput {
  name?: string;
  kind?: GitRepoKind;
  url?: string;
  ref?: string;
  subpath?: string;
  credential_id?: string | number | null;
  poll_interval_seconds?: number | null;
  enabled?: boolean;
}

export interface GitRepoMutationResult {
  ok: boolean;
  repo: VersionInfoRepo;
}

export interface GitSyncResult {
  ok: boolean;
  run: VersionInfoRun;
  snapshot: VersionInfoSnapshot | null;
}

export interface SkillSnapshotImportInput {
  snapshot_id: string | number;
  member_id?: number;
  version?: string;
  changelog?: string;
}

export interface VersionInfoSkillImportResult {
  ok: boolean;
  action: string;
  skill: SkillView;
  git_source: GitSource;
  installed: boolean;
  installed_at: number | null;
  updated_specs: number[];
}

export interface ReleaseCreateInput {
  repo_id?: string | number;
  commit_sha: string;
  image_ref: string;
  image_digest: string;
  agent_version?: string;
  contract_suite_version?: string;
  verification_verdict?: ReleaseVerdict;
  verification_manifest_path?: string;
  ci_run_url?: string;
  notes?: string;
}

export interface ReleaseCreateResult {
  ok: boolean;
  created: boolean;
  release: VersionInfoRelease;
}

export interface ReleaseApplyInput {
  target: "candidate" | "stable";
  weight?: number;
}

export interface ReleaseApplyResult {
  ok: boolean;
  release: VersionInfoRelease;
  rollout: AgentRollout;
  versions: AgentRolloutVersion[];
  updated_specs: number[];
  items: AgentStatusView[];
}

export interface McpServerView {
  id: number;
  scope: "global" | "member";
  member_id: number;
  name: string;
  server_name: string;
  url: string;
  enabled: boolean;
  has_headers: boolean;
  header_names: string[];
  created_at: number;
  updated_at: number;
}

export interface McpEffectiveView {
  name: string;
  server_name: string;
  url: string;
  scope: "global" | "member";
  overrides_global: boolean;
  has_headers: boolean;
  header_names: string[];
}

export interface McpProbeTool {
  name: string;
  description: string;
}

export interface McpProbeResult {
  ok: boolean;
  tools: McpProbeTool[];
  error?: string;
  server_info?: { name?: string; version?: string };
}

export interface McpServerInput {
  scope: "global" | "member";
  memberId?: number;
  name: string;
  serverName?: string;
  url: string;
  headers?: Record<string, string>;
  enabled?: boolean;
}

export interface McpServerPatch {
  name?: string;
  serverName?: string;
  url?: string;
  headers?: Record<string, string>;
  enabled?: boolean;
}

export interface McpImportResult {
  ok: boolean;
  servers: McpServerView[];
  effective?: McpEffectiveView[];
  updated_specs: number[];
}

export interface McpComparePlatformItem {
  id: number;
  name: string;
  server_name: string;
  url: string;
  header_names: string[];
  header_digest: string;
  config_digest: string;
}

export interface McpCompareAgentItem {
  server_name: string;
  source: "platform" | "agent";
  entry_id: string;
  transport: string;
  url: string | null;
  url_unresolved: boolean;
  command: string | null;
  enabled: boolean;
  layer: "profile" | "home";
  header_names: string[];
  header_digest: string;
  config_digest: string;
}

export type McpCompareStatus = "matched" | "conflict" | "platform_only" | "agent_only" | "unknown";

export interface McpCompareItem {
  server_name: string;
  status: McpCompareStatus;
  reasons: string[];
  platform: McpComparePlatformItem | null;
  agent: McpCompareAgentItem[];
}

export interface McpCompareResult {
  ok: boolean;
  member_id: number;
  checked_at: number;
  agent: {
    online: boolean;
    available: boolean;
    error: string | null;
    files: Array<{ layer: string; exists: boolean; error: string | null }>;
  };
  platform: McpComparePlatformItem[];
  items: McpCompareItem[];
  summary: {
    total: number;
    matched: number;
    conflict: number;
    platform_only: number;
    agent_only: number;
    unknown: number;
    agent_online: boolean;
  };
}

export interface AgentMcpDeleteResult {
  ok: boolean;
  deleted: Array<{ server_name: string; entry_id: string }>;
  dsh_restarting: boolean;
}


async function req<T>(path: string, init?: RequestInit): Promise<T> {
  const resp = await fetch(path, {
    ...init,
    headers: { "Content-Type": "application/json", ...(init?.headers ?? {}) },
  });
  const body = (await resp.json().catch(() => ({}))) as T & { error?: string };
  if (!resp.ok) throw new Error(body.error ?? `HTTP ${resp.status}`);
  return body;
}

export const api = {
  health: () => req<{ ok: boolean }>("/healthz"),
  overview: () => req<Overview>("/api/overview"),
  containers: () => req<{ items: AgentContainerView[]; checked_at: number }>("/api/agents/containers"),
  agentStatuses: () => req<{ items: AgentStatusView[]; rollout: AgentRollout; versions: AgentRolloutVersion[] }>("/api/agents"),
  updateAgentRollout: (body: AgentRolloutInput) =>
    req<AgentRolloutResult>("/api/agents/rollout", { method: "PUT", body: JSON.stringify(body) }),
  members: (search?: string, includeDisabled?: boolean) =>
    req<{ items: MemberView[] }>(
      `/api/members?${new URLSearchParams({
        ...(search ? { search } : {}),
        ...(includeDisabled ? { includeDisabled: "1" } : {}),
      }).toString()}`,
    ),
  createMember: (body: { real_name: string; note?: string; full_access?: boolean }) =>
    req<{ ok: boolean; member: MemberView }>("/api/members", { method: "POST", body: JSON.stringify(body) }),
  updateMember: (id: number, body: { real_name?: string; note?: string; enabled?: boolean; full_access?: boolean }) =>
    req<{ ok: boolean; member: MemberView; updated_specs?: number[] }>(`/api/members/${id}`, { method: "PUT", body: JSON.stringify(body) }),
  syncDirectory: () =>
    req<{ ok: boolean; result: SyncResult }>("/api/directory/sync", { method: "POST" }),
  directorySuggestions: () =>
    req<{ unattached: AccountView[]; suggestions: AttachmentSuggestion[] }>("/api/directory/suggestions"),
  attachAccount: (accountId: number, memberId: number) =>
    req<{ ok: boolean; account: AccountView }>(`/api/directory/accounts/${accountId}/attach`, {
      method: "POST",
      body: JSON.stringify({ memberId }),
    }),
  detachAccount: (accountId: number) =>
    req<{ ok: boolean }>(`/api/directory/accounts/${accountId}/detach`, { method: "POST" }),
  memberAccounts: (id: number) => req<{ items: AccountView[] }>(`/api/members/${id}/accounts`),
  upsertMemberAccount: (id: number, body: { application: string; platformUserId: string; extraInfo?: Record<string, unknown> }) =>
    req<{ ok: boolean; account: AccountView }>(`/api/members/${id}/accounts`, { method: "PUT", body: JSON.stringify(body) }),
  deleteMemberAccount: (memberId: number, accountId: number) =>
    req<{ ok: boolean }>(`/api/members/${memberId}/accounts/${accountId}`, { method: "DELETE" }),
  createBind: (memberId: number) =>
    req<{ ok: boolean; session: BindSessionView; qr: BindQr }>("/api/bind/sessions", {
      method: "POST",
      body: JSON.stringify({ memberId }),
    }),
  bindSession: (id: number) => req<{ ok: boolean; session: BindSessionView }>(`/api/bind/sessions/${id}`),
  bindQr: (id: number) =>
    req<{ ok: boolean; state: string; qr: BindQr["qr"]; hint?: string; session: BindSessionView }>(`/api/bind/sessions/${id}/qr`),
  cancelBind: (id: number) => req<{ ok: boolean }>(`/api/bind/sessions/${id}/cancel`, { method: "POST" }),
  refreshBind: (id: number) =>
    req<{ ok: boolean; session: BindSessionView; qr: BindQr }>(`/api/bind/sessions/${id}/refresh`, { method: "POST" }),
  moveAccount: (accountId: number, memberId: number) =>
    req<{ ok: boolean; account: AccountView }>(`/api/bind/accounts/${accountId}/move`, {
      method: "POST",
      body: JSON.stringify({ memberId }),
    }),
  providers: () => req<{ items: ProviderView[] }>("/api/llm/providers"),
  createProvider: (body: ProviderInput) =>
    req<{ ok: boolean; provider: ProviderView }>("/api/llm/providers", {
      method: "POST",
      body: JSON.stringify(body),
    }),
  updateProvider: (id: number, body: ProviderPatch) =>
    req<{ ok: boolean; provider: ProviderView }>(`/api/llm/providers/${id}`, {
      method: "PUT",
      body: JSON.stringify(body),
    }),
  deleteProvider: (id: number) =>
    req<{ ok: boolean }>(`/api/llm/providers/${id}`, { method: "DELETE" }),
  modelConfig: () => req<{ model: ModelConfigView }>("/api/llm/model"),
  pricingPresets: () => req<{ items: PricingPresetView[] }>("/api/llm/pricing-presets"),
  cnHolidays: (refresh = false) =>
    req<{ calendar: CnHolidayCalendar }>(`/api/llm/holidays/cn${refresh ? "?refresh=1" : ""}`),
  targets: () => req<{ items: TargetView[] }>("/api/llm/targets"),
  createTarget: (body: TargetInput) =>
    req<{ ok: boolean; target: TargetView }>("/api/llm/targets", {
      method: "POST",
      body: JSON.stringify(body),
    }),
  updateTarget: (id: number, body: TargetPatch) =>
    req<{ ok: boolean; target: TargetView }>(`/api/llm/targets/${id}`, {
      method: "PUT",
      body: JSON.stringify(body),
    }),
  deleteTarget: (id: number) =>
    req<{ ok: boolean }>(`/api/llm/targets/${id}`, { method: "DELETE" }),
  usageStats: (query: UsageStatsQuery) =>
    req<UsageStats>(`/api/llm/usage/stats?${buildUsageStatsSearchParams(query).toString()}`),
  skills: (memberId?: number) =>
    req<{ items: SkillView[] }>(
      `/api/skills${memberId === undefined ? "" : `?${new URLSearchParams({ memberId: String(memberId) }).toString()}`}`,
    ),
  skill: (id: number) => req<{ skill: SkillView }>(`/api/skills/${id}`),
  createSkill: (body: SkillInput) =>
    req<{ ok: boolean; skill: SkillView }>("/api/skills", { method: "POST", body: JSON.stringify(body) }),
  importSkill: (file: File, memberId?: number) => {
    const params = new URLSearchParams({ filename: file.name });
    if (memberId !== undefined) params.set("memberId", String(memberId));
    return req<SkillImportResult>(`/api/skills/import?${params.toString()}`, {
      method: "POST",
      headers: { "Content-Type": "application/octet-stream" },
      body: file,
    });
  },
  updateSkill: (id: number, body: SkillInput) =>
    req<{ ok: boolean; skill: SkillView; updated_specs: number[] }>(`/api/skills/${id}`, {
      method: "PUT",
      body: JSON.stringify(body),
    }),
  deleteSkill: (id: number) =>
    req<{ ok: boolean; updated_specs: number[] }>(`/api/skills/${id}`, { method: "DELETE" }),
  skillVersions: (id: number) => req<{ items: SkillVersionView[] }>(`/api/skills/${id}/versions`),
  skillDiff: (id: number, from?: number, to?: number) => {
    const params = new URLSearchParams();
    if (from !== undefined) params.set("from", String(from));
    if (to !== undefined) params.set("to", String(to));
    const query = params.toString();
    return req<{ diff: SkillDiff }>(`/api/skills/${id}/diff${query ? `?${query}` : ""}`);
  },
  skillRollout: (id: number) => req<SkillRolloutSnapshot>(`/api/skills/${id}/rollout`),
  updateSkillRollout: (id: number, body: SkillRolloutInput) =>
    req<SkillRolloutResult>(`/api/skills/${id}/rollout`, { method: "PUT", body: JSON.stringify(body) }),
  activateSkillVersion: (id: number, versionId: number, body: { reason?: string; operator?: string } = {}) =>
    req<SkillRolloutResult>(`/api/skills/${id}/versions/${versionId}/activate`, {
      method: "POST",
      body: JSON.stringify(body),
    }),
  setMemberSkillVersion: (memberId: number, skillId: number, versionId: number | null, reason?: string) =>
    req<MemberSkillsResult>(`/api/members/${memberId}/skills/${skillId}`, {
      method: "PUT",
      body: JSON.stringify({ versionId, ...(reason ? { reason } : {}) }),
    }),
  memberSkills: (memberId: number) =>
    req<{ memberId: number; items: SkillView[] }>(`/api/members/${memberId}/skills`),
  installSkill: (memberId: number, skillId: number) =>
    req<MemberSkillsResult>(`/api/members/${memberId}/skills`, {
      method: "POST",
      body: JSON.stringify({ skillId }),
    }),
  uninstallSkill: (memberId: number, skillId: number) =>
    req<MemberSkillsResult>(`/api/members/${memberId}/skills/${skillId}`, { method: "DELETE" }),
  mcpServers: (memberId?: number) =>
    req<{ items: McpServerView[]; effective?: McpEffectiveView[] }>(
      `/api/mcp/servers${memberId === undefined ? "" : `?${new URLSearchParams({ memberId: String(memberId) }).toString()}`}`,
    ),
  createMcpServer: (body: McpServerInput) =>
    req<{ ok: boolean; server: McpServerView; updated_specs: number[] }>("/api/mcp/servers", {
      method: "POST",
      body: JSON.stringify(body),
    }),
  updateMcpServer: (id: number, body: McpServerPatch) =>
    req<{ ok: boolean; server: McpServerView; updated_specs: number[] }>(`/api/mcp/servers/${id}`, {
      method: "PUT",
      body: JSON.stringify(body),
    }),
  deleteMcpServer: (id: number) =>
    req<{ ok: boolean; updated_specs: number[] }>(`/api/mcp/servers/${id}`, { method: "DELETE" }),
  probeMcpServer: (id: number) =>
    req<McpProbeResult & { id: number; name: string }>(`/api/mcp/servers/${id}/probe`, { method: "POST" }),
  probeMcp: (body: { url: string; headers?: Record<string, string> }) =>
    req<McpProbeResult>("/api/mcp/probe", { method: "POST", body: JSON.stringify(body) }),
  importMcp: (body: { mcpServers?: Record<string, unknown>; input?: string; scope?: "global" | "member"; memberId?: number }) =>
    req<McpImportResult>("/api/mcp/import", { method: "POST", body: JSON.stringify(body) }),
  mcpCompare: (memberId: number) =>
    req<McpCompareResult>(`/api/mcp/compare?memberId=${memberId}`),
  deleteAgentMcp: (memberId: number, serverName: string) =>
    req<AgentMcpDeleteResult>("/api/mcp/agent/delete", {
      method: "POST",
      body: JSON.stringify({ memberId, serverName }),
    }),
  contextStats: () => req<ContextStats>("/api/context-stats"),
  updateContextStatsConfig: (body: ContextStatsConfigInput) =>
    req<{ ok: boolean; config: ContextStatsConfig }>("/api/context-stats/config", {
      method: "PUT",
      body: JSON.stringify(body),
    }),
  scanContextStats: () =>
    req<{ ok: boolean; run: ContextScanRun; stats: ContextStats }>("/api/context-stats/scan", { method: "POST" }),
  versionInfo: () => req<VersionInfoOverview>("/api/version-info/overview"),
  createGitRepo: (body: GitRepoCreateInput) =>
    req<GitRepoMutationResult>("/api/version-info/repos", {
      method: "POST",
      body: JSON.stringify(body),
    }),
  updateGitRepo: (id: string | number, body: GitRepoPatchInput) =>
    req<GitRepoMutationResult>(`/api/version-info/repos/${id}`, {
      method: "PATCH",
      body: JSON.stringify(body),
    }),
  deleteGitRepo: (id: string | number) =>
    req<{ ok: boolean }>(`/api/version-info/repos/${id}`, { method: "DELETE" }),
  syncGitRepo: (id: string | number, body: { ref?: string } = {}) =>
    req<GitSyncResult>(`/api/version-info/repos/${id}/sync`, {
      method: "POST",
      body: JSON.stringify(body),
    }),
  importSkillFromSnapshot: (body: SkillSnapshotImportInput) =>
    req<VersionInfoSkillImportResult>("/api/version-info/skills/import", {
      method: "POST",
      body: JSON.stringify(body),
    }),
  createRelease: (body: ReleaseCreateInput) =>
    req<ReleaseCreateResult>("/api/version-info/releases", {
      method: "POST",
      body: JSON.stringify(body),
    }),
  applyRelease: (id: string | number, body: ReleaseApplyInput) =>
    req<ReleaseApplyResult>(`/api/version-info/releases/${id}/apply`, {
      method: "POST",
      body: JSON.stringify(body),
    }),
};

export type ContextScanStatus = "running" | "ok" | "partial" | "failed";

export type ContextAgentStatus = "ok" | "offline" | "error" | "pending";

export type ContextScanTrigger = "schedule" | "manual";

export interface ContextStatsConfig {
  enabled: boolean;
  interval_minutes: number;
  last_scan_at: number | null;
  last_finished_at: number | null;
  last_scan_status: ContextScanStatus | null;
  last_scan_error: string | null;
  next_scan_at: number | null;
}

export interface ContextStatsConfigInput {
  enabled: boolean;
  interval_minutes: number;
}

export interface ContextStatsSummary {
  agents_total: number;
  agents_scanned: number;
  agents_ok: number;
  agents_offline: number;
  agents_error: number;
  agents_stale: number;
  agents_skipped: number;
  sessions: number;
  turns: number;
  steps: number;
  tool_calls: number;
  skill_exposed_distinct: number;
  skill_activated_distinct: number;
  skill_pairs_exposed: number;
  skill_pairs_activated: number;
  activation_rate: number | null;
  skill_tool_calls: number;
  skill_user_invocations: number;
  skill_failed_calls: number;
  mcp_calls: number;
  mcp_servers_used: number;
  compactions: number;
  subagent_calls: number;
  input_tokens: number;
  cache_read_tokens: number;
  cache_creation_tokens: number;
  output_tokens: number;
  cache_hit_rate: number | null;
  peak_context_tokens: number;
  context_window: number | null;
  peak_context_ratio: number | null;
}

export interface ContextStatsAgentMetrics {
  sessions: number;
  turns: number;
  steps: number;
  tool_calls: number;
  skills_exposed: string[];
  skills_activated: string[];
  activation_rate: number | null;
  skill_tool_calls: number;
  skill_user_invocations: number;
  skill_failed_calls: number;
  mcp_calls: number;
  mcp_servers: string[];
  compactions: number;
  subagent_calls: number;
  input_tokens: number;
  cache_read_tokens: number;
  cache_creation_tokens: number;
  output_tokens: number;
  cache_hit_rate: number | null;
  peak_context_tokens: number;
  context_window: number | null;
  peak_context_ratio: number | null;
  configured_skills: string[];
  configured_mcp_servers: string[];
}

export interface ContextStatsAgent {
  member_id: number;
  user_unique_id: string;
  real_name_masked: string;
  agent_id: string;
  enabled: boolean;
  status: ContextAgentStatus;
  reachable: boolean;
  stale: boolean;
  scanned_at: number | null;
  probed_at: number | null;
  error: string | null;
  metrics: ContextStatsAgentMetrics;
}

export interface ContextSkillStat {
  name: string;
  in_market: boolean;
  installed_agents: number;
  configured_agents: number;
  exposed_agents: number;
  activated_agents: number;
  activation_rate: number | null;
  tool_calls: number;
  user_invocations: number;
  failed_calls: number;
  calls: number;
  last_used_at: number | null;
}

export interface ContextMcpToolStat {
  name: string;
  calls: number;
}

export interface ContextMcpMemberStat {
  member_id: number;
  user_unique_id: string;
  server_name: string;
  configured_name: string | null;
  configured: boolean;
  calls: number;
  distinct_tools: number;
  tools: ContextMcpToolStat[];
  last_used_at: number | null;
}

export interface ContextMcpServerStat {
  server_name: string;
  configured_names: string[];
  configured_agents: number;
  used_agents: number;
  calls: number;
  distinct_tools: number;
  tools: ContextMcpToolStat[];
  last_used_at: number | null;
}

export interface ContextToolStat {
  name: string;
  calls: number;
}

export interface ContextScanRun {
  id: number;
  trigger: ContextScanTrigger;
  status: ContextScanStatus;
  started_at: number;
  finished_at: number | null;
  agents_total: number;
  agents_ok: number;
  agents_offline: number;
  agents_error: number;
  agents_stale: number;
  agents_skipped: number;
  error: string | null;
  summary: ContextStatsSummary;
}

export interface ContextStats {
  ok: boolean;
  generated_at: number;
  config: ContextStatsConfig;
  summary: ContextStatsSummary;
  agents: ContextStatsAgent[];
  skills: ContextSkillStat[];
  mcp: ContextMcpMemberStat[];
  mcp_servers: ContextMcpServerStat[];
  tools: ContextToolStat[];
  runs: ContextScanRun[];
}
