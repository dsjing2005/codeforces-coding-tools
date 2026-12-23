export type ReviewModel = "local" | "deepseek";
export type ModelSelection = { source: ReviewModel; name: string };

export function modelLabel(model?: ModelSelection | string | null) {
  if (!model) return "未记录";
  if (typeof model === "string") {
    if (model === "qwen-feedback") return "本地 Qwen";
    return model === "deepseek-flash" ? "云端 DeepSeek" : model;
  }
  if (model.source === "deepseek") return "云端 DeepSeek（" + model.name + "）";
  return model.name === "qwen-feedback" ? "本地 Qwen3.5-4B" : "本地 Qwen（" + model.name + "）";
}
