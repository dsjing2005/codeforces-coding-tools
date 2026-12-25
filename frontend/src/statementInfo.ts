export const mirrorNames = { luogu: "洛谷", cfdb: "cfdb 快照" };
export type StatementMirror = keyof typeof mirrorNames;

export function statementOrigin(source?: string | null) {
  if (source === "cfdb") return "cfdb 英文题面快照";
  if (source === "luogu") return "洛谷转载英文题面";
  return source === "manual" ? "手动题面" : "官方题面";
}

export type StatementInfo = {
  state: "unchecked" | "cached" | "fetched" | "unavailable" | "fallback";
  source?: StatementMirror; mirrors?: StatementMirror[];
  code?: string; message?: string; retryAt?: number;
  missingImage?: boolean; incomplete?: boolean;
};

export function statementGaps(info?: StatementInfo) {
  return [info?.missingImage && "未读取图片内容", info?.incomplete && "样例提取不完整"].filter(Boolean).join("，");
}
