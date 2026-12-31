export type MarketAccent = "blue" | "gold" | "green" | "violet" | "rose" | "teal";

export function categoryAccent(category: string): MarketAccent {
  if (category.includes("办公")) return "gold";
  if (category.includes("研究") || category.includes("分析")) return "violet";
  if (category.includes("数据")) return "green";
  if (category.includes("工具")) return "teal";
  if (category.includes("验证")) return "blue";
  if (category.includes("工程")) return "rose";
  return "blue";
}
