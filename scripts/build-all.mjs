import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";

const root = process.cwd();
const steps = [
  { name: "web", cwd: join(root, "web"), args: ["run", "build"] },
  { name: "usage-worker", cwd: join(root, "usage-worker"), args: ["run", "build"] },
];

const failures = [];
for (const step of steps) {
  if (!existsSync(join(step.cwd, "package.json"))) {
    failures.push(step.name);
    console.error(`\n[build] ${step.name}: 缺少 ${step.cwd}/package.json`);
    continue;
  }
  if (!existsSync(join(step.cwd, "node_modules"))) {
    failures.push(step.name);
    console.error(`\n[build] ${step.name}: 缺少依赖，先运行 npm run install:all`);
    continue;
  }
  console.log(`\n[build] ==== ${step.name} ====`);
  const r = spawnSync("npm", step.args, { cwd: step.cwd, stdio: "inherit" });
  if (r.status !== 0) failures.push(step.name);
}

if (failures.length > 0) {
  console.error(`\n[build] 失败：${failures.join(", ")}`);
  process.exit(1);
}
console.log("\n[build] 全部通过");
