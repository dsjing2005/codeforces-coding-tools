import { useCallback, useEffect, useRef, useState } from "react";
import { call, usePolling } from "./api";
import { nextReviewTime, type ReviewLocation, type ReviewState } from "./reviewState";
import type { StatementInfo } from "./statementInfo";
import { useRefreshAt } from "./time";

type PendingReview = { pending: true; attempt: string; state: "queued" | "running"; cloudStarted: boolean };

function reviewPath(id: string, position: number, attempt?: string) {
  const params = new URLSearchParams({ id, position: String(position) });
  if (attempt) params.set("pendingAttempt", attempt);
  return `/api/review?${params}`;
}

// A transport error does not tell us whether the server committed the write.
// Recover the current state without replaying a potentially billable request.
export async function writeReviewOnce(operation: () => Promise<ReviewState>, location: ReviewLocation) {
  try {
    return { saved: true, state: await operation(), error: "" };
  } catch (failure) {
    const error = (failure as Error).message;
    try {
      const state = await call<ReviewState>(reviewPath(location.id, location.position));
      return { saved: false, state, error: error + "。已重新读取复盘，请核对当前状态和草稿。" };
    } catch {
      return { saved: false, state: null, error: error + "。暂时无法确认结果，请先刷新复盘，避免重复提交。" };
    }
  }
}

export function useReview({ id, position, expanded, revision }: ReviewLocation & {
  expanded: boolean; revision: string;
}) {
  const [review, setReview] = useState<ReviewState | null>(null);
  const [busy, setBusy] = useState(false);
  const [unconfirmed, setUnconfirmed] = useState(false);
  const [error, setError] = useState("");
  const pending = review?.state === "queued" || review?.state === "running";
  const sequence = useRef(0);
  const writing = useRef(false);
  const read = useCallback(async (attempt?: string) => {
    if (writing.current) return;
    const request = ++sequence.current;
    try {
      const state = await call<ReviewState | PendingReview>(reviewPath(id, position, attempt));
      if (request !== sequence.current) return;
      if ("pending" in state) {
        setReview(previous => previous?.attempt === state.attempt
          ? { ...previous, state: state.state, cloudStarted: state.cloudStarted } : previous);
      } else {
        setReview(state);
        setUnconfirmed(false);
      }
      setError("");
    } catch (failure) {
      if (request === sequence.current) setError((failure as Error).message);
    }
  }, [id, position]);
  const lastRead = useRef<string | null>(null);
  useEffect(() => {
    if (!expanded) lastRead.current = null;
  }, [expanded]);
  useEffect(() => {
    if (!expanded || busy || pending) return;
    const refresh = () => void read();
    window.addEventListener("focus", refresh);
    return () => window.removeEventListener("focus", refresh);
  }, [read, expanded, busy, pending]);
  useEffect(() => {
    if (!expanded || busy || pending || lastRead.current === revision) return;
    lastRead.current = revision;
    void read();
  }, [read, revision, expanded, busy, pending]);
  useEffect(() => () => { ++sequence.current; writing.current = false; lastRead.current = null; }, [read]);
  const poll = useCallback(() => read(unconfirmed ? undefined : review?.attempt), [read, review?.attempt, unconfirmed]);
  usePolling(poll, unconfirmed ? 5000 : 2300, !busy && (pending || (expanded && unconfirmed)), false);
  useRefreshAt(expanded && !pending && !busy ? nextReviewTime(review) : null, read);

  // Invalidate older reads before writing. Polls and double clicks must not displace
  // the pending write or cause a paid analysis to be submitted twice.
  async function update(operation: () => Promise<ReviewState>) {
    if (writing.current || unconfirmed) return false;
    writing.current = true;
    const request = ++sequence.current;
    setBusy(true);
    setError("");
    try {
      const result = await writeReviewOnce(operation, { id, position });
      if (request !== sequence.current) return false;
      if (result.state) setReview(result.state);
      setUnconfirmed(!result.state);
      setError(result.error);
      return result.saved;
    } finally {
      if (request === sequence.current) {
        writing.current = false;
        setBusy(false);
      }
    }
  }

  async function checkStatement() {
    if (!review || pending) return;
    await update(async () => ({
      ...review, statementInfo: await call<StatementInfo>("/api/statement", { id, position }),
    }));
  }

  async function cancel() {
    if (!pending || !review?.attempt) return;
    await update(() => call("/api/review/cancel", { id, position, attempt: review.attempt }));
  }

  async function stopFollowUp() {
    if (!review?.focus || pending) return;
    const { run, revision } = review.focus;
    await update(() => call("/api/review/focus", { id, position, run, revision, dismiss: true }));
  }

  async function submitReview(action: "save" | "analyze" | "answer" | "retryLocal", text: string,
                              model: string, reflection?: string, answerStatement?: string) {
    if (!review || pending) return false;
    const expected = {
      attempt: review.attempt ?? null,
      focus: review.focus ? { run: review.focus.run, revision: review.focus.revision } : undefined,
      reflection: review.reflection,
      statement: action !== "save" ? review.statement : undefined,
      question: action === "answer" ? review.result?.question : undefined,
      model: action === "analyze" || action === "answer" ? model : undefined,
    };
    return update(() => call("/api/review", { id, position, action, text, reflection, expected,
      answerStatement: action === "answer" ? answerStatement : undefined }));
  }

  return { review, busy, unconfirmed, error, pending, read, checkStatement, cancel, stopFollowUp, submitReview };
}
