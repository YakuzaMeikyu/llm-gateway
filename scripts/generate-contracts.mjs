import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const contractsDir = join(root, "contracts");

function readJson(name) {
  return JSON.parse(readFileSync(join(contractsDir, name), "utf8"));
}

function readText(path) {
  return readFileSync(join(root, path), "utf8");
}

function writeText(path, content) {
  const absolute = join(root, path);
  mkdirSync(dirname(absolute), { recursive: true });
  writeFileSync(absolute, content);
}

function snakeCase(name) {
  return name.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`);
}

function tsUnion(values) {
  return values.map((value) => JSON.stringify(value)).join(" | ");
}

function tsConstArray(values) {
  return `[${values.map((value) => JSON.stringify(value)).join(", ")}] as const`;
}

function buildEnumsTs(usage) {
  const lines = [];
  for (const [name, spec] of Object.entries(usage.enums)) {
    lines.push(`export type ${name} = ${tsUnion(spec.values)};`);
  }
  return lines;
}

function buildEventTs(usage) {
  const event = usage.event;
  const lines = [...buildEnumsTs(usage), ""];
  lines.push(`export interface ${event.gatewayType} {`);
  for (const field of event.fields) {
    if (!field.gateway) continue;
    const type = field.nullable ? `${field.tsType} | null` : field.tsType;
    lines.push(`  ${field.name}: ${type};`);
  }
  lines.push("}");
  lines.push("");
  const normalizedOnly = event.fields.filter((field) => !field.gateway);
  lines.push(`export interface ${event.normalizedType} extends ${event.gatewayType} {`);
  for (const field of normalizedOnly) {
    const type = field.nullable ? `${field.tsType} | null` : field.tsType;
    lines.push(`  ${field.name}: ${type};`);
  }
  lines.push("}");
  lines.push("");
  lines.push(`export const USAGE_STATUSES = ${tsConstArray(usage.enums.UsageStatus.values)};`);
  lines.push(`export const PRICE_PERIODS = ${tsConstArray(usage.enums.PricePeriod.values)};`);
  const integerFields = event.fields.filter((field) => field.validation === "integer");
  const priceFields = event.fields.filter((field) => field.validation === "price");
  const stringFields = event.fields.filter((field) => field.validation === "string");
  lines.push(`export const INTEGER_FIELDS = ${tsConstArray(integerFields.map((field) => field.name))};`);
  lines.push(`export const PRICE_FIELDS = ${tsConstArray(priceFields.map((field) => field.name))};`);
  lines.push(`export const NUMERIC_FIELDS = ${tsConstArray(integerFields.concat(priceFields).map((field) => field.name))};`);
  lines.push(`export const STRING_FIELDS = ${tsConstArray(stringFields.map((field) => field.name))};`);
  return `${lines.join("\n")}\n`;
}

function buildStatsTs(usage) {
  const lines = [...buildEnumsTs(usage), ""];
  for (const [name, spec] of Object.entries(usage.stats.types)) {
    const parents = spec.extends ?? [];
    lines.push(`export interface ${name}${parents.length > 0 ? ` extends ${parents.join(", ")}` : ""} {`);
    for (const field of spec.fields) {
      lines.push(`  ${field.name}${field.optional ? "?" : ""}: ${field.type};`);
    }
    lines.push("}");
    lines.push("");
  }
  const queryFields = usage.stats.types.UsageStatsQuery.fields.map((field) => field.name);
  lines.push(`export const USAGE_STATS_QUERY_FIELDS = ${tsConstArray(queryFields)};`);
  lines.push("export function buildUsageStatsSearchParams(query: UsageStatsQuery): URLSearchParams {");
  lines.push("  const params = new URLSearchParams();");
  lines.push("  for (const field of USAGE_STATS_QUERY_FIELDS) {");
  lines.push("    const value = query[field];");
  lines.push("    if (value === undefined || value === null || value === \"\") continue;");
  lines.push("    params.set(field, String(value));");
  lines.push("  }");
  lines.push("  return params;");
  lines.push("}");
  return `${lines.join("\n")}\n`;
}

function buildGatewayEventRs(usage) {
  const lines = ["use serde::{Deserialize, Serialize};", ""];
  for (const [name, spec] of Object.entries(usage.enums)) {
    if (!spec.rustVariants) continue;
    lines.push(`#[derive(${spec.rustDerives.join(", ")})]`);
    lines.push(`#[serde(rename_all = "${spec.rustRenameAll}")]`);
    lines.push(`pub enum ${name} {`);
    for (const variant of spec.rustVariants) {
      lines.push(`    ${variant},`);
    }
    lines.push("}");
    lines.push("");
  }
  lines.push("#[derive(Debug, Clone, Serialize)]");
  lines.push("#[serde(rename_all = \"camelCase\")]");
  lines.push(`pub struct ${usage.event.gatewayType} {`);
  for (const field of usage.event.fields) {
    if (!field.gateway) continue;
    lines.push(`    pub ${snakeCase(field.name)}: ${field.rustType},`);
  }
  lines.push("}");
  lines.push("");
  const gatewayNames = usage.event.fields.filter((field) => field.gateway).map((field) => field.name);
  lines.push(`pub const USAGE_EVENT_FIELDS: &[&str] = &[${gatewayNames.map((name) => JSON.stringify(name)).join(", ")}];`);
  return `${lines.join("\n")}\n`;
}

function buildPeakTs(peak) {
  const constants = [
    ["PEAK_SCHEDULE_UTC_OFFSET_MIN", peak.utcOffsetMinutes.min],
    ["PEAK_SCHEDULE_UTC_OFFSET_MAX", peak.utcOffsetMinutes.max],
    ["PEAK_SCHEDULE_WEEKDAYS_MIN_ITEMS", peak.weekdays.minItems],
    ["PEAK_SCHEDULE_WEEKDAYS_MAX_ITEMS", peak.weekdays.maxItems],
    ["PEAK_SCHEDULE_WEEKDAYS_MIN_VALUE", peak.weekdays.minValue],
    ["PEAK_SCHEDULE_WEEKDAYS_MAX_VALUE", peak.weekdays.maxValue],
    ["PEAK_SCHEDULE_WINDOWS_MIN_ITEMS", peak.windows.minItems],
    ["PEAK_SCHEDULE_WINDOWS_MAX_ITEMS", peak.windows.maxItems],
    ["PEAK_SCHEDULE_WINDOWS_START_MIN_MINUTES", peak.windows.startMinMinutes],
    ["PEAK_SCHEDULE_WINDOWS_START_MAX_MINUTES", peak.windows.startMaxMinutes],
    ["PEAK_SCHEDULE_WINDOWS_END_MIN_MINUTES", peak.windows.endMinMinutes],
    ["PEAK_SCHEDULE_WINDOWS_END_MAX_MINUTES", peak.windows.endMaxMinutes],
    ["PEAK_SCHEDULE_HOLIDAYS_MAX_ITEMS", peak.holidays.maxItems],
  ];
  return `${constants.map(([name, value]) => `export const ${name} = ${value};`).join("\n")}\n`;
}

function buildPeakRs(peak) {
  const constants = [
    ["PEAK_SCHEDULE_UTC_OFFSET_MIN", "i64", peak.utcOffsetMinutes.min],
    ["PEAK_SCHEDULE_UTC_OFFSET_MAX", "i64", peak.utcOffsetMinutes.max],
    ["PEAK_SCHEDULE_WEEKDAYS_MIN_ITEMS", "usize", peak.weekdays.minItems],
    ["PEAK_SCHEDULE_WEEKDAYS_MAX_ITEMS", "usize", peak.weekdays.maxItems],
    ["PEAK_SCHEDULE_WEEKDAYS_MIN_VALUE", "u8", peak.weekdays.minValue],
    ["PEAK_SCHEDULE_WEEKDAYS_MAX_VALUE", "u8", peak.weekdays.maxValue],
    ["PEAK_SCHEDULE_WINDOWS_MIN_ITEMS", "usize", peak.windows.minItems],
    ["PEAK_SCHEDULE_WINDOWS_MAX_ITEMS", "usize", peak.windows.maxItems],
    ["PEAK_SCHEDULE_WINDOWS_END_MAX_MINUTES", "u32", peak.windows.endMaxMinutes],
    ["PEAK_SCHEDULE_HOLIDAYS_MAX_ITEMS", "usize", peak.holidays.maxItems],
  ];
  return `${constants.map(([name, type, value]) => `pub const ${name}: ${type} = ${value};`).join("\n")}\n`;
}

function buildRustVectors(vectors) {
  const json = JSON.stringify(vectors);
  return `pub const PRICING_VECTORS_JSON: &str = r####"${json}"####;\n`;
}

function buildVersions(versions) {
  return [
    `export const DSH_VERSION = ${JSON.stringify(versions.dsh)};`,
    `export const DSH_WECHAT_VERSION = ${JSON.stringify(versions.dshWechat)};`,
    `export const DSH_LIVE_COMPACT_VERSION = ${JSON.stringify(versions.dshLiveCompact)};`,
    `export const AGENT_IMAGE_TAG = ${JSON.stringify(versions.agentImageTag)};`,
    "",
  ].join("\n");
}

function buildOutputs() {
  const usage = readJson("usage.json");
  const peak = readJson("peak-schedule.json");
  const vectors = readJson("pricing-vectors.json");
  const versions = readJson("toolchain-versions.json");
  const eventTs = buildEventTs(usage);
  const statsTs = buildStatsTs(usage);
  const peakTs = buildPeakTs(peak);
  const pricingSource = readText("contracts/pricing.ts");
  const pricingComponent = pricingSource.replace('"./peak-schedule.generated.ts"', '"./peak-schedule.generated.js"');
  if (pricingComponent === pricingSource) throw new Error("contracts/pricing.ts 缺少 peak-schedule 生成文件导入");
  return {
    "gateway/src/usage_event_generated.rs": buildGatewayEventRs(usage),
    "gateway/src/pricing_vectors_generated.rs": buildRustVectors(vectors),
    "gateway/src/peak_schedule_contract_generated.rs": buildPeakRs(peak),
    "usage-worker/src/usage-event.generated.ts": eventTs,
    "usage-worker/src/peak-schedule.generated.ts": peakTs,
    "usage-worker/src/pricing.generated.ts": pricingComponent,
    "web/src/usage-stats.generated.ts": statsTs,
    "web/src/toolchain-versions.generated.ts": buildVersions(versions),
    "contracts/peak-schedule.generated.ts": peakTs,
  };
}

const check = process.argv.includes("--check");
const outputs = buildOutputs();
const stale = [];
for (const [path, content] of Object.entries(outputs)) {
  const absolute = join(root, path);
  const existing = existsSync(absolute) ? readFileSync(absolute, "utf8") : null;
  if (existing === content) continue;
  stale.push(path);
  if (!check) writeText(path, content);
}
if (check) {
  if (stale.length > 0) {
    console.error(`contracts: 以下生成文件与 contracts/ 不一致，请运行 node scripts/generate-contracts.mjs：\n${stale.map((path) => `- ${path}`).join("\n")}`);
    process.exit(1);
  }
  console.log(`contracts: ${Object.keys(outputs).length} 个生成文件与 contracts/ 一致`);
} else {
  console.log(`contracts: 已生成 ${Object.keys(outputs).length} 个文件${stale.length > 0 ? `（更新 ${stale.length} 个）` : "（无变化）"}`);
}
