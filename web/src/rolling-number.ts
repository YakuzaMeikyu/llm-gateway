export const ROLL_DURATION_MS = 900;

export type RollingToken =
  | { kind: "digit"; key: string; digit: number }
  | { kind: "symbol"; key: string; text: string };

export function rollingSteps(from: number, to: number): number {
  return ((to - from) % 10 + 10) % 10;
}

export function rollingTokens(text: string): RollingToken[] {
  const chars = [...text];
  let digitOrdinal = chars.filter((char) => char >= "0" && char <= "9").length - 1;
  const tokens: RollingToken[] = [];
  let index = 0;
  while (index < chars.length) {
    const char = chars[index];
    if (char >= "0" && char <= "9") {
      tokens.push({ kind: "digit", key: `d:${digitOrdinal}`, digit: Number(char) });
      digitOrdinal -= 1;
      index += 1;
      continue;
    }
    let end = index + 1;
    while (end < chars.length && !(chars[end] >= "0" && chars[end] <= "9")) end += 1;
    const run = chars.slice(index, end).join("");
    tokens.push({ kind: "symbol", key: `s:${index}:${run}`, text: run });
    index = end;
  }
  return tokens;
}
