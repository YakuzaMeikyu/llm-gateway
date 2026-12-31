import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";

const root = process.cwd();
const steps = [
  { name: "contracts", cwd: root, cmd: "node", args: ["scripts/generate-contracts.mjs", "--check"] },
  { name: "contract-vectors", cwd: root, cmd: "node", args: ["scripts/contract-check.mjs"] },
  { name: "web", cwd: join(root, "web"), cmd: "npm", args: ["test"] },
  { name: "usage-worker", cwd: join(root, "usage-worker"), cmd: "npm", args: ["test"] },
];

const failures = [];
for (const step of steps) {
  if (step.cwd !== root && (!existsSync(join(step.cwd, "package.json")) || !existsSync(join(step.cwd, "node_modules")))) {
    failures.push(step.name);
    console.error(`\n[test] ${step.name}: 缺少依赖，先运行 npm run install:all`);
    continue;
  }
  console.log(`\n[test] ==== ${step.name} ====`);
  const r = spawnSync(step.cmd, step.args, { cwd: step.cwd, stdio: "inherit" });
  if (r.status !== 0) failures.push(step.name);
}

if (failures.length > 0) {
  console.error(`\n[test] 失败：${failures.join(", ")}`);
  process.exit(1);
}
console.log("\n[test] 全部通过");
