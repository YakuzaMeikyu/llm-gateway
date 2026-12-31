import type { LucideIcon } from "lucide-react";
import { MessageSquareText, Shrink } from "lucide-react";
import type { MarketAccent } from "./categories";
import { DSH_LIVE_COMPACT_VERSION, DSH_WECHAT_VERSION } from "../toolchain-versions.generated.ts";

export interface MarketPlugin {
  key: string;
  packageName: string;
  title: string;
  description: string;
  category: string;
  version: string;
  author: string;
  license: string;
  icon: LucideIcon;
  accent: MarketAccent;
  preinstalled: boolean;
  highlights: string[];
  content: string;
}

export const MARKET_PLUGINS: MarketPlugin[] = [
  {
    key: "dsh-wechat",
    packageName: "dsh-wechat",
    title: "微信助手",
    description: "连接个人微信，在聊天窗口收发消息、文件和语音；成员扫码绑定后由它驱动 Agent 会话并回发回复。",
    category: "通讯",
    version: DSH_WECHAT_VERSION,
    author: "wechat-push",
    license: "MIT",
    icon: MessageSquareText,
    accent: "green",
    preinstalled: true,
    highlights: [
      "扫码绑定个人微信",
      "文字、图片、文件、表格与语音转写",
      "会话续聊与登录态持久化",
    ],
    content: `# 微信助手

微信助手把个人微信接入成员的 Agent，让用户在微信里直接和 Agent 对话。

## 主要能力

- 扫码登录个人微信，登录态保存到成员独立数据卷，重启与升级后免扫码恢复。
- 接收文字、图片、文件与语音消息，并把语音转写为文字交给 Agent。
- 把 Agent 回复以 Markdown 文本发回原微信会话，支持表格展示。
- 记录微信用户与当前 Agent 会话，支持同一会话继续追问。

## 当前状态

该插件已随成员 Agent 镜像预装，所有启用成员默认加载，无需在市场中重复安装。
`,
  },
  {
    key: "dsh-live-compact",
    packageName: "dsh-live-compact",
    title: "就地压缩",
    description: "任务进行中对较早的上下文做就地压缩，保留关键前缀与任务连续性，降低长对话的 token 消耗。",
    category: "上下文",
    version: DSH_LIVE_COMPACT_VERSION,
    author: "deepseek-ai",
    license: "MIT",
    icon: Shrink,
    accent: "blue",
    preinstalled: true,
    highlights: [
      "就地压缩较早上下文",
      "保留关键前缀与任务连续性",
      "降低长对话 token 消耗",
    ],
    content: `# 就地压缩

就地压缩为 Agent 会话提供「边执行边压缩」的能力，在长任务运行期间控制上下文体积。

## 主要能力

- 在任务进行中压缩较早的对话轮次，不打断当前执行。
- 保留关键前缀、工具结果与任务目标，尽量减少信息损失。
- 通过 profile bundles 启用，无需额外配置。

## 当前状态

该插件已随成员 Agent 镜像预装并在 profile 中启用，所有成员默认生效。
`,
  },
];

export function findMarketPlugin(key: string): MarketPlugin | undefined {
  return MARKET_PLUGINS.find((item) => item.key === key);
}

export const PLUGIN_CATEGORIES = ["全部", ...Array.from(new Set(MARKET_PLUGINS.map((item) => item.category)))];
