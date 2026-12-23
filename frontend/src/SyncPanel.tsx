import type { Dashboard, Scope, SyncState } from "./useDashboard";
import { timeLabel } from "./time";

const scopes: Record<Scope, string> = { profile: "账户", rating: "比赛历史", catalog: "题库", submissions: "提交记录", sources: "提交源码" };

const stateLabel: Record<SyncState["status"], string> = {
  idle: "待同步", running: "同步中", ready: "已同步", failed: "同步失败",
};

function detail(scope: Scope, state?: SyncState | null) {
  if (!state) return "";
  if (state.error) return state.error;
  const progress = state.checkpoint;
  if ((scope === "submissions" || scope === "sources") && state.status === "running") {
    if (scope === "sources" && progress?.repair) return "正在补查历史源码";
    if (progress?.catchUp) return "正在追平新增提交";
    if (progress?.complete) return "正在检查新增提交和待判记录";
    if (progress?.offset) return `正在导入历史记录，已扫描约 ${progress.offset - 1} 条`;
    return "正在拉取最近提交";
  }
  return state.success ? `上次成功 ${timeLabel(state.success)}` : "";
}

export function SyncPanel({ sync, sourceConfigured, onMissing }: Pick<Dashboard, "sync" | "sourceConfigured"> & {
  onMissing: () => void;
}) {
  const sources = sync.sources;
  const fallback = sources?.status === "failed" && sync.submissions?.status === "ready" &&
    (sync.submissions.success ?? 0) >= (sources.started ?? Infinity);
  return <section className="panel sync-panel">
    <h2>同步状态</h2>
    <ul className="sync-list">
      {(Object.keys(scopes) as Scope[]).filter(scope => scope !== "sources" || sourceConfigured).map(scope => {
        const state = sync[scope];
        const info = detail(scope, state);
        const coverage = scope === "sources" && state?.status === "ready" ? state.checkpoint?.coverage : null;
        const repair = scope === "sources" && state?.checkpoint?.repair;
        const partial = coverage && coverage.cached < coverage.total;
        const status = partial ? "partial" : state?.status ?? "idle";
        return <li key={scope}>
          <div><span>{scopes[scope]}</span><span className={`sync-status ${status}`}>
            {status === "partial" ? "部分缺失" : stateLabel[status]}</span></div>
          {info && <small className="muted">{info}</small>}
          {repair && <small className="muted">
            历史补查进度 {repair.checked} / {repair.total}，补回 {repair.recovered} 份源码
          </small>}
          {coverage && coverage.total > 0 && <small className="muted">本地已保存 {coverage.cached} / {coverage.total} 份源码</small>}
          {partial && <>
            <small className="muted">{repair && repair.checked < repair.total
              ? "接口已返回最后一页，部分历史记录未覆盖。下次手动同步会重试。"
              : "手动同步时会重试缺失的源码。"}</small>
            <button className="button small" onClick={onMissing}>查看缺少源码的提交（{coverage.total - coverage.cached}）</button>
          </>}
          {scope === "sources" && fallback && <small className="muted">公开提交和判题结果已更新。</small>}
        </li>;
      })}
    </ul>
  </section>;
}
