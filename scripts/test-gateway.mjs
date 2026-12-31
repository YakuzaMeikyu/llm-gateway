import { spawnSync } from "node:child_process";
import { join } from "node:path";

const root = process.cwd();
const gatewayDir = join(root, "gateway");
const rustImage = process.env.RUST_IMAGE || "rust:1.85-bookworm";
const cargo = spawnSync("cargo", ["--version"], { stdio: "ignore" });

if (cargo.status === 0) {
  const r = spawnSync("cargo", ["test", "--locked"], { cwd: gatewayDir, stdio: "inherit" });
  process.exit(r.status ?? 1);
}

const r = spawnSync(
  "docker",
  ["run", "--rm", "-v", `${gatewayDir}:/src`, "-w", "/src", rustImage, "cargo", "test", "--locked"],
  { stdio: "inherit" },
);
process.exit(r.status ?? 1);
