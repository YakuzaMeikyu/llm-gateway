import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";

const root = process.cwd();
const allDirs = ["web", "usage-worker"];
const requested = process.argv.slice(2);
const unknown = requested.filter((dir) => !allDirs.includes(dir));
if (unknown.length > 0) {
  console.error(`[install:all] 未知组件：${unknown.join(", ")}（可选：${allDirs.join(", ")}）`);
  process.exit(2);
}
const dirs = requested.length > 0 ? [...new Set(requested)] : allDirs;

for (const dir of dirs) {
  const cwd = join(root, dir);
  if (!existsSync(join(cwd, "package.json"))) {
    console.error(`[install:all] 缺少 ${dir}/package.json，跳过`);
    continue;
  }
  const hasLock = existsSync(join(cwd, "package-lock.json"));
  const args = hasLock ? ["ci", "--no-audit", "--no-fund"] : ["install", "--no-audit", "--no-fund"];
  console.log(`\n[install:all] ${dir}: npm ${args.join(" ")}`);
  const r = spawnSync("npm", args, { cwd, stdio: "inherit" });
  if (r.status !== 0) {
    console.error(`[install:all] ${dir} 安装失败（exit ${r.status}）`);
    process.exit(r.status ?? 1);
  }
}
console.log(`\n[install:all] 完成（${dirs.join(", ")}）`);
