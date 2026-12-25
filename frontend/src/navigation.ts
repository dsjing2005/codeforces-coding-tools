import type { FollowUpLocation } from "./followUpData";
import type { ReviewLocation } from "./diagnosis";

type AnalyticsPage = { section: "analytics"; restore?: FollowUpLocation };
type TrainingPage = { section: "training"; run: string; from?: AnalyticsPage };
type RecordsPage = { section: "records" };
type ReviewOrigin = AnalyticsPage | TrainingPage | RecordsPage;
type PracticePage = {
  section: "practice"; selected: string | null; position: number | null; from: ReviewOrigin;
};
export type Page = PracticePage | ReviewOrigin | { section: "contests" };

export function practicePage(id: string | null, active?: string, position?: number, restore?: FollowUpLocation): PracticePage {
  return { section: "practice", selected: id === active && !position ? null : id, position: position ?? null,
    from: restore ? { section: "analytics", restore } : { section: "records" } };
}

export function trainingPage(run = "", restore?: FollowUpLocation): TrainingPage {
  return { section: "training", run, from: restore && { section: "analytics", restore } };
}

// The default report may change on refresh. Always return to the displayed run.
export function trainingReview(page: TrainingPage, item: ReviewLocation, run: string): PracticePage {
  return { section: "practice", selected: item.id, position: item.position, from: { ...page, run } };
}

export function reviewBackLabel(page: PracticePage) {
  if (page.from.section === "training") return "返回训练成效";
  if (page.from.section === "analytics") return "返回补练追踪";
  return page.position ? "返回复盘列表" : "返回记录";
}
