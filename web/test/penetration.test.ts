import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { agentContainerName } from "../src/portalNaming.ts";

const viewSource = readFileSync(new URL("../src/views/PenetrationView.tsx", import.meta.url), "utf8");
const sessionSource = readFileSync(new URL("../src/views/PenetrationSession.tsx", import.meta.url), "utf8");
const helperSource = readFileSync(new URL("../src/views/penetration.ts", import.meta.url), "utf8");
const namingSource = readFileSync(new URL("../src/portalNaming.ts", import.meta.url), "utf8");

test("容器穿透页卡片与会话使用 Agent 品牌与 wechat-agent 容器命名", () => {
  assert.equal(agentContainerName("u3"), "wechat-agent-u3");
  for (const [name, source] of [["PenetrationView", viewSource], ["PenetrationSession", sessionSource], ["penetration", helperSource], ["portalNaming", namingSource]]) {
    assert.doesNotMatch(source, /DSH/, `${name} 不应再出现 DSH 品牌文案`);
    assert.doesNotMatch(source, /wechat-dsh-/, `${name} 不应再出现 wechat-dsh 容器命名`);
  }
  assert.match(viewSource, /AGENT WEB/);
  assert.match(viewSource, /进入 Agent/);
  assert.match(viewSource, /选择容器，直接走进 Agent/);
  assert.match(sessionSource, /等待 Agent/);
  assert.match(sessionSource, /Agent 页面/);
  assert.doesNotMatch(helperSource, /DSH/);
});
